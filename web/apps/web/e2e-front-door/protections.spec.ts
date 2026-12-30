import { expect, test, type Page } from '@playwright/test';

import { device, stubApi } from '../e2e/owner-stub.ts';

/** What the browser itself says about the pages behind the real front door. */

async function complaints(page: Page): Promise<string[]> {
  const found: string[] = [];
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => console.error(`refused: ${event.violatedDirective} ${event.blockedURI}`));
  });
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('status of 40')) found.push(message.text());
  });
  page.on('pageerror', (error) => found.push(String(error)));
  return found;
}

for (const path of ['/', '/sign-in', '/account', '/lost-authenticator', '/recover-authenticator', '/owner/accounts', '/owner/activity', '/owner/devices', '/owner/recovery']) {
  test(`${path} needs nothing that the front door forbids`, async ({ page }) => {
    const found = await complaints(page);
    await stubApi(page, { 'GET /api/owner/people': { body: { people: [] } }, 'GET /api/owner/devices': { body: { devices: [device()] } } });
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(found).toEqual([]);
  });
}

test('a page with something foreign in it is refused, and this test would see it', async ({ page }) => {
  const found = await complaints(page);
  await stubApi(page, {});
  await page.goto('/sign-in');
  const ran = await page.evaluate(async () => {
    const script = document.createElement('script');
    script.textContent = 'window.foreign = true;';
    document.head.append(script);
    await fetch('https://example.invalid/').catch(() => undefined);
    return 'foreign' in window;
  });
  expect(ran).toBe(false);
  await expect.poll(() => found.some((text) => text.startsWith('refused: script-src')) && found.some((text) => text.startsWith('refused: connect-src'))).toBe(true);
});

test('nobody can put the page into theirs', async ({ page, baseURL }) => {
  await page.route('https://foreign.example.test/', (route) => route.fulfill({ contentType: 'text/html', body: `<iframe src="${baseURL}/sign-in"></iframe>` }));
  const refused = page.waitForEvent('requestfailed', (request) => request.url() === `${baseURL}/sign-in`);
  await page.goto('https://foreign.example.test/');
  // Refused because of what the front door says about it, and not for another reason.
  expect((await refused).failure()?.errorText).toBe('net::ERR_BLOCKED_BY_RESPONSE');
  // A page that is allowed keeps its address in the frame. This one is not there.
  expect(page.frames()).toHaveLength(2);
  expect(page.frames().filter((frame) => frame.url().startsWith(`${baseURL}`))).toEqual([]);
});
