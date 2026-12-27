import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createAuthOptions } from '../../src/auth/config.ts';
import { loadRuntimeConfig } from '../../src/config/runtime.ts';
import { SECRET_FILES, SERVER_GROUP } from '../../src/setup/secrets.ts';
import { runSetupCommand, type SetupMachine } from '../../src/setup/setup-command.ts';

const COMMAND = fileURLToPath(new URL('../../src/setup/setup-command.ts', import.meta.url));
const LINUX = process.platform !== 'win32';

let folder: string;
let given: Array<{ file: string; group: number }>;
const at = (name: string) => join(folder, name);

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'dromex-setup-'));
  given = [];
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(folder, { recursive: true, force: true });
});

/** As the administrator of a Linux machine, without being one: handing over a file is only written down. */
const administrator: SetupMachine = {
  isAdministrator: () => true,
  giveToGroup: async (path, group) => void given.push({ file: path.split(/[\\/]/).at(-1)!, group }),
};

async function run(argv: string[], machine: SetupMachine = administrator) {
  const out = { stdout: '', stderr: '' };
  const code = await runSetupCommand(
    argv,
    { stdout: { write: (chunk: string) => (out.stdout += chunk) }, stderr: { write: (chunk: string) => (out.stderr += chunk) } },
    machine,
  );
  return { code, ...out, all: `${out.stdout}${out.stderr}` };
}

const secretsIn = (where: string) => Object.fromEntries(readdirSync(where).map((name) => [name, readFileSync(join(where, name), 'utf8')]));
const make = (machine?: SetupMachine) => run(['make-secrets', '--secrets-folder', at('secrets')], machine);

describe('making the secrets', () => {
  it('makes all six, each different, and shows none', async () => {
    const result = await make();

    expect(result).toMatchObject({ code: 0, stderr: '' });
    const secrets = secretsIn(at('secrets'));
    expect(Object.keys(secrets).sort()).toEqual(Object.values(SECRET_FILES).sort());
    expect(new Set(Object.values(secrets)).size).toBe(6);
    for (const [file, secret] of Object.entries(secrets)) {
      // 52 signs out of 32 are 260 bits. Never 0 next to O, or 1 next to l: two of them are copied on paper.
      expect(secret).toMatch(file === SECRET_FILES.backup ? /^[0-9a-hjkmnp-tv-z]{28}$/ : /^(1:)?[0-9a-hjkmnp-tv-z]{52}$/);
      expect(result.all).not.toContain(secret.replace('1:', ''));
    }
    expect(readdirSync(folder)).toEqual(['secrets']);
  });

  it('makes other ones every time', async () => {
    await make();
    const first = Object.values(secretsIn(at('secrets')));
    rmSync(at('secrets'), { recursive: true });
    await make();
    for (const secret of Object.values(secretsIn(at('secrets')))) expect(first).not.toContain(secret);
  });

  it('makes secrets that the real server accepts', async () => {
    await make();
    const config = loadRuntimeConfig(
      {
        DATABASE_URL: 'postgresql://dromex_server@database:5432/dromex',
        DATABASE_PASSWORD_FILE: SECRET_FILES.server,
        DROMEX_ENVIRONMENT: 'production',
        DROMEX_AUTH_SECRETS_FILE: SECRET_FILES.auth,
        DROMEX_AUTH_BASE_URL: 'https://owner.example.test',
        DROMEX_AUTH_TRUSTED_ORIGINS: 'https://owner.example.test',
        DROMEX_FRONT_DOOR: '172.30.0.2',
        DROMEX_APP_ORIGIN: 'https://app.example.test',
        DROMEX_LOGO_FOLDER: '/logos',
      },
      (_name, file) => readFileSync(join(at('secrets'), file), 'utf8'),
    );
    const database = new Pool({ max: 1 });
    expect(() => createAuthOptions({ ...config.auth, database })).not.toThrow();
    await database.end();
  });

  it('lets the server read its own two, and only the administrator the others', async () => {
    await make();
    expect(given.sort((a, b) => a.file.localeCompare(b.file))).toEqual([
      { file: SECRET_FILES.auth, group: SERVER_GROUP },
      { file: SECRET_FILES.server, group: SERVER_GROUP },
    ]);
    if (LINUX) {
      expect(statSync(at('secrets')).mode & 0o777).toBe(0o700);
      for (const [who, file] of Object.entries(SECRET_FILES)) {
        expect(statSync(join(at('secrets'), file)).mode & 0o777, file).toBe(who === 'server' || who === 'auth' ? 0o440 : 0o400);
      }
    }
  });

  it('never replaces secrets that are there: a lost server secret locks everybody out', async () => {
    await make();
    const before = secretsIn(at('secrets'));
    const again = await make();

    expect(again.code).toBe(1);
    expect(again.stderr).toMatch(/already.*Nothing was changed/);
    expect(secretsIn(at('secrets'))).toEqual(before);
  });

  it('does not add to a folder that holds something else, or only some of them', async () => {
    mkdirSync(at('secrets'));
    writeFileSync(join(at('secrets'), SECRET_FILES.auth), 'made up, and still needed');

    expect((await make()).code).toBe(1);
    expect(secretsIn(at('secrets'))).toEqual({ [SECRET_FILES.auth]: 'made up, and still needed' });
  });

  it('leaves nothing behind when it cannot finish', async () => {
    const result = await make({
      ...administrator,
      giveToGroup: async () => {
        throw new Error(`made-up failure in ${folder}`);
      },
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/Nothing was changed/);
    expect(result.all).not.toContain('made-up failure');
    expect(readdirSync(folder)).toEqual([]);
  });

  it('needs the administrator, and a folder to put them in', async () => {
    const notAllowed = await make({ ...administrator, isAdministrator: () => false });
    expect(notAllowed.code).toBe(1);
    expect(notAllowed.stderr).toMatch(/administrator/);
    expect(readdirSync(folder)).toEqual([]);

    const nowhere = await run(['make-secrets', '--secrets-folder', join(at('missing'), 'secrets')]);
    expect(nowhere).toMatchObject({ code: 1, stdout: '' });
  });
});

describe('how the set-up command is typed', () => {
  const DATABASE = 'postgresql://postgres@database:5432/dromex';

  it('shows help and exits zero', async () => {
    for (const flag of ['--help', '-h']) {
      const result = await run([flag]);
      expect(result.code).toBe(0);
      expect(result.stdout).toMatch(/make-secrets .*prepare-database /s);
    }
  });

  it.each([
    [[], 'an action is required'],
    [['make-secrets', 'prepare-database'], 'only one action'],
    [['explode'], 'unrecognised argument'],
    [['make-secrets'], '--secrets-folder is required'],
    [['make-secrets', '--secrets-folder'], 'requires a value'],
    [['make-secrets', '--secrets-folder', '--help'], 'requires a value'],
    [['make-secrets', '--secrets-folder', '/a', '--secrets-folder', '/b'], 'only once'],
    [['make-secrets', '--secrets-folder', '/a', '--database-url', DATABASE], 'does not use --database-url'],
    [['prepare-database', '--secrets-folder', '/a'], '--database-url is required'],
    [['make-secrets', '--secrets-folder', 'secrets'], 'full path'],
    [['make-secrets', '--secrets-folder', '/a', '--from-paper', 'synthetic'], 'can only be yes'],
    [['end-sign-ins', '--secrets-folder', '/a', '--database-url', DATABASE], '--compare-with is required'],
    [['prepare-database', '--secrets-folder', '/a', '--database-url', DATABASE, '--compare-with', DATABASE], 'does not use --compare-with'],
    [['show-paper', '--secrets-folder', '/a', '--from-paper', 'yes'], 'does not use --from-paper'],
  ])('rejects bad usage %j with exit code 2, and does nothing', async (argv, message) => {
    const result = await run(argv);
    expect(result.code).toBe(2);
    expect(result.stderr.toLowerCase()).toContain(message);
    expect(result.stdout).toBe('');
  });

  it.each([
    'my-password-is-synthetic',
    '--password=synthetic',
    'postgresql://postgres:synthetic@database/dromex',
  ])('never repeats a refused argument', async (argument) => {
    const result = await run(['prepare-database', argument]);
    expect(result.code).toBe(2);
    expect(result.all).not.toContain('synthetic');
  });

  it.each([
    'postgresql://postgres:synthetic@database:5432/dromex',
    'postgresql://postgres@database:5432/dromex?password=synthetic',
    'synthetic',
    'mysql://synthetic@database/dromex',
  ])('refuses a database address with a password, or that is none, before it connects', async (address) => {
    const connect = vi.spyOn(Pool.prototype, 'connect');
    await make();
    const result = await run(['prepare-database', '--secrets-folder', at('secrets'), '--database-url', address]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('--database-url');
    expect(result.all).not.toContain('synthetic');
    expect(connect).not.toHaveBeenCalled();
  });

  it('takes no password in the second address either', async () => {
    const connect = vi.spyOn(Pool.prototype, 'connect');
    const result = await run(['end-sign-ins', '--secrets-folder', at('secrets'), '--database-url', DATABASE, '--compare-with', 'postgresql://postgres:synthetic@database/dromex']);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('--compare-with');
    expect(result.all).not.toContain('synthetic');
    expect(connect).not.toHaveBeenCalled();
  });

  it('refuses to prepare the database without the secrets, before it connects', async () => {
    const connect = vi.spyOn(Pool.prototype, 'connect');
    const result = await run(['prepare-database', '--secrets-folder', at('secrets'), '--database-url', DATABASE]);
    expect(result).toMatchObject({ code: 1, stdout: '' });
    expect(result.stderr).toMatch(LINUX ? /database-admin-password/ : /Linux/);
    expect(connect).not.toHaveBeenCalled();
  });

  it('runs with plain Node, and takes nothing from the environment', () => {
    const child = spawnSync(process.execPath, ['--experimental-strip-types', COMMAND, 'prepare-database'], {
      env: { PATH: process.env['PATH'] ?? '', DATABASE_URL: 'postgresql://postgres:synthetic@127.0.0.1:1/dromex', PGPASSWORD: 'synthetic' },
      encoding: 'utf8',
    });
    expect(child.status).toBe(2);
    expect(child.stderr).toContain('--secrets-folder is required');
    expect(`${child.stdout}${child.stderr}`).not.toContain('synthetic');
  });
});
