import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * The Owner's Accounts screens (DEC-716, section 27). The API is replaced by a
 * synthetic stub at the browser's network layer, so no server, account,
 * session or credential exists; every name and value is invented. The server's
 * own rules are proven by the API tests; these prove the screens.
 */

const OWNER = { user: { id: 'owner_synthetic', name: 'Synthetic Owner', email: 'owner@example.test' }, isOwner: true };
const ARABIC_NAME = 'سامر حداد';
const MADE_PASSWORD = 'Synth-Made0-Value-Only1';

const action = (area: string, key: string, label: string) => ({ key: `${area}.${key}`, label });
const AREAS = [
  { id: 'fuel', label: 'Fuel', actions: [action('fuel', 'view', 'View'), action('fuel', 'record_fill', 'Record fill'), action('fuel', 'see_prices', 'See prices'), action('fuel', 'change_prices', 'Change prices')] },
  { id: 'walls', label: 'Walls', actions: [action('walls', 'view', 'View'), action('walls', 'edit', 'Edit')] },
];

function person(overrides: Record<string, unknown> = {}) {
  return {
    userId: 'p_ahmad',
    name: 'Synthetic Ahmad',
    signInName: 'ahmad',
    state: 'waiting',
    createdAt: '2026-12-22T08:05:00.000Z',
    firstSignInAt: null,
    tickCount: 2,
    allProjects: true,
    version: 3,
    permissions: ['fuel.view', 'fuel.record_fill'],
    history: [
      { kind: 'permissions_changed', at: '2026-12-22T08:12:00.000Z', byName: 'Synthetic Owner', reason: 'Records fuel', change: null },
      { kind: 'created', at: '2026-12-22T08:05:00.000Z', byName: 'Synthetic Owner', reason: null, change: null },
    ],
    ...overrides,
  };
}

const PEOPLE = [
  person(),
  person({ userId: 'p_samer', name: ARABIC_NAME, signInName: 'samer', state: 'deactivated', tickCount: 1, allProjects: false }),
  person({ userId: 'p_long', name: 'Maximilian Alexander Konstantin Bartholomew-Featherstonehaugh the Third', signInName: 'a-very-long-sign-in-name-here-32', tickCount: 0, permissions: [] }),
];

interface Call {
  method: string;
  path: string;
  body: unknown;
}
type Response = { status?: number; body: unknown; headers?: Record<string, string> };
type Responders = Record<string, Response | ((call: Call) => Response)>;

async function stub(page: Page, extra: Responders = {}): Promise<Call[]> {
  const responders: Responders = {
    'GET /api/session': { body: OWNER },
    'GET /api/owner/recovery/lost': { body: { recovery: null } },
    'GET /api/owner/people': { body: { people: PEOPLE } },
    'GET /api/owner/people/p_ahmad': { body: { person: person() } },
    'GET /api/owner/permissions': { body: { areas: AREAS } },
    'POST /api/owner/confirmation': { body: { confirmed: true } },
    ...extra,
  };
  const calls: Call[] = [];
  await page.route('**/api/**', async (route: Route) => {
    const request = route.request();
    const call = { method: request.method(), path: new URL(request.url()).pathname, body: request.method() === 'POST' ? request.postDataJSON() : undefined };
    calls.push(call);
    const entry = responders[`${call.method} ${call.path}`];
    const response = typeof entry === 'function' ? entry(call) : entry;
    if (response === undefined) return route.fulfill({ status: 404, json: { error: 'not_found' } });
    return route.fulfill({ status: response.status ?? 200, json: response.body, headers: response.headers });
  });
  return calls;
}

const posts = (calls: Call[]) => calls.filter((call) => call.method === 'POST');
const noSidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

async function confirm(page: Page, button: string, reason?: string): Promise<void> {
  if (reason !== undefined) await page.getByLabel('Reason').fill(reason);
  await page.getByLabel('Your password').fill('a-synthetic-owner-password');
  await page.getByLabel('Code from your authenticator').fill('123 456');
  await page.getByRole('button', { name: button, exact: true }).click();
}

/** A fold on a phone, a row otherwise. */
async function openArea(page: Page, label: string): Promise<void> {
  if (page.viewportSize()!.width <= 760) await page.locator('summary', { hasText: label }).click();
}

async function nothingKept(page: Page, ...secrets: string[]): Promise<void> {
  const kept = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, history.state, location.href]));
  for (const secret of secrets) expect(kept).not.toContain(secret);
}

test.describe('People list', () => {
  test('lists the Owner and each person, filters them, and fits the screen', async ({ page }) => {
    await stub(page);
    await page.goto('/owner/accounts');

    await expect(page.getByRole('heading', { level: 1, name: 'People' })).toBeFocused();
    const list = page.getByRole('list', { name: 'People' });
    await expect(list.getByRole('listitem')).toHaveCount(4);
    await expect(list.getByRole('listitem').first()).toContainText('You (Owner)');
    await expect(list.getByRole('link', { name: /Synthetic Ahmad/ })).toContainText('ahmad · 2 ticks · all projects');
    await expect(list.getByRole('link', { name: /Synthetic Ahmad/ })).toContainText('Waiting for first sign-in');
    await expect(list.getByRole('link', { name: new RegExp(ARABIC_NAME) })).toContainText('1 tick · no projects');
    await expect(page.getByText('Not in use yet.')).toBeVisible();
    await expect(page.getByText(/invitation/i)).toHaveCount(0);

    await page.getByRole('button', { name: 'Deactivated' }).click();
    await expect(list.getByRole('listitem')).toHaveCount(2);
    await page.getByRole('button', { name: 'Current' }).click();
    await expect(list.getByRole('listitem')).toHaveCount(3);
    expect(await noSidewaysScroll(page)).toBe(true);
  });

  test('teaches the empty state, and recovers from a failed load', async ({ page }) => {
    let failing = true;
    await stub(page, { 'GET /api/owner/people': () => (failing ? { status: 500, body: { error: 'internal_error' } } : { body: { people: [] } }) });
    await page.goto('/owner/accounts');
    await expect(page.getByRole('alert')).toContainText('could not be loaded');
    failing = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { name: 'No people yet' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add person' })).toBeVisible();
  });

  test('shows nothing to a signed-out visitor or somebody who is not the Owner', async ({ page }) => {
    const out = await stub(page, { 'GET /api/session': { status: 401, body: { error: 'unauthorized' } } });
    await page.goto('/owner/accounts');
    await expect(page.getByRole('heading', { name: 'Sign in required' })).toBeVisible();
    expect(out.some((call) => call.path.startsWith('/api/owner/'))).toBe(false);

    await page.unroute('**/api/**');
    const other = await stub(page, { 'GET /api/session': { body: { ...OWNER, isOwner: false } } });
    await page.goto('/owner/accounts/p_ahmad');
    await expect(page.getByRole('heading', { name: 'Owner only' })).toBeVisible();
    expect(other.some((call) => call.path.startsWith('/api/owner/'))).toBe(false);
  });
});

test.describe('Adding a person', () => {
  test('checks the form, confirms, shows the password once, and opens the ticks', async ({ page }) => {
    const made = person({ userId: 'p_new', name: 'Synthetic Sara', signInName: 'sara', version: 0, permissions: [], tickCount: 0, allProjects: false });
    const calls = await stub(page, { 'POST /api/owner/people': { status: 201, body: { person: made, password: MADE_PASSWORD } } });
    await page.goto('/owner/accounts');
    await page.getByRole('button', { name: 'Add person' }).click();

    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByLabel('Full name')).toBeFocused();
    await expect(page.getByText('Type the person’s name')).toBeVisible();
    expect(posts(calls)).toEqual([]);

    await page.getByLabel('Full name').fill(' Synthetic Sara ');
    await page.getByLabel('Sign-in name').fill(' Sara ');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Add Synthetic Sara?' })).toBeVisible();
    await confirm(page, 'Create account');

    await expect(page.getByTestId('one-time-password')).toHaveText(MADE_PASSWORD);
    await expect(page.getByRole('button', { name: 'Done' })).toBeDisabled();
    expect(await noSidewaysScroll(page)).toBe(true);
    await nothingKept(page, MADE_PASSWORD, 'a-synthetic-owner-password');
    expect(posts(calls)).toEqual([
      { method: 'POST', path: '/api/owner/confirmation', body: { password: 'a-synthetic-owner-password', code: '123456' } },
      { method: 'POST', path: '/api/owner/people', body: { name: 'Synthetic Sara', signInName: 'sara' } },
    ]);

    await page.getByLabel('I have written it down or given it to them').check();
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('heading', { name: 'What may this person do?' })).toBeVisible();
    await expect(page).toHaveURL(/\/owner\/accounts\/p_new$/);
    await expect(page.getByText(MADE_PASSWORD)).toHaveCount(0);
  });

  test('sends a typed password only to the server, and returns to the form when the name is taken', async ({ page }) => {
    const calls = await stub(page, { 'POST /api/owner/people': { status: 409, body: { error: 'name_taken' } } });
    await page.goto('/owner/accounts');
    await page.getByRole('button', { name: 'Add person' }).click();
    await page.getByLabel('Full name').fill('Synthetic Sara');
    await page.getByLabel('Sign-in name').fill('ahmad');
    await page.getByLabel('I will type one').check();
    await page.getByLabel('Password', { exact: true }).fill('short');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText('Too short. Use at least 15 characters.')).toBeVisible();

    await page.getByLabel('Password', { exact: true }).fill('a typed synthetic value');
    await page.getByRole('button', { name: 'Continue' }).click();
    await confirm(page, 'Create account');

    await expect(page.getByText('This name is already used, or was used before.')).toBeVisible();
    await expect(page.getByLabel('Sign-in name')).toBeFocused();
    await expect(page.getByLabel('Full name')).toHaveValue('Synthetic Sara');
    await nothingKept(page, 'a typed synthetic value');
    expect(posts(calls).at(-1)!.body).toEqual({ name: 'Synthetic Sara', signInName: 'ahmad', password: 'a typed synthetic value' });
  });
});

test.describe('One person', () => {
  test('reads the ticks in plain words with the history', async ({ page }) => {
    await stub(page);
    await page.goto('/owner/accounts');
    await page.getByRole('link', { name: /Synthetic Ahmad/ }).click();

    await expect(page.getByRole('heading', { level: 1, name: 'Synthetic Ahmad' })).toBeFocused();
    const may = page.getByRole('region', { name: 'What this person may do' });
    await expect(may).toContainText('Fuel: view, record fill. Prices hidden');
    await expect(may).toContainText('Which projects: all projects');
    await expect(page.getByRole('region', { name: 'History' })).toContainText('Permissions changed · “Records fuel”');
    expect(await noSidewaysScroll(page)).toBe(true);

    await page.goBack();
    await expect(page.getByRole('heading', { level: 1, name: 'People' })).toBeVisible();
  });

  test('saves exactly the ticked list after a review, a reason and a confirmation', async ({ page }) => {
    const calls = await stub(page, { 'POST /api/owner/people/p_ahmad/permissions': { body: { person: person(), password: null } } });
    await page.goto('/owner/accounts/p_ahmad');
    await page.getByRole('button', { name: 'Change permissions' }).click();
    await expect(page.getByRole('button', { name: 'Review and save' })).toBeDisabled();

    // Change prices ticks what it needs; unticking View clears the area.
    await openArea(page, 'Fuel');
    await page.getByRole('checkbox', { name: 'Change prices' }).check();
    await expect(page.getByRole('checkbox', { name: 'See prices' })).toBeChecked();
    await page.getByRole('checkbox', { name: 'View' }).first().uncheck();
    await expect(page.getByRole('checkbox', { name: 'Record fill' })).not.toBeChecked();
    await page.getByRole('button', { name: 'Undo' }).click();

    await openArea(page, 'Walls');
    await page.getByRole('checkbox', { name: 'Edit' }).check();
    if (page.viewportSize()!.width > 760) await page.getByRole('checkbox', { name: 'Record fill' }).uncheck();
    else {
      await openArea(page, 'Fuel');
      await openArea(page, 'Fuel');
      await page.getByRole('checkbox', { name: 'Record fill' }).uncheck();
    }
    await page.getByRole('radio', { name: 'No projects' }).check();
    await expect(page.getByRole('status').filter({ hasText: 'not saved' })).toHaveText('4 changes not saved');
    expect(await noSidewaysScroll(page)).toBe(true);
    await page.getByRole('button', { name: 'Review and save' }).click();

    await expect(page.getByRole('listitem').filter({ hasText: 'Walls: Edit' })).toBeVisible();
    await expect(page.getByText('will be signed out everywhere')).toBeVisible();
    await page.getByRole('button', { name: 'Save permissions' }).click();
    await expect(page.getByText('Type a short reason, on one line.')).toBeVisible();
    expect(posts(calls)).toEqual([]);

    await confirm(page, 'Save permissions', 'Moved to walls');
    await expect(page.getByRole('status').filter({ hasText: 'Permissions saved.' })).toBeVisible();
    const sent = posts(calls).at(-1)!.body as { permissions: string[] };
    expect({ ...sent, permissions: [...sent.permissions].sort() }).toEqual({
      version: 3,
      permissions: ['fuel.view', 'walls.edit', 'walls.view'],
      allProjects: false,
      reason: 'Moved to walls',
    });
  });

  test('asks before leaving unsaved ticks, and keeps them when the save is refused', async ({ page }) => {
    await stub(page, { 'POST /api/owner/people/p_ahmad/permissions': { status: 409, body: { error: 'changed_elsewhere' } } });
    await page.goto('/owner/accounts/p_ahmad');
    await page.getByRole('button', { name: 'Change permissions' }).click();
    await openArea(page, 'Walls');
    await page.getByRole('checkbox', { name: 'View' }).last().check();

    await page.getByRole('button', { name: 'Review and save' }).click();
    await confirm(page, 'Save permissions', 'Looks after walls');
    await expect(page.getByRole('alert')).toContainText('changed in another window');
    await expect(page.getByLabel('Your password')).toHaveValue('');
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'not saved' })).toHaveText('1 change not saved');

    await page.getByRole('button', { name: 'Back to Synthetic Ahmad' }).click();
    await expect(page.getByRole('heading', { name: 'Leave without saving?' })).toBeVisible();
    await page.getByRole('button', { name: 'Leave without saving' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Synthetic Ahmad' })).toBeVisible();
  });

  test('changes nothing when the password or code is wrong, and locks after too many tries', async ({ page }) => {
    let tries = 0;
    const calls = await stub(page, {
      'POST /api/owner/confirmation': () =>
        ++tries === 1 ? { status: 403, body: { error: 'confirmation_failed' } } : { status: 429, body: { error: 'too_many_attempts' }, headers: { 'retry-after': '900' } },
    });
    await page.goto('/owner/accounts/p_ahmad');
    await page.getByRole('button', { name: 'Make a new password' }).click();
    await confirm(page, 'Make new password');
    await expect(page.getByRole('alert')).toContainText('The password or the code is wrong. Nothing was changed.');
    await confirm(page, 'Make new password');
    await expect(page.getByRole('alert')).toContainText('Wait 15 minutes');
    await expect(page.getByRole('button', { name: 'Make new password' })).toBeDisabled();
    expect(posts(calls).every((call) => call.path === '/api/owner/confirmation')).toBe(true);
  });

  test('says to check the history when the server does not answer', async ({ page }) => {
    await stub(page);
    await page.route('**/api/owner/people/p_ahmad/password', (route) => route.abort());
    await page.goto('/owner/accounts/p_ahmad');
    await page.getByRole('button', { name: 'Make a new password' }).click();
    await confirm(page, 'Make new password');
    await expect(page.getByRole('alert')).toContainText('check the history before you repeat it');
  });

  test('deactivates with a reason, and reactivates with a new password', async ({ page }) => {
    let off = false;
    const gone = person({ state: 'deactivated', history: [{ kind: 'deactivated', at: '2026-12-23T14:20:00.000Z', byName: 'Synthetic Owner', reason: 'Left the company', change: null }] });
    const calls = await stub(page, {
      'GET /api/owner/people/p_ahmad': () => ({ body: { person: off ? gone : person() } }),
      'POST /api/owner/people/p_ahmad/deactivate': () => ((off = true), { body: { person: gone, password: null } }),
      'POST /api/owner/people/p_ahmad/reactivate': () => ((off = false), { body: { person: person(), password: MADE_PASSWORD } }),
    });
    await page.goto('/owner/accounts/p_ahmad');
    await page.getByRole('button', { name: 'Deactivate' }).click();
    await confirm(page, 'Deactivate', 'Left the company');
    await expect(page.getByText('Deactivated on 23 Dec 2026. Reason: “Left the company”.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Change permissions' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Reactivate' }).click();
    await confirm(page, 'Reactivate', 'Came back');
    await expect(page.getByTestId('one-time-password')).toHaveText(MADE_PASSWORD);
    await page.getByLabel('I have written it down or given it to them').check();
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Reactivated with a new password.' })).toBeVisible();
    expect(posts(calls).filter((call) => call.path !== '/api/owner/confirmation').map((call) => call.body)).toEqual([
      { reason: 'Left the company' },
      { reason: 'Came back' },
    ]);
  });

  test('says when a person does not exist', async ({ page }) => {
    await stub(page);
    await page.goto('/owner/accounts/p_gone');
    await expect(page.getByRole('heading', { name: 'Person not found' })).toBeVisible();
  });
});
