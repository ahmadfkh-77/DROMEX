import { expect, test, type Page } from '@playwright/test';

import { OWNER, confirm, device, ended, noSidewaysScroll, nothingKept, posts, stubApi, type Responders } from './owner-stub.ts';

/**
 * The Owner's Devices screen (DEC-717, section 28.4): every phone and laptop
 * signed in to DROMEX, whose it is, and removing one. The API is a synthetic
 * stub; the server's own rules are proven by the API tests.
 */

const ARABIC_NAME = 'أحمد خليل';
const OWNERS = { person: { id: OWNER.user.id, name: 'Synthetic Owner', isOwner: true } };
const DEVICES = [
  device(),
  device({ id: '8', name: 'Office laptop', platform: 'windows', ...OWNERS }),
  ended('copied', undefined, { id: '4', name: 'Sara tablet', person: { id: 'p_arabic', name: ARABIC_NAME, isOwner: false } }),
  ended('password_changed', undefined, { id: '3', name: 'A very long device name that somebody typed without any thought at all ok', status: 'invalidated' }),
  ended('removed', undefined, { id: '2', name: 'Old phone', ...OWNERS }),
];

const stub = (page: Page, extra: Responders = {}) => stubApi(page, { 'GET /api/owner/devices': { body: { devices: DEVICES } }, ...extra });

test('lists every device with its person, and the ones that stopped with the reason', async ({ page }) => {
  await stub(page);
  await page.goto('/owner/devices');
  await expect(page.getByRole('heading', { level: 1, name: 'Phones and laptops' })).toBeFocused();

  const on = page.getByRole('list', { name: 'Signed in', exact: true });
  await expect(on.getByRole('listitem')).toHaveCount(2);
  await expect(on.getByRole('listitem').first()).toContainText('Synthetic Clerk · Android · added 23 Dec 2026');
  await expect(on.getByRole('listitem').first()).toContainText(/Last connected: 24 Dec 2026, \d\d:40/);
  await expect(on.getByRole('listitem').last()).toContainText('You (Owner) · Windows');

  const off = page.getByRole('list', { name: 'No longer signed in' });
  await expect(off.getByRole('listitem')).toHaveCount(3);
  await expect(off.getByRole('listitem').first()).toContainText('Stopped for safety');
  await expect(off.getByRole('listitem').first()).toContainText('An old copy of its sign-in was used');
  await expect(off.getByRole('listitem').first()).toContainText(ARABIC_NAME);
  await expect(off.getByRole('listitem').nth(1)).toContainText('New password on 24 Dec 2026');
  await expect(off.getByRole('button')).toHaveCount(0);
  expect(await noSidewaysScroll(page)).toBe(true);
});

test('lists a phone once: its earlier sign-ins are folded, and one that was copied is named on the closed line', async ({ page }) => {
  const again = (id: string, reason: string, at: string, createdAt: string) => ended(reason, at, { id, createdAt });
  await stub(page, {
    'GET /api/owner/devices': {
      body: {
        devices: [
          device(),
          again('6', 'signed_out_everywhere', '2026-12-23T07:00:00.000Z', '2026-12-22T09:00:00.000Z'),
          again('5', 'copied', '2026-12-22T07:00:00.000Z', '2026-12-21T09:00:00.000Z'),
          ended('permissions_changed', '2026-12-20T09:00:00.000Z', { id: '4', name: 'Office laptop', platform: 'windows' }),
          ended('password_changed', '2026-12-19T09:00:00.000Z', { id: '3', name: 'Office laptop', platform: 'windows', createdAt: '2026-12-18T09:00:00.000Z' }),
        ],
      },
    },
  });
  await page.goto('/owner/devices');
  const on = page.getByRole('list', { name: 'Signed in', exact: true });
  const phone = on.getByRole('listitem').filter({ hasText: 'Samsung A34' });
  await expect(phone).toHaveCount(1);
  await expect(phone.getByText('An old copy of its sign-in was used')).toBeHidden();
  await phone.getByText('Earlier sign-ins (2) · 1 stopped for safety').click();
  await expect(phone.getByText('Added 22 Dec 2026 · Signed out everywhere on 23 Dec 2026')).toBeVisible();
  await expect(phone.getByText('Added 21 Dec 2026 · Stopped on 22 Dec 2026. An old copy of its sign-in was used, so someone may have copied it.')).toBeVisible();
  // Only the sign-in that still works can be removed.
  await expect(page.getByRole('button', { name: /^Remove / })).toHaveCount(1);

  const laptop = page.getByRole('list', { name: 'No longer signed in' }).getByRole('listitem').filter({ hasText: 'Office laptop' });
  await expect(laptop).toHaveCount(1);
  await expect(laptop).toContainText('Permissions taken away on 20 Dec 2026');
  await expect(laptop.getByText('Earlier sign-ins (1)', { exact: true })).toBeVisible();
  await expect(page.getByText('The same device is known by its name and its person.')).toBeVisible();
  expect(await noSidewaysScroll(page)).toBe(true);
});

test('removes a device only after the password and a code, and says it does not erase it', async ({ page }) => {
  let removed = false;
  const calls = await stub(page, {
    'GET /api/owner/devices': () => ({ body: { devices: removed ? [ended('removed')] : [device()] } }),
    'POST /api/owner/devices/7/revoke': () => ((removed = true), { body: { device: ended('removed') } }),
  });
  await page.goto('/owner/devices');
  await page.getByRole('button', { name: 'Remove Samsung A34' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Remove Samsung A34?' })).toBeFocused();
  await expect(page.getByText('It does not erase the device.')).toBeVisible();
  expect(posts(calls)).toEqual([]);

  await confirm(page, 'Remove device');
  await expect(page.getByRole('status').filter({ hasText: 'Samsung A34 was removed.' })).toBeVisible();
  await expect(page.getByText('No device is signed in.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'No longer signed in' })).toContainText('Removed by you on 24 Dec 2026');
  expect(posts(calls)).toEqual([
    { method: 'POST', path: '/api/owner/confirmation', body: { password: 'a-synthetic-owner-password', code: '123456' } },
    { method: 'POST', path: '/api/owner/devices/7/revoke', body: {} },
  ]);
  await nothingKept(page, 'a-synthetic-owner-password');
});

test('changes nothing when the password or the code is wrong, or when Cancel is pressed', async ({ page }) => {
  const calls = await stub(page, { 'POST /api/owner/confirmation': { status: 403, body: { error: 'confirmation_failed' } } });
  await page.goto('/owner/devices');
  await page.getByRole('button', { name: 'Remove Samsung A34' }).click();
  await confirm(page, 'Remove device');
  await expect(page.getByRole('alert')).toContainText('The password or the code is wrong. Nothing was changed.');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Phones and laptops' })).toBeFocused();
  expect(posts(calls).map((call) => call.path)).toEqual(['/api/owner/confirmation']);
});

test('says when the device had already stopped', async ({ page }) => {
  await stub(page, { 'POST /api/owner/devices/7/revoke': { status: 409, body: { error: 'not_active' } } });
  await page.goto('/owner/devices');
  await page.getByRole('button', { name: 'Remove Samsung A34' }).click();
  await confirm(page, 'Remove device');
  await expect(page.getByRole('alert')).toContainText('This device had already stopped. Nothing was changed.');
});

test('teaches the empty state, and recovers from a failed load', async ({ page }) => {
  let failing = true;
  await stub(page, { 'GET /api/owner/devices': () => (failing ? { status: 500, body: { error: 'internal_error' } } : { body: { devices: [] } }) });
  await page.goto('/owner/devices');
  await expect(page.getByRole('alert')).toContainText('could not be loaded');
  failing = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'No devices yet' })).toBeVisible();
  await expect(page.getByText('Open DROMEX on your phone or laptop, then More, Account, and sign in.')).toBeVisible();
});

test('shows nothing to a signed-out visitor or somebody who is not the Owner', async ({ page }) => {
  const out = await stub(page, { 'GET /api/session': { status: 401, body: { error: 'unauthorized' } } });
  await page.goto('/owner/devices');
  await expect(page.getByRole('heading', { name: 'Sign in required' })).toBeVisible();
  expect(out.some((call) => call.path.startsWith('/api/owner/'))).toBe(false);

  await page.unroute('**/api/**');
  const other = await stub(page, { 'GET /api/session': { body: { ...OWNER, isOwner: false } } });
  await page.goto('/owner/devices');
  await expect(page.getByRole('heading', { name: 'Owner only' })).toBeVisible();
  expect(other.some((call) => call.path.startsWith('/api/owner/'))).toBe(false);
});

test('the Owner’s pages lead to one another, and each says where you are', async ({ page }) => {
  await stub(page, { 'GET /api/owner/people': { body: { people: [], staffSignIn: true } } });
  await page.goto('/owner/devices');
  const menu = page.getByRole('navigation', { name: 'Owner' });
  await expect(menu.getByRole('link', { name: 'Devices' })).toHaveAttribute('aria-current', 'page');
  await expect(menu.getByRole('link', { name: 'Recovery status' })).toHaveAttribute('href', '/owner/recovery');
  await menu.getByRole('link', { name: 'Accounts' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'People' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Owner' }).getByRole('link', { name: 'Accounts' })).toHaveAttribute('aria-current', 'page');
});
