import { test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';

import { createLostRecoveryStore } from '../../api/src/auth/lost-recovery.ts';
import { createSecurityAudit } from '../../api/src/auth/security-audit.ts';
import {
  GENERIC_CREDENTIALS_MESSAGE,
  RATE_LIMITED_MESSAGE,
  TRUSTED_ORIGIN_HEADER,
  WEB_ORIGIN,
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

async function post(request: APIRequestContext, path: string, json: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await request.post(`${WEB_ORIGIN}${path}`, { data: json, headers: TRUSTED_ORIGIN_HEADER });
  let body: Record<string, unknown> = {};
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    /* no body */
  }
  return { status: response.status(), body };
}

async function get(request: APIRequestContext, path: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await request.get(`${WEB_ORIGIN}${path}`);
  let body: Record<string, unknown> = {};
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    /* no body */
  }
  return { status: response.status(), body };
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
      const health = await get(anon.context.request, '/api/session').catch(() => ({ status: 0, body: {} }));
      await anon.page.goto('/sign-in');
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
      const accounts = await get(adminSession.context.request, '/api/owner/accounts');
      const devices = await get(adminSession.context.request, '/api/owner/devices');
      const recovery = await get(adminSession.context.request, '/api/owner/recovery/lost');
      await adminSession.page.goto('/owner/recovery');
      await adminSession.page.waitForTimeout(1500);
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
      const r = ownerSession.context.request;
      const off = await post(r, `/api/owner/accounts/${adminC.id}/disable`, { reason: 'Demonstration: left the company' });
      const on = await post(r, `/api/owner/accounts/${adminC.id}/enable`, { reason: 'Demonstration: came back' });
      const out = await post(r, `/api/owner/accounts/${adminA.id}/sessions/revoke-all`, { reason: 'Demonstration: lost phone' });
      return {
        observed: `Disable answered ${off.status}, enable ${on.status}, sign-out-everywhere ${out.status}.`,
        evidence: () => sql('SELECT status, reason FROM dromex_account_status_change ORDER BY 1 DESC LIMIT 6').catch(() => safeRows('dromex_account_status_change', '1 DESC', 6)),
      };
    });

    await step('The Admin who was signed out everywhere is refused next time', 'NEW', 'Admin A\'s next request fails because their sessions were ended.', async () => {
      await adminSession.page.goto('/account');
      await adminSession.page.waitForTimeout(1500);
      return { observed: await bodyText(adminSession.page), page: adminSession.page };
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
      return { observed: `Start answered: ${result.ok ? 'recorded as pending' : result.error}.`, evidence: () => safeRows('dromex_lost_recovery', '1 DESC', 3) };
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
      await p.waitForTimeout(2500);
      return { observed: await bodyText(p), page: p, evidence: () => safeRows('dromex_lost_recovery', '1 DESC', 3) };
    });

    await step('Apply in progress blocks every sign-in (DEC-714)', 'INFO', 'While an apply runs, no new session is created.', async () => ({
      observed: 'Not repeated here: this needs the switched-off apply command. It is proven by the server tests (GitHub run 43, commit 54e9872).',
    }));

    // ---- Devices -------------------------------------------------------------------------------
    let credential = '';
    let deviceId = '';
    await step('Register a device (fresh password and code first)', 'NEW', 'The Owner confirms with password and code, registers a phone, and the device receives its own key. The Owner session then ends.', async () => {
      const r = ownerSession.context.request;
      const confirm = await post(r, '/api/owner/confirmation', { password: owner.password, code: await owner.totp!.next() });
      const reg = await post(r, '/api/owner/devices', { name: 'Demo phone', platform: 'android' });
      credential = String(reg.body['credential'] ?? '');
      deviceId = String(reg.body['deviceId'] ?? '');
      return {
        observed: `Confirmation answered ${confirm.status}; registration answered ${reg.status}. The device key was ${credential === '' ? 'not' : ''} received (not shown).`,
        evidence: () => safeRows('dromex_device', '1 DESC', 5),
      };
    });

    await step('Device swaps its key, and the old key still works for a short window', 'NEW', 'The device exchanges its key for a new one. Repeating the exchange with the old key within 15 minutes returns the same new key (DEC-712).', async () => {
      const device = anon.context.request;
      const first = await post(device, '/api/device/credential', { credential });
      const newKey = String(first.body['credential'] ?? '');
      const again = await post(device, '/api/device/credential', { credential });
      const same = String(again.body['credential'] ?? '') === newKey && newKey !== '';
      credential = newKey;
      return {
        observed: `First exchange answered ${first.status}; repeating with the old key answered ${again.status} and ${same ? 'returned the same new key' : 'did NOT return the same new key'}. Old-key refusal after 15 minutes is not waited out here.`,
        evidence: () => safeRows('dromex_device', '1 DESC', 5),
      };
    });

    await step('A device with a wrong key is refused', 'NEW', 'A made-up key is refused with no detail.', async () => {
      const bad = await post(anon.context.request, '/api/device/credential', { credential: 'not-a-real-key' });
      return { observed: `Answered ${bad.status}. Android and Windows handling of a refused key is not built yet (condition on DEC-712).` };
    });

    const owner2 = await session();
    await step('Owner signs in again and removes the device', 'NEW', 'After a fresh password and code, the Owner revokes the phone, and its key stops working.', async () => {
      await signIn(owner2.page, owner);
      const r = owner2.context.request;
      const list = await get(r, '/api/owner/devices');
      const confirm = await post(r, '/api/owner/confirmation', { password: owner.password, code: await owner.totp!.next() });
      const revoke = await post(r, `/api/owner/devices/${deviceId}/revoke`, {});
      const after = await post(anon.context.request, '/api/device/credential', { credential });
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
      return {
        observed: last.includes(RATE_LIMITED_MESSAGE) ? `The page showed: "${RATE_LIMITED_MESSAGE}"` : `The limit message was not reached; the page showed: ${last}`,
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
