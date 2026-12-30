import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createActivityLog, LINES_ON_A_PAGE, type ActivityLog, type Line, type Page, type Question } from '../../src/activity/activity.ts';
import { createAppSite } from '../../src/app-site/app-site.ts';
import { createDesk } from '../../src/app-site/desk.ts';
import { createLogos } from '../../src/app-site/logos.ts';
import { createSecurityAudit, securityEvent } from '../../src/auth/security-audit.ts';
import type { AppRules } from '../../src/central/app-rules.ts';
import { openBackup } from '../../src/central/backup-file.ts';
import { bringIn } from '../../src/central/bring-in.ts';
import { BUSINESS_TABLES, isRecord } from '../../src/central/tables.ts';
import { createSharing } from '../../src/sharing/sharing.ts';
import { migrateAuthSchema } from '../helpers/auth-fixtures.ts';
import { createEphemeralDatabase, type EphemeralDatabase } from '../helpers/db.ts';
import { backupOf, everyTableFilled, MADE_UP_PASSWORD } from '../helpers/made-up-backup.ts';
import { emptyPhoneDatabase, freshAppRules } from '../helpers/phone-schema.ts';
import { COMPANY, DELIVERY, LOAD, MadeUpDevice, ZONE, type Do } from '../helpers/sharing.ts';

/**
 * The Owner's activity log (DEC-582, DEC-741) in a real PostgreSQL, read with
 * the running server's own key. Every person and record is made up.
 */

const OWNER = 'the_owner';
const SARA = 'sara';
const EVERYTHING: Question = { kind: 'all', text: '', who: null, where: null, from: null, before: null };

let rules: AppRules;
let ready: EphemeralDatabase;
const cleanUp: Array<() => Promise<unknown>> = [];

beforeAll(async () => {
  rules = await freshAppRules();
  ready = await createEphemeralDatabase();
  const master = new Pool({ connectionString: ready.uri });
  await migrateAuthSchema(master);
  for (const [id, name, owner] of [[OWNER, 'Synthetic Owner', true], [SARA, 'Sara', false]] as const) {
    await master.query(`INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES ($1, $2, $1 || '@synthetic.invalid', TRUE, now(), now())`, [id, name]);
    await master.query(`INSERT INTO dromex_principal (user_id, status, is_owner, mfa_completed_at) VALUES ($1, 'active', $2, now())`, [id, owner]);
  }
  await master.end();
});
afterAll(async () => {
  for (const each of cleanUp.splice(0).reverse()) await each();
  await ready?.drop();
});

/** A server with a company on it, and what its activity log says. */
async function newServer(records: string | 'every table') {
  const database = await createEphemeralDatabase(ready);
  const master = new Pool({ connectionString: database.uri });
  const pool = new Pool({ connectionString: database.serverUri });
  for (const each of [master, pool]) each.on('error', () => undefined);
  const folder = await mkdtemp(join(tmpdir(), 'dromex-logos-'));
  cleanUp.push(() => database.drop(), () => master.end(), () => pool.end(), () => rm(folder, { recursive: true, force: true }));
  const phone = records === 'every table' ? await everyTableFilled(rules) : await emptyPhoneDatabase(rules);
  if (records !== 'every table') await phone.execAsync(records);
  const backup = await openBackup(await backupOf(rules, phone), MADE_UP_PASSWORD, rules);
  expect(await bringIn({ master, backup, logoFolder: folder, checkOnly: false })).toMatchObject({ saved: true, problems: [] });
  backup.phone.close();
  phone.close();
  const desk = createDesk({ pool, rules: async () => rules });
  cleanUp.push(async () => desk.close());
  const logos = createLogos({ pool, folder });
  const log = createActivityLog({ pool });
  return { master, sharing: createSharing({ pool, desk, logos }), site: createAppSite({ pool, desk, logos }), log, asked: asking(log) };
}

const asking = (log: ActivityLog) => async (question: Partial<Question> = {}): Promise<Page> => {
  const page = await log.page({ userId: OWNER }, { ...EVERYTHING, ...question });
  if (!page.ok) throw new Error('refused');
  return page;
};
const titles = (page: Page) => page.lines.map((line) => line.title);
async function allLines(asked: ReturnType<typeof asking>, question: Partial<Question> = {}): Promise<Line[]> {
  const lines: Line[] = [];
  let before: string | null = null;
  do {
    const page = await asked({ ...question, before });
    expect(page.lines.length).toBeLessThanOrEqual(LINES_ON_A_PAGE);
    lines.push(...page.lines);
    before = page.more;
  } while (before !== null);
  return lines;
}

describe('the activity log of a day', () => {
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  let server: Awaited<ReturnType<typeof newServer>>;
  let deviceId: string;
  const sent = hoursAgo(3);

  beforeAll(async () => {
    server = await newServer(COMPANY);
    const { master, sharing, site } = server;
    const website = (call: string, ...args: unknown[]) => {
      const [recordClass, method] = call.split('.') as [string, string];
      return site.call({ userId: OWNER }, { id: randomUUID(), recordClass, method, args, timeZone: ZONE }) as Promise<Record<string, unknown>>;
    };
    const { rows } = await master.query<{ id: string }>(
      `INSERT INTO dromex_device (user_id, name, platform, credential_generation, current_credential_hash) VALUES ($1, 'Phone in the office', 'android', 1, $2) RETURNING id::text`,
      [OWNER, randomBytes(32)],
    );
    deviceId = rows[0]!.id;
    const who = { userId: OWNER, deviceId };

    // The phone made a load three hours ago, without internet, for an earlier day.
    const { code } = await sharing.join(who);
    const own = await MadeUpDevice.empty(rules);
    await own.phone.runAsync('UPDATE device_state SET device_code = ?', code);
    let from = null;
    do {
      const page = await sharing.records(who, from);
      await own.receive(page.rows, page.records);
      from = page.next;
    } while (from !== null);
    const packet = own.packet(await own.work((does: Do) => does('LoadRepository.confirmLoad', LOAD), sent));
    expect(await sharing.packet(who, packet)).toMatchObject({ result: 'saved' });
    own.phone.close();

    // The website: a delivery, its price, its end, a customer with an Arabic name, and a payment.
    const delivery = await website('QuarryRepository.confirmPurchase', DELIVERY);
    await website('QuarryRepository.correctPurchase', delivery['id'], { ...DELIVERY, unitPriceUsd: '12', correctionReason: 'New price agreed' });
    await website('QuarryRepository.cancelPurchase', delivery['id'], 'Entered twice');
    await website('ProfileRepository.createCustomer', { type: 'individual', name: 'زبون "50%_x"' });
    await website('FinancialRepository.recordAccountPayment', { partyType: 'customer', partyId: 'customer', amountUsd: '500', paymentDate: '2026-10-17', method: 'cash', reference: '', note: '', mode: 'overall', selections: [] });

    const audit = createSecurityAudit(master);
    await audit.record(securityEvent('sign_in_failed', 'failure', null, null, '192.0.2.7', { reason: 'invalid_credentials', targetUserId: SARA }));
    await audit.record(securityEvent('owner_confirmed', 'success', { userId: OWNER, name: 'Synthetic Owner' }, null, '192.0.2.8'));
    await audit.record(securityEvent('device_revoked', 'success', { userId: OWNER, name: 'Synthetic Owner' }, null, '192.0.2.8', { reason: 'owner_revoked', targetUserId: OWNER, deviceId }));
  }, 120_000);

  it('says each thing once, the newest first, by when it was done', async () => {
    const { lines, more, people, devices } = await server.asked();
    expect(lines.map(({ tag, title, kind, place }) => [tag, title, kind, place.kind])).toEqual([
      ['Removed', 'Phone in the office', 'account', 'owner_website'],
      ['Refused', 'Wrong password', 'sign_in', 'website'],
      ['Payment', '$500.00 from Road Co', 'money', 'website'],
      ['Added', 'Customer زبون "50%_x"', 'record', 'website'],
      ['Cancelled', 'Supplier load SUP-00001', 'record', 'website'],
      ['Changed', 'Price of supplier load SUP-00001', 'money', 'website'],
      ['Added', 'Supplier load SUP-00001', 'record', 'website'],
      ['Brought in', 'The records of a backup', 'record', 'server'],
      ['Added', expect.stringMatching(/^Load LOAD-/), 'record', 'device'],
    ]);
    expect(more).toBeNull();
    expect(people).toEqual([{ id: OWNER, name: 'Synthetic Owner', isOwner: true }, { id: SARA, name: 'Sara', isOwner: false }]);
    expect(devices).toEqual([{ id: deviceId, name: 'Phone in the office' }]);
  });

  it('knows who, where, when it was done and when it came', async () => {
    const { lines } = await server.asked();
    const load = lines.at(-1)!;
    expect(load).toMatchObject({ at: sent, who: { name: 'Synthetic Owner', isOwner: true }, place: { kind: 'device', device: 'Phone in the office' }, address: null, sub: ['Road Co', 'Ready-mix C30', '10.000 m³'] });
    expect(Date.parse(load.receivedAt!) - Date.parse(sent)).toBeGreaterThan(3 * 3_600_000 - 1000);
    expect(new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(new Date(load.ownDay!))).toBe('2026-10-16');
    const price = lines.find(({ title }) => title.startsWith('Price'))!;
    expect(price.changes).toEqual(expect.arrayContaining([['Unit price', '$10.00', '$12.00'], ['Total', '$125.00', '$150.00']]));
    expect(price.facts).toContainEqual(['Reason that was typed', 'New price agreed']);
    expect(price.receivedAt).toBeNull();
    expect(lines.find(({ tag }) => tag === 'Cancelled')!.facts).toContainEqual(['Reason that was typed', 'Entered twice']);
    expect(lines.find(({ tag }) => tag === 'Refused')).toMatchObject({ who: null, sub: ['Somebody tried to sign in as Sara'], address: '192.0.2.7' });
  });

  it('shows only what is asked for', async () => {
    const { asked } = server;
    expect(titles(await asked({ kind: 'money' }))).toEqual(['$500.00 from Road Co', 'Price of supplier load SUP-00001']);
    expect(titles(await asked({ kind: 'record' }))).toHaveLength(6);
    expect(titles(await asked({ kind: 'sign_in' }))).toEqual(['Wrong password']);
    expect(titles(await asked({ kind: 'account' }))).toEqual(['Phone in the office']);
    expect(titles(await asked({ who: 'nobody' }))).toEqual(['Wrong password', 'The records of a backup']);
    expect(titles(await asked({ who: SARA }))).toEqual([]);
    expect(titles(await asked({ who: OWNER }))).toHaveLength(7);
    expect(titles(await asked({ where: `device:${deviceId}` }))).toEqual([expect.stringMatching(/^Load LOAD-/)]);
    expect(titles(await asked({ where: 'device:999' }))).toEqual([]);
    expect(titles(await asked({ where: 'owner_website' }))).toEqual(['Phone in the office']);
    expect(titles(await asked({ where: 'server' }))).toEqual(['The records of a backup']);
    expect(titles(await asked({ where: 'website' }))).toHaveLength(6);
    expect(titles(await asked({ from: hoursAgo(1) }))).toHaveLength(8);
    expect(titles(await asked({ from: hoursAgo(-1) }))).toEqual([]);
  });

  it('finds words wherever they stand, and nothing that is not a word of a person', async () => {
    const { asked } = server;
    const found = async (text: string, more: Partial<Question> = {}) => titles(await asked({ text, ...more }));
    expect(await found('زبون')).toEqual(['Customer زبون "50%_x"']);
    expect(await found('"50%_X"')).toEqual(['Customer زبون "50%_x"']);
    expect(await found('%')).toEqual(['Customer زبون "50%_x"']);
    expect(await found('l 204118')).toEqual([expect.stringMatching(/^Load LOAD-/)]);
    expect(await found('sup-00001')).toHaveLength(3);
    expect(await found('SUP-00001', { kind: 'money' })).toEqual(['Price of supplier load SUP-00001']);
    expect(await found('customer')).toContain('Customer زبون "50%_x"');
    expect(await found('phone in the')).toHaveLength(2);
    expect(await found('Sara')).toEqual(['Wrong password']);
    expect(await found('192.0.2.7')).toEqual(['Wrong password']);
    expect(await found('owner')).toHaveLength(7);
    expect(await found('backup')).toEqual(['The records of a backup']);
    for (const nothing of ['unit_price', 'the_owner', 'correctedAt', "' OR 1=1", '\\', 'invalid_credentials']) expect(await found(nothing), nothing).toEqual([]);
  });

  it('answers only the Owner, whoever asks', async () => {
    expect(await server.log.page({ userId: SARA }, EVERYTHING)).toEqual({ ok: false, error: 'forbidden' });
    expect(await server.log.page({ userId: 'nobody_known' }, EVERYTHING)).toEqual({ ok: false, error: 'forbidden' });
  });

  it('leaves nothing out between the pages, also when many things happened in one moment', async () => {
    const { master, asked } = server;
    const moment = '2026-10-20T10:00:00.123456Z';
    await master.query(`INSERT INTO dromex_audit_event (occurred_at, event_type, outcome) SELECT $1, 'sign_in_failed', 'failure' FROM generate_series(1, 120)`, [moment]);
    await master.query(
      `WITH made AS (INSERT INTO dromex_record (table_name, record_id, changed_by_user_id) SELECT 'customers', 'many-' || n, $2 FROM generate_series(1, 60) n RETURNING record_id)
       INSERT INTO dromex_change (table_name, record_id, version, kind, after_json, changed_by_user_id, made_at, received_at)
       SELECT 'customers', record_id, 1, 'added', json_build_object('name', record_id), $2, $1::timestamptz, $1::timestamptz + row_number() OVER () * interval '1 second' FROM made`,
      [moment, OWNER],
    );
    const lines = await allLines(asked);
    expect(lines).toHaveLength(9 + 180);
    expect(new Set(lines.map(({ id }) => id)).size).toBe(lines.length);
    const times = lines.map(({ at }) => at);
    expect(times).toEqual([...times].sort().reverse());
    expect(await allLines(asked, { kind: 'sign_in' })).toHaveLength(121);
    expect(await allLines(asked, { text: 'many-' })).toHaveLength(60);
  });
});

describe('the activity log of every kind of record', () => {
  it('names each one that was added, changed and removed, in plain words', async () => {
    const { master, asked } = await newServer('every table');
    const tables = Object.keys(BUSINESS_TABLES).filter(isRecord);
    let second = 0;
    for (const table of tables) {
      const { rows } = await master.query<{ id: string; json: string }>(
        `SELECT known.record_id AS id, row_to_json(record)::text AS json
           FROM dromex_record known JOIN business."${table}" record ON (SELECT value FROM json_each_text(row_to_json(record)) WHERE key = (
             SELECT attname FROM pg_index JOIN pg_attribute ON attrelid = indrelid AND attnum = indkey[0] WHERE indrelid = 'business."${table}"'::regclass AND indisprimary)) = known.record_id
          WHERE known.table_name = $1 ORDER BY 1`,
        [table],
      );
      expect(rows.length, table).toBeGreaterThan(0);
      const [one, other = one] = rows;
      // Everything about it is different: each column has to be said in some way.
      for (const [kind, before, after] of [['added', null, one!.json], ['changed', one!.json, other!.json], ['removed', other!.json, null]] as const) {
        second += 1;
        await master.query(
          `INSERT INTO dromex_change (table_name, record_id, version, kind, before_json, after_json, changed_by_user_id, made_at, received_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, now(), now() + $8 * interval '1 second')`,
          [table, one!.id, second + 1, kind, before, after, OWNER, second],
        );
      }
    }
    const lines = (await allLines(asked)).filter(({ place }) => place.kind !== 'server');
    expect(lines).toHaveLength(tables.length * 3);
    for (const line of lines) {
      expect(line.title, line.title).toMatch(/^[A-Z$]/);
      const labels = [...line.facts, ...line.changes].map(([label]) => label);
      expect(labels.join(' '), line.title).not.toMatch(/undefined|_| json| id\b/i);
      expect(new Set(line.changes.map(([label]) => label)).size, `${line.title}: ${labels.join(', ')}`).toBe(line.changes.length);
      expect(JSON.stringify(line), line.title).not.toMatch(/[[{]\\"|NaN|A record that is not there any more/);
    }
    // Looking for a word opens every record.
    expect(await allLines(asked, { text: 'no such word' })).toEqual([]);
    expect((await allLines(asked, { kind: 'money' })).length).toBeGreaterThan(9);
  }, 120_000);
});
