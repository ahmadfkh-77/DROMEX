import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { Client, Pool } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { runOwnerLostRecoveryCommand } from '../../src/provisioning/owner-lost-recovery-command.ts';

const COMMAND = fileURLToPath(new URL('../../src/provisioning/owner-lost-recovery-command.ts', import.meta.url));

function run(argv: string[]) {
  const out = { stdout: '', stderr: '' };
  const code = runOwnerLostRecoveryCommand(argv, {
    stdout: { write: (chunk: string) => ((out.stdout += chunk), true) },
    stderr: { write: (chunk: string) => ((out.stderr += chunk), true) },
  });
  return { code, ...out, all: `${out.stdout}${out.stderr}` };
}

describe('server-only Owner recovery command (not enabled)', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(['start', 'cancel', 'skip', 'apply'])('refuses a real %s run, exits non-zero, and opens no connection', (action) => {
    const poolConnect = vi.spyOn(Pool.prototype, 'connect');
    const clientConnect = vi.spyOn(Client.prototype, 'connect');

    const result = run([action, '--config-file', 'config.json', '--database-url-file', 'database-url']);

    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/not enabled/i);
    expect(result.all).toMatch(/nothing was read or changed/i);
    expect(result.all).not.toContain('config.json');
    expect(poolConnect).not.toHaveBeenCalled();
    expect(clientConnect).not.toHaveBeenCalled();
  });

  it('shows help and exits zero', () => {
    const result = run(['--help']);
    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/NOT ENABLED/);
    expect(result.stdout).toMatch(/start .*cancel .*skip .*apply|start\s+Record/s);
  });

  it.each([
    [[], 'an action is required'],
    [['start', 'apply'], 'only one action'],
    [['explode'], 'unrecognised argument'],
    [['start', '--config-file'], 'requires a path'],
  ])('rejects bad usage %j with exit code 2', (argv, message) => {
    const result = run(argv);
    expect(result.code).toBe(2);
    expect(result.stderr.toLowerCase()).toContain(message);
  });

  it.each([
    ['a password', 'my-password-is-hunter2'],
    ['a connection string', 'postgresql://user:pw@127.0.0.1/db'],
    ['a code', '123456-code'],
    ['a token', 'token=abc'],
  ])('never accepts %s as an argument and never echoes it', (_label, secret) => {
    const result = run(['apply', secret]);
    expect(result.code).toBe(2);
    expect(result.all).not.toContain(secret);
    expect(result.stderr).toMatch(/never accepted as arguments/i);
  });

  it('refuses when run as a program, ignoring the environment', () => {
    const child = spawnSync(process.execPath, ['--experimental-strip-types', COMMAND, 'apply'], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH ?? '', DATABASE_URL: 'postgresql://synthetic:secret@127.0.0.1:1/x' },
    });
    expect(child.status).toBe(1);
    expect(`${child.stdout}${child.stderr}`).not.toContain('secret');
    expect(child.stderr).toMatch(/not enabled/i);
  });
});
