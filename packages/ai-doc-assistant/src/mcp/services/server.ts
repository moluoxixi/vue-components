import type { ComponentKnowledge } from '../../core/analysis'
import { createHash, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { localhostHostValidation, localhostOriginValidation, toNodeHandler } from '@modelcontextprotocol/node'
import { createMcpHandler } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { componentMcpServer } from './tools'

export function serveComponentStdio(knowledge: ComponentKnowledge) {
  return serveStdio(() => componentMcpServer(knowledge))
}

const loopback = new Set(['127.0.0.1', '::1', 'localhost'])
const hash = (value: string) => createHash('sha256').update(value).digest()

export function createComponentHttpServer(knowledge: ComponentKnowledge, options: { host?: string, token?: string } = {}) {
  const local = loopback.has(options.host ?? '127.0.0.1')
  if (!local && !options.token)
    throw new Error('Binding MCP outside loopback requires COMPONENT_INTELLIGENCE_MCP_TOKEN.')
  const expected = options.token ? hash(`Bearer ${options.token}`) : undefined
  const handler = createMcpHandler(() => componentMcpServer(knowledge))
  const nodeHandler = toNodeHandler(handler)
  const checkHost = localhostHostValidation()
  const checkOrigin = localhostOriginValidation()
  const server = createServer((request, response) => {
    if (request.url?.split('?')[0] !== '/mcp') {
      response.writeHead(404).end()
      return
    }
    if (local && (!checkHost(request, response) || !checkOrigin(request, response)))
      return
    if (!local && request.headers.origin !== undefined) {
      response.writeHead(403).end('Browser origins are disabled on non-loopback listeners.')
      return
    }
    if (expected && !timingSafeEqual(hash(request.headers.authorization ?? ''), expected)) {
      response.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end('A valid MCP bearer token is required.')
      return
    }
    void nodeHandler(request, response)
  })
  server.on('close', () => void handler.close())
  return server
}
