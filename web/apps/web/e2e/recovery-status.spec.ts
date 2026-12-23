import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * The Recovery status screen (DEC-713, approved mockup
 * owner-recovery-status-mockup.html). The API is replaced by a synthetic stub
 * at the browser's network layer: no server, account, password or session is
 * real, and every credential below is a made-up test value. The server's own
 * rules (confirmation, cancel, audit) are proven by the API integration suite;
 * these tests prove the screen: states, the double-confirmation, errors, the
 * warning bar, and that nothing sensitive is kept or sent anywhere else.
 */

const PASSWORD = 'synthetic-test-passphrase-only';
const CODE = '246810';
const OWNER = { user: { id: 'owner_synthetic', name: 'Synthetic Owner', email: 'owner@example.test' }, isOwner: true };

const NOTICE = { state: 'pending', startedAt: '2026-12-21T10:05:00.000Z', notBefore: '2099-12-22T10:05:00.000Z', waitSkipped: false };
const SKIPPED = { ...NOTICE, notBefore: '2026-12-21T10:05:00.000Z', waitSkipped: true };
const APPLYING = { ...NOTICE, state: 'applying', notBefore: '2026-12-21T10:05:00.000Z' };

interface Call {
  method: string;
  path: string;
  body: unknown;
}
type Reply = { status?: number; body?: unknown; headers?: Record<string, string> } | 'abort';
type Responder = Reply | ((call: Call, count: number) => Reply);

async function stub(page: Page, responders: Record<string, Responder>): Promise<Call[]> {
  const calls: Call[] = [];
  const counts = new Map<string, number>();
  await page.route('**/api/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const key = `${request.method()} ${path}`;
    const call = { method: request.method(), path, body: request.method() === 'POST' ? request.postDataJSON() : undefined };
    calls.push(call);
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    const entry = responders[key];
    const reply = typeof entry === 'function' ? entry(call, count) : entry;
    if (reply === undefined) return route.fulfill({ status: 404, json: { error: 'not_found' } });
    if (reply === 'abort') return route.abort();
    return route.fulfill({ status: reply.status ?? 200, json: reply.body ?? {}, headers: reply.headers });
  });
  return calls;
}

const STATUS = 'GET /api/owner/recovery/lost';
const CONFIRM = 'POST /api/owner/confirmation';
const CANCEL = 'POST /api/owner/recovery/lost/cancel';

async function openDialog(page: Page) {
  await page.getByRole('button', { name: 'Cancel this recovery' }).click();
  return page.getByRole('dialog');
}

test.describe('Recovery status', () => {
  test('shows the normal state when no recovery is open', async ({ page }) => {
    await stub(page, { [STATUS]: { body: { recovery: null } } });
    await page.goto('/owner/recovery');
    await expect(page.getByRole('heading', { level: 1, name: 'Owner account recovery' })).toBeVisible();
    await expect(page.getByText('No recovery open')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel this recovery' })).toHaveCount(0);
    await expect(page.getByTestId('recovery-banner')).toHaveCount(0);
  });

  test('shows a waiting recovery with its times, the plain-language consequences, and a cancel button', async ({ page }) => {
    await stub(page, { [STATUS]: { body: { recovery: NOTICE } } });
    await page.goto('/owner/recovery');
    await expect(page.getByRole('alert').first()).toContainText('An Owner recovery was started on the server');
    const open = page.getByTestId('recovery-open');
    await expect(open).toContainText('Waiting');
    await expect(open).toContainText('Wait skipped on the server');
    await expect(open).toContainText('No');
    await expect(open).toContainText('What happens if you do nothing');
    await expect(open).toContainText('every sign-in and device is signed out');
    await expect(open.getByRole('button', { name: 'Cancel this recovery' })).toBeVisible();
    // Only what the server returns: no incident number, account name or address.
    const text = (await page.textContent('body')) ?? '';
    for (const term of ['INC-', 'IP address']) expect(text).not.toContain(term);
    expect(text).not.toMatch(/\S+@\S+\.\S+/);
  });

  test('says so plainly when the wait was skipped on the server', async ({ page }) => {
    await stub(page, { [STATUS]: { body: { recovery: SKIPPED } } });
    await page.goto('/owner/recovery');
    await expect(page.getByRole('alert').first()).toContainText('The 24-hour wait was removed on the server');
    await expect(page.getByTestId('recovery-open')).toContainText('Can be applied now');
    await expect(page.getByTestId('recovery-open')).toContainText('Yes');
    await expect(page.getByRole('button', { name: 'Cancel this recovery' })).toBeVisible();
  });

  test('while it is being applied there is no cancel button', async ({ page }) => {
    await stub(page, { [STATUS]: { body: { recovery: APPLYING } } });
    await page.goto('/owner/recovery');
    await expect(page.getByRole('alert').first()).toContainText('being applied now');
    await expect(page.getByTestId('recovery-open')).toContainText('Applying');
    await expect(page.getByRole('button', { name: 'Cancel this recovery' })).toHaveCount(0);
  });

  test('a failed load is never shown as "No recovery open"', async ({ page }) => {
    await stub(page, { [STATUS]: { status: 500, body: { error: 'internal_error' } } });
    await page.goto('/owner/recovery');
    await expect(page.getByRole('alert')).toContainText('Could not load the recovery status');
    await expect(page.getByText('No recovery open')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();

    const second = await page.context().newPage();
    await stub(second, { [STATUS]: 'abort' });
    await second.goto('/owner/recovery');
    await expect(second.getByRole('alert')).toContainText('Could not reach the server');
    await expect(second.getByText('No recovery open')).toHaveCount(0);
  });

  test('an ended session points to sign-in', async ({ page }) => {
    await stub(page, { [STATUS]: { status: 401, body: { error: 'unauthorized' } } });
    await page.goto('/owner/recovery');
    await expect(page.getByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/sign-in');
  });

  test('cancel is refused in the screen until a password and a six-digit code are given', async ({ page }) => {
    const calls = await stub(page, { [STATUS]: { body: { recovery: NOTICE } } });
    await page.goto('/owner/recovery');
    const dialog = await openDialog(page);
    const confirm = dialog.getByRole('button', { name: 'Confirm and cancel recovery' });
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel('Password').fill(PASSWORD);
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel('Authenticator code').fill('12345');
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel('Authenticator code').fill('246 810');
    await expect(confirm).toBeEnabled();
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(0);
  });

  test('cancelling confirms the password and code first, then cancels, and keeps nothing', async ({ page }) => {
    const calls = await stub(page, {
      [STATUS]: { body: { recovery: NOTICE } },
      [CONFIRM]: { body: { confirmedForSeconds: 600 } },
      [CANCEL]: { body: { cancelled: true } },
    });
    await page.goto('/owner/recovery');
    const dialog = await openDialog(page);
    await dialog.getByLabel('Password').fill(PASSWORD);
    await dialog.getByLabel('Authenticator code').fill(CODE);
    await dialog.getByRole('button', { name: 'Confirm and cancel recovery' }).click();

    await expect(page.getByRole('heading', { name: 'Cancelled' })).toBeVisible();
    await expect(page.getByText('Nothing was changed')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel this recovery' })).toHaveCount(0);

    const posts = calls.filter((call) => call.method === 'POST');
    expect(posts.map((call) => call.path)).toEqual(['/api/owner/confirmation', '/api/owner/recovery/lost/cancel']);
    expect(posts[0]!.body).toEqual({ password: PASSWORD, code: CODE });
    expect(posts[1]!.body).toEqual({});

    // Nothing sensitive in the address, the page, or browser storage.
    expect(page.url()).not.toContain(PASSWORD);
    expect(page.url()).not.toContain(CODE);
    const stored = await page.evaluate(() => JSON.stringify({ l: { ...localStorage }, s: { ...sessionStorage }, c: document.cookie }));
    expect(stored).not.toContain(PASSWORD);
    expect(stored).not.toContain(CODE);
    expect(await page.content()).not.toContain(PASSWORD);
  });

  test('a double click sends the cancel once', async ({ page }) => {
    const calls = await stub(page, {
      [STATUS]: { body: { recovery: NOTICE } },
      [CONFIRM]: () => ({ body: { confirmedForSeconds: 600 } }),
      [CANCEL]: { body: { cancelled: true } },
    });
    await page.goto('/owner/recovery');
    const dialog = await openDialog(page);
    await dialog.getByLabel('Password').fill(PASSWORD);
    await dialog.getByLabel('Authenticator code').fill(CODE);
    await dialog.getByRole('button', { name: 'Confirm and cancel recovery' }).dblclick();
    await expect(page.getByRole('heading', { name: 'Cancelled' })).toBeVisible();
    expect(calls.filter((call) => call.path === '/api/owner/confirmation')).toHaveLength(1);
    expect(calls.filter((call) => call.path === '/api/owner/recovery/lost/cancel')).toHaveLength(1);
  });

  test('a wrong password or code gives one message that does not say which, clears the fields, and cancels nothing', async ({ page }) => {
    const calls = await stub(page, {
      [STATUS]: { body: { recovery: NOTICE } },
      [CONFIRM]: { status: 403, body: { error: 'confirmation_failed' } },
    });
    await page.goto('/owner/recovery');
    const dialog = await openDialog(page);
    await dialog.getByLabel('Password').fill(PASSWORD);
    await dialog.getByLabel('Authenticator code').fill(CODE);
    await dialog.getByRole('button', { name: 'Confirm and cancel recovery' }).click();
    await expect(dialog.getByRole('alert')).toContainText('The password or the code was not accepted');
    await expect(dialog.getByLabel('Password')).toHaveValue('');
    await expect(dialog.getByLabel('Authenticator code')).toHaveValue('');
    expect(calls.some((call) => call.path === '/api/owner/recovery/lost/cancel')).toBe(false);
    await expect(page.getByTestId('recovery-open')).toBeVisible();
  });

  test('too many tries shows the wait from the server', async ({ page }) => {
    await stub(page, {
      [STATUS]: { body: { recovery: NOTICE } },
      [CONFIRM]: { status: 429, body: { error: 'too_many_requests' }, headers: { 'retry-after': '900' } },
    });
    await page.goto('/owner/recovery');
    const dialog = await openDialog(page);
    await dialog.getByLabel('Password').fill(PASSWORD);
    await dialog.getByLabel('Authenticator code').fill(CODE);
    await dialog.getByRole('button', { name: 'Confirm and cancel recovery' }).click();
    await expect(dialog.getByRole('alert')).toContainText('about 15 minutes');
  });

  test('an expired confirmation is explained and the Owner can try again', async ({ page }) => {
    await stub(page, {
      [STATUS]: { body: { recovery: NOTICE } },
      [CONFIRM]: { body: { confirmedForSeconds: 600 } },
      [CANCEL]: { status: 403, body: { error: 'confirmation_required' } },
    });
    await page.goto('/owner/recovery');
    const dialog = await openDialog(page);
    await dialog.getByLabel('Password').fill(PASSWORD);
    await dialog.getByLabel('Authenticator code').fill(CODE);
    await dialog.getByRole('button', { name: 'Confirm and cancel recovery' }).click();
    await expect(dialog.getByRole('alert')).toContainText('The confirmation has expired');
    await expect(dialog.getByRole('button', { name: 'Confirm and cancel recovery' })).toBeDisabled();
  });

  test('"nothing to cancel" refreshes the page and says so', async ({ page }) => {
    let cancelAttempted = false;
    await stub(page, {
      [STATUS]: () => ({ body: { recovery: cancelAttempted ? null : NOTICE } }),
      [CONFIRM]: { body: { confirmedForSeconds: 600 } },
      [CANCEL]: () => {
        cancelAttempted = true;
        return { status: 409, body: { error: 'not_pending' } };
      },
    });
    await page.goto('/owner/recovery');
    const dialog = await openDialog(page);
    await dialog.getByLabel('Password').fill(PASSWORD);
    await dialog.getByLabel('Authenticator code').fill(CODE);
    await dialog.getByRole('button', { name: 'Confirm and cancel recovery' }).click();
    await expect(dialog.getByRole('alert')).toContainText('There is nothing to cancel');
    await expect(page.getByText('No recovery open')).toBeVisible();
  });

  test('a recovery that began applying meanwhile is reported as no longer cancellable', async ({ page }) => {
    let cancelAttempted = false;
    await stub(page, {
      [STATUS]: () => ({ body: { recovery: cancelAttempted ? APPLYING : NOTICE } }),
      [CONFIRM]: { body: { confirmedForSeconds: 600 } },
      [CANCEL]: () => {
        cancelAttempted = true;
        return { status: 409, body: { error: 'not_pending' } };
      },
    });
    await page.goto('/owner/recovery');
    const dialog = await openDialog(page);
    await dialog.getByLabel('Password').fill(PASSWORD);
    await dialog.getByLabel('Authenticator code').fill(CODE);
    await dialog.getByRole('button', { name: 'Confirm and cancel recovery' }).click();
    await expect(dialog.getByRole('alert')).toContainText('already being applied and can no longer be cancelled');
    await expect(page.getByTestId('recovery-open')).toContainText('Applying');
  });

  test('an unexpected cancel answer is not reported as cancelled', async ({ page }) => {
    await stub(page, {
      [STATUS]: { body: { recovery: NOTICE } },
      [CONFIRM]: { body: { confirmedForSeconds: 600 } },
      [CANCEL]: { status: 200, body: {} },
    });
    await page.goto('/owner/recovery');
    const dialog = await openDialog(page);
    await dialog.getByLabel('Password').fill(PASSWORD);
    await dialog.getByLabel('Authenticator code').fill(CODE);
    await dialog.getByRole('button', { name: 'Confirm and cancel recovery' }).click();
    await expect(dialog.getByRole('alert')).toContainText('Nothing was confirmed as cancelled');
    await expect(page.getByRole('heading', { name: 'Cancelled' })).toHaveCount(0);
  });

  test('Escape and "Keep it" close the dialog without sending anything', async ({ page }) => {
    const calls = await stub(page, { [STATUS]: { body: { recovery: NOTICE } } });
    await page.goto('/owner/recovery');
    let dialog = await openDialog(page);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: 'Cancel this recovery' })).toBeFocused();
    dialog = await openDialog(page);
    await dialog.getByRole('button', { name: 'Keep it, go back' }).click();
    await expect(dialog).toBeHidden();
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(0);
  });

  test('a failed refresh when the tab regains focus does not destroy the open dialog or what was typed', async ({ page }) => {
    let failNext = false;
    await stub(page, {
      [STATUS]: () => (failNext ? { status: 500, body: { error: 'internal_error' } } : { body: { recovery: NOTICE } }),
    });
    await page.goto('/owner/recovery');
    const dialog = await openDialog(page);
    await dialog.getByLabel('Password').fill(PASSWORD);
    failNext = true;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForTimeout(300);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('Password')).toHaveValue(PASSWORD);
    await expect(page.getByTestId('recovery-open')).toBeVisible();
  });

  test('a signed-in account that is not the Owner is told so, not that its session ended', async ({ page }) => {
    await stub(page, { [STATUS]: { status: 403, body: { error: 'forbidden' } } });
    await page.goto('/owner/recovery');
    await expect(page.getByRole('alert')).toContainText('for the Owner account only');
    await expect(page.getByRole('link', { name: 'Sign in again' })).toHaveCount(0);
  });

  test('a refused cancel (not the Owner) is not shown as an ended session', async ({ page }) => {
    await stub(page, {
      [STATUS]: { body: { recovery: NOTICE } },
      [CONFIRM]: { body: { confirmedForSeconds: 600 } },
      [CANCEL]: { status: 403, body: { error: 'forbidden' } },
    });
    await page.goto('/owner/recovery');
    const dialog = await openDialog(page);
    await dialog.getByLabel('Password').fill(PASSWORD);
    await dialog.getByLabel('Authenticator code').fill(CODE);
    await dialog.getByRole('button', { name: 'Confirm and cancel recovery' }).click();
    await expect(dialog.getByRole('alert')).toContainText('not allowed to cancel a recovery');
  });

  test('the warning bar goes away when a later check is refused', async ({ page }) => {
    let refuse = false;
    await stub(page, {
      'GET /api/session': { body: OWNER },
      'GET /api/owner/accounts': { body: { accounts: [], invitations: [] } },
      [STATUS]: () => (refuse ? { status: 401, body: { error: 'unauthorized' } } : { body: { recovery: NOTICE } }),
    });
    await page.goto('/owner/accounts');
    await expect(page.getByTestId('recovery-banner')).toBeVisible();
    refuse = true;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.getByTestId('recovery-banner')).toHaveCount(0);
  });

  test('the warning bar shows on the accounts page while a recovery is open, and not otherwise', async ({ page }) => {
    await stub(page, {
      'GET /api/session': { body: OWNER },
      'GET /api/owner/accounts': { body: { accounts: [], invitations: [] } },
      [STATUS]: { body: { recovery: NOTICE } },
    });
    await page.goto('/owner/accounts');
    const bar = page.getByTestId('recovery-banner');
    await expect(bar).toContainText('An Owner recovery is open on the server');
    await expect(bar.getByRole('link', { name: 'See the recovery status' })).toHaveAttribute('href', '/owner/recovery');

    const quiet = await page.context().newPage();
    await stub(quiet, {
      'GET /api/session': { body: OWNER },
      'GET /api/owner/accounts': { body: { accounts: [], invitations: [] } },
      [STATUS]: { body: { recovery: null } },
    });
    await quiet.goto('/owner/accounts');
    await expect(quiet.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(quiet.getByTestId('recovery-banner')).toHaveCount(0);
  });

  test('the warning bar stays hidden when the status cannot be read, and the page still works', async ({ page }) => {
    await stub(page, {
      'GET /api/session': { body: OWNER },
      'GET /api/owner/accounts': { body: { accounts: [], invitations: [] } },
      [STATUS]: { status: 500, body: { error: 'internal_error' } },
    });
    await page.goto('/owner/accounts');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByTestId('recovery-banner')).toHaveCount(0);
  });

  test('the account page shows the bar too', async ({ page }) => {
    await stub(page, { 'GET /api/session': { body: OWNER }, [STATUS]: { body: { recovery: SKIPPED } } });
    await page.goto('/account');
    await expect(page.getByTestId('recovery-banner')).toBeVisible();
  });

  test('has no horizontal scroll at any supported width', async ({ page }) => {
    await stub(page, { [STATUS]: { body: { recovery: NOTICE } } });
    await page.goto('/owner/recovery');
    await expect(page.getByTestId('recovery-open')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    const dialog = await openDialog(page);
    await expect(dialog).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
});
