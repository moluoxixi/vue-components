import type { ChatProgressEvent, ChatTurn } from '../types'

const maxEventLength = 4_000_000

export async function* readChatEvents<Event extends { type: string }>(body: ReadableStream<Uint8Array>): AsyncGenerator<Event> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let pending = ''
  let done = false
  try {
    while (!done) {
      const chunk = await reader.read()
      done = chunk.done
      pending += decoder.decode(chunk.value, { stream: !done })
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      if (done)
        lines.push(pending)
      for (const line of lines) {
        if (line.length > maxEventLength)
          throw new TypeError('Agent stream event exceeds the size limit.')
        if (!line.trim())
          continue
        const event: unknown = JSON.parse(line)
        if (!event || typeof event !== 'object' || !('type' in event) || typeof event.type !== 'string')
          throw new TypeError('Invalid Agent stream event.')
        yield event as Event
      }
      if (pending.length > maxEventLength)
        throw new TypeError('Agent stream event exceeds the size limit.')
    }
  }
  finally {
    if (!done)
      await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

function upsert<Item extends { id: string }>(items: Item[] | undefined, item: Item): Item[] {
  if (!items?.some(entry => entry.id === item.id))
    return [...(items ?? []), item]
  return items.map(entry => entry.id === item.id ? { ...entry, ...item } : entry)
}

export function applyChatProgress(turn: ChatTurn, event: ChatProgressEvent): void {
  switch (event.type) {
    case 'delta':
      turn.reply = (turn.reply ?? '') + event.text
      break
    case 'reset-text':
      turn.reply = undefined
      break
    case 'tool':
      turn.tools = upsert(turn.tools, event.tool)
      break
    case 'task':
      turn.tasks = upsert(turn.tasks, event.task)
      break
    case 'usage':
      turn.usage = event.usage
      break
  }
}

export function finishChatProgress(turn: ChatTurn, status: 'error' | 'stopped'): void {
  for (const item of [...(turn.tasks ?? []), ...(turn.tools ?? [])]) {
    if (item.status === 'pending' || item.status === 'running')
      item.status = status
  }
}
