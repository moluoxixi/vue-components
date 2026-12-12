import type { ChatProgressEvent } from '@moluoxixi/ai-chat/protocol'
import type { ExampleEvent } from './src/types'
import { readFileSync } from 'node:fs'
import process from 'node:process'
import { chatModelContent, configuredChatProviders, createChatModelRegistry, createChatStreamReporter, publicChatError } from '@moluoxixi/ai-chat/server'
import vue from '@vitejs/plugin-vue'
import { isStepCount, streamText, tool } from 'ai'
import ts from 'typescript'
import { defineConfig } from 'vite'
import { z } from 'zod'
import { getChatChunkName } from '../../scripts/vite-chunks'

const example = z.object({
  text: z.string().trim().min(1).max(240),
  copyLabel: z.string().trim().min(1).max(40),
  copiedLabel: z.string().trim().min(1).max(40),
})
const chat = z.object({
  prompt: z.string().trim().min(1).max(8000),
  model: z.object({ profile: z.string().max(80), model: z.string().max(250), reasoning: z.enum(['low', 'medium', 'high']).optional() }).optional(),
  history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(4000) })).max(12),
  current: example.optional(),
  attachments: z.array(z.object({ id: z.string(), name: z.string().max(255), mediaType: z.string().max(80), data: z.string().max(2_000_000) })).max(4).default([]),
})

function readManifest() {
  return ['CopyText', 'HeadlessCopyText'].flatMap((name) => {
    const content = readFileSync(new URL(`../../packages/components/src/${name}/types/props.ts`, import.meta.url), 'utf8')
    const source = ts.createSourceFile('props.ts', content, ts.ScriptTarget.ES2022, true)
    return source.statements.filter(ts.isInterfaceDeclaration).flatMap(declaration => declaration.members.filter(ts.isPropertySignature).map(property => ({
      name: property.name.getText(source),
      type: property.type?.getText(source),
      required: !property.questionToken,
    })))
  })
}

export default defineConfig({
  build: {
    rollupOptions: { output: { manualChunks: getChatChunkName } },
  },
  plugins: [
    vue(),
    {
      name: 'component-example-agent',
      configureServer(server) {
        const registry = createChatModelRegistry(configuredChatProviders(process.env, process.env.EXAMPLE_AI_API_FORMAT || process.env.EXAMPLE_AI_PROFILES ? 'EXAMPLE_AI' : 'CONFIG_FORM_AI'))
        const manifest = readManifest()
        server.middlewares.use(async (request, response, next) => {
          if (!request.url?.startsWith('/api/'))
            return next()
          const local = request.headers.host
          if (!local || !/^127\.0\.0\.1(?::\d+)?$/.test(local) || (request.headers.origin && request.headers.origin !== `http://${local}`)) {
            response.writeHead(403).end()
            return
          }
          if (request.url === '/api/models' && request.method === 'GET') {
            response.setHeader('Content-Type', 'application/json')
            response.end(JSON.stringify(await registry.refreshModels()))
            return
          }
          if (request.url !== '/api/chat' || request.method !== 'POST' || request.headers['x-chat-example'] !== '1') {
            response.writeHead(404).end()
            return
          }
          const controller = new AbortController()
          response.on('close', () => controller.abort())
          const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(90_000)])
          const send = (event: ExampleEvent) => {
            if (!response.destroyed) {
              if (!response.headersSent)
                response.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' })
              response.write(`${JSON.stringify(event)}\n`)
            }
          }
          try {
            let raw = ''
            for await (const chunk of request) {
              raw += String(chunk)
              if (raw.length > 2_100_000)
                throw new Error('Input is too large')
            }
            const input = chat.parse(JSON.parse(raw))
            const model = registry.resolve(input.model)
            if (!model) {
              send({ type: 'error', message: '请选择示例服务已配置的模型。' })
              return
            }
            const reporter = createChatStreamReporter((event: ChatProgressEvent) => send(event))
            let staged: z.infer<typeof example> | undefined
            send({ type: 'task', task: { id: 'example', label: '生成可预览的 CopyText 示例', status: 'running' } })
            const result = streamText({
              model: model.model,
              providerOptions: model.providerOptions,
              maxRetries: 0,
              maxOutputTokens: 2500,
              stopWhen: isStepCount(5),
              abortSignal: signal,
              onError: () => {},
              onToolExecutionStart: reporter.onToolExecutionStart,
              onToolExecutionEnd: reporter.onToolExecutionEnd,
              system: 'You design safe Vue examples for the CopyText component. Use read_manifest before generating examples. set_example stages the three editable string props and the UI builds the Vue source. For illustrative code, import CopyText from @moluoxixi/components/CopyText. Do not invent API or write additional executable code. Use the current example for follow-up edits and retain props that the user did not change. Reply in the user’s language with a short explanation. A request for explanation alone does not need set_example.',
              messages: [...input.history, {
                role: 'user',
                content: chatModelContent(`Current example (data): ${JSON.stringify(input.current ?? null)}\n${input.prompt}`, input.attachments, model.capabilities.images),
              }],
              tools: {
                read_manifest: tool({ description: 'Read the CopyText API extracted from the actual Vue component TypeScript AST.', inputSchema: z.object({}), execute: () => ({ component: 'CopyText', props: manifest }) }),
                set_example: tool({
                  description: 'Stage an example for the real CopyText component.',
                  inputSchema: example,
                  execute: (data) => {
                    signal.throwIfAborted()
                    staged = data
                    return { ready: true, example: data }
                  },
                }),
              },
            })
            for await (const part of result.stream) {
              if (part.type === 'text-delta')
                send({ type: 'delta', text: part.text })
              if (part.type === 'error')
                throw part.error
            }
            signal.throwIfAborted()
            reporter.usage(await result.totalUsage)
            if (staged)
              send({ type: 'example', example: staged })
            send({ type: 'task', task: { id: 'example', label: '生成可预览的 CopyText 示例', status: 'done' } })
            send({ type: 'done' })
          }
          catch (error) {
            const failure = publicChatError(signal.aborted ? signal.reason : error)
            send({ type: 'error', message: failure === 'rate-limit' ? '模型达到限额。请切换模型或稍后重试。' : failure === 'timeout' ? '模型响应超时。可以重试。' : '生成中断。请检查输入、服务配置或网络后重试。' })
          }
          finally { response.end() }
        })
      },
    },
  ],
})
