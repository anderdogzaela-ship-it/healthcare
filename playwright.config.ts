import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 3100);
const baseURL = `http://localhost:${PORT}`;

/**
 * Two suites:
 *   tests/e2e/public.spec.ts  — runs anywhere, needs no database
 *   tests/e2e/account.spec.ts — uses a dedicated Postgres database, skips itself
 *                                when the environment is not configured
 */
export default defineConfig({
  testDir: './tests/e2e',
  // One worker: parallel workers crash the headless shell on this Windows
  // setup, and the suite is short enough that serial costs little.
  workers: 1,
  timeout: 90000,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL,
    trace: 'on-first-retry',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npm run ${process.env.E2E_PRODUCTION ? "start" : "dev"} -- --port ${PORT}`,
    url: baseURL,
    reuseExistingServer: !process.env.CI && !process.env.E2E_DATABASE,
    timeout: 180_000,
    env: {
      NEXT_PUBLIC_SITE_URL: baseURL,
    },
  },
});
