import type { ChatProgressEvent, ChatTurn } from '../src/protocol'
import { describe, expect, it, vi } from 'vitest'
import { highlightCode } from '../src/components/ChatTurnView/components/ChatMarkdown/services/highlight'
import { useChatQueue, useChatSessions } from '../src/composables'
import { applyChatProgress, finishChatProgress, readChatEvents } from '../src/protocol'
import { chatModelContent, createChatModelRegistry, prepareChatHistory, publicChatError } from '../src/server'

describe('shared conversation workflow', () => {
  it('highlights supported language aliases and leaves unknown languages as plain code', async () => {
    await expect(highlightCode('const ready = true', 'TSX')).resolves.toContain('hljs-keyword')
    await expect(highlightCode('<Button />', 'vue')).resolves.toContain('&lt;')
    await expect(highlightCode('x = 1', 'unknown')).resolves.toBeUndefined()
  })

  it('reopens a draft, stops stale turns and keeps each session independent', () => {
    const storage = new Map<string, string>()
    const options = { key: 'chat', newDraft: () => ({ text: '' }), storage: { read: (id: string) => storage.get(id) ?? null, write: (id: string, value: string) => void storage.set(id, value) } }
    const first = useChatSessions<ChatTurn, { text: string }, { id: string }>(options)
    const original = first.activeId.value
    first.current.value.draft.text = 'working draft'
    first.current.value.turns.push({ id: 'prior', prompt: 'previous request', state: 'working' })
    first.current.value.pending = [{ id: 'queued' }]
    first.create()
    first.current.value.draft.text = 'second draft'
    first.save()
    const restored = useChatSessions<ChatTurn, { text: string }, { id: string }>(options)
    expect(restored.current.value.draft.text).toBe('second draft')
    restored.select(original)
    expect(restored.current.value.draft.text).toBe('working draft')
    expect(restored.current.value.turns[0]?.state).toBe('stopped')
    expect(restored.current.value.pending).toEqual([{ id: 'queued' }])
  })

  it('keeps a long recent exchange verbatim if it can fit alongside the summary', async () => {
    const earlier = { id: 'first', user: 'Keep the field required. '.repeat(900), assistant: 'Original decision.' }
    const latest = { id: 'latest', user: 'Carry on.', assistant: 'Recent response. '.repeat(1600) }
    const summarize = vi.fn().mockResolvedValue('The field is required.')
    const onSummary = vi.fn()
    const context = await prepareChatHistory({ history: [earlier, latest], tokenBudget: 16_000, summarize, onSummary })
    expect(summarize).toHaveBeenCalledExactlyOnceWith([earlier], undefined)
    expect(onSummary).toHaveBeenCalledWith({ throughTurnId: earlier.id, text: 'The field is required.' })
    expect(context.at(-1)).toEqual({ role: 'assistant', content: latest.assistant })
  })

  it('persists archived drafts and keeps an active conversation when the current one is removed', async () => {
    let saved: string | null = null
    const options = {
      key: 'chat',
      newDraft: () => ({ text: '' }),
      storage: { read: () => saved, write: (_key: string, value: string) => { saved = value } },
    }
    const chat = useChatSessions<ChatTurn, { text: string }, { id: string }>(options)
    const original = chat.activeId.value
    chat.current.value.draft.text = 'saved draft'
    chat.current.value.pending = [{ id: 'queued' }]
    chat.setArchived(original, true)
    const fallback = chat.activeId.value
    expect(fallback).not.toBe(original)
    await chat.save()

    const restored = useChatSessions<ChatTurn, { text: string }, { id: string }>(options)
    expect(restored.sessions.value.find(item => item.id === original)?.archived).toBe(true)
    restored.select(original)
    expect(restored.activeId.value).toBe(fallback)
    restored.setArchived(original, false)
    restored.remove(fallback)
    expect(restored.current.value.id).toBe(original)
    expect(restored.current.value.draft.text).toBe('saved draft')
    expect(restored.current.value.pending).toEqual([{ id: 'queued' }])
    await restored.save()
    expect(useChatSessions(options).sessions.value.map(item => item.id)).toEqual([original])
  })

  it('keeps late asynchronous history from replacing a different session and reports failed writes', async () => {
    const firstRead = Promise.withResolvers<string>()
    const saved = JSON.stringify({ activeId: 'saved', sessions: [{ id: 'saved', draft: { text: 'stored draft' }, turns: [], pending: [] }] })
    const onStorageError = vi.fn()
    const write = vi.fn().mockRejectedValueOnce(new Error('storage offline')).mockResolvedValue(undefined)
    const chat = useChatSessions<ChatTurn, { text: string }, { id: string }>({
      key: 'initial',
      newDraft: () => ({ text: '' }),
      onStorageError,
      storage: { read: key => key === 'initial' ? firstRead.promise : Promise.resolve(saved), write },
    })
    await chat.save()
    expect(write).not.toHaveBeenCalled()
    await chat.restore('second')
    firstRead.resolve(saved.replace('stored draft', 'stale draft'))
    await firstRead.promise
    expect(chat.current.value.draft.text).toBe('stored draft')
    await chat.save()
    expect(write).not.toHaveBeenCalled()
    chat.current.value.draft.text = 'edited draft'
    await chat.save()
    await expect(chat.flush()).rejects.toThrow('storage offline')
    expect(onStorageError).toHaveBeenCalledOnce()
    await chat.save()
    await expect(chat.flush()).resolves.toBeUndefined()
    await chat.save()
    expect(write).toHaveBeenCalledTimes(2)
    expect(write.mock.calls.every(([key]) => key === 'second')).toBe(true)
  })

  it('waits for a cancelled run to exit before a priority message and never runs two requests at once', async () => {
    const gate = Promise.withResolvers<void>()
    const order: string[] = []
    let shouldBlock = false
    const queue = useChatQueue({
      blockReason: () => shouldBlock ? 'Waiting for approval' : undefined,
      onError: vi.fn(),
      execute: async (run) => {
        order.push(run.request.transcript)
        if (run.request.id === 'first') {
          await gate.promise
          return !run.controller.signal.aborted
        }
        shouldBlock = true
        return true
      },
    })
    const first = { id: 'first', transcript: 'working' }
    const next = { id: 'next', transcript: 'priority' }
    queue.enqueue(first)
    await vi.waitFor(() => expect(queue.running.value?.request).toBe(first))
    queue.enqueue(next)
    queue.sendNow(next)
    expect(order).toEqual(['working'])
    expect(queue.snapshot()).toEqual([next, first])
    gate.resolve()
    await vi.waitFor(() => expect(order).toEqual(['working', 'priority']))
    expect(queue.pending.value).toEqual([first])
  })

  it('increments text and tool state across UTF-8 chunks and marks unfinished work interrupted', async () => {
    const events: ChatProgressEvent[] = [
      { type: 'delta', text: '「示例」' },
      { type: 'tool', tool: { id: 'read', name: 'read_manifest', status: 'running', input: { component: 'CopyText' } } },
      { type: 'tool', tool: { id: 'read', name: 'read_manifest', status: 'done', output: { found: true }, durationMs: 21 } },
      { type: 'task', task: { id: 'create', label: 'Create example', status: 'running' } },
    ]
    const bytes = new TextEncoder().encode(events.map(event => JSON.stringify(event)).join('\n'))
    const stream = new ReadableStream({ start(controller) {
      for (let offset = 0; offset < bytes.length; offset += 7)
        controller.enqueue(bytes.slice(offset, offset + 7))
      controller.close()
    } })
    const turn: ChatTurn = { id: 'turn', prompt: 'Example', state: 'working' }
    for await (const event of readChatEvents<ChatProgressEvent>(stream))
      applyChatProgress(turn, event)
    finishChatProgress(turn, 'stopped')
    expect(turn.reply).toBe('「示例」')
    expect(turn.tools).toEqual([{ id: 'read', name: 'read_manifest', status: 'done', input: { component: 'CopyText' }, output: { found: true }, durationMs: 21 }])
    expect(turn.tasks?.[0]?.status).toBe('stopped')
  })

  it('enforces the event length limit even when the whole line arrives in one read', async () => {
    const stream = new ReadableStream<Uint8Array>({ start(controller) {
      const first = JSON.stringify({ type: 'delta', text: 'first' })
      const large = JSON.stringify({ type: 'delta', text: 'a'.repeat(4_000_000) })
      controller.enqueue(new TextEncoder().encode(`${first}\n${large}\n`))
      controller.close()
    } })
    const events = readChatEvents<ChatProgressEvent>(stream)
    await expect(events.next()).resolves.toEqual({ done: false, value: { type: 'delta', text: 'first' } })
    await expect(events.next()).rejects.toThrow('exceeds the size limit')
    expect(stream.locked).toBe(false)
  })
})

describe('server model adapters', () => {
  it('lists actual provider models, validates the chosen capability and keeps credentials server-side', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'gpt-5-mini' }, { id: 'gpt-4.1-mini' }, { id: 'text-embedding-3-small' }] })))
    const registry = createChatModelRegistry([{ id: 'default', format: 'openai-responses', model: 'gpt-5-mini', apiKey: 'server-secret' }], request)
    const profiles = await registry.refreshModels()
    expect(JSON.stringify(profiles)).not.toContain('server-secret')
    expect(profiles[0]?.models.map(model => model.id)).toEqual(['gpt-5-mini', 'gpt-4.1-mini'])
    expect(registry.resolve({ profile: 'default', model: 'gpt-5-mini', reasoning: 'low' })?.providerOptions).toEqual({ openai: { reasoningEffort: 'low' } })
    expect(registry.resolve({ profile: 'default', model: 'gpt-4.1-mini', reasoning: 'high' })).toBeUndefined()
    expect(request).toHaveBeenCalledWith('https://api.openai.com/v1/models', expect.objectContaining({ redirect: 'error' }))
  })

  it('turns an uploaded file into a model part and refuses remote image references', () => {
    const file = { id: 'image', name: 'sample.png', mediaType: 'image/png', data: 'data:image/png;base64,AAAA' }
    expect(chatModelContent('Read it', [file], true)).toMatchObject([{ type: 'text', text: 'Read it' }, { type: 'image', image: file.data }])
    expect(() => chatModelContent('Read it', [{ ...file, data: 'https://example.org/image.png' }], true)).toThrow('ATTACHMENT_TYPE')
    expect(publicChatError({ lastError: { statusCode: 429, message: 'private request details' } })).toBe('limit-unknown')
    expect(publicChatError({ lastError: { statusCode: 429, data: { error: { code: 'insufficient_quota' } } } })).toBe('quota')
    expect(publicChatError({ status: 429, responseBody: '{"error":{"type":"rate_limit_exceeded"}}' })).toBe('rate-limit')
    expect(publicChatError({ statusCode: 429, responseBody: '<html>insufficient_quota</html>' })).toBe('limit-unknown')
    const cycle: { lastError?: unknown } = {}
    cycle.lastError = cycle
    expect(publicChatError(cycle)).toBe('provider')
  })
})
