import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  timeout: 75_000,
  fullyParallel: false,
  use: {
    browserName: 'chromium',
    viewport: { width: 1360, height: 920 },
    locale: 'zh-CN',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  reporter: 'list',
  outputDir: 'dist/test-results',
})
