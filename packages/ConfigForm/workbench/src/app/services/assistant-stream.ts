export async function* readAssistantEvents<Event extends { type: string }>(body: ReadableStream<Uint8Array>): AsyncGenerator<Event> {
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
        if (!line.trim())
          continue
        const event: unknown = JSON.parse(line)
        if (!event || typeof event !== 'object' || !('type' in event) || typeof event.type !== 'string')
          throw new TypeError('Invalid Agent stream event.')
        yield event as Event
      }
    }
  }
  finally {
    if (!done)
      await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
