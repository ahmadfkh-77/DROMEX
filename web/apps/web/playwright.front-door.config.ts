import { defineConfig, devices } from '@playwright/test';

/**
 * The same page tests as playwright.config.ts, but on the pages that the real
 * front door of the server hands out, with all its protections (gate B16). Used
 * only by vps/rehearse.sh at GitHub, which starts that front door.
 */
const address = process.env['DROMEX_FRONT_DOOR_ADDRESS'];
if (process.env['GITHUB_ACTIONS'] !== 'true' || address === undefined || !address.endsWith('.example.test')) {
  throw new Error('These tests run only at GitHub, against the front door of the rehearsal.');
}

const use = {
  ...devices['Desktop Chrome'],
  channel: 'chrome',
  viewport: { width: 1280, height: 800 },
  baseURL: `https://${address}`,
  // The rehearsal makes its own certificates and has no name on the internet.
  ignoreHTTPSErrors: true,
  // The second: here the front door is on the same computer, which the browser would refuse to a foreign page by itself.
  launchOptions: { args: [`--host-resolver-rules=MAP ${address} 127.0.0.1`, '--disable-features=LocalNetworkAccessChecks'] },
  trace: 'off' as const,
};

export default defineConfig({
  forbidOnly: true,
  fullyParallel: true,
  retries: 0,
  reporter: [['line']],
  projects: [
    { name: 'pages', testDir: './e2e', use },
    { name: 'protections', testDir: './e2e-front-door', use },
  ],
});
