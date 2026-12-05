import type { AddressInfo } from 'node:net'
import { createServer } from 'node:http'

interface ModelRequest {
  messages: { role: string, content: string, tool_call_id?: string }[]
  tools: { function: { name: string } }[]
}

export async function startScriptedModel(reply: (request: ModelRequest) => string | readonly (readonly [string, object])[]) {
  const requests: ModelRequest[] = []
  const id = 'gpt-4.1-mini'
  const server = createServer(async (request, response) => {
    if (request.url === '/v1/models') {
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: [{ id }] }))
      return
    }
    let raw = ''
    for await (const chunk of request)
      raw += String(chunk)
    const body = JSON.parse(raw) as ModelRequest
    requests.push(body)
    const result = reply(body)
    const toolCount = body.messages.filter(message => message.role === 'tool').length
    const delta = typeof result === 'string'
      ? { role: 'assistant', content: result }
      : { role: 'assistant', tool_calls: result.map(([name, args], index) => ({ index, id: `call_${toolCount}_${index}`, type: 'function', function: { name, arguments: JSON.stringify(args) } })) }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const send = (delta: object, finishReason: string | null) => {
      response.write(`data: ${JSON.stringify({ id: 'chatcmpl-ci', model: id, created: 1, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finishReason }] })}\n\n`)
    }
    send(delta, null)
    send({}, typeof result === 'string' ? 'stop' : 'tool_calls')
    response.end('data: [DONE]\n\n')
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const { port } = server.address() as AddressInfo
  const env = {
    COMPONENT_INTELLIGENCE_AI_API_FORMAT: 'openai-chat-completions',
    COMPONENT_INTELLIGENCE_AI_API_KEY: 'test-only',
    COMPONENT_INTELLIGENCE_AI_MODEL: id,
    COMPONENT_INTELLIGENCE_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
  }
  return { requests, env, close: () => new Promise<void>(resolve => server.close(() => resolve())) }
}
