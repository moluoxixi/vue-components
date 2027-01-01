import process from 'node:process'
import { defineConfig } from '@playwright/test'

const port = Number(process.env.REKA_UI_TEST_PORT ?? 47342)
const baseURL = `http://127.0.0.1:${port}`

export default defineConfig({
  captureGitInfo: { diff: false },
  forbidOnly: !!process.env.CI,
  testDir: './e2e',
  workers: 1,
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
  outputDir: './.playwright/test-results',
  use: { baseURL, trace: 'retain-on-failure', actionTimeout: 5000 },
  webServer: {
    command: `pnpm exec vite --mode e2e --host 127.0.0.1 --port ${port} --strictPort`,
    url: `${baseURL}/e2e/`,
  },
})
