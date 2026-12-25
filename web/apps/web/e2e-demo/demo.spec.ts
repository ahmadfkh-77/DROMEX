import { readFileSync } from 'node:fs';

import { expect, test, type BrowserContext, type Page } from '@playwright/test';

import { createLostRecoveryStore } from '../../api/src/auth/lost-recovery.ts';
import { createSecurityAudit } from '../../api/src/auth/security-audit.ts';
import { TotpSequence } from '../../api/tests/helpers/totp.ts';
import {
  GENERIC_CODE_MESSAGE,
  GENERIC_CREDENTIALS_MESSAGE,
  RATE_LIMITED_MESSAGE,
  account,
  envValue,
  newSession,
  quietForRateLimit,
  signIn,
  submitCode,
  submitPassword,
  useSeededSession,
  wrongCode,
} from '../e2e-real/support.ts';
import { board, closeEvidence, flow, hide, pool_, safeRows, sql, step, writeReport } from './recorder.ts';

/**
 * A guided demonstration, in the order the Owner asked for. Every account,
 * password and authenticator is synthetic and exists only in this run's
 * disposable database. Nothing here asserts a pass for the project: it records
 * what happened, and proof stays with the normal tests.
 *
 * The phone and the laptop are played by a page that sends what the apps send;
 * the apps themselves are not here. Staff sign-in, which a real server starts
 * without, is switched on for this run only (playwright.demo.config.ts).
 *
 * The real rate limit allows 5 sign-ins a minute, so the refusals come first
 * and a quiet minute follows.
 */

const owner = account('OWNER');
const adminA = account('ADMIN_A');
const adminB = account('ADMIN_B');
for (const who of [owner, adminA, adminB]) {
  for (const value of [who.password, who.password.split(' ').pop(), who.totpSecret]) hide(value);
}
hide(envValue('DROMEX_E2E_ADMIN_A_SESSION_COOKIE').split('=').slice(1).join('='));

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

const bodyText = async (page: Page): Promise<string> => (await page.locator('body').innerText()).replace(/\s+/g, ' ').trim().slice(0, 260);

/** What the phone is told, in the words the server uses. */
const reasonOf = (answer: Answer): string => (typeof answer.body['reason'] === 'string' ? answer.body['reason'] : 'no reason given');

test('guided demonstration', async ({ browser }) => {
  const contexts: BrowserContext[] = [];
  const session = async () => {
    const s = await newSession(browser);
    // Without a limit, one missing button would use up the whole run.
    s.context.setDefaultTimeout(15_000);
    contexts.push(s.context);
    return s;
  };

  try {
    const paper = (await session()).page;
    const phone = (await session()).page;
    await phone.goto('/sign-in');

    // ---- 1. Owner activation ---------------------------------------------------------------------
    flow('1. Owner activation');
    await step('The server is up and its database is empty of people', 'INFO', 'The server answers, and its tables exist.', async () => {
      const visit = await get(phone, '/api/session');
      need({ 'signed-out visit': [visit.status, 401] });
      return {
        observed: 'The sign-in page loaded. The session route answered 401 to a visitor who is not signed in.',
        page: phone,
        evidence: () => sql("SELECT count(*)::int AS dromex_tables FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE 'dromex\\_%'"),
      };
    });

    const screens = JSON.parse(readFileSync(envValue('DEMO_ACTIVATION'), 'utf8')) as Array<{ title: string; text: string }>;
    for (const screen of screens) {
      await step(screen.title, 'NEW', 'The real activation screens, answered by a scripted person in the throwaway database. The real command stays switched off and was not run.', async () => {
        await board(paper, 'terminal', screen.title, screen.text);
        need({ refused: [screen.text.includes('NOT refused'), false] });
        return { observed: screen.text.replace(/\s+/g, ' ').slice(0, 260), page: paper };
      });
    }
    /** Photographs rows of the throwaway database. */
    const rowsBoard = async (title: string, observed: string, rows: string) => {
      await board(paper, 'rows', title, rows);
      return { observed, page: paper, evidence: async () => rows };
    };
    await step('What the server now holds', 'INFO', 'One active Owner with an authenticator, and two other made-up accounts.', async () =>
      rowsBoard(
        'Accounts after the activation',
        'The Owner came from the activation above; Admin A and Admin B were made by the test helpers.',
        await sql(
          `SELECT split_part(u.email, '-', 1) || CASE WHEN p.is_owner THEN '' ELSE '-' || split_part(u.email, '-', 2) END AS account, p.status, p.is_owner AS owner,
                  EXISTS (SELECT 1 FROM "twoFactor" t WHERE t."userId" = u.id) AS has_authenticator
             FROM dromex_principal p JOIN "user" u ON u.id = p.user_id ORDER BY p.is_owner DESC, 1`,
        ),
      ),
    );

    // ---- 2. Sign-in and its limit ----------------------------------------------------------------
    flow('2. Sign-in on the website');
    const wrong = (await session()).page;
    await step('Wrong password', 'NEW', 'One general message that does not say which part was wrong.', async () => {
      await submitPassword(wrong, owner.email, `${owner.password}x`);
      await wrong.getByText(GENERIC_CREDENTIALS_MESSAGE).waitFor();
      return { observed: `The page showed: "${GENERIC_CREDENTIALS_MESSAGE}"`, page: wrong };
    }, wrong);

    const disabled = (await session()).page;
    await step('A disabled account', 'NEW', 'The right password of a disabled account gets the same general message.', async () => {
      await submitPassword(disabled, adminB.email, adminB.password);
      await disabled.getByText(GENERIC_CREDENTIALS_MESSAGE).waitFor();
      return { observed: 'The same general message as a wrong password.', page: disabled };
    }, disabled);

    const badCode = (await session()).page;
    await step('Right password, wrong authenticator code', 'NEW', 'The code is refused and nobody is signed in.', async () => {
      await submitPassword(badCode, owner.email, owner.password);
      await badCode.getByLabel('Authenticator code').waitFor();
      await submitCode(badCode, wrongCode(owner.totpSecret!));
      await badCode.getByText(GENERIC_CODE_MESSAGE).waitFor();
      return {
        observed: `The page showed: "${GENERIC_CODE_MESSAGE}"`,
        page: badCode,
        evidence: () => sql('SELECT count(*)::int AS sessions_of_the_owner FROM session WHERE "userId" = $1', [owner.id]),
      };
    }, badCode);

    const adminTry = (await session()).page;
    await step('An Admin with the right password cannot open the website', 'NEW', 'The website is only for the Owner (DEC-703), so the Admin gets the general message.', async () => {
      await submitPassword(adminTry, adminA.email, adminA.password);
      await adminTry.getByText(GENERIC_CREDENTIALS_MESSAGE).waitFor();
      need({ session: [(await get(adminTry, '/api/session')).status, 401] });
      return { observed: 'The general message, and there is no session.', page: adminTry };
    }, adminTry);

    await step('Too many tries in a minute', 'NEW', 'After 5 tries in a minute the page says to wait, and for how long.', async () => {
      let last = '';
      for (let i = 0; i < 4 && !last.includes(RATE_LIMITED_MESSAGE); i += 1) {
        await submitPassword(adminTry, adminA.email, `${adminA.password}x`);
        await adminTry.waitForTimeout(900);
        last = await bodyText(adminTry);
      }
      need({ 'limit message shown': [last.includes(RATE_LIMITED_MESSAGE), true] });
      return { observed: last, page: adminTry };
    }, adminTry);

    // ---- 3. Not the Owner -------------------------------------------------------------------------
    flow('3. Somebody who is not the Owner');
    const adminWithSession = await session();
    await useSeededSession(adminWithSession.context, 'ADMIN_A');
    const admin = adminWithSession.page;
    for (const [title, path, words] of [
      ['An Admin who has a session is refused on Accounts', '/owner/accounts', 'Only the Owner can manage accounts.'],
      ['An Admin who has a session is refused on Devices', '/owner/devices', 'Only the Owner can see and remove devices.'],
      ['An Admin who has a session is refused on Recovery', '/owner/recovery', 'This page is for the Owner account only.'],
    ] as const) {
      await step(title, 'NEW', 'The session was made by a test helper, because the website gives an Admin none. The page and the server both refuse.', async () => {
        await admin.goto(path);
        await admin.getByText(words).waitFor({ timeout: 15_000 });
        const routes = { '/owner/accounts': '/api/owner/people', '/owner/devices': '/api/owner/devices', '/owner/recovery': '/api/owner/recovery/lost' } as const;
        const answer = await get(admin, routes[path]);
        need({ 'server answer': [answer.status, 403] });
        return { observed: `The page showed: "${words}" The server itself answered 403 (not allowed).`, page: admin };
      }, admin);
    }

    // ---- 4. Accounts and permissions --------------------------------------------------------------
    flow('4. Accounts and permissions on the dashboard');
    const people = (await session()).page;
    const button = (name: string) => people.getByRole('button', { name, exact: true });
    const fillConfirmation = async (reason?: string) => {
      if (reason !== undefined) await people.getByLabel('Reason').fill(reason);
      await people.getByLabel('Your password').fill(owner.password);
      await people.getByLabel('Code from your authenticator').fill(await owner.totp!.next());
    };
    const confirmChange = async (name: string, reason?: string) => {
      await fillConfirmation(reason);
      await button(name).click();
    };
    /** Reads the password that is shown once. It is covered on pictures and never written down. */
    const readPassword = async (): Promise<string> => {
      const made = (await people.getByTestId('one-time-password').innerText()).trim();
      hide(made);
      need({ 'a strong password was made': [/^[A-Za-z0-9]{5}(-[A-Za-z0-9]{5}){3}$/.test(made), true] });
      return made;
    };
    const handedOver = async () => {
      await people.getByLabel('I have written it down or given it to them').check();
      await button('Done').click();
    };
    /** The person's page, once it has loaded. */
    const personShown = () => people.getByRole('heading', { level: 2, name: 'History' }).waitFor();
    const openPerson = async () => {
      await people.goto('/owner/accounts');
      await people.getByRole('link', { name: /Test Person/ }).click();
      await personShown();
    };

    await step('A quiet minute, because of the sign-in limit', 'INFO', 'The limit is real, so the demonstration waits it out.', async () => {
      await quietForRateLimit();
      return { observed: 'Waited 62 seconds.' };
    });
    await step('The Owner signs in with password and code', 'NEW', 'The Owner reaches the account page and is shown as Owner.', async () => {
      await signIn(people, owner);
      await people.getByText('Owner', { exact: true }).waitFor();
      return { observed: await bodyText(people), page: people };
    }, people);

    let password = '';
    await step('Add a person: name and sign-in name', 'NEW', 'No email address and no invitation: only a name and a short sign-in name.', async () => {
      await people.goto('/owner/accounts');
      await button('Add person').click();
      await people.getByLabel('Full name').fill('Test Person');
      await people.getByLabel('Sign-in name').fill('test-person');
      return { observed: 'The form is filled in. The server will make the first password.', page: people };
    }, people);
    await step('Add a person: the Owner confirms', 'NEW', 'Password and a new code are asked before the account is made.', async () => {
      await button('Continue').click();
      await people.getByRole('heading', { level: 1, name: 'Add Test Person?' }).waitFor();
      return { observed: await bodyText(people), page: people };
    }, people);
    await step('Add a person: the first password is shown once', 'NEW', 'It works for 72 hours. It is covered in this public picture.', async () => {
      await confirmChange('Create account');
      await people.getByRole('heading', { level: 1, name: 'Password for Test Person' }).waitFor();
      password = await readPassword();
      return {
        observed: 'A strong password was made and shown. It is not in this report.',
        page: people,
        evidence: () => sql('SELECT sign_in_name, completed_at IS NOT NULL AS account_complete FROM dromex_person'),
      };
    }, people);
    await step('Tick what the person may do', 'NEW', 'Everything starts unticked. Ticking an action also ticks View. Changes are marked.', async () => {
      await handedOver();
      await people.getByRole('heading', { name: 'What may this person do?' }).waitFor();
      await people.getByRole('radio', { name: 'All projects, new ones too' }).check();
      const area = (name: string) => people.getByRole('group', { name, exact: true });
      await expect(area('Fuel').getByRole('checkbox', { name: 'Record fill' })).not.toBeChecked();
      await expect(people.getByRole('checkbox', { checked: true })).toHaveCount(0);
      await area('Fuel').getByRole('checkbox', { name: 'Record fill' }).check();
      await area('Company loads').getByRole('checkbox', { name: 'Create' }).check();
      await expect(area('Fuel').getByRole('checkbox', { name: 'View' })).toBeChecked();
      await expect(area('Company loads').getByRole('checkbox', { name: 'View' })).toBeChecked();
      return { observed: 'Two ticks were set by hand, and View was ticked by itself in both rows.', page: people };
    }, people);
    await step('Permissions: the Owner sees what will be allowed and confirms', 'NEW', 'A list of what changes, a reason, the password and a code.', async () => {
      await button('Review and save').click();
      await people.getByRole('heading', { level: 1, name: 'Save permissions for Test Person?' }).waitFor();
      return { observed: await bodyText(people), page: people };
    }, people);
    await step('Permissions are saved', 'NEW', 'The person page shows what the person may do, and the history shows who changed it and why.', async () => {
      await confirmChange('Save permissions', 'Demonstration: records fuel and loads');
      await people.getByText('Permissions saved.').waitFor();
      await personShown();
      return { observed: await bodyText(people), page: people, evidence: () => sql('SELECT version, all_projects, permissions FROM dromex_person_permission_set') };
    }, people);
    await step('Ready-made roles', 'NOT BUILT', 'A role such as "Fuel worker" that ticks a set of boxes at once. The Owner put it off until the ticks themselves are proven.', async () => ({
      observed: 'There is no role to choose. Each person gets their own ticks. The picture shows the page of the person.',
      page: people,
    }));
    await step('Choosing single projects', 'NOT BUILT', 'Giving a person only some projects.', async () => ({
      observed: 'Only "No projects" and "All projects" can be chosen. The page itself says that single projects come later.',
      page: people,
    }));

    // ---- 5. Devices -------------------------------------------------------------------------------
    flow('5. Signing in on a phone, and its key');
    let codes: TotpSequence | null = null;
    /** What the apps do: name and password, then one code. The first time also connects the authenticator. */
    const signInOn = async (device: string, platform: 'android' | 'windows') => {
      const first = await post(phone, '/api/device/sign-in', { name: 'test-person', password });
      need({ 'name and password': [first.status, 200] });
      const setup = first.body['setup'] as { key: string } | null;
      if (setup !== null) {
        hide(setup.key);
        codes = new TotpSequence(setup.key);
      }
      const second = await post(phone, setup === null ? '/api/device/sign-in/code' : '/api/device/sign-in/setup', {
        signIn: first.body['signIn'],
        ...(setup === null ? {} : { password }),
        code: await codes!.next(),
        device: { name: device, platform, heldBy: null, hasRecords: false },
      });
      const key = String(second.body['credential'] ?? '');
      hide(key);
      need({ code: [second.status, 201], 'device key received': [key !== '', true] });
      return { key, firstTime: setup !== null };
    };
    const contact = async (key: string) => {
      const answer = await post(phone, '/api/device/credential', { credential: key });
      const next = String(answer.body['credential'] ?? '');
      hide(next);
      return { answer, next };
    };
    const told = async (title: string, lines: string[]) => {
      await board(paper, 'messages', title, lines.join('\n'));
      return { observed: lines.join(' '), page: paper };
    };
    let phoneKey = '';
    let laptopKey = '';

    await step('First sign-in on a phone connects an authenticator', 'NEW', 'Name, first password, then a code from the authenticator just connected. The phone gets its own key.', async () => {
      const done = await signInOn('Demo phone', 'android');
      phoneKey = done.key;
      const website = await get(phone, '/api/session');
      need({ 'first time': [done.firstTime, true], 'website stays closed to the phone': [website.status, 401] });
      return {
        ...(await told('First sign-in on a phone', [
          'Phone:  name "test-person" and the first password',
          'Server: right. Connect an authenticator first (the key was sent, not shown here)',
          'Phone:  the password again, a code from that authenticator, "Demo phone", Android',
          'Server: signed in. Here is a key for this phone only (not shown here)',
          'Phone:  tries the Owner website with it',
          `Server: ${website.status}, not signed in. A phone key never opens the website`,
        ])),
        evidence: () => safeRows('dromex_device', 'id DESC', 5),
      };
    });
    await step('The Owner sees the phone on the Devices page', 'NEW', 'Whose device it is, what it is and when it last connected.', async () => {
      await people.goto('/owner/devices');
      await people.getByText('Demo phone').first().waitFor();
      return { observed: await bodyText(people), page: people };
    }, people);

    let oldKey = '';
    await step('The phone swaps its key', 'NEW', 'At each contact the phone gets a new key. If the answer got lost, the old key gives the same new key again, for 15 minutes.', async () => {
      oldKey = phoneKey;
      const first = await contact(oldKey);
      const again = await contact(oldKey);
      need({ first: [first.answer.status, 200], again: [again.answer.status, 200], 'a different key': [first.next !== oldKey, true], 'the same new key': [again.next === first.next, true] });
      phoneKey = first.next;
      return {
        ...(await told('The phone swaps its key', [
          'Phone:  shows its key',
          'Server: right. Here is your next key',
          'Phone:  "I never got the answer", shows the old key again',
          'Server: here is the same next key again. Nothing was lost',
        ])),
        evidence: () => sql('SELECT id, name, credential_generation AS key_number, rotated_at AS key_swapped_at, revoked_at FROM dromex_device ORDER BY id'),
      };
    });
    await step('The old key after 15 minutes', 'NEW', 'The old key is refused; the new one goes on working.', async () => {
      // The 15 minutes are not waited out: the time of the swap is moved back in the disposable database.
      await pool_().query("UPDATE dromex_device SET rotated_at = rotated_at - interval '16 minutes' WHERE name = 'Demo phone' AND revoked_at IS NULL");
      const late = await contact(oldKey);
      const current = await contact(phoneKey);
      need({ 'old key': [late.answer.status, 401], 'new key': [current.answer.status, 200] });
      phoneKey = current.next;
      return told('The old key, 16 minutes after the swap', [
        '(The clock of this one device was moved back 16 minutes in the throwaway database.)',
        'Phone:  shows the old key',
        `Server: refused (${late.answer.status}, "${reasonOf(late.answer)}")`,
        'Phone:  shows the new key',
        'Server: right. Here is your next key',
      ]);
    });
    await step('A made-up key', 'NEW', 'Refused, without saying why.', async () => {
      const bad = await contact('not-a-real-key');
      need({ 'made-up key': [bad.answer.status, 401], reason: [reasonOf(bad.answer), 'no reason given'] });
      return told('A stranger tries a made-up key', ['Stranger: shows a made-up key', `Server:   refused (${bad.answer.status}, ${reasonOf(bad.answer)})`]);
    });

    await step('A copied older key stops the phone for safety', 'NEW', 'A key from two swaps ago can only be a copy, so the server stops that phone at once.', async () => {
      const copy = await contact(oldKey);
      const own = await contact(phoneKey);
      need({ 'the copy': [copy.answer.status, 401], 'the phone itself': [own.answer.status, 401] });
      await people.goto('/owner/devices');
      await people.getByText('Stopped for safety').waitFor();
      return { observed: `The copy was refused and the phone must sign in again. ${await bodyText(people)}`, page: people };
    }, people);

    // ---- 6. Signing somebody out everywhere ---------------------------------------------------------
    flow('6. Force sign-out everywhere');
    await step('The person signs in again on the phone, and on a laptop', 'NEW', 'Two devices are signed in. The Owner sees both.', async () => {
      phoneKey = (await signInOn('Demo phone', 'android')).key;
      laptopKey = (await signInOn('Demo laptop', 'windows')).key;
      await openPerson();
      await people.getByText('Demo laptop').first().waitFor();
      return { observed: await bodyText(people), page: people };
    }, people);
    await step('A new password signs the person out everywhere', 'NEW', 'The Owner makes a new password. Both devices stop at their next contact.', async () => {
      await button('Make a new password').click();
      await confirmChange('Make new password');
      await people.getByRole('heading', { level: 1, name: 'Password for Test Person' }).waitFor();
      password = await readPassword();
      await handedOver();
      await people.getByText('New password made.').waitFor();
      await personShown();
      return { observed: await bodyText(people), page: people };
    }, people);
    await step('What the two devices are told', 'NEW', 'Both are refused, and told that the password was changed.', async () => {
      const [a, b] = [await contact(phoneKey), await contact(laptopKey)];
      need({ phone: [a.answer.status, 401], laptop: [b.answer.status, 401], 'phone reason': [reasonOf(a.answer), 'password_changed'], 'laptop reason': [reasonOf(b.answer), 'password_changed'] });
      return told('After the new password', [`Phone:  shows its key. Server: refused, "${reasonOf(a.answer)}"`, `Laptop: shows its key. Server: refused, "${reasonOf(b.answer)}"`]);
    });
    await step('Taking a permission away also signs the person out everywhere', 'NEW', 'The person signed in again. The Owner unticks "Record fill" and is warned before saving.', async () => {
      phoneKey = (await signInOn('Demo phone', 'android')).key;
      await openPerson();
      await button('Change permissions').click();
      await people.getByRole('group', { name: 'Fuel', exact: true }).getByRole('checkbox', { name: 'Record fill' }).uncheck();
      await button('Review and save').click();
      await people.getByText('Test Person will be signed out everywhere.').waitFor();
      return { observed: await bodyText(people), page: people };
    }, people);
    await step('What the phone is told after the permission change', 'NEW', 'It must sign in again, so that it learns the new permissions.', async () => {
      await confirmChange('Save permissions', 'Demonstration: no longer records fuel');
      await people.getByText('Permissions saved.').waitFor();
      await personShown();
      const after = await contact(phoneKey);
      need({ phone: [after.answer.status, 401], reason: [reasonOf(after.answer), 'sign_in_again'] });
      return told('After a permission was taken away', [`Phone:  shows its key. Server: refused, "${reasonOf(after.answer)}"`]);
    });
    await step('A plain "Sign out everywhere" button for one person', 'NOT BUILT', 'Signing somebody out without changing the password or a permission.', async () => {
      await expect(people.getByRole('button', { name: /sign.* out/i })).toHaveCount(0);
      return {
        observed: 'The dashboard has no such button. Today it happens together with a new password, a permission taken away, an authenticator reset or a deactivation. The picture shows every button of the page.',
        page: people,
      };
    });

    flow('7. Removing a device and deactivating a person');
    await step('The Owner removes the phone', 'NEW', 'The confirmation says clearly that the device is not erased.', async () => {
      phoneKey = (await signInOn('Demo phone', 'android')).key;
      await people.goto('/owner/devices');
      await button('Remove Demo phone').click();
      await people.getByText('It does not erase the device.').waitFor();
      return { observed: await bodyText(people), page: people };
    }, people);
    await step('The Devices page after removing', 'NEW', 'Devices that stopped stay in the list, with the reason.', async () => {
      await confirmChange('Remove device');
      await people.getByText('Demo phone was removed.').waitFor();
      await people.getByRole('list', { name: 'No longer signed in' }).waitFor();
      const after = await contact(phoneKey);
      need({ phone: [after.answer.status, 401], reason: [reasonOf(after.answer), 'removed'] });
      return { observed: `The phone's next contact was refused, "${reasonOf(after.answer)}". ${await bodyText(people)}`, page: people, evidence: () => safeRows('dromex_device', 'id DESC', 6) };
    }, people);
    await step('The Owner deactivates the person', 'NEW', 'With a reason. Nothing is deleted, and the phone locks at its next contact.', async () => {
      phoneKey = (await signInOn('Demo phone', 'android')).key;
      await openPerson();
      await button('Deactivate').click();
      await confirmChange('Deactivate', 'Demonstration: left the company');
      await people.getByText('Deactivated.', { exact: true }).waitFor();
      await personShown();
      const after = await contact(phoneKey);
      need({ phone: [after.answer.status, 401], reason: [reasonOf(after.answer), 'deactivated'] });
      return { observed: `The phone's next contact was refused, "${reasonOf(after.answer)}". ${await bodyText(people)}`, page: people };
    }, people);
    await step('The Owner reactivates the person', 'NEW', 'Always with a new password, and the authenticator is connected again.', async () => {
      await button('Reactivate').click();
      await confirmChange('Reactivate', 'Demonstration: came back');
      await people.getByRole('heading', { level: 1, name: 'Password for Test Person' }).waitFor();
      password = await readPassword();
      await handedOver();
      await people.getByText('Reactivated with a new password.').waitFor();
      await personShown();
      return { observed: await bodyText(people), page: people };
    }, people);

    // ---- 8. Owner recovery --------------------------------------------------------------------------
    flow('8. Owner recovery');
    await step('A recovery is started on the server', 'NEW', 'Made by a test helper in the throwaway database. The real command stays switched off and was not run.', async () => {
      const { rows } = await pool_().query<{ name: string }>('SELECT name FROM "user" WHERE id = $1', [owner.id]);
      const started = await createLostRecoveryStore(pool_(), createSecurityAudit(pool_())).start({ userId: owner.id, name: rows[0]!.name }, 'INC-20000101-01');
      need({ start: [started.ok, true] });
      return rowsBoard('An open recovery', 'The server holds one open recovery, with a wait of 24 hours.', await safeRows('dromex_lost_recovery', '1 DESC', 3));
    });
    await step('The red warning bar', 'NEW', 'It stands on every Owner page while a recovery is open.', async () => {
      await people.goto('/owner/accounts');
      const bar = people.getByTestId('recovery-banner');
      await bar.waitFor({ timeout: 15_000 });
      await people.getByRole('list', { name: 'People' }).waitFor();
      return { observed: `The bar showed: "${(await bar.innerText()).replace(/\s+/g, ' ')}"`, page: people };
    }, people);
    await step('The recovery page', 'NEW', 'When it started, the earliest moment it can be applied, what then happens, and a Cancel button.', async () => {
      await people.getByRole('link', { name: 'See the recovery status' }).click();
      await button('Cancel this recovery').waitFor({ timeout: 15_000 });
      return { observed: await bodyText(people), page: people };
    }, people);
    await step('Cancelling asks for the password and a code', 'NEW', 'A dialog, so that somebody at an open laptop cannot cancel it.', async () => {
      await button('Cancel this recovery').click();
      const dialog = people.getByRole('dialog');
      await expect(dialog.getByLabel('Password')).toHaveValue('');
      await expect(dialog.getByLabel('Authenticator code')).toHaveValue('');
      return { observed: 'The dialog is open and both fields are empty.', page: people };
    }, people);
    await step('The recovery is cancelled', 'NEW', 'The page says so, and the red bar is gone.', async () => {
      const dialog = people.getByRole('dialog');
      await dialog.getByLabel('Password').fill(owner.password);
      await dialog.getByLabel('Authenticator code').fill(await owner.totp!.next());
      await dialog.getByRole('button', { name: 'Confirm and cancel recovery' }).click();
      await people.getByText('The recovery was cancelled.').waitFor({ timeout: 15_000 });
      return { observed: await bodyText(people), page: people, evidence: () => safeRows('dromex_lost_recovery', '1 DESC', 3) };
    }, people);
    await step('No warning bar any more', 'NEW', 'The Owner pages look as before.', async () => {
      await people.goto('/owner/accounts');
      await people.getByRole('list', { name: 'People' }).waitFor();
      await expect(people.getByTestId('recovery-banner')).toHaveCount(0);
      return { observed: 'The bar is gone.', page: people };
    }, people);

    // ---- 9. What goes, and what is missing ------------------------------------------------------------
    flow('9. Still in the code, or still missing');
    const visitor = (await session()).page;
    await step('Reset a password by email', 'OLD (to be removed)', 'The sign-in page still offers it, although DROMEX sends no email (DEC-573). Nothing was sent.', async () => {
      await visitor.goto('/sign-in');
      await visitor.getByRole('link', { name: 'Forgot password?' }).click();
      await visitor.getByRole('heading', { level: 1 }).waitFor();
      return { observed: await bodyText(visitor), page: visitor };
    }, visitor);
    await step('Join by an invitation link', 'OLD (to be removed)', 'The page for emailed invitations still opens. People are added on the dashboard now.', async () => {
      await visitor.goto('/invitation');
      await visitor.getByRole('heading', { level: 1 }).waitFor();
      return { observed: await bodyText(visitor), page: visitor };
    }, visitor);
    await step('The activity log page', 'NOT BUILT', 'A page on the dashboard that shows who did what.', async () =>
      rowsBoard('The trail the server keeps', 'There is no such page. The server does keep the trail; these are its newest rows.', await safeRows('dromex_audit_event', 'id DESC', 25)),
    );
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
    await closeEvidence();
    writeReport();
  }
});
