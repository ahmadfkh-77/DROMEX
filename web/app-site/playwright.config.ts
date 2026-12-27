import { defineConfig, devices } from '@playwright/test';

/**
 * The website for the daily work in a real browser. Without anything else it
 * tries the built website with the practice server. With DROMEX_SITE_ADDRESS
 * it tries a whole DROMEX behind its own front door (web/vps/rehearse.sh),
 * where a code of the authenticator app may take a while.
 */
const REAL = process.env['DROMEX_SITE_ADDRESS'];
const CHANNEL = process.env['DROMEX_PLAYWRIGHT_CHANNEL'];
const channel = CHANNEL ? { channel: CHANNEL } : {};
const PRACTICE = 'http://127.0.0.1:5184';

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  // What one test saves, the next one finds: one after the other.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: REAL === undefined ? 60_000 : 180_000,
  expect: { timeout: 10_000 },
  forbidOnly: process.env['CI'] !== undefined,
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    ...channel,
    viewport: { width: 1280, height: 800 },
    timezoneId: 'Asia/Beirut',
    actionTimeout: 10_000,
    baseURL: REAL === undefined ? PRACTICE : `https://${REAL}`,
    // The rehearsal makes its certificates itself, on this machine.
    ignoreHTTPSErrors: REAL !== undefined,
    trace: 'off',
    video: 'off',
    screenshot: 'off',
  },
  ...(REAL === undefined
    ? { webServer: { command: `node tests/practice-server.ts --port ${new URL(PRACTICE).port}`, url: PRACTICE, reuseExistingServer: false, timeout: 30_000 } }
    : {}),
});
