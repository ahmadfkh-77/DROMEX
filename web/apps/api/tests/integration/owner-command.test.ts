import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import type { AuthSettings } from '../../src/auth/config.ts';
import { runOwnerCommand } from '../../src/provisioning/owner-command.ts';
import { buildServer } from '../../src/server.ts';
import { SECRET_FILES } from '../../src/setup/secrets.ts';
import { cookiePair, migrateAuthSchema } from '../helpers/auth-fixtures.ts';
import { settle, syntheticAuthSettings, syntheticSecret } from '../helpers/auth-settings.ts';
import { createEphemeralDatabase, type EphemeralDatabase } from '../helpers/db.ts';
import { personAtScreen, type Answer } from '../helpers/person-at-screen.ts';
import { TotpSequence } from '../helpers/totp.ts';

/**
 * The whole life of the Owner's account through the one typed command, with the
 * same settings as on the real server (DEC-727): the account is made, the
 * authenticator is lost, everything is lost. Only the lock is opened here, and
 * the only real sign-in is the one of the website. Everything is made up.
 */

const WEBSITE = 'https://owner.example.test';
const NAME = 'river-lamp-47@synthetic.invalid';
const PASSWORD = 'a synthetic first passphrase';
const NEW_PASSWORD = 'a synthetic second passphrase';
const CTRL_C = '\u0003';

let database: EphemeralDatabase;
let pool: Pool;
let settings: AuthSettings;
const secret = syntheticSecret();
let totp: TotpSequence;
let codes: string[] = [];

/** The key that is on the screen, as somebody types it into the app. */
function keyOn(screen: string): string {
  const found = [...screen.matchAll(/^ {4}((?:[A-Z2-7]{4} )+[A-Z2-7]{1,4})$/gm)].at(-1)?.[1];
  if (found === undefined) throw new Error('no key on the screen');
  return found.replaceAll(' ', '');
}
const codesOn = (screen: string) => [...screen.matchAll(/^ {2}[ 1]\d\. ([0-9A-Z]{4}(?:-[0-9A-Z]{4}){5})$/gm)].map((found) => found[1]!);

/** The first code of a new key; later ones come out of the same app. */
const newKey: Answer = (screen) => {
  totp = new TotpSequence(keyOn(screen));
  return totp.next();
};
const oldKey: Answer = () => totp.next();

async function owner(action: string, ...answers: Array<readonly [string, Answer]>) {
  const person = personAtScreen(answers);
  const address = new URL(database.uri);
  address.password = '';
  const said = { stdout: '', stderr: '' };
  const code = await runOwnerCommand(
    [action, '--secrets-folder', '/made-up/secrets', '--database-url', address.toString(), '--website', WEBSITE],
    { stdout: { write: (chunk) => (said.stdout += chunk) }, stderr: { write: (chunk) => (said.stderr += chunk) } },
    {
      unlocked: true,
      terminal: person.terminal,
      readSecret: (_name, path) => (path.endsWith(SECRET_FILES.master) ? inject('databasePasswords').master : `1:${secret}`),
    },
  );
  const screen = person.screen();
  const all = `${screen}${said.stdout}${said.stderr}`;
  for (const unseen of [PASSWORD, NEW_PASSWORD, secret, inject('databasePasswords').master, 'otpauth']) expect(all).not.toContain(unseen);
  expect(person.left(), all).toEqual([]);
  return { code, screen, ...said };
}

let visitor = 0;
/** What the website says to somebody who signs in with this password and the app of now. */
async function websiteTakes(password: string): Promise<{ status: number; session: string }> {
  const remoteAddress = `198.51.100.${(visitor += 1)}`;
  const headers = { origin: WEBSITE, 'content-type': 'application/json' };
  const app = await buildServer({ databaseUrl: database.serverUri, auth: settings });
  try {
    const first = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', remoteAddress, headers, payload: { email: NAME, password } });
    if (first.statusCode !== 200) return { status: first.statusCode, session: '' };
    const challenge = cookiePair(headersOf(first), 'two_factor');
    const second = await app.inject({ method: 'POST', url: '/api/auth/two-factor/verify-totp', remoteAddress, headers: { ...headers, cookie: challenge }, payload: { code: await totp.next() } });
    return { status: second.statusCode, session: second.statusCode === 200 ? cookiePair(headersOf(second), 'session_token') : '' };
  } finally {
    await settle();
    await app.close();
  }
}
async function websiteSays(session: string): Promise<number> {
  const app = await buildServer({ databaseUrl: database.serverUri, auth: settings });
  try {
    return (await app.inject({ method: 'GET', url: '/api/session', headers: { origin: WEBSITE, cookie: session } })).statusCode;
  } finally {
    await settle();
    await app.close();
  }
}
function headersOf(response: { headers: Record<string, unknown> }): Headers {
  const headers = new Headers();
  for (const cookie of [response.headers['set-cookie']].flat()) if (typeof cookie === 'string') headers.append('set-cookie', cookie);
  return headers;
}

const DRAFT = [
  ['Your name: ', 'Example Owner'],
  ['Choose one that nobody can guess: ', NAME],
  ['Your password, 15 signs or more', PASSWORD],
  ['The same password again', PASSWORD],
] as const;
const WHOLE_NAME = ['Type the whole sign-in name: ', NAME] as const;
const CODE = 'The code that the app shows now: ';
const DEVICES = ['type TWO DEVICES ENROLLED: ', 'TWO DEVICES ENROLLED'] as const;
const RECORDED = ['type CODES RECORDED: ', 'CODES RECORDED'] as const;

beforeAll(async () => {
  settings = syntheticAuthSettings({ environment: 'production', baseURL: WEBSITE, trustedOrigins: [WEBSITE], secrets: [{ version: 1, value: secret }] });
  database = await createEphemeralDatabase();
  pool = new Pool({ connectionString: database.uri, max: 2 });
  await migrateAuthSchema(pool);
});

afterAll(async () => {
  await settle();
  await pool?.end();
  await database?.drop();
});

describe('sudo dromex owner create', () => {
  it('makes nothing usable when somebody stops half way', async () => {
    const wrong = ['Please type exactly these words, TWO DEVICES ENROLLED: ', 'yes'] as const;
    const { code, stderr } = await owner('create', ...DRAFT, [CODE, newKey], ['type TWO DEVICES ENROLLED: ', 'yes'], wrong, wrong);
    expect(code).toBe(1);
    expect(stderr).toBe('Stopped. There is no Owner account yet. To go on, run the same command again.\n');
    expect((await websiteTakes(PASSWORD)).status).not.toBe(200);
  });

  it('goes on with the same command, and the Owner can sign in', async () => {
    const { code, screen, stdout } = await owner('create', ...DRAFT, [CODE, oldKey], DEVICES, RECORDED);
    expect(code).toBe(0);
    expect(stdout).toBe(`Done. Your Owner account is ready.\nClose this window now. Then sign in at ${WEBSITE}\n`);
    codes = codesOn(screen);
    expect(codes).toHaveLength(10);
    // The last thing that happens to the screen: it is wiped.
    expect(screen.trimEnd().endsWith('[2J\u001b[3J\u001b[H')).toBe(true);
    const signedIn = await websiteTakes(PASSWORD);
    expect(signedIn.status).toBe(200);
    expect(await websiteSays(signedIn.session)).toBe(200);
  });

  it('asks nothing when there is an Owner already', async () => {
    expect(await owner('create')).toEqual({ code: 1, screen: '', stdout: '', stderr: 'There is already an Owner account. Nothing was changed.\n' });
  });
});

describe('sudo dromex owner new-authenticator', () => {
  it('refuses a wrong password, and changes nothing', async () => {
    const { code, stderr } = await owner('new-authenticator', WHOLE_NAME, ['Your password', 'a synthetic wrong passphrase']);
    expect(code).toBe(1);
    expect(stderr).toMatch(/^That password is not right\. Nothing was changed\./);
    expect((await websiteTakes(PASSWORD)).status).toBe(200);
  });

  it('shows one recovery code that was not used yet', async () => {
    const { code, screen, stdout, stderr } = await owner(
      'new-authenticator',
      WHOLE_NAME,
      ['Your password', PASSWORD],
      ['or NO AUTHENTICATOR AVAILABLE: ', 'NO AUTHENTICATOR AVAILABLE'],
      ['To see it, type SHOW ONE CODE: ', 'SHOW ONE CODE'],
    );
    expect({ code, stdout, stderr }).toEqual({ code: 0, stdout: '', stderr: '' });
    expect(codes).toContain(/^ {4}([0-9A-Z]{4}(?:-[0-9A-Z]{4}){5})$/m.exec(screen)?.[1]);
    expect(screen).toContain(`Now open ${WEBSITE} and choose "Lost your authenticator?".`);
  });

  it('gives a new authenticator and new codes to whoever still has the old one', async () => {
    const before = totp.secret;
    const { code, screen, stdout } = await owner(
      'new-authenticator',
      WHOLE_NAME,
      ['Your password', PASSWORD],
      ['Type AUTHENTICATOR AVAILABLE', 'AUTHENTICATOR AVAILABLE'],
      ['The code that the old app shows now: ', oldKey],
      [CODE, newKey],
      DEVICES,
      RECORDED,
    );
    expect(code).toBe(0);
    expect(stdout).toBe(`Done. Your new authenticator works.\nClose this window now. Then sign in at ${WEBSITE}\n`);
    expect(totp.secret).not.toBe(before);
    expect(codesOn(screen).filter((one) => codes.includes(one))).toEqual([]);
    expect((await websiteTakes(PASSWORD)).status).toBe(200);
  });
});

describe('sudo dromex owner lost-everything', () => {
  const START = [WHOLE_NAME, ['To begin, type START OWNER RECOVERY: ', 'START OWNER RECOVERY'], ['A number for this event', 'INC-20000101-01']] as const;

  it('writes it down, changes nothing, and cannot be finished before 24 hours', async () => {
    const { session } = await websiteTakes(PASSWORD);
    const { code, screen } = await owner('lost-everything', ...START);
    expect(code).toBe(0);
    expect(screen).toMatch(/\nIt is written down\. Your account has not changed yet\.\nYou can finish it after \d+ [A-Z][a-z]+ \d{4}, \d\d:\d\d UTC, with: sudo dromex owner finish\n/);
    expect(await websiteSays(session)).toBe(200);

    const early = await owner('finish');
    expect(early).toMatchObject({ code: 1, screen: '' });
    expect(early.stderr).toMatch(/^The 24 hours are not over yet\. You can finish it after .* UTC\. Nothing was changed\.\n$/);
    expect((await owner('lost-everything', ...START)).stderr).toMatch(/^This was begun already\./);
  });

  it('can be stopped, and then there is nothing to finish', async () => {
    const STOP = [WHOLE_NAME, ['To stop it, type CANCEL OWNER RECOVERY: ', 'CANCEL OWNER RECOVERY']] as const;
    const stopped = await owner('stop', ...STOP);
    expect(stopped.code).toBe(0);
    expect(stopped.screen).toContain('\nIt is stopped. Your account was not changed.\n');
    expect(await owner('stop', ...STOP)).toMatchObject({ code: 1, stderr: 'There is nothing to stop. Nothing was changed.\n' });
    expect(await owner('finish')).toMatchObject({ code: 1, screen: '' });
  });

  it('gives a new password after the wait, and says how to go on when the second half is stopped', async () => {
    const { session } = await websiteTakes(PASSWORD);
    expect((await owner('lost-everything', ...START)).code).toBe(0);
    // The day passes without a clock.
    await pool.query(`UPDATE dromex_lost_recovery SET started_at = started_at - interval '25 hours', not_before = not_before - interval '25 hours' WHERE state = 'pending'`);

    const { code, screen, stderr } = await owner(
      'finish',
      WHOLE_NAME,
      ['To go on, type REPLACE OWNER LOGIN: ', 'REPLACE OWNER LOGIN'],
      ['Your new password, 15 signs or more', NEW_PASSWORD],
      ['The same password again', NEW_PASSWORD],
      [CODE, CTRL_C],
    );
    expect(code).toBe(1);
    expect(screen).toContain('\nThe new password is saved. Everybody who used your account is signed out.\nNow the new authenticator.\n');
    expect(stderr).toMatch(/Your new password is saved\. For the new authenticator: sudo dromex owner new-authenticator\n$/);
    expect(await websiteSays(session)).not.toBe(200);
  });

  it('is complete with the new authenticator, and the old password is worth nothing', async () => {
    const { code } = await owner('new-authenticator', WHOLE_NAME, ['Your password', NEW_PASSWORD], [CODE, newKey], DEVICES, RECORDED);
    expect(code).toBe(0);
    expect((await websiteTakes(PASSWORD)).status).toBe(401);
    expect((await websiteTakes(NEW_PASSWORD)).status).toBe(200);
  });

  it('does everything in one go when the wait is skipped', async () => {
    expect((await owner('lost-everything', ...START)).code).toBe(0);
    const skipped = await owner('skip-wait', WHOLE_NAME, ['To go on, type SKIP THE 24 HOUR WAIT: ', 'SKIP THE 24 HOUR WAIT']);
    expect(skipped.screen).toContain('\nThe wait is skipped. Your account has not changed yet.\nTo finish it now: sudo dromex owner finish\n');
    const { code, stdout } = await owner(
      'finish',
      WHOLE_NAME,
      ['To go on, type REPLACE OWNER LOGIN: ', 'REPLACE OWNER LOGIN'],
      ['Your new password, 15 signs or more', PASSWORD],
      ['The same password again', PASSWORD],
      [CODE, newKey],
      DEVICES,
      RECORDED,
    );
    expect(code).toBe(0);
    expect(stdout).toMatch(/^Done\. Your new authenticator works\./);
    expect((await websiteTakes(PASSWORD)).status).toBe(200);
    expect((await owner('finish')).stderr).toMatch(/^There is nothing to finish\./);
  });
});
