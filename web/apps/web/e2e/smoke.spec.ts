import { expect, test } from '@playwright/test';

import { noSidewaysScroll, stubApi } from './owner-stub.ts';

/** The finished website (plan for the VPS, step 2): what somebody meets who only knows the address. */

const SIGNED_OUT = { 'GET /api/session': { status: 401, body: { error: 'unauthenticated' } } };

for (const address of ['/', '/no-such-page']) {
  test(`${address} opens the sign-in for somebody who is not signed in`, async ({ page }) => {
    await stubApi(page, SIGNED_OUT);
    await page.goto(address);

    await expect(page).toHaveURL(/\/sign-in$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in to DROMEX');
    expect(await noSidewaysScroll(page)).toBe(true);
  });

  test(`${address} opens the account for somebody who is signed in`, async ({ page }) => {
    await stubApi(page, {});
    await page.goto(address);

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your account');
    await expect(page.getByText('owner@example.test')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Manage people' })).toBeVisible();
  });
}

const PAGES = ['/', '/sign-in', '/account', '/lost-authenticator', '/recover-authenticator', '/owner/accounts', '/owner/activity', '/owner/devices', '/owner/recovery'];

for (const path of PAGES) {
  test(`${path} is named DROMEX and does not call itself a preview`, async ({ page }) => {
    await stubApi(page, { 'GET /api/owner/people': { body: { people: [] } }, 'GET /api/owner/devices': { body: { devices: [] } } });
    await page.goto(path);

    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page).toHaveTitle('DROMEX');
    await expect(page.locator('body')).not.toContainText(/preview|development/i);
  });
}

test('somebody who is not signed in is shown no business information', async ({ page }) => {
  await stubApi(page, SIGNED_OUT);
  await page.goto('/');
  await expect(page).toHaveURL(/\/sign-in$/);
  const body = (await page.textContent('#root')) ?? '';

  // DEC-409: an unauthenticated visitor receives no business information.
  for (const term of ['customer', 'supplier', 'invoice', 'payment', 'load']) {
    expect(body.toLowerCase()).not.toContain(term);
  }
});
