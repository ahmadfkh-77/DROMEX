import { test, type BrowserContext, type Page } from '@playwright/test';

import { createLostRecoveryStore } from '../../api/src/auth/lost-recovery.ts';
import { createSecurityAudit } from '../../api/src/auth/security-audit.ts';
import {
  GENERIC_CREDENTIALS_MESSAGE,
  RATE_LIMITED_MESSAGE,
  account,
  newSession,
  quietForRateLimit,
  signIn,
  submitCode,
  submitPassword,
  wrongCode,
} from '../e2e-real/support.ts';
import { closeEvidence, pool_, safeRows, sql, step, writeReport } from './recorder.ts';

/**
 * A guided demonstration, in the order an Owner would meet the system. Every
 * account, password and authenticator is synthetic and exists only in this
 * run's disposable database. Nothing here asserts a pass for the project: it
 * records what happened.
 *
 * The real rate limit allows 5 sign-in requests and 5 verify requests a minute
 * for the one client, so the steps are grouped into two windows with a quiet
 * minute between them.
 */

const owner = account('OWNER');
const adminA = account('ADMIN_A');
const adminB = account('ADMIN_B');
const adminC = account('ADMIN_C');
const adminD = account('ADMIN_D');

interface Answer {
  status: number;
  body: Record<string, unknown>;
}

/**
 * Sent by the page itself, not by Playwright's request client: the session
 * cookie is Secure and that client does not send it over plain http, so every
 * Owner request would look signed out. Chrome does send it on loopback.
 */
async function call(page: Page, method: 'GET' | 'POST', path: string, json?: unknown): Promise<Answer> {
  return page.evaluate(
    async ({ method: verb, path: target, json: payload }) => {
      const response = await fetch(target, {
        method: verb,
        credentials: 'same-origin',
        cache: 'no-store',
        headers: payload === undefined ? undefined : { 'content-type': 'application/json' },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      });
      const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      return { status: response.status, body };
    },
    { method, path, json },
  );
}

const post = (page: Page, path: string, json: unknown): Promise<Answer> => call(page, 'POST', path, json);
const get = (page: Page, path: string): Promise<Answer> => call(page, 'GET', path);

/** Throws, so the step is recorded as failed, unless every answer is the expected one. */
function need(checks: Record<string, [actual: unknown, expected: unknown]>): void {
  const wrong = Object.entries(checks).filter(([, [actual, expected]]) => actual !== expected);
  if (wrong.length > 0) {
    throw new Error(wrong.map(([name, [actual, expected]]) => `${name}: got ${String(actual)}, expected ${String(expected)}`).join('; '));
  }
}

const bodyText = async (page: Page): Promise<string> => (await page.locator('body').innerText()).replace(/\s+/g, ' ').trim().slice(0, 220);

test('guided demonstration', async ({ browser }) => {
  const contexts: BrowserContext[] = [];
  const session = async () => {
    const s = await newSession(browser);
    contexts.push(s.context);
    return s;
  };

  try {
    // ---- Server health and what the database holds -------------------------------------------
    const anon = await session();
    await step('Server is up and the database has its tables', 'INFO', 'The health and ready checks answer, and the DROMEX tables exist.', async () => {
      await anon.page.goto('/sign-in');
      const health = await get(anon.page, '/api/session');
      return {
        observed: `The sign-in page loaded. A signed-out visit to the session route answered ${health.status}.`,
        page: anon.page,
        evidence: () => sql("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE 'dromex\\_%' ORDER BY 1"),
      };
    });

    await step('The fake accounts that exist (names only)', 'INFO', 'One Owner, three Admins and one disabled account, all synthetic.', async () => ({
      observed: 'Five synthetic accounts were seeded: Owner, Admin A, Admin B (disabled), Admin C, Admin D (no authenticator yet).',
      evidence: () =>
        sql(
          `SELECT split_part(u.email, '-', 1) AS account, p.status, p.is_owner AS owner,
                  EXISTS (SELECT 1 FROM "twoFactor" t WHERE t."userId" = u.id) AS has_authenticator
             FROM dromex_principal p JOIN "user" u ON u.id = p.user_id ORDER BY p.is_owner DESC, 1`,
        ),
    }));

    // ---- Window 1: refusals and the Admin -----------------------------------------------------
    const wrong = await session();
    await step('Wrong password is refused with one general message', 'NEW', 'A wrong password shows the same message for every case, and says nothing about which part was wrong.', async () => {
      await submitPassword(wrong.page, owner.email, `${owner.password}x`);
      await wrong.page.getByText(GENERIC_CREDENTIALS_MESSAGE).waitFor();
      return { observed: `The page showed: "${GENERIC_CREDENTIALS_MESSAGE}"`, page: wrong.page };
    });

    const disabled = await session();
    await step('A disabled account cannot sign in, and looks the same as a wrong password', 'NEW', 'Admin B (disabled) gets the same general message.', async () => {
      await submitPassword(disabled.page, adminB.email, adminB.password);
      await disabled.page.getByText(GENERIC_CREDENTIALS_MESSAGE).waitFor();
      return { observed: `The page showed the same general message as a wrong password.`, page: disabled.page };
    });

    const wrongCodeSession = await session();
    await step('Right password, wrong authenticator code', 'NEW', 'The code is refused with a general message and no session is created.', async () => {
      await submitPassword(wrongCodeSession.page, adminC.email, adminC.password);
      await wrongCodeSession.page.getByLabel('Authenticator code').waitFor();
      await submitCode(wrongCodeSession.page, wrongCode(adminC.totpSecret!));
      await wrongCodeSession.page.waitForTimeout(1500);
      return {
        observed: await bodyText(wrongCodeSession.page),
        page: wrongCodeSession.page,
        evidence: () => sql(`SELECT count(*)::int AS sessions_for_admin_c FROM session WHERE "userId" = '${adminC.id}'`),
      };
    });

    const adminSession = await session();
    await step('An Admin signs in, then is refused every Owner page and route', 'NEW', 'The Admin sees their own account page, and the Owner pages and routes answer "not allowed".', async () => {
      await signIn(adminSession.page, adminA);
      const account_ = await bodyText(adminSession.page);
      const accounts = await get(adminSession.page, '/api/owner/accounts');
      const devices = await get(adminSession.page, '/api/owner/devices');
      const recovery = await get(adminSession.page, '/api/owner/recovery/lost');
      need({ accounts: [accounts.status, 403], devices: [devices.status, 403], recovery: [recovery.status, 403] });
      await adminSession.page.goto('/owner/recovery');
      await adminSession.page.getByText('This page is for the Owner account only.').waitFor({ timeout: 15_000 });
      return {
        observed: `Owner routes answered: accounts ${accounts.status}, devices ${devices.status}, recovery ${recovery.status}. The Owner recovery page showed: ${await bodyText(adminSession.page)}. Their own page began: ${account_.slice(0, 80)}`,
        page: adminSession.page,
      };
    });

    // ---- Window 2: the Owner ------------------------------------------------------------------
    await step('Quiet minute for the real sign-in limit', 'INFO', 'The limit allows 5 sign-ins a minute; the demo waits so the next group can run.', async () => {
      await quietForRateLimit();
      return { observed: 'Waited 62 seconds.' };
    });

    const ownerSession = await session();
    await step('Owner signs in with password and authenticator code', 'NEW', 'The Owner reaches their account page and is shown as Owner.', async () => {
      await signIn(ownerSession.page, owner);
      return {
        observed: await bodyText(ownerSession.page),
        page: ownerSession.page,
        evidence: () => sql(`SELECT event_type, outcome, actor_name FROM dromex_audit_event ORDER BY id DESC LIMIT 8`),
      };
    });

    await step('The accounts page (Owner dashboard)', 'OLD (to be removed)', 'Lists the accounts. It was built for the invitation design, which the Owner has replaced (DEC-573, DEC-578).', async () => {
      await ownerSession.page.goto('/owner/accounts');
      await ownerSession.page.waitForTimeout(2000);
      return { observed: await bodyText(ownerSession.page), page: ownerSession.page };
    });

    await step('Disable and re-enable an account, and force sign-out', 'NEW', 'The Owner disables Admin C with a reason, enables it again, and ends every session of Admin A.', async () => {
      const r = ownerSession.page;
      const off = await post(r, `/api/owner/accounts/${adminC.id}/disable`, { reason: 'Demonstration: left the company' });
      const on = await post(r, `/api/owner/accounts/${adminC.id}/enable`, { reason: 'Demonstration: came back' });
      const out = await post(r, `/api/owner/accounts/${adminA.id}/sessions/revoke-all`, {});
      need({ disable: [off.status, 200], enable: [on.status, 200], 'sign-out everywhere': [out.status, 200] });
      return {
        observed: `Disable answered ${off.status}, enable ${on.status}, sign-out-everywhere ${out.status}.`,
        evidence: () => safeRows('dromex_account_status_change', '1 DESC', 6),
      };
    });

    await step('The Admin who was signed out everywhere is refused next time', 'NEW', 'Admin A\'s next request fails because their sessions were ended.', async () => {
      need({ session: [(await get(adminSession.page, '/api/session')).status, 401] });
      await adminSession.page.goto('/account');
      await adminSession.page.waitForTimeout(1500);
      return { observed: `The session route answered 401. The page showed: ${await bodyText(adminSession.page)}`, page: adminSession.page };
    });

    await step('Create accounts, roles and permissions on the dashboard', 'NOT BUILT', 'The Owner creates an account with a generated password and ticks permissions (DEC-573, DEC-702, DEC-707).', async () => ({
      observed: 'There is no create-account screen, no roles and no permission ticks yet. Invitations and emailed password reset still exist in the code but are being replaced.',
    }));

    await step('Devices and Activity screens', 'NOT BUILT', 'A Devices screen and a read-only Activity log on the dashboard (DEC-701).', async () => ({
      observed: 'Neither screen exists yet. The data does exist on the server and is shown below as server-side evidence.',
      evidence: () => safeRows('dromex_audit_event', 'id DESC', 12),
    }));

    // ---- Owner recovery -----------------------------------------------------------------------
    await step('A recovery is started on the server (disposable database only)', 'NEW', 'The server records a pending recovery. The command itself stays switched off; the demo uses the same code path in the disposable database.', async () => {
      const name = (await pool_().query<{ name: string }>('SELECT name FROM "user" WHERE id = $1', [owner.id])).rows[0]!.name;
      const store = createLostRecoveryStore(pool_(), createSecurityAudit(pool_()));
      const result = await store.start({ userId: owner.id, name }, 'INC-20000101-01');
      need({ start: [result.ok, true] });
      return { observed: 'Start answered: recorded as pending.', evidence: () => safeRows('dromex_lost_recovery', '1 DESC', 3) };
    });

    await step('Red warning bar on the Owner pages while a recovery is open', 'NEW', 'The Owner account page shows a red bar with a link to the recovery page.', async () => {
      await ownerSession.page.goto('/account');
      await ownerSession.page.getByTestId('recovery-banner').waitFor({ timeout: 15_000 });
      return { observed: `The bar showed: ${(await ownerSession.page.getByTestId('recovery-banner').innerText()).replace(/\s+/g, ' ')}`, page: ownerSession.page };
    });

    await step('Recovery status page shows the 24-hour wait', 'NEW', 'The page shows when it started, the earliest time it can be applied, and a Cancel button.', async () => {
      await ownerSession.page.goto('/owner/recovery');
      await ownerSession.page.getByRole('button', { name: 'Cancel this recovery' }).waitFor({ timeout: 15_000 });
      return { observed: await bodyText(ownerSession.page), page: ownerSession.page };
    });

    await step('Cancel the recovery with password and authenticator code', 'NEW', 'The dialog asks for both again; after a correct answer the recovery is cancelled and the bar goes away.', async () => {
      const p = ownerSession.page;
      await p.getByRole('button', { name: 'Cancel this recovery' }).click();
      const dialog = p.getByRole('dialog');
      await dialog.getByLabel('Password').fill(owner.password);
      await dialog.getByLabel('Authenticator code').fill(await owner.totp!.next());
      await dialog.getByRole('button', { name: 'Confirm and cancel recovery' }).click();
      await p.getByText('The recovery was cancelled.').waitFor({ timeout: 15_000 });
      return { observed: await bodyText(p), page: p, evidence: () => safeRows('dromex_lost_recovery', '1 DESC', 3) };
    });

    await step('Apply in progress blocks every sign-in (DEC-714)', 'INFO', 'While an apply runs, no new session is created.', async () => ({
      observed: 'Not repeated here: this needs the switched-off apply command. It is proven by the server tests (GitHub run 43, commit 54e9872).',
    }));

    // ---- Devices -------------------------------------------------------------------------------
    let credential = '';
    let deviceId = '';
    await step('Sign in on a phone (name, password, one code)', 'NEW', 'The Owner signs in on a phone with one code, for that device only. The phone receives its own key and nothing that opens the website (DEC-717).', async () => {
      const phone = anon.page;
      const first = await post(phone, '/api/device/sign-in', { name: owner.email, password: owner.password });
      const second = await post(phone, '/api/device/sign-in/code', {
        signIn: first.body['signIn'],
        code: await owner.totp!.next(),
        device: { name: 'Demo phone', platform: 'android', heldBy: null, hasRecords: false },
      });
      credential = String(second.body['credential'] ?? '');
      deviceId = credential.split('.')[1] ?? '';
      const website = await get(phone, '/api/session');
      need({ password: [first.status, 200], code: [second.status, 201], 'key received': [credential !== '', true], 'website session on the phone': [website.status, 401] });
      return {
        observed: `Name and password answered ${first.status}; the code answered ${second.status}. The device key was received (not shown). The website still answers ${website.status} to that phone.`,
        evidence: () => safeRows('dromex_device', '1 DESC', 5),
      };
    });

    await step('Device swaps its key, and the old key still works for a short window', 'NEW', 'The device exchanges its key for a new one. Repeating the exchange with the old key within 15 minutes returns the same new key (DEC-712).', async () => {
      const device = anon.page;
      const first = await post(device, '/api/device/credential', { credential });
      const newKey = String(first.body['credential'] ?? '');
      const again = await post(device, '/api/device/credential', { credential });
      const same = String(again.body['credential'] ?? '') === newKey && newKey !== '';
      need({ first: [first.status, 200], again: [again.status, 200], 'same new key': [same, true] });
      credential = newKey;
      return {
        observed: `First exchange answered ${first.status}; repeating with the old key answered ${again.status} and ${same ? 'returned the same new key' : 'did NOT return the same new key'}. Old-key refusal after 15 minutes is not waited out here.`,
        evidence: () => safeRows('dromex_device', '1 DESC', 5),
      };
    });

    await step('A device with a wrong key is refused', 'NEW', 'A made-up key is refused with no detail.', async () => {
      const bad = await post(anon.page, '/api/device/credential', { credential: 'not-a-real-key' });
      need({ 'made-up key': [bad.status, 401] });
      return { observed: `Answered ${bad.status}. Android and Windows handling of a refused key is not built yet (condition on DEC-712).` };
    });

    const owner2 = await session();
    await step('Owner signs in again and removes the device', 'NEW', 'After a fresh password and code, the Owner revokes the phone, and its key stops working.', async () => {
      await signIn(owner2.page, owner);
      const r = owner2.page;
      const list = await get(r, '/api/owner/devices');
      const confirm = await post(r, '/api/owner/confirmation', { password: owner.password, code: await owner.totp!.next() });
      const revoke = await post(r, `/api/owner/devices/${deviceId}/revoke`, {});
      const after = await post(anon.page, '/api/device/credential', { credential });
      need({ list: [list.status, 200], confirmation: [confirm.status, 200], revoke: [revoke.status, 200], 'removed key': [after.status, 401] });
      return {
        observed: `List answered ${list.status}; confirmation ${confirm.status}; revoke ${revoke.status}. The removed device's key then answered ${after.status}.`,
        evidence: () => safeRows('dromex_device', '1 DESC', 5),
      };
    });

    const noAuth = await session();
    await step('An account with no authenticator yet', 'INFO', 'Admin D has a password but no authenticator. See what the person is told.', async () => {
      await submitPassword(noAuth.page, adminD.email, adminD.password);
      await noAuth.page.waitForTimeout(1500);
      return { observed: await bodyText(noAuth.page), page: noAuth.page };
    });

    // ---- The sign-in limit ----------------------------------------------------------------------
    const burst = await session();
    await step('Too many wrong passwords in a minute', 'NEW', 'After the allowed number of attempts, the page says to wait and no more attempts are counted until the wait ends.', async () => {
      let last = '';
      for (let i = 0; i < 5; i += 1) {
        await submitPassword(burst.page, adminC.email, `${adminC.password}x`);
        await burst.page.waitForTimeout(700);
        last = await bodyText(burst.page);
        if (last.includes(RATE_LIMITED_MESSAGE)) break;
      }
      need({ 'limit message shown': [last.includes(RATE_LIMITED_MESSAGE), true] });
      return {
        observed: `The page showed: "${RATE_LIMITED_MESSAGE}"`,
        page: burst.page,
        evidence: () => sql('SELECT count(*)::int AS password_attempts_recorded FROM dromex_password_attempt'),
      };
    });

    await step('The activity trail the server kept during this demo', 'INFO', 'Every sign-in, refusal, device and recovery action left a row. A dashboard Activity screen would show these.', async () => ({
      observed: 'Read from the disposable database. No password, code or key appears in it.',
      evidence: () => safeRows('dromex_audit_event', 'id DESC', 25),
    }));
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
    await closeEvidence();
    writeReport();
  }
});
