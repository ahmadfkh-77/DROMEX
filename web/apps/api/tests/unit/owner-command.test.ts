import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { Client, Pool } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OWNER_COMMANDS_UNLOCKED } from '../../src/provisioning/lock.ts';
import { runOwnerCommand, type OwnerMachine } from '../../src/provisioning/owner-command.ts';
import { momentText } from '../../src/provisioning/owner-lost-recovery.ts';
import { fakeTerminal } from '../helpers/fake-terminal.ts';

const COMMAND = fileURLToPath(new URL('../../src/provisioning/owner-command.ts', import.meta.url));
const ACTIONS = ['create', 'new-authenticator', 'lost-everything', 'stop', 'skip-wait', 'finish'];
const DATABASE = 'postgresql://dromex_master@127.0.0.1:1/dromex';
const COMPLETE = ['--secrets-folder', '/made-up/secrets', '--database-url', DATABASE, '--website', 'https://owner.example.test'];
const LOCKED = 'This command is still locked. Nothing was changed.\n';

// Made-up values that must never be shown again.
const ARG_PASSWORD = 'synthetic argument phrase';
const ENV_PASSWORD = 'synthetic environment phrase';
const ARG_URL = 'postgresql://synthetic_user:synthetic_url_secret@127.0.0.1:1/synthetic_db';

async function run(argv: string[], machine?: OwnerMachine) {
  const out = { stdout: '', stderr: '' };
  const code = await runOwnerCommand(
    argv,
    { stdout: { write: (chunk: string) => (out.stdout += chunk) }, stderr: { write: (chunk: string) => (out.stderr += chunk) } },
    machine,
  );
  return { code, ...out, all: `${out.stdout}${out.stderr}` };
}

/** An unlocked command with somebody at the screen, and no secret to read. */
function unlocked(overrides: Partial<OwnerMachine> = {}): OwnerMachine {
  return {
    unlocked: true,
    terminal: fakeTerminal(),
    readSecret: () => {
      throw new Error('the secrets were read');
    },
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('the lock of the Owner commands (DEC-727)', () => {
  it('is closed until the Owner says yes', () => {
    expect(OWNER_COMMANDS_UNLOCKED).toBe(false);
  });

  it.each(ACTIONS)('%s says that it is locked, and reads, asks and connects to nothing', async (action) => {
    const connect = [vi.spyOn(Pool.prototype, 'connect'), vi.spyOn(Client.prototype, 'connect')];
    const readSecret = vi.fn();
    const terminal = fakeTerminal();

    expect(await run([action, ...COMPLETE], unlocked({ unlocked: false, readSecret, terminal }))).toEqual({ code: 1, stdout: '', stderr: LOCKED, all: LOCKED });
    expect(await run([action, ...COMPLETE])).toMatchObject({ code: 1, stderr: LOCKED });

    expect(readSecret).not.toHaveBeenCalled();
    expect(terminal.output.written).toBe('');
    for (const spy of connect) expect(spy).not.toHaveBeenCalled();
  });

  it('is not opened by an argument or by the environment, also as a real program', () => {
    const child = spawnSync(process.execPath, ['--experimental-strip-types', COMMAND, 'create', ...COMPLETE], {
      encoding: 'utf8',
      env: {
        PATH: process.env['PATH'] ?? '',
        OWNER_COMMANDS_UNLOCKED: 'true',
        DROMEX_OWNER_COMMANDS_UNLOCKED: 'true',
        DROMEX_OWNER_PASSWORD: ENV_PASSWORD,
        DATABASE_URL: ARG_URL,
      },
      input: `${ENV_PASSWORD}\n`,
      timeout: 20_000,
    });
    expect(child.status).toBe(1);
    expect(child.stderr).toContain(LOCKED.trim());
    expect(`${child.stdout}${child.stderr}`).not.toMatch(/synthetic|\n\s+at /);
  }, 30_000);
});

describe('how an Owner command is typed', () => {
  it('shows help, also while it is locked', async () => {
    for (const flag of ['--help', '-h']) {
      const result = await run([flag]);
      expect(result.code).toBe(0);
      for (const action of ACTIONS) expect(result.stdout).toContain(`\n  ${action} `);
    }
  });

  it.each([
    [[], 'an action is required'],
    [['create', 'finish'], 'only one action'],
    [['explode'], 'unrecognised argument'],
    [['create', '--unlock', 'yes'], 'unrecognised argument'],
    [['create'], '--secrets-folder is required'],
    [['create', '--secrets-folder'], 'requires a value'],
    [['create', ...COMPLETE, '--website', 'https://other.example.test'], 'only once'],
    [['create', '--secrets-folder', 'secrets', ...COMPLETE.slice(2)], 'full path'],
    [['create', ...COMPLETE.slice(0, 4), '--website', 'http://owner.example.test'], 'https://'],
    [['create', ...COMPLETE.slice(0, 4), '--website', 'https://owner.example.test/page'], 'https://'],
    [['create', ...COMPLETE.slice(0, 2), '--database-url', 'synthetic', ...COMPLETE.slice(4)], '--database-url must look like'],
  ])('refuses %j, and does nothing', async (argv, message) => {
    const result = await run(argv, unlocked());
    expect(result.code).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr.toLowerCase()).toContain(message);
  });

  it.each([[['--password', ARG_PASSWORD]], [[`--password=${ARG_PASSWORD}`]], [[ARG_URL]], [[...COMPLETE.slice(0, 2), '--database-url', ARG_URL]]])(
    'never takes a password as an argument, and never shows it again: %j',
    async (argv) => {
      const result = await run(['create', ...argv], unlocked());
      expect(result.code).toBe(2);
      expect(result.all).not.toMatch(/synthetic/);
    },
  );
});

describe('an unlocked Owner command', () => {
  it.each(ACTIONS)('%s refuses without a person at the screen, before it reads a secret', async (action) => {
    const connect = vi.spyOn(Pool.prototype, 'connect');
    const result = await run([action, ...COMPLETE], unlocked({ terminal: fakeTerminal(false) }));
    expect(result).toMatchObject({ code: 1, stdout: '', stderr: 'This works only at a screen, with a person in front of it. Nothing was changed.\n' });
    expect(connect).not.toHaveBeenCalled();
  });

  it('says in plain words that something is wrong, and shows no details', async () => {
    const secrets: Record<string, string> = { 'database-master-password': 'synthetic-master-value', 'auth-secrets': `1:${'synthetic'.repeat(6)}` };
    const readSecret = (_name: string, path: string) => secrets[path.split(/[\\/]/).at(-1)!]!;
    for (const machine of [unlocked(), unlocked({ readSecret })]) {
      const result = await run(['create', ...COMPLETE], machine);
      expect(result.code).toBe(1);
      expect(result.stderr).toMatch(/^Something went wrong\./);
      expect(result.all).not.toMatch(/synthetic|secrets were read|127\.0\.0\.1|\n\s+at /);
    }
  });
});

it('shows a moment like the other commands, and never too early', () => {
  expect(momentText('2026-12-28T09:40:00.000Z')).toBe('28 December 2026, 09:40 UTC');
  expect(momentText('2026-12-28T09:40:00.001Z')).toBe('28 December 2026, 09:41 UTC');
  expect(momentText('2026-12-31T23:59:59.000Z')).toBe('1 January 2027, 00:00 UTC');
});
