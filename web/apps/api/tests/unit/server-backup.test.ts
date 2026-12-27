import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { runBackupCommand, type BackupMachine } from '../../src/backup/backup-command.ts';
import { backupsToDelete, nameOfBackup } from '../../src/backup/keep.ts';
import { packServerBackup, unpackServerBackup } from '../../src/backup/server-backup.ts';
import { loadAppRules } from '../../src/central/app-rules.ts';

/** The backups of the server: made every 30 minutes, locked, and opened again (DEC-720). */

const LINUX = process.platform !== 'win32';
const PASSWORD = 'made-up-backup-password-0123';
const LOGO = `${'a1'.repeat(32)}.png`;
const text = (value: string) => new TextEncoder().encode(value);
const DUMP = text('PGDMP made-up records of a company called Synthetic Asphalt');
const COUNTS = 'made|2026-12-27T10:30:05Z\nbusiness.loads|3\npublic.session|1\n';

describe('what is inside a backup', () => {
  const files = new Map([
    ['database.dump', DUMP],
    ['counts.txt', text(COUNTS)],
    [`logos/${LOGO}`, new Uint8Array([1, 2, 3])],
  ]);
  const packed = () => packServerBackup({ madeAt: '2026-12-27T10:30:05Z', release: '1.0.0', files });

  it('comes out exactly as it went in', () => {
    const opened = unpackServerBackup(packed());
    expect(opened).toMatchObject({ madeAt: '2026-12-27T10:30:05Z', release: '1.0.0' });
    expect([...opened.files.keys()]).toEqual([...files.keys()]);
    for (const [name, bytes] of files) expect([...opened.files.get(name)!]).toEqual([...bytes]);
  });

  it('is refused when something is missing at the end, or was added', () => {
    const whole = packed();
    for (const wrong of [whole.subarray(0, whole.length - 1), new Uint8Array([...whole, 0]), text('{}\n'), text('no such thing'), new Uint8Array()]) {
      expect(() => unpackServerBackup(wrong)).toThrow(/not a backup of the DROMEX server/);
    }
  });

  it.each(['../../etc/passwd', '/etc/passwd', 'logos/../../x.png', 'logos/name.png', 'database.dump/x', 'other'])('never holds a file with the name %s', (name) => {
    expect(() => packServerBackup({ madeAt: '2026-12-27T10:30:05Z', release: '1.0.0', files: new Map([[name, DUMP]]) })).toThrow();
    const smuggled = text(`${JSON.stringify({ format: 'dromex-server-backup', version: 1, madeAt: '2026-12-27T10:30:05Z', release: '1.0.0', files: [{ name: 'database.dump', size: 1 }, { name: 'counts.txt', size: 1 }, { name, size: 1 }] })}\nxxx`);
    expect(() => unpackServerBackup(smuggled)).toThrow(/not a backup of the DROMEX server/);
  });

  it('must hold the database and its counts', () => {
    for (const missing of ['database.dump', 'counts.txt']) {
      const some = new Map([...files].filter(([name]) => name !== missing));
      expect(() => unpackServerBackup(packServerBackup({ madeAt: '2026-12-27T10:30:05Z', release: '1.0.0', files: some }))).toThrow();
    }
  });
});

describe('which backups are kept', () => {
  const HOUR = 3_600_000;
  const NOW = Date.UTC(2026, 11, 27, 10, 30);
  /**
   * One every 30 minutes for this many days, the way they are really made: old
   * ones go as new ones come. Long ago only a few of each day are played, among
   * them the first and the last two.
   */
  function afterDays(days: number): string[] {
    let there: string[] = [];
    for (let time = NOW - days * 24 * HOUR; time <= NOW; time += HOUR / 2) {
      const halfHour = Math.floor((time % (24 * HOUR)) / (HOUR / 2));
      if (time < NOW - 60 * HOUR && ![0, 20, 46, 47].includes(halfHour)) continue;
      there.push(nameOfBackup(new Date(time)));
      const gone = new Set(backupsToDelete(there));
      there = there.filter((name) => !gone.has(name));
    }
    return there;
  }

  it('keeps two days of all, thirty days of one a day, and twelve months of one a month', () => {
    const kept = afterDays(500);
    const days = new Set(kept.map((name) => name.slice(7, 15)));
    const months = new Set(kept.map((name) => name.slice(7, 13)));
    expect(kept.filter((name) => name >= nameOfBackup(new Date(NOW - 48 * HOUR)))).toHaveLength(97);
    for (let day = 0; day < 30; day += 1) expect(days).toContain(nameOfBackup(new Date(NOW - day * 24 * HOUR)).slice(7, 15));
    expect([...months].sort()).toEqual(['202601', '202602', '202603', '202604', '202605', '202606', '202607', '202608', '202609', '202610', '202611', '202612']);
    // 97 of the last two days, 27 more days, and 10 or 11 more months.
    expect(kept.length).toBeLessThan(140);
  });

  it('keeps the last one of a day and of a month', () => {
    const kept = afterDays(100);
    expect(kept).toContain('dromex-20261215T233000Z.backup');
    expect(kept).not.toContain('dromex-20261215T230000Z.backup');
    expect(kept).toContain('dromex-20261031T233000Z.backup');
  });

  it('does not count days without a backup, so a long pause deletes nothing by itself', () => {
    const old = Array.from({ length: 20 }, (_, day) => nameOfBackup(new Date(NOW - (300 + day) * 24 * HOUR)));
    expect(backupsToDelete([...old, nameOfBackup(new Date(NOW))])).toEqual([]);
  });

  it('never deletes the newest, and never touches a file it did not make', () => {
    expect(backupsToDelete([])).toEqual([]);
    expect(backupsToDelete([nameOfBackup(new Date(0))])).toEqual([]);
    const foreign = ['status.txt', 'holiday.jpg', 'dromex-20200101T000000Z.backup.partial', 'dromex-20209901T000000Z.backup'];
    const many = Array.from({ length: 200 }, (_, index) => nameOfBackup(new Date(NOW - index * 24 * HOUR)));
    const deleted = backupsToDelete([...foreign, ...many]);
    expect(deleted.length).toBeGreaterThan(100);
    expect(deleted).not.toContain(many[0]);
    for (const name of foreign) expect(deleted).not.toContain(name);
  });
});

describe('the command for backups', () => {
  let folder: string;
  const at = (...names: string[]) => join(folder, ...names);
  let machine: BackupMachine;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'dromex-backup-'));
    for (const name of ['work', 'logos', 'backups', 'out']) mkdirSync(at(name));
    prepare();
    machine = { readSecret: () => PASSWORD, freeDisk: async () => 87 };
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  function prepare({ dump = DUMP, counts = COUNTS }: { dump?: Uint8Array; counts?: string } = {}) {
    writeFileSync(at('work', 'database.dump'), dump);
    writeFileSync(at('work', 'counts.txt'), counts);
    writeFileSync(at('logos', LOGO), new Uint8Array([1, 2, 3]));
  }

  async function run(argv: string[], on: BackupMachine = machine) {
    const out = { stdout: '', stderr: '' };
    const code = await runBackupCommand(argv, { stdout: { write: (chunk: string) => (out.stdout += chunk) }, stderr: { write: (chunk: string) => (out.stderr += chunk) } }, on);
    return { code, ...out, all: `${out.stdout}${out.stderr}` };
  }
  const make = (on?: BackupMachine) => run(['make', '--work-folder', at('work'), '--logo-folder', at('logos'), '--backup-folder', at('backups'), '--password-file', '/made/up', '--release', '1.0.0'], on);
  const open = (name: string, on?: BackupMachine) => run(['open', '--backup', at('backups', name), '--work-folder', at('out'), '--password-file', '/made/up'], on);
  const report = (...more: string[]) => run(['report', '--backup-folder', at('backups'), ...more]);
  const status = () => Object.fromEntries(readFileSync(at('backups', 'status.txt'), 'utf8').trim().split('\n').map((line) => line.split('=') as [string, string]));
  const NAME = 'dromex-20261227T103005Z.backup';

  it('makes one locked file, named by the moment of the records', async () => {
    const result = await make();
    expect(result).toEqual({ code: 0, stdout: `${NAME}\n`, stderr: '', all: `${NAME}\n` });
    expect(readdirSync(at('backups')).sort()).toEqual([NAME, 'status.txt']);
    const file = readFileSync(at('backups', NAME));
    expect(file.toString('latin1')).not.toMatch(/Synthetic Asphalt|business\.loads|PGDMP/);
    if (LINUX) expect(statSync(at('backups', NAME)).mode & 0o777).toBe(0o640);
  });

  it('locks it the way the phone locks its backups', async () => {
    await make();
    const rules = await loadAppRules();
    const plain = await rules.decryptBackupBytes(new Uint8Array(readFileSync(at('backups', NAME))), PASSWORD);
    expect(unpackServerBackup(plain).release).toBe('1.0.0');
  });

  it('gives back the database, the counts and the logos', async () => {
    await make();
    const result = await open(NAME);
    expect(result).toMatchObject({ code: 0, stderr: '', stdout: 'made=2026-12-27T10:30:05Z\nrelease=1.0.0\n' });
    expect(new Uint8Array(readFileSync(at('out', 'database.dump')))).toEqual(DUMP);
    expect(readFileSync(at('out', 'counts.txt'), 'utf8')).toBe(COUNTS);
    expect([...readFileSync(at('out', 'logos', LOGO))]).toEqual([1, 2, 3]);
  });

  it('opens nothing with another password, or when one sign of the file is changed', async () => {
    await make();
    expect((await open(NAME, { ...machine, readSecret: () => 'another-made-up-password' })).code).toBe(1);
    const file = readFileSync(at('backups', NAME));
    const place = file.length - 20;
    file[place] = file[place] === 65 ? 66 : 65;
    writeFileSync(at('backups', NAME), file);
    const damaged = await open(NAME);
    expect(damaged.code).toBe(1);
    expect(damaged.stderr).toMatch(/password is incorrect, or the backup file is damaged/);
    expect(readdirSync(at('out'))).toEqual([]);
  });

  it.each([
    ['an empty database file', { dump: new Uint8Array() }],
    ['something that is no database', { dump: text('pg_dump: error: made-up') }],
    ['no counts', { counts: '' }],
    ['no moment', { counts: 'business.loads|3\n' }],
    ['a moment that is none', { counts: 'made|2026-13-45T99:00:00Z\nbusiness.loads|3\n' }],
    ['a moment and nothing else', { counts: 'made|2026-12-27T10:30:05Z\n' }],
  ])('makes nothing out of %s, and the old report stays', async (_what, wrong) => {
    prepare(wrong);
    const result = await make();
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.all).not.toMatch(/made-up|loads/);
    expect(readdirSync(at('backups'))).toEqual([]);
  });

  it('never writes over a backup', async () => {
    writeFileSync(at('backups', NAME), 'the one that was there');
    expect((await make()).code).toBe(1);
    expect(readFileSync(at('backups', NAME), 'utf8')).toBe('the one that was there');
    expect(readdirSync(at('backups'))).toEqual([NAME]);
  });

  it('takes away old ones, but only after a new one is there', async () => {
    const old = Array.from({ length: 60 }, (_, day) => nameOfBackup(new Date(Date.UTC(2026, 11, 20, 0, day))));
    for (const name of old) writeFileSync(at('backups', name), 'old');
    prepare({ dump: new Uint8Array() });
    await make();
    expect(readdirSync(at('backups'))).toHaveLength(60);
    prepare();
    await make();
    expect(readdirSync(at('backups')).sort()).toEqual([old.at(-1), NAME, 'status.txt'].sort());
  });

  it('writes a report that the laptop can read, without any record in it', async () => {
    await make();
    const file = readFileSync(at('backups', NAME));
    const { createHash } = await import('node:crypto');
    expect(status()).toEqual({
      format: '1',
      release: '1.0.0',
      newest: NAME,
      made: '2026-12-27T10:30:05Z',
      bytes: String(file.length),
      sha256: createHash('sha256').update(file).digest('hex'),
      free: '87',
      tested: 'never',
      testedBackup: 'none',
      testResult: 'none',
    });
  });

  it('remembers the last test of a backup when the next one is made', async () => {
    await make();
    expect((await report('--tested', 'good', '--tested-backup', NAME, '--tested-at', '2026-12-28T01:30:00Z')).code).toBe(0);
    prepare({ counts: COUNTS.replace('10:30:05', '11:00:05') });
    await make();
    expect(status()).toMatchObject({ newest: 'dromex-20261227T110005Z.backup', tested: '2026-12-28T01:30:00Z', testedBackup: NAME, testResult: 'good' });
    await report('--tested', 'failed', '--tested-backup', NAME, '--tested-at', '2026-12-29T01:30:00Z');
    expect(status()).toMatchObject({ testResult: 'failed', tested: '2026-12-29T01:30:00Z' });
  });

  it('has nothing to report without a backup', async () => {
    expect((await report()).code).toBe(1);
    expect(readdirSync(at('backups'))).toEqual([]);
  });

  it.each([
    [[], 'an action is required'],
    [['explode'], 'unrecognised argument'],
    [['make'], 'is required'],
    [['make', 'open'], 'only one action'],
    [['open', '--backup', '/a', '--backup', '/b'], 'only once'],
    [['open', '--backup'], 'requires a value'],
    [['report', '--backup-folder', '/a', '--release', '1.0.0'], 'does not use --release'],
    [['report', '--backup-folder', '/a', '--tested', 'maybe'], 'good or failed'],
  ])('rejects bad usage %j with exit code 2', async (argv, message) => {
    const result = await run(argv);
    expect(result.code).toBe(2);
    expect(result.stderr.toLowerCase()).toContain(message);
  });

  it('never repeats a refused argument', async () => {
    expect((await run(['open', '--password=synthetic'])).all).not.toContain('synthetic');
  });
});
