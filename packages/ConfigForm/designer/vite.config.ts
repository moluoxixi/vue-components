import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import Vue from '@vitejs/plugin-vue'
import dts from 'unplugin-dts/vite'
import { defineConfig } from 'vitest/config'
import { failOnDtsDiagnostics } from '../../../scripts/fail-on-dts-diagnostics.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  plugins: [
    Vue(),
    dts({
      afterDiagnostic: failOnDtsDiagnostics,
      exclude: ['**/*.test.ts', '**/*.spec.ts'],
      compilerOptions: {
        composite: false,
        incremental: false,
        tsBuildInfoFile: undefined,
      },
      processor: 'vue',
      tsconfigPath: resolve(__dirname, 'tsconfig.app.json'),
    }),
  ],
  resolve: {
    alias: {
      '@designer': resolve(__dirname, 'src'),
    },
    conditions: ['source'],
  },
  css: {
    preprocessorOptions: {
      scss: { api: 'modern' },
    },
  },
  test: {
    environment: 'happy-dom',
    maxWorkers: 2,
  },
  build: {
    lib: {
      entry: resolve(__dirname, 'index.ts'),
      name: 'ConfigFormDesigner',
      fileName: 'index',
      formats: ['es'],
    },
    rollupOptions: {
      external: [
        '@lucide/vue',
        '@moluoxixi/config-form-core',
        '@moluoxixi/config-form-model',
        '@moluoxixi/config-form-headless',
        '@moluoxixi/zod3-to-rule',
        'vue',
        'zod',
      ],
    },
  },
})
