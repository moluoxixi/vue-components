import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import { documentationDescriptions } from './scripts/documentation-descriptions'

export default defineConfig({
  plugins: [documentationDescriptions(), vue()],
  build: { outDir: 'dist/web' },
})
