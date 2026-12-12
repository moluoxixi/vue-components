import type { Plugin } from 'vite'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import Vue from '@vitejs/plugin-vue'
import dts from 'unplugin-dts/vite'
import { configDefaults, defineConfig } from 'vitest/config'
import { isolateThemeCss } from './build/style-boundary'

const __dirname = dirname(fileURLToPath(import.meta.url))
const themeStylesMarker = '__MOLUOXIXI_THEME_STYLES__'

function injectBuiltThemeStyles(): Plugin {
  return {
    name: 'moluoxixi-inject-built-theme-styles',
    enforce: 'post',
    generateBundle(_, bundle) {
      const cssAsset = Object.values(bundle).find((output): output is Extract<(typeof bundle)[string], { type: 'asset' }> => (
        output.type === 'asset' && output.fileName.endsWith('vitepress-theme-element-plus.css')
      ))
      if (!cssAsset)
        this.error('Theme CSS asset was not emitted')

      cssAsset.source = isolateThemeCss(String(cssAsset.source))

      let replacements = 0
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk')
          continue
        const cssPath = relative(dirname(output.fileName), cssAsset.fileName).replaceAll('\\', '/')
        const cssImport = cssPath.startsWith('.') ? cssPath : `./${cssPath}`
        output.code = output.code.replace(
          new RegExp(`Promise\\.resolve\\((["'])${themeStylesMarker}\\1\\)`, 'g'),
          () => {
            replacements += 1
            return `import(${JSON.stringify(cssImport)})`
          },
        )
      }
      if (replacements !== 1) {
        this.error(`Expected one theme CSS marker, replaced ${replacements}`)
      }
    },
  }
}

export default defineConfig({
  plugins: [
    Vue(),
    tailwindcss(),
    injectBuiltThemeStyles(),
    dts({
      exclude: ['**/*.test.ts', '**/fixtures/**'],
      compilerOptions: { composite: false, incremental: false, tsBuildInfoFile: undefined },
      processor: 'vue',
      tsconfigPath: resolve(__dirname, 'tsconfig.app.json'),
    }),
  ],
  resolve: {
    alias: [{ find: '~', replacement: resolve(__dirname, 'src/upstream/vitepress') }],
    conditions: ['source'],
  },
  test: {
    environment: 'happy-dom',
    exclude: [...configDefaults.exclude, 'e2e/**'],
    alias: {
      'virtual:moluoxixi-element-plus-docs-consumer-styles': resolve(__dirname, 'test/empty-styles.ts'),
    },
  },
  build: {
    lib: {
      entry: {
        'element-plus-docs': resolve(__dirname, 'src/node/lifecycle/adapters/cli.ts'),
        'index': resolve(__dirname, 'index.ts'),
        'markdown': resolve(__dirname, 'markdown.ts'),
        'node': resolve(__dirname, 'node.ts'),
        'repository': resolve(__dirname, 'repository.ts'),
        'repository-node': resolve(__dirname, 'repository-node.ts'),
        'repl': resolve(__dirname, 'src/repl-entry.ts'),
      },
      name: 'MoluoxixiElementPlusDocs',
      fileName: (_, entryName) => `${entryName}.js`,
      cssFileName: 'vitepress-theme-element-plus',
      formats: ['es'],
    },
    rollupOptions: {
      external: [
        'vue',
        'vitepress',
        /^vitepress\//,
        'element-plus',
        /^element-plus\//,
        '@vueuse/core',
        '@vue/repl',
        /^@vue\/repl\//,
        '@vue/compiler-sfc',
        '@moluoxixi/ai-doc-assistant/documentation',
        // Resolve at the site build, where the final base URL is known.
        'vue3-sfc-loader/dist/vue3-sfc-loader.esm.js?url',
        'nprogress',
        'markdown-it-container',
        'eslint',
        'eslint-plugin-format',
        'gray-matter',
        'typescript',
        'jiti',
        'virtual:moluoxixi-element-plus-docs-consumer-styles',
        /^node:/,
      ],
      output: {
        chunkFileNames: chunk => (
          chunk.moduleIds.some(id => id.replaceAll('\\', '/').includes('/src/node/'))
            ? 'node-[name]-[hash].js'
            : '[name]-[hash].js'
        ),
        inlineDynamicImports: false,
      },
    },
  },
})
