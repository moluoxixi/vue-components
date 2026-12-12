import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import { getChatChunkName } from '../../scripts/vite-chunks'

export default defineConfig({
  plugins: [vue()],
  build: {
    outDir: 'dist/web',
    rollupOptions: { output: { manualChunks: getChatChunkName } },
  },
})
