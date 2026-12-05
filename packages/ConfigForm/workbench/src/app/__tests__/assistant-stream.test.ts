import { readChatEvents as readAssistantEvents } from '@moluoxixi/ai-chat/protocol'
import { describe, expect, it, vi } from 'vitest'

describe('agent event stream', () => {
  it('reads split UTF-8 data and delivers the last event without a trailing newline', async () => {
    const prefix = new TextEncoder().encode('{"type":"text","text":"').length
    const bytes = new TextEncoder().encode('{"type":"text","text":"你好"}\n\n{"type":"done"}')
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.subarray(0, prefix + 1))
        controller.enqueue(bytes.subarray(prefix + 1))
        controller.close()
      },
    })
    const events: unknown[] = []
    for await (const event of readAssistantEvents(stream))
      events.push(event)

    expect(events).toEqual([{ type: 'text', text: '你好' }, { type: 'done' }])
    expect(stream.locked).toBe(false)
  })

  it('cancels and releases an invalid stream instead of holding the response open', async () => {
    const cancel = vi.fn()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{}\n'))
      },
      cancel,
    })

    await expect(readAssistantEvents(stream).next()).rejects.toThrow('Invalid Agent stream event')
    expect(cancel).toHaveBeenCalledOnce()
    expect(stream.locked).toBe(false)
  })
})
