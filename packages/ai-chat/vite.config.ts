import { resolve } from 'node:path'
import Vue from '@vitejs/plugin-vue'
import dts from 'unplugin-dts/vite'
import { defineConfig } from 'vitest/config'
import { failOnDtsDiagnostics } from '../../scripts/fail-on-dts-diagnostics.mjs'

export default defineConfig({
  plugins: [
    Vue(),
    dts({ processor: 'vue', tsconfigPath: resolve(import.meta.dirname, 'tsconfig.json'), afterDiagnostic: failOnDtsDiagnostics }),
  ],
  build: {
    lib: {
      entry: { index: './index.ts', protocol: './src/protocol/index.ts', server: './src/server/index.ts' },
      formats: ['es'],
      cssFileName: 'style',
    },
    rollupOptions: { external: id => !id.startsWith('.') && !id.startsWith('/') && !id.startsWith('\0') },
  },
})
