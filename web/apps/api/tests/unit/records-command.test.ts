import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client, Pool } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { runRecordsCommand } from '../../src/central/records-command.ts';

const COMMAND = fileURLToPath(new URL('../../src/central/records-command.ts', import.meta.url));

let folder: string;
const at = (name: string) => join(folder, name);
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'dromex-records-command-'));
  await writeFile(at('made-up.dromexbackup'), 'nothing of a backup');
  await writeFile(at('here'), 'postgresql://dromex_master:synthetic-word@127.0.0.1:1/made_up\n');
  await writeFile(at('elsewhere'), 'postgresql://dromex_master:synthetic-word@database.example/made_up');
  await writeFile(at('disguised'), 'postgresql://dromex_master:synthetic-word@localhost/made_up?host=database.example');
  await writeFile(at('nonsense'), 'synthetic-word');
});
afterAll(() => rm(folder, { recursive: true, force: true }));
afterEach(() => vi.restoreAllMocks());

async function run(argv: string[], password: () => string = () => 'a-made-up-password') {
  const out = { stdout: '', stderr: '' };
  const askPassword = vi.fn(async () => password());
  const code = await runRecordsCommand(argv, {
    stdout: { write: (chunk: string) => ((out.stdout += chunk), true) },
    stderr: { write: (chunk: string) => ((out.stderr += chunk), true) },
    askPassword,
  });
  return { code, ...out, all: `${out.stdout}${out.stderr}`, askPassword };
}

const withFiles = (action: string, database: string, backup = 'made-up.dromexbackup') => [action, '--backup', at(backup), '--database-url-file', at(database), '--logo-folder', at('logos')];

describe('the command that brings records in and takes them out', () => {
  it('shows help and exits zero', async () => {
    const result = await run(['--help']);
    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/check .*bring-in .*take-out /s);
    expect(result.stdout).toContain('the secret that checks the QR code of a receipt');
  });

  it.each([
    [[], 'an action is required'],
    [['check', 'bring-in'], 'only one action'],
    [['explode'], 'unrecognised argument'],
    [['check', '--backup'], 'requires a path'],
    [['check', '--backup', 'a', '--backup', 'b'], 'only once'],
    [['check', '--backup', 'a'], '--database-url-file is required'],
    [['bring-in', '--backup', 'a', '--database-url-file', 'b'], '--logo-folder is required'],
  ])('rejects bad usage %j with exit code 2', async (argv, message) => {
    const result = await run(argv);
    expect(result.code).toBe(2);
    expect(result.stderr.toLowerCase()).toContain(message);
    expect(result.askPassword).not.toHaveBeenCalled();
  });

  it.each(['my-password-is-synthetic', '--password=synthetic', 'postgresql://user:synthetic@127.0.0.1/db'])('never echoes a refused argument', async (secret) => {
    const result = await run(['bring-in', secret]);
    expect(result.code).toBe(2);
    expect(result.all).not.toContain('synthetic');
  });

  it.each([
    ['elsewhere', 'only with a database on this computer'],
    ['disguised', 'only with a database on this computer'],
    ['nonsense', 'does not hold a database address'],
    ['missing', 'cannot be read'],
  ])('refuses the database address "%s" before it asks for a password or connects', async (file, message) => {
    const connect = [vi.spyOn(Pool.prototype, 'connect'), vi.spyOn(Client.prototype, 'connect')];
    const result = await run(withFiles('bring-in', file));
    expect(result.code).toBe(1);
    expect(result.stderr.toLowerCase()).toContain(message);
    expect(result.all).not.toContain('synthetic-word');
    expect(result.askPassword).not.toHaveBeenCalled();
    for (const each of connect) expect(each).not.toHaveBeenCalled();
  });

  it('refuses a backup that is missing, or is none, without connecting', async () => {
    const connect = vi.spyOn(Pool.prototype, 'connect');
    expect(await run(withFiles('check', 'here', 'missing'))).toMatchObject({ code: 1, stderr: 'The backup file cannot be read. Nothing was changed.\n' });
    expect(await run(withFiles('check', 'here'))).toMatchObject({ code: 1, stderr: 'This is not a valid DROMEX backup file.\n' });
    expect(connect).not.toHaveBeenCalled();
  });

  it('never writes over a file, and says so before it asks for a password', async () => {
    const connect = vi.spyOn(Pool.prototype, 'connect');
    const result = await run(withFiles('take-out', 'here'));
    expect(result).toMatchObject({ code: 1, stderr: 'There is already a file with the name of the new backup. Nothing was changed.\n' });
    expect(await readFile(at('made-up.dromexbackup'), 'utf8')).toBe('nothing of a backup');
    expect(result.askPassword).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it('asks for the password of a new backup twice', async () => {
    const connect = vi.spyOn(Pool.prototype, 'connect');
    const typed = ['a-made-up-password', 'a-made-up-passwort'];
    const result = await run(withFiles('take-out', 'here', 'new.dromexbackup'), () => typed.shift()!);
    expect(result).toMatchObject({ code: 1, stderr: 'The two passwords are not the same. Nothing was changed.\n' });
    expect(connect).not.toHaveBeenCalled();
    expect(await readdir(folder)).not.toContain('new.dromexbackup');
  });

  it('takes a password only from a real terminal, and ignores the environment', () => {
    const child = spawnSync(process.execPath, ['--experimental-strip-types', COMMAND, ...withFiles('bring-in', 'here')], {
      encoding: 'utf8',
      input: 'synthetic-word\n',
      env: { PATH: process.env['PATH'] ?? '', DATABASE_URL: 'postgresql://synthetic:synthetic-word@127.0.0.1:1/x' },
    });
    expect(child.status).toBe(1);
    expect(child.stderr).toContain('The password can only be typed at a terminal. Nothing was changed.');
    expect(`${child.stdout}${child.stderr}`).not.toContain('synthetic');
  });
});
