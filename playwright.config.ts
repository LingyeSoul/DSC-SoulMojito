import { defineConfig, devices } from '@playwright/test'

const chromiumExecutable = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
const chromiumLaunchOptions =
  chromiumExecutable === undefined ? {} : { launchOptions: { executablePath: chromiumExecutable } }

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: 'http://127.0.0.1:8090',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], ...chromiumLaunchOptions } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: [
    {
      command: 'pnpm --filter @dsc/web dev',
      url: 'http://127.0.0.1:8090/spike.html',
      timeout: 180_000,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'node tests/openai-compatible-server.ts',
      url: 'http://127.0.0.1:8791/health',
      reuseExistingServer: !process.env.CI,
    },
  ],
})