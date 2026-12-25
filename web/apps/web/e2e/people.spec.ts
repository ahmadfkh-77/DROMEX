import { expect, test, type Page } from '@playwright/test';

import { OWNER, confirm, device, ended, noSidewaysScroll, nothingKept, posts, stubApi, type Call, type Responders } from './owner-stub.ts';

/**
 * The Owner's Accounts screens (DEC-716, section 27). The API is replaced by a
 * synthetic stub at the browser's network layer, so no server, account,
 * session or credential exists; every name and value is invented. The server's
 * own rules are proven by the API tests; these prove the screens.
 */

const ARABIC_NAME = 'سامر حداد';
const MADE_PASSWORD = 'Synth-Made0-Value-Only1';

const action = (area: string, key: string, label: string) => ({ key: `${area}.${key}`, label });
const AREAS = [
  { id: 'fuel', label: 'Fuel', actions: [action('fuel', 'view', 'View'), action('fuel', 'record_fill', 'Record fill'), action('fuel', 'see_prices', 'See prices'), action('fuel', 'change_prices', 'Change prices')] },
  { id: 'walls', label: 'Walls', actions: [action('walls', 'view', 'View'), action('walls', 'edit', 'Edit')] },
];

function person(overrides: Record<string, unknown> = {}) {
  return {
    userId: 'p_clerk',
    name: 'Synthetic Clerk',
    signInName: 'clerk',
    state: 'waiting',
    createdAt: '2026-12-22T08:05:00.000Z',
    firstSignInAt: null,
    firstSignInDevice: null,
    passwordUseBy: '2026-12-25T08:05:00.000Z',
    passwordExpired: false,
    tickCount: 2,
    allProjects: true,
    version: 3,
    permissions: ['fuel.view', 'fuel.record_fill'],
    history: [
      { kind: 'permissions_changed', at: '2026-12-22T08:12:00.000Z', byName: 'Synthetic Owner', reason: 'Records fuel', change: null, device: null },
      { kind: 'created', at: '2026-12-22T08:05:00.000Z', byName: 'Synthetic Owner', reason: null, change: null, device: null },
    ],
    ...overrides,
  };
}

const PEOPLE = [
  person(),
  person({ userId: 'p_samer', name: ARABIC_NAME, signInName: 'samer', state: 'deactivated', passwordUseBy: null, tickCount: 1, allProjects: false }),
  person({ userId: 'p_long', name: 'Maximilian Alexander Konstantin Bartholomew-Featherstonehaugh the Third', signInName: 'a-very-long-sign-in-name-here-32', tickCount: 0, permissions: [] }),
];

const NOBODY_YET = { 'GET /api/owner/devices': { body: { devices: [] } } };

const stub = (page: Page, extra: Responders = {}): Promise<Call[]> =>
  stubApi(page, {
    ...NOBODY_YET,
    'GET /api/owner/people': { body: { people: PEOPLE, staffSignIn: true } },
    'GET /api/owner/people/p_clerk': { body: { person: person(), staffSignIn: true } },
    'GET /api/owner/permissions': { body: { areas: AREAS } },
    ...extra,
  });

/** A fold on a phone, a row otherwise. */
async function openArea(page: Page, label: string): Promise<void> {
  if (page.viewportSize()!.width <= 760) await page.locator('summary', { hasText: label }).click();
}

test.describe('People list', () => {
  test('lists the Owner and each person, filters them, and fits the screen', async ({ page }) => {
    await stub(page);
    await page.goto('/owner/accounts');

    await expect(page.getByRole('heading', { level: 1, name: 'People' })).toBeFocused();
    const list = page.getByRole('list', { name: 'People' });
    await expect(list.getByRole('listitem')).toHaveCount(4);
    await expect(list.getByRole('listitem').first()).toContainText('You (Owner)');
    await expect(list.getByRole('link', { name: /Synthetic Clerk/ })).toContainText('clerk · 2 ticks · all projects · 0 signed-in devices');
    await expect(list.getByRole('link', { name: /Synthetic Clerk/ })).toContainText('Waiting for first sign-in');
    await expect(list.getByRole('link', { name: new RegExp(ARABIC_NAME) })).toContainText('1 tick · no projects');
    await expect(page.getByText(/switched off/)).toHaveCount(0);
    await expect(page.getByText(/invitation/i)).toHaveCount(0);

    await page.getByRole('button', { name: 'Deactivated' }).click();
    await expect(list.getByRole('listitem')).toHaveCount(2);
    await page.getByRole('button', { name: 'Current' }).click();
    await expect(list.getByRole('listitem')).toHaveCount(3);
    expect(await noSidewaysScroll(page)).toBe(true);
  });

  test('teaches the empty state, and recovers from a failed load', async ({ page }) => {
    let failing = true;
    await stub(page, { 'GET /api/owner/people': () => (failing ? { status: 500, body: { error: 'internal_error' } } : { body: { people: [], staffSignIn: true } }) });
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
    await page.goto('/owner/accounts/p_clerk');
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
    await page.getByLabel('Sign-in name').fill('clerk');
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
    expect(posts(calls).at(-1)!.body).toEqual({ name: 'Synthetic Sara', signInName: 'clerk', password: 'a typed synthetic value' });
  });
});

test.describe('One person', () => {
  test('reads the ticks in plain words with the history', async ({ page }) => {
    await stub(page);
    await page.goto('/owner/accounts');
    await page.getByRole('link', { name: /Synthetic Clerk/ }).click();

    await expect(page.getByRole('heading', { level: 1, name: 'Synthetic Clerk' })).toBeFocused();
    const may = page.getByRole('region', { name: 'What this person may do' });
    await expect(may).toContainText('Fuel: view, record fill. Prices hidden');
    await expect(may).toContainText('Which projects: all projects');
    await expect(page.getByRole('region', { name: 'History' })).toContainText('Permissions changed · “Records fuel”');
    expect(await noSidewaysScroll(page)).toBe(true);

    await page.goBack();
    await expect(page.getByRole('heading', { level: 1, name: 'People' })).toBeVisible();
  });

  test('saves exactly the ticked list after a review, a reason and a confirmation', async ({ page }) => {
    const calls = await stub(page, { 'POST /api/owner/people/p_clerk/permissions': { body: { person: person(), password: null } } });
    await page.goto('/owner/accounts/p_clerk');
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
    await stub(page, { 'POST /api/owner/people/p_clerk/permissions': { status: 409, body: { error: 'changed_elsewhere' } } });
    await page.goto('/owner/accounts/p_clerk');
    await page.getByRole('button', { name: 'Change permissions' }).click();
    await openArea(page, 'Walls');
    await page.getByRole('checkbox', { name: 'View' }).last().check();

    await page.getByRole('button', { name: 'Review and save' }).click();
    await confirm(page, 'Save permissions', 'Looks after walls');
    await expect(page.getByRole('alert')).toContainText('changed in another window');
    await expect(page.getByLabel('Your password')).toHaveValue('');
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'not saved' })).toHaveText('1 change not saved');

    await page.getByRole('button', { name: 'Back to Synthetic Clerk' }).click();
    await expect(page.getByRole('heading', { name: 'Leave without saving?' })).toBeVisible();
    await page.getByRole('button', { name: 'Leave without saving' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Synthetic Clerk' })).toBeVisible();
  });

  test('changes nothing when the password or code is wrong, and locks after too many tries', async ({ page }) => {
    let tries = 0;
    const calls = await stub(page, {
      'POST /api/owner/confirmation': () =>
        ++tries === 1 ? { status: 403, body: { error: 'confirmation_failed' } } : { status: 429, body: { error: 'too_many_attempts' }, headers: { 'retry-after': '900' } },
    });
    await page.goto('/owner/accounts/p_clerk');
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
    await page.route('**/api/owner/people/p_clerk/password', (route) => route.abort());
    await page.goto('/owner/accounts/p_clerk');
    await page.getByRole('button', { name: 'Make a new password' }).click();
    await confirm(page, 'Make new password');
    await expect(page.getByRole('alert')).toContainText('check the history before you repeat it');
  });

  test('deactivates with a reason, and reactivates with a new password', async ({ page }) => {
    let off = false;
    const gone = person({ state: 'deactivated', passwordUseBy: null, history: [{ kind: 'deactivated', at: '2026-12-23T14:20:00.000Z', byName: 'Synthetic Owner', reason: 'Left the company', change: null, device: null }] });
    const calls = await stub(page, {
      'GET /api/owner/people/p_clerk': () => ({ body: { person: off ? gone : person(), staffSignIn: true } }),
      'POST /api/owner/people/p_clerk/deactivate': () => ((off = true), { body: { person: gone, password: null } }),
      'POST /api/owner/people/p_clerk/reactivate': () => ((off = false), { body: { person: person(), password: MADE_PASSWORD } }),
    });
    await page.goto('/owner/accounts/p_clerk');
    await page.getByRole('button', { name: 'Deactivate' }).click();
    await confirm(page, 'Deactivate', 'Left the company');
    const ended = page.getByText('Deactivated on 23 Dec 2026. Reason: “Left the company”.');
    await expect(ended).toBeVisible();
    // One running sentence: the date stands after the words, not on a line of its own.
    expect(await ended.evaluate((box) => box.querySelector('time')!.getBoundingClientRect().left - box.getBoundingClientRect().left)).toBeGreaterThan(80);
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

  const ACTIVE = { state: 'active', firstSignInAt: '2026-12-23T08:15:00.000Z', firstSignInDevice: 'Clerk phone', passwordUseBy: null };
  const shows = (page: Page, overrides: Record<string, unknown>, devices: unknown[] = [], extra: Responders = {}) =>
    stub(page, {
      'GET /api/owner/people/p_clerk': { body: { person: person(overrides), staffSignIn: true } },
      'GET /api/owner/devices': { body: { devices } },
      ...extra,
    });

  test('says until when a first password works, and that it has expired', async ({ page }) => {
    await shows(page, {});
    await page.goto('/owner/accounts/p_clerk');
    await expect(page.getByTestId('state-badge')).toHaveText('Waiting for first sign-in');
    await expect(page.getByText(/The first password works for 72 hours, until 25 Dec 2026/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reset authenticator' })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Devices' })).toContainText('Up to 3 at a time.');

    await page.unroute('**/api/**');
    await shows(page, { passwordExpired: true });
    await page.reload();
    await expect(page.getByTestId('state-badge')).toHaveText('Password expired');
    await expect(page.getByText('was not used within 72 hours, so it no longer works.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Make a new password' })).toHaveClass(/button-primary/);
  });

  test('shows the devices of this person only, where they first signed in, and what they did themselves', async ({ page }) => {
    const did = (kind: string, at: string, on: string | null = null) => ({ kind, at, byName: 'Synthetic Clerk', reason: null, change: null, device: on });
    await shows(
      page,
      {
        ...ACTIVE,
        history: [
          did('own_password', '2026-12-24T09:00:00.000Z'),
          did('device_added', '2026-12-24T08:00:00.000Z', 'Tablet'),
          did('authenticator_connected', '2026-12-23T10:00:00.000Z', 'New phone'),
          did('authenticator_reset', '2026-12-23T09:00:00.000Z'),
          did('first_sign_in', '2026-12-23T08:15:00.000Z', 'Clerk phone'),
        ],
      },
      [device(), ended('removed', undefined, { id: '6', name: 'Old phone' }), device({ id: '5', name: 'Office laptop', person: { id: OWNER.user.id, name: 'Synthetic Owner', isOwner: true } })],
    );
    await page.goto('/owner/accounts/p_clerk');
    await expect(page.getByText(/23 Dec 2026, \d\d:15 on Clerk phone/)).toBeVisible();
    const devices = page.getByRole('region', { name: 'Devices' });
    await expect(devices.getByRole('listitem')).toHaveCount(2);
    await expect(devices).toContainText('Samsung A34');
    await expect(devices).toContainText('Removed by you on 24 Dec 2026');
    await expect(devices).not.toContainText('Office laptop');
    const history = page.getByRole('region', { name: 'History' });
    for (const line of [
      'Changed their own password',
      'Signed in on a new device: Tablet',
      'Authenticator connected again on New phone',
      'Authenticator reset, new password made',
      'First sign-in finished on Clerk phone',
    ]) {
      await expect(history).toContainText(line);
    }
    expect(await noSidewaysScroll(page)).toBe(true);
  });

  test('signs a person out everywhere with password and code, and shows it in the history and the devices', async ({ page }) => {
    let out = false;
    const entry = { kind: 'signed_out_everywhere', at: '2026-12-24T12:00:00.000Z', byName: 'Synthetic Owner', reason: null, change: null, device: null };
    const calls = await shows(page, ACTIVE, [], {
      'GET /api/owner/people/p_clerk': () => ({ body: { person: person(out ? { ...ACTIVE, history: [entry] } : ACTIVE), staffSignIn: true } }),
      'GET /api/owner/devices': () => ({ body: { devices: [out ? ended('signed_out_everywhere', undefined, { status: 'invalidated' }) : device()] } }),
      'POST /api/owner/people/p_clerk/sign-out': () => ((out = true), { body: { person: person({ ...ACTIVE, history: [entry] }), password: null } }),
    });
    await page.goto('/owner/accounts/p_clerk');
    await page.getByRole('button', { name: 'Sign out everywhere' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Sign out Synthetic Clerk everywhere?' })).toBeVisible();
    await expect(page.getByText('Every phone and laptop of this person is signed out at once and cannot send anything.')).toBeVisible();
    await expect(page.getByText('Their password and authenticator stay the same, so they can sign in again.')).toBeVisible();
    await expect(page.getByLabel('Reason')).toHaveCount(0);
    expect(posts(calls)).toEqual([]);

    await confirm(page, 'Sign out everywhere');
    await expect(page.getByRole('status').filter({ hasText: 'Synthetic Clerk was signed out everywhere.' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'History' })).toContainText('Signed out everywhere');
    await expect(page.getByRole('region', { name: 'Devices' })).toContainText('Signed out everywhere on 24 Dec 2026');
    expect(posts(calls)).toEqual([
      { method: 'POST', path: '/api/owner/confirmation', body: { password: 'a-synthetic-owner-password', code: '123456' } },
      { method: 'POST', path: '/api/owner/people/p_clerk/sign-out', body: {} },
    ]);
    expect(await noSidewaysScroll(page)).toBe(true);
  });

  test('offers to sign out everywhere only for somebody active', async ({ page }) => {
    for (const overrides of [{}, { ...ACTIVE, state: 'deactivated' }]) {
      await shows(page, overrides);
      await page.goto('/owner/accounts/p_clerk');
      await expect(page.getByRole('heading', { level: 2, name: 'Account' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Sign out everywhere' })).toHaveCount(0);
      await page.unroute('**/api/**');
    }
  });

  test('resets a lost authenticator with a reason, and shows the new password once', async ({ page }) => {
    const again = person({ ...ACTIVE, state: 'waiting', passwordUseBy: '2026-12-28T08:00:00.000Z' });
    let reset = false;
    const calls = await shows(page, ACTIVE, [device()], {
      'GET /api/owner/people/p_clerk': () => ({ body: { person: reset ? again : person(ACTIVE), staffSignIn: true } }),
      'POST /api/owner/people/p_clerk/authenticator': () => ((reset = true), { body: { person: again, password: MADE_PASSWORD } }),
    });
    await page.goto('/owner/accounts/p_clerk');
    await page.getByRole('button', { name: 'Reset authenticator' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Reset the authenticator of Synthetic Clerk?' })).toBeVisible();
    await expect(page.getByText('You can do this once in 24 hours for each person.')).toBeVisible();
    await confirm(page, 'Reset authenticator', 'Lost the phone');

    await expect(page.getByTestId('one-time-password')).toHaveText(MADE_PASSWORD);
    await expect(page.getByText('It works for 72 hours.')).toBeVisible();
    await expect(page.getByText('They connect their authenticator again when they sign in.')).toBeVisible();
    await nothingKept(page, MADE_PASSWORD);
    expect(posts(calls).at(-1)!.body).toEqual({ reason: 'Lost the phone' });
    await page.getByLabel('I have written it down or given it to them').check();
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByTestId('state-badge')).toHaveText('Must sign in again');
    await expect(page.getByText('Waiting for them to sign in with the new password and connect an authenticator again.')).toBeVisible();
  });

  test('says when an authenticator may be reset again, and does not offer it before', async ({ page }) => {
    const retryAt = new Date(Date.now() + 19 * 3_600_000).toISOString();
    await shows(page, ACTIVE, [], { 'POST /api/owner/people/p_clerk/authenticator': { status: 409, body: { error: 'authenticator_reset_recently', retryAt } } });
    await page.goto('/owner/accounts/p_clerk');
    await page.getByRole('button', { name: 'Reset authenticator' }).click();
    await confirm(page, 'Reset authenticator', 'Lost the phone');
    await expect(page.getByRole('alert')).toContainText(/already reset in the last 24 hours\. Try again .* at \d\d:\d\d\. Nothing was changed\./);
    await expect(page.getByRole('button', { name: 'Reset authenticator' })).toBeDisabled();
  });

  test('removes a device of this person and comes back to them', async ({ page }) => {
    let removed = false;
    await shows(page, ACTIVE, [], {
      'GET /api/owner/devices': () => ({ body: { devices: [removed ? ended('removed') : device()] } }),
      'POST /api/owner/devices/7/revoke': () => ((removed = true), { body: { device: ended('removed') } }),
    });
    await page.goto('/owner/accounts/p_clerk');
    await page.getByRole('button', { name: 'Remove Samsung A34' }).click();
    await confirm(page, 'Remove device');
    await expect(page.getByRole('status').filter({ hasText: 'Samsung A34 was removed.' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Synthetic Clerk' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Devices' })).toContainText('Removed by you on');
  });

  test('says when staff sign-in is switched off, and when the devices could not be read', async ({ page }) => {
    await stub(page, {
      'GET /api/owner/people': { body: { people: PEOPLE, staffSignIn: false } },
      'GET /api/owner/people/p_clerk': { body: { person: person(), staffSignIn: false } },
      'GET /api/owner/devices': { status: 500, body: { error: 'internal_error' } },
    });
    await page.goto('/owner/accounts');
    await expect(page.getByText('Staff sign-in is switched off until sending records and permissions work in the apps. Only you can sign in on the apps.')).toBeVisible();
    // The people are still there; only the number of devices is missing.
    await expect(page.getByRole('link', { name: /Synthetic Clerk/ })).toContainText('clerk · 2 ticks · all projects');
    await expect(page.getByText(/signed-in device/)).toHaveCount(0);
    await page.getByRole('link', { name: /Synthetic Clerk/ }).click();
    await expect(page.getByText(/Staff sign-in is switched off/)).toBeVisible();
    await expect(page.getByRole('region', { name: 'Devices' }).getByRole('alert')).toContainText('could not be loaded');
  });

  test('says when a person does not exist', async ({ page }) => {
    await stub(page);
    await page.goto('/owner/accounts/p_gone');
    await expect(page.getByRole('heading', { name: 'Person not found' })).toBeVisible();
  });
});
