import type { Plugin } from 'vite'
import { Buffer } from 'node:buffer'
import { gzipSync } from 'node:zlib'
import { transformWithEsbuild } from 'vite'

// Each upstream distribution is a single ES module. A budget applies only when
// that module is alone in its chunk, with no application code folded into it.
const compiler = /\/node_modules\/@vue\/compiler-sfc\/dist\/compiler-sfc\.esm-browser\.js$/
const budgets = [
  { module: compiler, bytes: 810_000, gzip: 255_000, lazy: false },
  { module: /\/node_modules\/@vue\/repl\/dist\/monaco-editor\.js$/, bytes: 4_450_000, gzip: 1_050_000, lazy: true },
  { module: /\/node_modules\/@vue\/repl\/dist\/chunks\/jsx-[\w-]+\.js$/, bytes: 4_400_000, gzip: 1_080_000, lazy: true },
]
const worker = /\/node_modules\/@vue\/repl\/dist\/assets\/(?:vue|editor)\.worker-[\w-]+\.js$/

function isReplWorker(file: { originalFileNames: readonly string[] }): boolean {
  return file.originalFileNames.some(id => worker.test(id.replaceAll('\\', '/')))
}

export function checkReplChunk(name: string, code: string, ids: readonly string[], initial: boolean): void {
  const scripts = ids.filter(id => !id.endsWith('.css'))
  const budget = scripts.length === 1 && budgets.find(rule => rule.module.test(scripts[0].replaceAll('\\', '/')))
  if (budget && budget.lazy && initial)
    throw new Error(`${name} must not be a static dependency of the playground`)
  const limit = budget ? budget.bytes : 500_000
  if (Buffer.byteLength(code) > limit)
    throw new Error(`${name} exceeds its ${limit} byte budget`)
  if (budget && gzipSync(code).byteLength > budget.gzip)
    throw new Error(`${name} exceeds its ${budget.gzip} byte gzip budget`)
}

export function replBundles(): Plugin {
  return {
    name: 'vue-playground:repl-bundles',
    apply: 'build',
    config() {
      return {
        build: {
          // Vite has one warning limit. Enforce the stricter per-file limits below
          // as build failures, including 500 kB for every other chunk.
          chunkSizeWarningLimit: Math.max(...budgets.map(rule => rule.bytes)) / 1000,
          rollupOptions: {
            output: {
              // Do not reuse URLs cached before the worker minification step.
              assetFileNames: file => isReplWorker(file) ? 'assets/[name].min-[hash][extname]' : 'assets/[name]-[hash][extname]',
              manualChunks: id => compiler.test(id.replaceAll('\\', '/')) ? 'vue-compiler' : undefined,
            },
          },
        },
      }
    },
    async generateBundle(_, bundle) {
      const initial = new Set<string>()
      function visit(name: string): void {
        const chunk = bundle[name]
        if (chunk?.type !== 'chunk' || initial.has(name))
          return
        initial.add(name)
        chunk.imports.forEach(visit)
      }
      for (const file of Object.values(bundle)) {
        if (file.type === 'chunk' && file.isEntry)
          visit(file.fileName)
      }

      for (const file of Object.values(bundle)) {
        if (file.type === 'chunk') {
          checkReplChunk(file.fileName, file.code, file.moduleIds, initial.has(file.fileName))
        }
        else if (isReplWorker(file)) {
          // @vue/repl ships these through new URL(), which bypasses JS minification.
          const source = typeof file.source === 'string' ? file.source : new TextDecoder().decode(file.source)
          const result = await transformWithEsbuild(source, file.fileName, {
            minify: true,
            legalComments: 'inline',
            sourcemap: false,
          })
          file.source = result.code
        }
      }
    },
  }
}
