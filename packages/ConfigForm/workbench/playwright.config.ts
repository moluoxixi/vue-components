import process from 'node:process'
import { defineConfig, devices } from '@playwright/test'

const serverPort = Number(process.env.CONFIG_FORM_WORKBENCH_E2E_PORT ?? 4331)
const serverUrl = `http://127.0.0.1:${serverPort}`

export default defineConfig({
  // Playwright 1.60 diff capture shallows full CI checkouts: microsoft/playwright#42203.
  // https://github.com/microsoft/playwright/issues/42203
  captureGitInfo: { diff: false },
  testDir: './e2e',
  testMatch: /(?:accessibility|assets|interaction|json-import|management-layout|template-management|studio|studio-upgrade)\.spec\.ts/,
  timeout: process.env.CI ? 90_000 : 30_000,
  outputDir: 'dist/test-results/config-form-workbench',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'dist/playwright-report/config-form-workbench' }]],
  use: {
    actionTimeout: process.env.CI ? 30_000 : 10_000,
    baseURL: serverUrl,
    screenshot: 'only-on-failure',
    trace: 'on-first-retry',
  },
  webServer: {
    command: `pnpm dev --host 127.0.0.1 --port ${serverPort} --strictPort`,
    url: serverUrl,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  projects: [
    {
      name: 'phone-chromium',
      testMatch: /mobile-layout\.spec\.ts/,
      use: { ...devices['Pixel 7'], viewport: { width: 1024, height: 800 } },
    },
    {
      name: 'phone-webkit',
      testMatch: /mobile-layout\.spec\.ts/,
      use: { ...devices['iPhone 13'], viewport: { width: 1024, height: 800 } },
    },
    {
      name: 'desktop-chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 1000 },
      },
    },
  ],
})
