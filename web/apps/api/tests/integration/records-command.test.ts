import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AppRules } from '../../src/central/app-rules.ts';
import { openBackup } from '../../src/central/backup-file.ts';
import { runRecordsCommand } from '../../src/central/records-command.ts';
import { migrateAuthSchema } from '../helpers/auth-fixtures.ts';
import { createEphemeralDatabase, type EphemeralDatabase } from '../helpers/db.ts';
import { backupOf, changedBackup, everyTableFilled, MADE_UP_PASSWORD } from '../helpers/made-up-backup.ts';
import { freshAppRules } from '../helpers/phone-schema.ts';

/** The typed command from beginning to end, with a made-up backup (DEC-718 steps 4 and 5). */

let database: EphemeralDatabase;
let folder: string;
let rules: AppRules;
const at = (name: string) => join(folder, name);

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'dromex-records-command-'));
  database = await createEphemeralDatabase();
  const master = new Pool({ connectionString: database.uri });
  await migrateAuthSchema(master);
  await master.end();
  await writeFile(at('master'), database.uri);
  await writeFile(at('reader'), database.readerUri);

  rules = await freshAppRules();
  const phone = await everyTableFilled(rules);
  const full = await backupOf(rules, phone);
  await writeFile(at('full'), full);
  await phone.execAsync(`UPDATE projects SET customer_id = 'gone', start_date = 'made-up words'`);
  const image = rules.openableImage(await phone.serializeAsync());
  await writeFile(at('broken'), await changedBackup(rules, full, (files) => void (files['database.sqlite'] = image)));
  phone.close();
});

afterAll(async () => {
  await database?.drop();
  await rm(folder, { recursive: true, force: true });
});

async function run(action: string, backup: string, passwords: string[] = [MADE_UP_PASSWORD], key = 'master') {
  let shown = '';
  const write = (chunk: string) => ((shown += chunk), true);
  const typed = [...passwords];
  const code = await runRecordsCommand([action, '--backup', at(backup), '--database-url-file', at(key), '--logo-folder', at('logos')], {
    stdout: { write },
    stderr: { write },
    askPassword: async () => typed.shift()!,
  });
  // Counts and names of columns, never a record.
  for (const secret of ['مشروع', 'Beirut', 'made-up words', 'gone', MADE_UP_PASSWORD, 'photo-secret-name', new URL(database.uri).password]) expect(shown).not.toContain(secret);
  return { code, shown };
}

describe('the command on a real database', () => {
  it('names every problem and saves nothing', async () => {
    const { code, shown } = await run('bring-in', 'broken');
    expect(code).toBe(1);
    expect(shown).toContain('Nothing was saved. This backup has problems:');
    expect(shown).toMatch(/2 x link to a record that is not there: projects\.customer_id/);
    expect(shown).toMatch(/2 x value the server cannot read: projects\.start_date/);
  });

  it('checks without saving, then brings in, and never twice', async () => {
    const checked = await run('check', 'full');
    expect(checked.code).toBe(0);
    expect(checked.shown).toMatch(/loads +2\n/);
    expect(checked.shown).toMatch(/[\d,]+ values were compared, and every one is the same\./);
    expect(checked.shown).toContain('5 photos stay on the phone; the server only knows how many there are.');
    expect(checked.shown).toContain('Logos: 2.');
    expect(checked.shown).toContain('This was only a check. Nothing was saved.');

    const saved = await run('bring-in', 'full');
    expect(saved.code).toBe(0);
    expect(saved.shown).toContain('The records are on the server.');
    expect(await readdir(at('logos'))).toHaveLength(2);

    const again = await run('check', 'full');
    expect(again).toMatchObject({ code: 1, shown: expect.stringContaining('This database already has records.') });
  });

  it('takes them out again as a new file, with the key that only reads', async () => {
    const { code, shown } = await run('take-out', 'new', ['a-made-up-new-password', 'a-made-up-new-password'], 'reader');
    expect(code).toBe(0);
    expect(shown).toMatch(/loads +2\n/);
    expect(shown).toMatch(/[\d,]+ values were compared, and every one is the same\./);
    expect(shown).toContain('5 photos are not in this backup. They are on the devices that added them.');
    expect(shown).toContain('Restoring it replaces everything on a device, its photos too.');
    expect(shown).toContain('cannot check the QR codes of receipts printed before');
    const again = await openBackup(new Uint8Array(await readFile(at('new'))), 'a-made-up-new-password', rules);
    expect(await again.phone.getFirstAsync('SELECT count(*) AS n FROM loads')).toEqual({ n: 2 });
    again.phone.close();
  });

  it('says that the password is wrong, and nothing else', async () => {
    expect(await run('check', 'full', ['another-made-up-password'])).toMatchObject({ code: 1, shown: 'The backup password is incorrect, or the backup file is damaged.\n' });
  });
});
