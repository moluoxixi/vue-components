import { dirname, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import Vue from '@vitejs/plugin-vue'
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers'
import Components from 'unplugin-vue-components/vite'
import { defineConfig } from 'vite'
import { getWorkbenchChunkName } from '../../../scripts/vite-chunks'
import { configFormSourceAliases } from './scripts/workspace-source-aliases'

const currentDirectory = dirname(fileURLToPath(import.meta.url))
const elementPlusTheme = resolve(currentDirectory, 'src/styles/element-plus/theme.scss').replaceAll('\\', '/')

export default defineConfig(({ command }) => ({
  base: process.env.CONFIG_FORM_WORKBENCH_BASE ?? '/',
  build: {
    rollupOptions: {
      output: { manualChunks: getWorkbenchChunkName },
      input: {
        'index': resolve(currentDirectory, 'index.html'),
        'runtime-host': resolve(currentDirectory, 'runtime-host.html'),
      },
    },
  },
  plugins: [
    tailwindcss(),
    Vue(),
    Components({
      dirs: [],
      dts: command === 'serve' ? resolve(currentDirectory, 'src/components.d.ts') : false,
      resolvers: [ElementPlusResolver({ importStyle: 'sass' })],
    }),
  ],
  css: {
    preprocessorOptions: {
      scss: {
        additionalData: `@use "${elementPlusTheme}" as *;`,
      },
    },
  },
  resolve: {
    alias: [
      ...configFormSourceAliases,
      { find: '@', replacement: resolve(currentDirectory, 'src') },
    ],
  },
}))
