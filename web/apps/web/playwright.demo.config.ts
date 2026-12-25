import { defineConfig, devices } from '@playwright/test';

/**
 * DEMONSTRATION run (not a test suite): the real API, a disposable PostgreSQL
 * database seeded with synthetic accounts, and the built web app, in the
 * runner's installed Google Chrome. CI only, and only against the disposable
 * database the demo workflow created. It records what happened; it does not
 * prove anything (proof is the normal web test run).
 */
if (process.env['DROMEX_E2E'] !== 'disposable-ci-database') {
  throw new Error('The demo runs only in CI against a disposable database (DROMEX_E2E).');
}

const WEB_ORIGIN = 'http://127.0.0.1:5174';
const API_ORIGIN = 'http://127.0.0.1:3000';

const CHANNEL = process.env['DROMEX_PLAYWRIGHT_CHANNEL'];
const channel = CHANNEL === undefined || CHANNEL === '' ? {} : { channel: CHANNEL };

export default defineConfig({
  testDir: './e2e-demo',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  // The demo waits out two rate-limit windows of 60 seconds and several code steps.
  timeout: 900_000,
  reporter: [['line']],
  use: {
    ...devices['Desktop Chrome'],
    ...channel,
    viewport: { width: 1280, height: 800 },
    baseURL: WEB_ORIGIN,
    trace: 'off',
    video: 'off',
    screenshot: 'off',
  },
  webServer: [
    {
      command: 'node src/server.ts',
      cwd: '../api',
      url: `${API_ORIGIN}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      // Staff sign-in is off on a real server. It is on here so that a made-up person can sign in on a made-up phone.
      env: { ...(process.env as Record<string, string>), API_HOST: '127.0.0.1', API_PORT: '3000', DROMEX_STAFF_DEVICE_SIGN_IN: 'true' },
    },
    {
      command: 'npx vite build && npx vite preview --host 127.0.0.1 --port 5174 --strictPort',
      url: WEB_ORIGIN,
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});
