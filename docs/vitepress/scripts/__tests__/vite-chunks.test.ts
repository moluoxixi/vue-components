// @vitest-environment node

import { describe, expect, it, vi } from 'vitest'
import { checkReplChunk } from '../../../../playgrounds/vue-playground/build/repl-bundles'
import {
  createStableChunksPlugin,
  getChatChunkName,
  getConsumerChunkName,
  getFormChunkName,
  getStableChunkName,
  getWorkbenchChunkName,
} from '../../../../scripts/vite-chunks'

interface OutputLike {
  manualChunks?: ((id: string, api: unknown) => string | undefined) | Record<string, string[]>
}

function resolvePlugin(output: OutputLike | OutputLike[], ssr: boolean | string = false): void {
  createStableChunksPlugin().configResolved({
    build: {
      rollupOptions: { output },
      ssr,
    },
  })
}

describe('stable Vite chunks', () => {
  it('normalizes Windows paths before matching dependency domains', () => {
    expect(getStableChunkName('D:\\repo\\node_modules\\element-plus\\es\\components\\button\\index.mjs'))
      .toBe('vendor-element')
    expect(getStableChunkName('/repo/node_modules/@tiptap/core/dist/index.js'))
      .toBe('vendor-rich-text')
  })

  it('does not force compiler URLs into sites without a playground', () => {
    const compiler = '/repo/node_modules/vue3-sfc-loader/dist/vue3-sfc-loader.esm.js'
    expect(getStableChunkName(compiler)).toBe('vendor-sfc-runtime')
    expect(getStableChunkName(`${compiler}?url`)).toBeUndefined()
  })

  it('keeps the installer above its controls and locales below the Ant Design controls', () => {
    const root = '/repo/node_modules/'
    const element = `${root}element-plus`
    expect(getStableChunkName(`${element}/es/index.mjs`)).toBeUndefined()
    expect(getStableChunkName(`${element}/es/components/pagination/index.mjs`)).toBe('element-fields')
    expect(getFormChunkName(`${root}ant-design-vue/es/vc-picker/index.js`)).toBe('antd-data')
    expect(getFormChunkName(`${root}ant-design-vue/es/date-picker/locale/en_US.js`)).toBe('antd-ui')
    expect(getConsumerChunkName(`${root}@moluoxixi/config-form-model/dist/index.js`)).toBe('form-core')
    expect(getConsumerChunkName(`${root}@moluoxixi/config-form-antd-vue/dist/index.js`)).toBeUndefined()
  })

  it('isolates the streaming parser and preserves lazy languages and shared preload helpers', () => {
    const parser = '/repo/node_modules/.pnpm/stream-markdown-parser@1/node_modules/stream-markdown-parser/dist/index.js'
    const monaco = '/repo/node_modules/monaco-editor/esm/vs/'
    expect(getChatChunkName(parser)).toBe('markdown-parser')
    expect(getWorkbenchChunkName(parser)).toBe(getChatChunkName(parser))
    expect(getWorkbenchChunkName('\0vite/preload-helper.js')).toBe('helpers')
    expect(getWorkbenchChunkName(`${monaco}editor/common/model/textModel.js`)).toBe('monaco-model')
    expect(getWorkbenchChunkName(`${monaco}editor/browser/widget/codeEditor/codeEditorWidget.js`)).toBe('monaco-widget')
    expect(getWorkbenchChunkName(`${monaco}basic-languages/css/css.js`)).toBeUndefined()
  })

  it('enforces the default byte limit even for app code sharing an editor chunk', () => {
    const editor = '/repo/node_modules/@vue/repl/dist/monaco-editor.js'
    const code = '字'.repeat(166_667)
    expect(() => checkReplChunk('editor.js', code, [editor], false)).not.toThrow()
    expect(() => checkReplChunk('editor.js', code, [editor], true)).toThrow('static dependency')
    expect(() => checkReplChunk('editor.js', code, [editor, '/src/app.ts'], false)).toThrow('500000')
    expect(() => checkReplChunk('editor.js', code, ['/src/monaco-editor.js'], false)).toThrow('500000')
    expect(() => checkReplChunk('editor.js', 'a'.repeat(4_450_001), [editor], false)).toThrow('4450000')
  })

  it('runs an existing function rule when no stable domain matches', () => {
    const fallback = vi.fn(() => 'app-feature')
    const output: OutputLike = { manualChunks: fallback }
    const api = {}

    resolvePlugin(output)

    expect(typeof output.manualChunks).toBe('function')
    expect((output.manualChunks as (id: string, api: unknown) => string | undefined)(
      '/repo/src/feature.ts',
      api,
    )).toBe('app-feature')
    expect(fallback).toHaveBeenCalledWith('/repo/src/feature.ts', api)
  })

  it('preserves an object rule because its dependency grouping cannot be composed as a function', () => {
    const manualChunks = { framework: ['vue'] }
    const output: OutputLike = { manualChunks }

    resolvePlugin(output)

    expect(output.manualChunks).toBe(manualChunks)
  })

  it('leaves SSR output untouched', () => {
    const fallback = vi.fn(() => 'server')
    const output: OutputLike = { manualChunks: fallback }

    resolvePlugin(output, true)

    expect(output.manualChunks).toBe(fallback)
  })

  it('applies stable rules to every function-based Rollup output', () => {
    const outputs: OutputLike[] = [{}, {}]

    resolvePlugin(outputs)

    for (const output of outputs) {
      expect((output.manualChunks as (id: string, api: unknown) => string | undefined)(
        '/repo/node_modules/@tanstack/vue-query/build/index.js',
        {},
      )).toBe('vendor-query')
    }
  })
})
