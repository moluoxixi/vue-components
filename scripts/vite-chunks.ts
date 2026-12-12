export interface StableChunkOptions {
  antd?: boolean
  configForm?: boolean
  element?: boolean
  query?: boolean
  richText?: boolean
  sfcRuntime?: boolean
}

interface ManualChunksOutput {
  manualChunks?: ManualChunksFunction | Record<string, string[]>
}

interface ResolvedViteConfigLike {
  build: {
    rollupOptions: {
      output?: ManualChunksOutput | ManualChunksOutput[]
    }
    ssr?: boolean | string
  }
}

type ManualChunksFunction = (id: string, api: unknown) => string | undefined

const defaultOptions: Required<StableChunkOptions> = {
  antd: true,
  configForm: true,
  element: true,
  query: true,
  richText: true,
  sfcRuntime: true,
}

function includesPackage(path: string, packageName: string): boolean {
  return path.includes(`/node_modules/${packageName}/`)
}

// Use the last node_modules segment so nested pnpm installs and Windows agree.
function dependencyPath(id: string): string {
  const path = id.replaceAll('\\', '/')
  const start = path.lastIndexOf('/node_modules/')
  return start === -1 ? '' : path.slice(start + '/node_modules/'.length)
}

const antDataControls = new Set([
  'picker',
  'date-picker',
  'time-picker',
  'slider',
  'input-number',
  'select',
  'tree',
  'tree-select',
  'table',
  'pagination',
  'cascader',
  'auto-complete',
  'calendar',
  'transfer',
])
const elementFields = new Set([
  'table',
  'table-column',
  'date-picker',
  'date-picker-panel',
  'time-picker',
  'time-select',
  'select',
  'select-v2',
  'slider',
  'tree-select',
  'tree',
  'cascader',
  'cascader-panel',
])

function antChunk(dependency: string): string | undefined {
  if (dependency.startsWith('@ant-design/'))
    return 'antd-icons'
  if (!dependency.startsWith('ant-design-vue/es/'))
    return
  // Locales are used by the shared config provider and must not pull in the controls.
  const control = dependency.split('/')[2].replace(/^vc-/, '')
  return !dependency.includes('/locale/') && antDataControls.has(control) ? 'antd-data' : 'antd-ui'
}

function elementControl(dependency: string): string | undefined {
  if (dependency.startsWith('element-plus/es/components/'))
    return dependency.split('/')[3]
}

function sharedUiChunk(id: string, dependency: string): string | undefined {
  // Otherwise Rollup can put the preload helper into the first lazy UI / editor chunk.
  if (id.includes('vite/preload-helper') || id.includes('commonjsHelpers'))
    return 'helpers'
  if (/^(?:dayjs|lodash-es|lodash-unified)\//.test(dependency))
    return 'ui-utils'
}

function applicationChunk(id: string, dependency: string): string | undefined {
  if (dependency.startsWith('vue/') || /^@vue\/(?:runtime-|reactivity|shared)/.test(dependency))
    return 'vue'
  return sharedUiChunk(id, dependency) ?? antChunk(dependency)
}

export function getFormChunkName(id: string): string | undefined {
  const dependency = dependencyPath(id)
  const control = elementControl(dependency)
  if (control && elementFields.has(control))
    return 'element-fields'
  if (dependency.startsWith('zod/'))
    return 'schema'
  return applicationChunk(id, dependency)
}

// A packed consumer imports multiple adapters at once. Keep their shared core
// separate without pulling unused Element Plus controls into small entry points.
export function getConsumerChunkName(id: string): string | undefined {
  const dependency = dependencyPath(id)
  if (/^@moluoxixi\/config-form(?:-(?:core|model|headless|source))?\//.test(dependency))
    return 'form-core'
  if (dependency.startsWith('@tanstack/'))
    return 'vendor-query'
  if (dependency.startsWith('zod/'))
    return 'schema'
  if (/^(?:sortablejs|@vueuse|@floating-ui|@sxzz|@ctrl|async-validator|@popperjs|@element-plus|@lucide)\//.test(dependency))
    return 'ui-utils'
  return applicationChunk(id, dependency)
}

export function getChatChunkName(id: string): string | undefined {
  if (dependencyPath(id).startsWith('stream-markdown-parser/'))
    return 'markdown-parser'
}

// Keep widgets above the editor core and model. Combining those layers in either
// direction creates initialization cycles. Language contributions stay lazy.
function monacoChunk(file: string): string | undefined {
  if (file.startsWith('base/browser/'))
    return 'monaco-dom'
  if (file.startsWith('platform/'))
    return 'monaco-platform'
  if (file.startsWith('editor/common/')) {
    return /^editor\/common\/(?:view|cursor|commands|diff|modelLine|services\/(?!treeSitter))/.test(file)
      ? 'monaco-view'
      : 'monaco-model'
  }
  if (file.startsWith('editor/browser/') && !/^editor\/browser\/widget\/(?:codeEditor|diffEditor|multiDiffEditor)/.test(file))
    return 'monaco-editor'
  if (file.startsWith('editor/'))
    return 'monaco-widget'
  if (!file.startsWith('basic-languages/'))
    return 'monaco-base'
}

export function getWorkbenchChunkName(id: string): string | undefined {
  const dependency = dependencyPath(id)
  const monaco = 'monaco-editor/esm/vs/'
  if (dependency.startsWith(monaco))
    return monacoChunk(dependency.slice(monaco.length))
  if (dependency.startsWith('vue-router/'))
    return 'vue-router'
  return getChatChunkName(id) ?? applicationChunk(id, dependency)
}

function themeElementChunk(dependency: string): string | undefined {
  // VitePress itself depends on VueUse. Element's installer imports both UI layers,
  // so let VitePress keep it in the theme instead of creating a reverse edge.
  if (dependency.startsWith('@vueuse/'))
    return 'framework'
  if (/^element-plus\/es\/(?:index|component|defaults)\.mjs/.test(dependency))
    return
  const control = elementControl(dependency)
  if (control && (elementFields.has(control) || ['calendar', 'pagination', 'table-v2'].includes(control)))
    return 'element-fields'
  if (dependency.startsWith('element-plus/') || dependency.startsWith('@element-plus/'))
    return 'vendor-element'
  if (/^(?:@sxzz|async-validator|normalize-wheel-es|memoize-one|@ctrl|@floating-ui|@popperjs)\//.test(dependency))
    return 'ui-utils'
}

export function getStableChunkName(
  id: string,
  options: StableChunkOptions = {},
): string | undefined {
  const enabled = { ...defaultOptions, ...options }
  const path = id.replaceAll('\\', '/')

  // A URL wrapper is just an asset reference. Let Rollup drop it in sites
  // without a live playground instead of forcing an empty runtime chunk.
  if (path.endsWith('?url'))
    return undefined

  if (
    enabled.sfcRuntime
    && (includesPackage(path, 'vue3-sfc-loader') || includesPackage(path, '@vue/compiler-sfc'))
  ) {
    return 'vendor-sfc-runtime'
  }

  if (
    enabled.richText
    && (
      includesPackage(path, '@tiptap/core')
      || path.includes('/node_modules/@tiptap/')
      || path.includes('/node_modules/prosemirror-')
      || includesPackage(path, 'linkifyjs')
      || includesPackage(path, 'rope-sequence')
    )
  ) {
    return 'vendor-rich-text'
  }

  const dependency = dependencyPath(id)
  if (enabled.antd) {
    const chunk = antChunk(dependency)
    if (chunk)
      return chunk
  }
  if (enabled.element) {
    const chunk = sharedUiChunk(id, dependency) ?? themeElementChunk(dependency)
    if (chunk)
      return chunk
  }

  if (
    enabled.configForm
    && (
      path.includes('/packages/ConfigForm/')
      || path.includes('/node_modules/@moluoxixi/config-form')
      || includesPackage(path, 'zod')
    )
  ) {
    return 'vendor-config-form'
  }

  if (enabled.query && path.includes('/node_modules/@tanstack/'))
    return 'vendor-query'

  return undefined
}

/**
 * Add stable dependency-domain chunks without replacing VitePress' own chunking rules.
 * SSR builds are intentionally left untouched because these browser cache boundaries do
 * not help server bundles and may change their initialization order.
 */
export function createStableChunksPlugin(options: StableChunkOptions = {}) {
  return {
    name: 'moluoxixi:stable-chunks',
    enforce: 'post' as const,
    configResolved(config: ResolvedViteConfigLike): void {
      if (config.build.ssr)
        return

      const configuredOutput = config.build.rollupOptions.output
      const outputs = Array.isArray(configuredOutput) ? configuredOutput : [configuredOutput ?? {}]

      if (!configuredOutput)
        config.build.rollupOptions.output = outputs[0]

      for (const output of outputs) {
        const fallback = output.manualChunks

        // Rollup's object form has dependency-grouping semantics that cannot be
        // composed faithfully with a function. Preserve it instead of silently
        // discarding the application's explicit chunk map.
        if (fallback && typeof fallback !== 'function')
          continue

        output.manualChunks = (id, api) => {
          const stableChunk = getStableChunkName(id, options)
          if (stableChunk)
            return stableChunk
          return fallback?.(id, api)
        }
      }
    },
  }
}
