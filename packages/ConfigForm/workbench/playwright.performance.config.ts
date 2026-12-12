import { defineConfig } from '@playwright/test'
import workbench from './playwright.config'

const desktop = workbench.projects?.find(project => project.name === 'desktop-chromium')
const baseURL = workbench.use?.baseURL
if (!desktop || !baseURL)
  throw new Error('Missing the Workbench desktop project or baseURL.')

// Separate from functional E2E: never sample a dev server, retries or parallel workers.
export default defineConfig({
  ...workbench,
  testMatch: /workbench-performance\.spec\.ts$/,
  projects: [desktop],
  workers: 1,
  retries: 0,
  timeout: 30 * 60_000,
  expect: { timeout: 30_000 },
  use: { ...workbench.use, locale: 'en-US', trace: 'off', actionTimeout: 30_000 },
  outputDir: 'dist/test-results/config-form-performance',
  reporter: [['list']],
  webServer: {
    command: `pnpm exec vite preview --host 127.0.0.1 --port ${new URL(baseURL).port} --strictPort`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 60_000,
  },
})
