import type { LivePreviewSession, StudioProposalEvent } from '@moluoxixi/config-form-studio/client'
import { createStudioNode, createStudioProject } from '@moluoxixi/config-form-studio'
import { WORKSPACE_API_PATH, WORKSPACE_REQUEST_HEADER, WORKSPACE_STREAM_TYPE, workspaceRequest } from '@moluoxixi/config-form-studio/client'
import { simulateReadableStream } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import { describe, expect, it } from 'vitest'
import { assistantModelFromEnvironment } from '../src/services/assistant'
import { startLocalWorkspace } from '../src/services/server'
import { cleanup, temporaryWorkspace } from './helpers'

type StreamPart = Awaited<ReturnType<MockLanguageModelV3['doStream']>>['stream'] extends ReadableStream<infer T> ? T : never

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }

function streamingMock(options: ConstructorParameters<typeof MockLanguageModelV3>[0]): MockLanguageModelV3 {
  const model = new MockLanguageModelV3(options)
  model.doStream = async (input) => {
    const result = await model.doGenerate(input)
    const chunks: StreamPart[] = [{ type: 'stream-start', warnings: [] }]
    for (const [index, part] of result.content.entries()) {
      if (part.type === 'tool-call')
        chunks.push(part)
      if (part.type === 'text') {
        const id = String(index)
        chunks.push({ type: 'text-start', id }, { type: 'text-delta', id, delta: part.text }, { type: 'text-end', id })
      }
    }
    chunks.push({ type: 'finish', finishReason: result.finishReason, usage: result.usage })
    return { stream: simulateReadableStream({ chunks }) }
  }
  return model
}

async function workspace(model?: MockLanguageModelV3) {
  const service = await startLocalWorkspace({ directory: await temporaryWorkspace(), port: 0, assistant: { model } })
  cleanup(() => service.close())
  return { ...service, call: <T = LivePreviewSession>(path: string, input: unknown = {}) => workspaceRequest<T>(`${service.url}${WORKSPACE_API_PATH}${path}`, input) }
}

async function proposalEvents(url: string, input: unknown): Promise<StudioProposalEvent[]> {
  const response = await fetch(`${url}${WORKSPACE_API_PATH}/ai/propose`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [WORKSPACE_REQUEST_HEADER]: '1' },
    body: JSON.stringify(input),
  })
  expect(response.ok).toBe(true)
  expect(response.headers.get('content-type')).toContain(WORKSPACE_STREAM_TYPE)
  return (await response.text()).trim().split('\n').map(line => JSON.parse(line) as StudioProposalEvent)
}

async function propose(url: string, input: unknown) {
  const events = await proposalEvents(url, input)
  expect(events[0]).toMatchObject({ type: 'progress', stage: 'context' })
  const last = events.at(-1)
  if (last?.type !== 'proposal')
    throw new Error(`Expected a complete proposal, received ${JSON.stringify(events)}.`)
  expect(events.some(event => event.type === 'usage' && (event.usage.total ?? 0) > 0)).toBe(true)
  expect(events.some(event => event.type === 'task' && event.task.id === 'draft' && event.task.status === 'done')).toBe(true)
  return last.data
}

describe('conversation and live preview', () => {
  it('includes more than six exchanges and preserves the complete text within budget', async () => {
    const document = createStudioProject({ id: 'recent-context', name: 'Recent context', preset: 'studio' })
    const model = streamingMock({
      doGenerate: [{ content: [{ type: 'text', text: 'The field still needs to be required.' }], finishReason: { unified: 'stop', raw: undefined }, usage, warnings: [] }],
    })
    const app = await workspace(model)
    const original = `${'A previous specification. '.repeat(120)}Keep the name field required.`
    const history = Array.from({ length: 9 }, (_, index) => ({
      id: `turn-${index}`,
      user: index ? `Follow-up ${index}` : original,
      assistant: `[done] Answer ${index}`,
    }))
    await propose(app.url, { document, surfaceId: 'home', selectedIds: [], message: 'Keep the same validation.', history })
    expect(model.doGenerateCalls).toHaveLength(1)
    const priorUserText = model.doGenerateCalls[0]!.prompt
      .flatMap(message => message.role === 'user' ? message.content : [])
      .filter(part => part.type === 'text')
      .map(part => part.text)
    expect(priorUserText).toEqual([...history.map(entry => entry.user), 'Keep the same validation.'])
  })

  it('compacts old exchanges in batches and resumes from the last saved summary after a failure', async () => {
    const document = createStudioProject({ id: 'long-context', name: 'Long context', preset: 'studio' })
    const summary = 'User requires the name field. A prior proposal to remove it was rejected.'
    const history = Array.from({ length: 22 }, (_, index) => ({
      id: `turn-${index}`,
      user: `Original request ${index}. ${'More conversation details. '.repeat(250)}`,
      assistant: `[discarded] Proposed change ${index}`,
    }))
    const summaries: string[] = []
    const model = streamingMock({
      async doGenerate({ prompt }) {
        const messages = prompt.map(message => typeof message.content === 'string' ? message.content : message.content.filter(part => part.type === 'text').map(part => part.text).join('\n'))
        const compacting = messages[0]?.startsWith('Summarize this conversation for continuation.')
        if (compacting) {
          summaries.push(messages[1]!)
          return { content: [{ type: 'text', text: summaries.length === 2 ? '' : summary }], finishReason: { unified: 'stop', raw: undefined }, usage, warnings: [] }
        }
        expect(messages).toContain(`Earlier conversation summary for reference:\n${summary}`)
        expect(messages).toContain(history.at(-1)!.user)
        expect(messages).not.toContain(history[0]!.user)
        expect(messages.at(-1)).toBe('Use the same constraints.')
        return { content: [{ type: 'text', text: 'The constraints still apply.' }], finishReason: { unified: 'stop', raw: undefined }, usage, warnings: [] }
      },
    })
    const app = await workspace(model)
    const request = { document, surfaceId: 'home', selectedIds: [], message: 'Use the same constraints.' }
    const failed = await proposalEvents(app.url, { ...request, history })
    expect(failed.at(-1)).toMatchObject({ type: 'error', code: 'AI_HISTORY_SUMMARY_FAILED' })
    expect(model.doGenerateCalls).toHaveLength(2)
    const checkpoint = failed.find(event => event.type === 'history-summary')?.summary
    expect(checkpoint).toBeDefined()
    expect(summaries[0]).toContain('Original request 0.')
    const after = (id: string) => history.slice(history.findIndex(entry => entry.id === id) + 1)

    const resumed = await proposalEvents(app.url, { ...request, history: after(checkpoint!.throughTurnId), historySummary: checkpoint })
    const updated = resumed.findLast(event => event.type === 'history-summary')?.summary
    expect(resumed.at(-1)).toMatchObject({ type: 'proposal' })
    expect(updated).toBeDefined()
    expect(summaries[2]).toContain(summary)
    expect(summaries[2]).not.toContain('Original request 0.')

    const calls = model.doGenerateCalls.length
    await propose(app.url, { ...request, history: after(updated!.throughTurnId), historySummary: updated })
    expect(model.doGenerateCalls).toHaveLength(calls + 1)
  })

  it('stages a page proposal against the selected layer, reports removals and leaves the saved project intact', async () => {
    const node = createStudioNode({ preset: 'studio', component: 'native.button', id: 'send', props: { text: 'Send request' } })
    const title = createStudioNode({ preset: 'studio', component: 'native.title', id: 'title', props: { text: 'Appointment' } })
    const blank = createStudioProject({ id: 'selection', name: 'Selection', preset: 'studio' })
    const document = createStudioProject({
      id: blank.id,
      name: blank.name,
      preset: 'studio',
      surfaces: [{ ...blank.surfacesById.home!, graph: { ...blank.surfacesById.home!.graph, root: [...title.root, ...node.root], nodesById: { ...title.nodesById, ...node.nodesById } } }],
    })
    const model = streamingMock({
      doGenerate: [
        {
          content: [{
            type: 'tool-call',
            toolCallId: 'remove',
            toolName: 'stage_operations',
            input: JSON.stringify({ operations: [{ type: 'node.remove', nodeId: 'send' }] }),
          }],
          finishReason: { unified: 'tool-calls', raw: undefined },
          usage,
          warnings: [],
        },
        { content: [{ type: 'text', text: 'Removed the button.' }], finishReason: { unified: 'stop', raw: undefined }, usage, warnings: [] },
      ],
    })
    const app = await workspace(model)
    await app.repository.create({ document, embeddedContents: [] })
    const annotation = { id: 'area', label: '2 elements', target: { surfaceId: 'home', nodeId: 'title', relatedNodeIds: ['send'] }, text: 'Keep the title and remove the button.' }
    const request = { document, surfaceId: 'home', selectedIds: ['title', 'send'], message: 'Apply this annotation.', annotations: [annotation] }
    await expect(app.call('/ai/propose', { ...request, annotations: [{ ...annotation, target: { ...annotation.target, relatedNodeIds: ['missing'] } }] }))
      .rejects
      .toMatchObject({ code: 'AI_TARGET_INVALID' })
    const result = await propose(app.url, request)
    const prompt = model.doGenerateCalls[0]!.prompt
    expect(prompt.find(message => message.role === 'system')?.content).toContain('"selectedIds":["title","send"]')
    expect(prompt.flatMap(message => message.role === 'user' ? message.content : []).some(part => part.type === 'text' && part.text.includes('"relatedNodeIds":["send"]'))).toBe(true)
    expect(result.operations).toEqual([{ type: 'node.remove', surfaceId: 'home', nodeId: 'send' }])
    expect(result.removed).toEqual(['Send request'])
    expect(result.document.surfacesById.home?.graph.root).toEqual(title.root)
    expect((await app.repository.get(document.id))?.document.surfacesById.home?.graph.root).toEqual([...title.root, ...node.root])
    const disconnected = await workspace()
    await expect(disconnected.call('/ai/propose', { document, surfaceId: 'home', selectedIds: [], message: 'Update layout' }))
      .rejects
      .toMatchObject({ code: 'AI_NOT_CONFIGURED' })
  })

  it('inserts and styles a registered material in the current page draft', async () => {
    const document = createStudioProject({ id: 'generation', name: 'Generation', preset: 'studio' })
    const model = streamingMock({
      doGenerate: [
        {
          content: [{
            type: 'tool-call',
            toolCallId: 'insert-title',
            toolName: 'insert_material',
            input: JSON.stringify({ component: 'native.title', id: 'page-title', index: 0, props: { text: 'Appointment', style: { marginTop: 12 } } }),
          }],
          finishReason: { unified: 'tool-calls', raw: undefined },
          usage,
          warnings: [],
        },
        {
          content: [{
            type: 'tool-call',
            toolCallId: 'style-title',
            toolName: 'stage_operations',
            input: JSON.stringify({ operations: [{ type: 'node.props', nodeId: 'page-title', props: { text: 'Appointment', style: { fontSize: 28, fontWeight: 600 } } }] }),
          }],
          finishReason: { unified: 'tool-calls', raw: undefined },
          usage,
          warnings: [],
        },
        { content: [], finishReason: { unified: 'stop', raw: undefined }, usage, warnings: [] },
      ],
    })
    const app = await workspace(model)
    const result = await propose(app.url, { document, surfaceId: 'home', selectedIds: [], message: 'Add the page title.' })
    expect(result.operations[0]).toMatchObject({
      type: 'node.insert',
      surfaceId: 'home',
      target: { parentId: null, index: 0 },
      subgraph: { nodesById: { 'page-title': { props: { style: { marginTop: '12px', lineHeight: 1.2 } } } } },
    })
    expect(result.document.surfacesById.home?.graph.nodesById['page-title']).toMatchObject({
      component: 'native.title',
      props: { text: 'Appointment', style: { fontSize: '28px', fontWeight: 600 } },
    })
    expect(result.explanation).toBe('已验证 2 项页面修改。')
  })

  it('stages changes to two existing pages and connects a new dialog in one proposal', async () => {
    const blank = createStudioProject({ id: 'visit-flow', name: 'Visit flow', preset: 'studio' })
    const node = createStudioNode({ preset: 'studio', component: 'native.button', id: 'visit-action', props: { text: 'Continue' } })
    const home = { ...blank.surfacesById.home!, graph: { ...blank.surfacesById.home!.graph, ...node } }
    const document = createStudioProject({
      id: blank.id,
      name: blank.name,
      preset: 'studio',
      surfaces: [home, { ...home, id: 'details', name: 'Details', kind: 'page', route: '/details' }],
    })
    let step = 0
    const model = streamingMock({
      async doGenerate({ prompt }) {
        const turn = step++
        if (turn >= 3)
          return { content: [], finishReason: { unified: 'stop', raw: undefined }, usage, warnings: [] }
        const created = prompt.flatMap(message => message.role === 'tool' ? message.content : [])
          .find(part => part.type === 'tool-result' && part.toolName === 'create_page')
        const data = created?.type === 'tool-result' && created.output.type === 'json' ? created.output.value : undefined
        const dialogId = data && typeof data === 'object' && 'surfaceId' in data ? data.surfaceId : undefined
        const tools = [
          { toolName: 'read_page', input: { surfaceId: 'details' } },
          { toolName: 'create_page', input: { kind: 'dialog', name: 'Confirmation' } },
          { toolName: 'stage_operations', input: { operations: [
            { type: 'surface.interactions', surfaceId: 'home', interactions: [{ kind: 'primaryUiAction', id: 'go-details', nodeId: 'visit-action', trigger: 'activate', action: { kind: 'navigate', targetSurfaceId: 'details', parameters: [] } }] },
            { type: 'node.props', surfaceId: 'details', nodeId: 'visit-action', props: { text: 'Confirm' } },
            { type: 'surface.interactions', surfaceId: 'details', interactions: [{ kind: 'primaryUiAction', id: 'open-dialog', nodeId: 'visit-action', trigger: 'activate', action: { kind: 'open', targetSurfaceId: dialogId, parameters: [] } }] },
          ] } },
        ]
        if (turn === 2)
          expect(typeof dialogId).toBe('string')
        const call = tools[turn]!
        return { content: [{ type: 'tool-call', toolName: call.toolName, input: JSON.stringify(call.input), toolCallId: String(turn) }], finishReason: { unified: 'tool-calls', raw: undefined }, usage, warnings: [] }
      },
    })
    const app = await workspace(model)
    await app.repository.create({ document, embeddedContents: [] })
    const result = await propose(app.url, { document, surfaceId: 'home', selectedIds: [], message: 'Connect the request and details pages, and open a confirmation dialog.' })
    expect(result.surfaceId).toBe('home')
    expect(result.operations).toHaveLength(4)
    const dialogId = result.document.surfaceOrder.at(-1)!
    expect(result.document.surfacesById[dialogId]).toMatchObject({ kind: 'dialog', name: 'Confirmation' })
    expect(result.document.surfacesById.home?.interactions).toMatchObject([{ action: { kind: 'navigate', targetSurfaceId: 'details' } }])
    expect(result.document.surfacesById.details?.interactions).toMatchObject([{ action: { kind: 'open', targetSurfaceId: dialogId } }])
    expect(result.document.surfacesById.details?.graph.nodesById['visit-action']?.props.text).toBe('Confirm')
    expect((await app.repository.get(document.id))?.document.surfaceOrder).toEqual(['home', 'details'])
  })

  it('steers a running proposal across a final model response without losing earlier staged work', async () => {
    const document = createStudioProject({ id: 'guided', name: 'Guided edit', preset: 'studio' })
    const waiting = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<void>()
    const followUp = 'Use the heading New direction instead.'
    let step = 0
    const model = streamingMock({
      async doGenerate() {
        switch (step++) {
          case 0:
            return {
              content: [{ type: 'tool-call', toolCallId: 'insert', toolName: 'insert_material', input: JSON.stringify({ id: 'page-title', component: 'native.title', props: { text: 'Before guidance' } }) }],
              finishReason: { unified: 'tool-calls', raw: undefined },
              usage,
              warnings: [],
            }
          case 1:
            waiting.resolve()
            await finish.promise
            return { content: [{ type: 'text', text: 'First draft.' }], finishReason: { unified: 'stop', raw: undefined }, usage, warnings: [] }
          case 2:
            return {
              content: [{ type: 'tool-call', toolCallId: 'rename', toolName: 'stage_operations', input: JSON.stringify({ operations: [{ type: 'node.props', nodeId: 'page-title', props: { text: 'New direction' } }] }) }],
              finishReason: { unified: 'tool-calls', raw: undefined },
              usage,
              warnings: [],
            }
          default:
            return { content: [{ type: 'text', text: 'Updated the heading using the guidance.' }], finishReason: { unified: 'stop', raw: undefined }, usage, warnings: [] }
        }
      },
    })
    const app = await workspace(model)
    await app.repository.create({ document, embeddedContents: [] })
    const runId = crypto.randomUUID()
    const guidance = { runId, id: crypto.randomUUID(), message: followUp }
    const result = propose(app.url, { runId, document, surfaceId: 'home', selectedIds: [], message: 'Add a heading.' })
    try {
      await waiting.promise
      expect(await app.call('/ai/propose/steer', guidance)).toEqual({ accepted: true })
      expect(await app.call('/ai/propose/steer', guidance)).toEqual({ accepted: true })
    }
    finally {
      finish.resolve()
    }

    const proposal = await result
    expect(proposal.operations.map(operation => operation.type)).toEqual(['node.insert', 'node.props'])
    expect(proposal.document.surfacesById.home?.graph.nodesById['page-title']?.props.text).toBe('New direction')
    expect(model.doGenerateCalls[2]?.prompt.filter(item => item.role === 'user').flatMap(item => item.content).filter(item => item.type === 'text' && item.text === followUp)).toHaveLength(1)
    expect((await app.repository.get(document.id))?.document.surfacesById.home?.graph.root).toEqual([])
    await expect(app.call('/ai/propose/steer', guidance)).rejects.toMatchObject({ code: 'AI_GUIDANCE_NOT_RUNNING' })
  })

  it('streams a real AI SDK tool call into an undoable draft before saving', async () => {
    const node = createStudioNode({ preset: 'element-plus', component: 'element.input', id: 'customer', field: 'customer', label: '客户名称' })
    let step = 0
    const model = new MockLanguageModelV3({ doStream: async () => ({ stream: simulateReadableStream<StreamPart>({
      chunks: step++ === 0
        ? [
            { type: 'stream-start', warnings: [] },
            { type: 'tool-call', toolCallId: 'insert', toolName: 'apply_operations', input: JSON.stringify({ label: '添加客户名称', expectedSessionRevision: 0, operations: [{ type: 'node.insert', surfaceId: 'home', subgraph: node, target: { parentId: null } }] }) },
            { type: 'finish', finishReason: { unified: 'tool-calls', raw: undefined }, usage },
          ]
        : [
            { type: 'stream-start', warnings: [] },
            { type: 'text-start', id: 'answer' },
            { type: 'text-delta', id: 'answer', delta: '已添加客户名称，可以继续调整。' },
            { type: 'text-end', id: 'answer' },
            { type: 'finish', finishReason: { unified: 'stop', raw: undefined }, usage },
          ],
      initialDelayInMs: null,
      chunkDelayInMs: null,
    }) }) })
    const app = await workspace(model)
    const session = await app.call('/preview-session/create', { preset: 'element-plus' })
    const response = await fetch(`${app.url}${WORKSPACE_API_PATH}/ai/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', [WORKSPACE_REQUEST_HEADER]: '1' }, body: JSON.stringify({ sessionId: session.id, message: '添加客户名称', expectedSessionRevision: 0 }) })
    expect(response.ok).toBe(true)
    const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line))
    expect(events.map(event => event.type)).toEqual(expect.arrayContaining(['started', 'preview', 'text', 'done']))
    const current = await app.call('/preview-session/read', { sessionId: session.id })
    expect(current.document.surfacesById.home?.graph.nodesById.customer).toMatchObject({ field: 'customer', label: '客户名称' })
    expect(current).toMatchObject({ revision: 1, dirty: true, busy: false, canUndo: true })
    expect(await app.repository.get(session.document.id)).toBeUndefined()
    expect((await app.call('/preview-session/save', { sessionId: session.id, expectedSessionRevision: 1 })).dirty).toBe(false)
    expect((await app.repository.get(session.document.id))?.document.surfacesById.home?.graph.root).toHaveLength(1)
    const undone = await app.call('/preview-session/undo', { sessionId: session.id, expectedSessionRevision: 1 })
    expect(undone.document.surfacesById.home?.graph.root).toEqual([])
    expect(undone).toMatchObject({ revision: 2, dirty: true })
  })

  it('rejects invalid batches and stale edits, replays retries, and preserves concurrent saved changes', async () => {
    const app = await workspace()
    const session = await app.call('/preview-session/create', { preset: 'antd-vue' })
    const input = { sessionId: session.id, commandId: 'rename', expectedSessionRevision: 0, label: '命名表单', operations: [{ type: 'project.rename', name: '联系人' }] }
    await app.call('/preview-session/apply', input)
    expect((await app.call('/preview-session/apply', input)).revision).toBe(1)
    await expect(app.call('/preview-session/apply', { ...input, commandId: 'stale' })).rejects.toMatchObject({ code: 'PREVIEW_CONFLICT' })
    await expect(app.call('/preview-session/apply', { ...input, label: 'changed' })).rejects.toMatchObject({ code: 'PREVIEW_COMMAND_REUSED' })
    await expect(app.call('/preview-session/apply', { ...input, commandId: 'invalid', expectedSessionRevision: 1, operations: [{ type: 'project.rename', name: 'Should not persist' }, { type: 'node.remove', surfaceId: 'home', nodeId: 'missing' }] })).rejects.toMatchObject({ code: 'PREVIEW_INVALID' })
    expect((await app.call('/preview-session/read', { sessionId: session.id })).document.name).toBe('联系人')
    await app.call('/preview-session/save', { sessionId: session.id, expectedSessionRevision: 1 })
    const persisted = (await app.repository.get(session.document.id))!
    await app.repository.commit({ id: session.document.id, document: { ...persisted.document, name: '人工修改' }, expectedRepositoryRevision: 0, commandId: 'human', metadata: { source: 'manual' } })
    await app.call('/preview-session/apply', { ...input, commandId: 'next', expectedSessionRevision: 1, operations: [{ type: 'project.rename', name: 'AI 修改' }] })
    await expect(app.call('/preview-session/save', { sessionId: session.id, expectedSessionRevision: 2 })).rejects.toMatchObject({ code: 'PROJECT_REVISION_CONFLICT' })
    expect((await app.repository.get(session.document.id))?.document.name).toBe('人工修改')
    expect((await app.call('/preview-session/read', { sessionId: session.id })).dirty).toBe(true)
    expect(await app.call('/ai/status')).toEqual({ configured: false })
  })

  it.each([
    ['insufficient_quota', 'AI_QUOTA', '额度不足'],
    ['rate_limit_exceeded', 'AI_RATE_LIMIT', '过于频繁'],
    ['gateway_other', 'AI_LIMIT_UNKNOWN', '未说明具体原因'],
  ])('reports %s without exposing upstream data in either chat', async (code, expected, hint) => {
    const model = new MockLanguageModelV3({ doStream: async () => {
      throw Object.assign(new Error('private-key-value'), { statusCode: 429, data: { error: { code, message: 'private-key-value' } } })
    } })
    const app = await workspace(model)
    const document = createStudioProject({ id: 'limits', name: 'Limits', preset: 'studio' })
    const events = await proposalEvents(app.url, { document, surfaceId: 'home', selectedIds: [], message: 'Review' })
    expect(events.at(-1)).toMatchObject({ type: 'error', code: expected, message: expect.stringContaining(hint) })
    expect(JSON.stringify(events)).not.toContain('private-key-value')
    const session = await app.call('/preview-session/create', {})
    const response = await fetch(`${app.url}${WORKSPACE_API_PATH}/ai/chat`, {
      method: 'POST',
      headers: { [WORKSPACE_REQUEST_HEADER]: '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: session.id, message: 'Review', expectedSessionRevision: 0 }),
    })
    const text = await response.text()
    expect(text).toContain(hint)
    expect(text).not.toContain('private-key-value')
  })

  it('never exposes upstream credentials in stream failures', async () => {
    const model = new MockLanguageModelV3({ doStream: async () => {
      throw new Error('secret-test-key https://private-gateway.invalid?key=secret-test-key')
    } })
    const app = await workspace(model)
    const session = await app.call('/preview-session/create', {})
    const response = await fetch(`${app.url}${WORKSPACE_API_PATH}/ai/chat`, { method: 'POST', headers: { [WORKSPACE_REQUEST_HEADER]: '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: session.id, message: '测试', expectedSessionRevision: 0 }) })
    const text = await response.text()
    expect(text).toContain('"type":"error"')
    expect(text).not.toContain('secret-test-key')
    expect(text).not.toContain('private-gateway')
    expect((await app.call('/preview-session/read', { sessionId: session.id })).busy).toBe(false)
  })

  it('stops generation, releases the session and retains completed edits', async () => {
    let step = 0
    const model = new MockLanguageModelV3({ doStream: async (options) => {
      if (step++ === 0) {
        return { stream: simulateReadableStream<StreamPart>({ chunks: [
          { type: 'stream-start', warnings: [] },
          { type: 'tool-call', toolCallId: 'rename', toolName: 'apply_operations', input: JSON.stringify({ label: '命名草稿', expectedSessionRevision: 0, operations: [{ type: 'project.rename', name: '已完成的修改' }] }) },
          { type: 'finish', finishReason: { unified: 'tool-calls', raw: undefined }, usage },
        ], initialDelayInMs: null, chunkDelayInMs: null }) }
      }
      return { stream: new ReadableStream<StreamPart>({ start(controller) {
        controller.enqueue({ type: 'stream-start', warnings: [] })
        const cancel = () => controller.error(new DOMException('Stopped', 'AbortError'))
        if (options.abortSignal?.aborted)
          cancel()
        else
          options.abortSignal?.addEventListener('abort', cancel, { once: true })
      } }) }
    } })
    const app = await workspace(model)
    const session = await app.call('/preview-session/create', {})
    const response = await fetch(`${app.url}${WORKSPACE_API_PATH}/ai/chat`, { method: 'POST', headers: { [WORKSPACE_REQUEST_HEADER]: '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: session.id, message: '命名并继续生成', expectedSessionRevision: 0 }) })
    await expect.poll(async () => (await app.call('/preview-session/read', { sessionId: session.id })).revision).toBe(1)
    await expect(app.call('/preview-session/undo', { sessionId: session.id, expectedSessionRevision: 1 })).rejects.toMatchObject({ code: 'PREVIEW_BUSY' })
    await app.call('/preview-session/stop', { sessionId: session.id })
    expect(await response.text()).toContain('"type":"stopped"')
    const current = await app.call('/preview-session/read', { sessionId: session.id })
    expect(current).toMatchObject({ busy: false, dirty: true, document: { name: '已完成的修改' } })
    await app.call('/preview-session/close', { sessionId: session.id })
    await expect(app.call('/preview-session/read', { sessionId: session.id })).rejects.toMatchObject({ code: 'PREVIEW_NOT_FOUND' })
  })

  it.each(['openai-responses', 'openai-chat-completions', 'anthropic-messages', 'gemini'])('configures %s through official AI SDK providers', (format) => {
    const target = assistantModelFromEnvironment({ CONFIG_FORM_AI_API_FORMAT: format, CONFIG_FORM_AI_MODEL: 'model', CONFIG_FORM_AI_API_KEY: 'test', CONFIG_FORM_AI_BASE_URL: 'http://127.0.0.1:9999/v1' })
    expect(target?.modelId).toBe('model')
    expect(target?.provider).toBe(({ 'openai-responses': 'openai.responses', 'openai-chat-completions': 'openai.chat', 'anthropic-messages': 'anthropic.messages', 'gemini': 'google.generative-ai' })[format])
  })
})
