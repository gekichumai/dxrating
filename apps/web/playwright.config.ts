import { defineConfig, devices } from '@playwright/test'

// Runs against a production build served by `vp preview` (build first: `pnpm build`), or against a deployed site
// with E2E_BASE_URL=https://dxrating.net. Browsing only: no test signs in or writes data.
const PREVIEW_PORT = Number(process.env.E2E_PREVIEW_PORT) || 4318
const baseURL = process.env.E2E_BASE_URL ?? `http://localhost:${PREVIEW_PORT}`

export default defineConfig({
  testDir: './e2e',
  // *.test.mts files in e2e/ are node:test checks that need no browser (`pnpm test:completeness`)
  testMatch: '**/*.spec.ts',
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    // Local runs can point at an installed Chromium instead of downloading Playwright's
    launchOptions: { executablePath: process.env.E2E_CHROMIUM_PATH || undefined },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: `pnpm exec vp preview --port ${PREVIEW_PORT} --strictPort`,
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      },
})