import { expect, test, type Page } from '@playwright/test';

import { noSidewaysScroll, nothingKept, stubApi, type Call, type Responders } from './owner-stub.ts';

/**
 * The Owner's activity log (DEC-582, DEC-741), after the approved picture. The
 * API is a synthetic stub; what the server finds is proven by the API tests.
 * Every name and number is made up.
 */

const WHO = { name: 'Synthetic Owner', isOwner: true };
const PHONE = { kind: 'device', device: 'Owner’s phone' };
const WEBSITE = { kind: 'website', device: null };
const at = (daysAgo: number, hours: number, minutes: number) => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, hours, minutes).toISOString();
};
/** The day as the page writes it: with the year, when that is another year than today's. */
const dayOn = (daysAgo: number) => {
  const day = new Date(at(daysAgo, 12, 0));
  return day.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(day.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
};
const line = (id: string, over: Record<string, unknown> = {}) => ({
  id, kind: 'record', at: at(1, 8, 6), receivedAt: null, who: WHO, place: WEBSITE, address: null, ownDay: null, tag: 'Added', tone: 'good', title: `Load LOAD-0000${id}`, sub: ['Cedar Developments', 'Crusher Run', '9.000 t'],
  facts: [['Truck', 'DEMO-004']], changes: [], ...over,
});
const LINES = [
  line('9', { kind: 'sign_in', at: at(1, 8, 12), who: null, tag: 'Refused', tone: 'stop', title: 'Wrong password', sub: ['Somebody tried to sign in as the Owner'], address: '203.0.113.7', facts: [] }),
  line('8', { kind: 'money', tag: 'Payment', title: '$500.00 from Cedar Developments', sub: ['Airport Service Road'], facts: [['Payment date', { day: '2025-02-28' }]] }),
  line('6', { at: at(1, 8, 5), receivedAt: at(1, 11, 5), place: PHONE, ownDay: at(3, 12, 0), facts: [['Date of the load', { dayOf: at(3, 12, 0) }], ['Truck', 'DEMO-012']] }),
  line('3', { kind: 'money', at: at(2, 16, 54), tag: 'Changed', tone: 'edit', title: 'Price of load LOAD-00003', sub: ['Mountain Road Contractors'], facts: [['Reason that was typed', 'New price agreed']], changes: [['Unit price', '$18.00', '$17.20'], ['Notes', '', 'Mix A']] }),
  line('1', { at: at(2, 9, 15), title: 'Customer زبون الطريق', sub: [] }),
];
const PAGE = { lines: LINES, more: null, people: [{ id: 'owner_synthetic', ...WHO }, { id: 'p_sara', name: 'Sara', isOwner: false }], devices: [{ id: '7', name: 'Owner’s phone' }] };
const ACTIVITY = 'POST /api/owner/activity';
const open = async (page: Page, extra: Responders = {}) => {
  const calls = await stubApi(page, { [ACTIVITY]: { body: PAGE }, ...extra });
  await page.goto('/owner/activity');
  await expect(page.getByRole('heading', { level: 1, name: 'Who did what, and when' })).toBeVisible();
  return calls;
};
const asked = (calls: Call[]) => calls.filter((call) => call.path === '/api/owner/activity').map((call) => call.body as Record<string, unknown>);
const lineOf = (page: Page, name: string | RegExp) => page.locator('.log-line > button').filter({ hasText: name });

test('shows each thing under its day, with who, where and the signs', async ({ page }) => {
  const calls = await open(page);
  await expect(page.locator('.log-line')).toHaveCount(5);
  await expect(page.locator('.log h2')).toHaveText([/^Yesterday, \w+day \d+ \w+/, /^\w+day \d+ \w+/]);
  await expect(lineOf(page, 'Wrong password')).toContainText('08:12');
  await expect(lineOf(page, 'Wrong password')).toContainText('Not signed in');
  await expect(lineOf(page, 'LOAD-00006')).toContainText('Cedar Developments, Crusher Run, 9.000 t');
  await expect(lineOf(page, 'LOAD-00006')).toContainText('Owner’s phone');
  await expect(lineOf(page, 'LOAD-00006').locator('.log-sign')).toHaveText([`Date of the load: ${dayOn(3)}`, 'Came later']);
  await expect(page.getByText('5 lines')).toBeVisible();
  // Never squeezed into a narrow column, whatever the width of the window.
  for (const cell of await page.locator('.log-what').all()) expect((await cell.boundingBox())!.width).toBeGreaterThan(220);
  await expect(page.getByRole('button', { name: 'Show older' })).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Owner' }).getByRole('link')).toHaveText(['Devices', 'Accounts', 'Activity log', 'Recovery status']);
  await expect(page.getByRole('link', { name: 'Activity log' })).toHaveAttribute('aria-current', 'page');
  expect(asked(calls).at(-1)).toEqual({ kind: 'all', text: '', who: null, where: null, from: null, before: null });
  expect(await noSidewaysScroll(page)).toBe(true);
});

test('opens a line: what it was before, what it is now, and the reason', async ({ page }) => {
  await open(page);
  const price = lineOf(page, 'Price of load');
  await expect(price).toHaveAttribute('aria-expanded', 'false');
  await price.click();
  await expect(price).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('row')).toHaveText([/What\s*Before\s*Now/, /Unit price\s*\$18\.00\s*\$17\.20/, /Notes\s*Nothing\s*Mix A/]);
  await expect(page.locator('.log-more')).toContainText('New price agreed');
  await price.click();
  await expect(page.locator('.log-more')).toHaveCount(0);

  await lineOf(page, 'LOAD-00006').click();
  for (const words of [/Done on\s*Owner’s phone/, new RegExp(`Reached the server\\s*${dayOn(1)}, 11:05`), /Truck\s*DEMO-012/]) await expect(page.locator('.log-more')).toContainText(words);
  await lineOf(page, 'Wrong password').click();
  await expect(page.locator('.log-more').first()).toContainText(/Internet address\s*203\.0\.113\.7/);
  expect(await noSidewaysScroll(page)).toBe(true);
});

test('asks the server for what is chosen, and keeps what is typed out of the address', async ({ page }) => {
  const calls = await open(page, { [ACTIVITY]: ({ body }) => ({ body: (body as { text: string }).text === '' ? PAGE : { ...PAGE, lines: [] } }) });
  await page.getByRole('button', { name: 'Money', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Money', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Everything' })).toHaveAttribute('aria-pressed', 'false');
  await page.getByLabel('Who').selectOption({ label: 'Sara' });
  await page.getByLabel('Where').selectOption({ label: 'Owner’s phone' });
  await page.getByLabel('Days').selectOption({ label: 'Today' });
  await expect.poll(() => asked(calls).at(-1)).toEqual({ kind: 'money', text: '', who: 'p_sara', where: 'device:7', from: at(0, 0, 0), before: null });
  await page.getByRole('searchbox', { name: 'Search' }).pressSequentially(' Cedar ');
  await expect(page.getByText('Nothing found. Try another word, or press “Everything”.')).toBeVisible();
  expect(asked(calls).at(-1)).toMatchObject({ text: 'Cedar' });
  // Typing asks when it stops, not for every letter.
  expect(asked(calls).filter(({ text }) => text !== '').length).toBeLessThan(4);
  await nothingKept(page, 'Cedar');
});

test('brings the older lines, and goes on at the first of them', async ({ page }) => {
  const calls = await open(page, {
    [ACTIVITY]: ({ body }) => ({ body: (body as { before: string | null }).before === null ? { ...PAGE, more: '17.1.5' } : { ...PAGE, lines: [line('0', { at: at(40, 7, 0), title: 'Project Old bridge' })] } }),
  });
  await page.getByRole('button', { name: 'Show older' }).click();
  await expect(lineOf(page, 'Project Old bridge')).toBeFocused();
  await expect(page.locator('.log-line')).toHaveCount(6);
  await expect(page.getByText('6 lines')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show older' })).toHaveCount(0);
  expect(asked(calls).at(-1)).toMatchObject({ before: '17.1.5' });
});

test('says so when nothing happened yet, when it fails, and when the sign-in has ended', async ({ page }) => {
  let status = 500;
  const calls = await open(page, { [ACTIVITY]: () => ({ status, body: status === 200 ? { ...PAGE, lines: [] } : { error: 'x' } }) });
  await expect(page.getByRole('alert')).toContainText('The activity log could not be loaded.');
  status = 200;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Nothing has happened yet.')).toBeVisible();
  status = 401;
  await page.getByRole('button', { name: 'Records' }).click();
  await expect(page.getByRole('alert')).toContainText('Your sign-in has ended.');
  expect(asked(calls).length).toBeGreaterThan(2);
});

for (const [who, session, title] of [
  ['somebody who is not the Owner', { body: { user: { id: 'p_sara', name: 'Sara' }, isOwner: false } }, 'Owner only'],
  ['a visitor', { status: 401, body: { error: 'unauthorized' } }, 'Sign in required'],
] as const) {
  test(`shows nothing to ${who}, and does not ask for it`, async ({ page }) => {
    const calls = await stubApi(page, { 'GET /api/session': session, [ACTIVITY]: { body: PAGE } });
    await page.goto('/owner/activity');
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    expect(asked(calls)).toHaveLength(0);
  });
}
