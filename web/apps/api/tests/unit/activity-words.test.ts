import { describe, expect, it } from 'vitest';

import { EVENT_WORDS, HIDDEN_EVENTS, wordsForEvent, type AuditedEvent } from '../../src/activity/event-words.ts';
import { KEY_OF, nameOfRow, NOT_COUNTED, RANKS, tablesCalled, referencesOf, wordsForSave, type ChangedRecord } from '../../src/activity/record-words.ts';
import { SECURITY_AUDIT_EVENT_TYPES } from '../../src/auth/security-audit.ts';
import { BUSINESS_TABLES, isRecord } from '../../src/central/tables.ts';
import { everyTableFilled } from '../helpers/made-up-backup.ts';
import { freshAppRules, readPhoneTables } from '../helpers/phone-schema.ts';

/** The activity log in plain words (DEC-582, DEC-741; the picture is output/activity-log-mockup.html). Every record is made up. */

const LOAD = {
  id: 'load-3', load_number: 'LOAD-00003', confirmed_at: '2026-12-29T05:35:00.000Z', customer_id: 'c1', customer_name: 'Mountain Road Contractors', item_name: 'Gravel 20mm',
  billed_quantity: 9.44, output_unit_symbol: 't', unit_price_usd_cents: 1800, subtotal_usd_cents: 16992, vat_amount_usd_cents: 0, final_total_usd_cents: 16992, status: 'Active',
  cancelled_at: null, cancellation_reason: null, correction_history_json: '[]', driver_name: 'Driver 04', truck_plate: 'DEMO-004', signature_json: null, updated_at: '2026-12-29T05:35:00.000Z',
};
const record = (table: string, kind: ChangedRecord['kind'], before: object | null, after: object | null): ChangedRecord => ({ table, id: 'x', kind, before: before as never, after: after as never });
const said = (...records: ChangedRecord[]) => wordsForSave(records, records.filter(({ table }) => !NOT_COUNTED.includes(table)).length, new Map());
const changedLoad = (change: object) => said(record('loads', 'changed', LOAD, { ...LOAD, updated_at: 'later', ...change }));

describe('a save in the activity log', () => {
  it('names a load that was added, and the day it is for', () => {
    const words = said(record('loads', 'added', null, LOAD), record('load_number_issues', 'added', null, { load_id: 'load-3' }));
    expect(words).toMatchObject({ tag: 'Added', tone: 'good', title: 'Load LOAD-00003', sub: ['Mountain Road Contractors', 'Gravel 20mm', '9.440 t'], changes: [], ownDay: LOAD.confirmed_at });
    expect(words.facts).toContainEqual(['Date of the load', { dayOf: LOAD.confirmed_at }]);
    expect(words.facts).toContainEqual(['Truck', 'DEMO-004']);
    expect(words.facts).toContainEqual(['Total', '$169.92']);
  });
  it('shows a changed price before and now, with the reason that was typed', () => {
    const words = changedLoad({ unit_price_usd_cents: 1720, final_total_usd_cents: 16237, correction_history_json: JSON.stringify([{ correctedAt: 'x', reason: 'New price agreed' }]) });
    expect(words).toMatchObject({ tag: 'Changed', tone: 'edit', title: 'Price of load LOAD-00003', ownDay: null });
    expect(words.changes).toEqual([['Unit price', '$18.00', '$17.20'], ['Total', '$169.92', '$162.37']]);
    expect(words.facts).toContainEqual(['Reason that was typed', 'New price agreed']);
  });
  it('says that a record was cancelled, and that it counts again', () => {
    const cancelled = { status: 'Cancelled', cancelled_at: '2026-12-29T12:20:00.000Z', cancellation_reason: 'Entered twice' };
    const words = changedLoad(cancelled);
    expect(words).toMatchObject({ tag: 'Cancelled', tone: 'stop', title: 'Load LOAD-00003', changes: [['State', 'Active', 'Cancelled']] });
    expect(words.facts).toContainEqual(['Reason that was typed', 'Entered twice']);
    expect(said(record('loads', 'changed', { ...LOAD, ...cancelled }, LOAD)).tag).toBe('Active again');
  });
  it('puts the payment first when loads became paid with it', () => {
    const payment = { party_type: 'customer', party_name: 'Cedar Developments', amount_usd_cents: 50_000, payment_date: '2026-12-30', method: 'cash', status: 'Active', cancelled_at: null };
    const words = said(record('loads', 'changed', { ...LOAD, payment_status: 'Unpaid' }, { ...LOAD, payment_status: 'Paid' }), record('payment_entries', 'added', null, { amount_usd_cents: 50_000 }), record('account_payments', 'added', null, payment));
    expect(words).toMatchObject({ tag: 'Payment', tone: 'good', title: '$500.00 from Cedar Developments' });
    expect(words.facts).toContainEqual(['Payment date', { day: '2026-12-30' }]);
    expect(words.facts).toContainEqual(['Saved with it', 'Load LOAD-00003']);
    expect(said(record('account_payments', 'added', null, { ...payment, party_type: 'supplier' })).title).toBe('$500.00 to Cedar Developments');
  });
  it('writes names instead of the numbers of other records', () => {
    const before = { name: 'Sand 0/4', category_id: 'cat-1', is_active: 1, default_receipt_price_usd_cents: null };
    const change = record('catalog_items', 'changed', before, { ...before, category_id: 'cat-2', is_active: 0 });
    expect(referencesOf([change])).toEqual([{ table: 'categories', id: 'cat-1' }, { table: 'categories', id: 'cat-2' }]);
    const words = wordsForSave([change], 1, new Map([['categories/cat-1', 'Sand'], ['categories/cat-2', 'Gravel']]));
    expect(words).toMatchObject({ tag: 'Switched off', title: 'Item Sand 0/4' });
    expect(words.changes).toEqual([['Category', 'Sand', 'Gravel'], ['In use', 'Yes', 'No']]);
    // A record that is gone, or not found, is never shown as its number.
    expect(JSON.stringify(wordsForSave([change], 1, new Map()))).not.toContain('cat-1');
  });
  it('says how many more records the save had', () => {
    const many = Array.from({ length: 12 }, (_, n) => record('waste_dumps', 'added', null, { material_type: 'Rock', truck_plate: `T-${n}` }));
    const words = wordsForSave(many, 30, new Map());
    expect(words.title).toBe('Waste dump Rock');
    expect(words.facts.find(([label]) => label === 'Saved with it')?.[1]).toBe('Waste dump Rock and 28 more');
  });
  it('never shows a drawing of a signature, a whole list, or a key', () => {
    const words = changedLoad({ signature_json: '["M1 2"]', company_logo_uri: 'a'.repeat(64) });
    expect(words.changes).toEqual([['Signature', '', 'Changed'], ['Logo', '', 'Changed']]);
    expect(JSON.stringify(words)).not.toMatch(/M1 2|aaaa/);
  });
  it('has a name and a place in the order for every table, and finds nothing strange in an empty record', () => {
    for (const table of Object.keys(BUSINESS_TABLES)) {
      if (!isRecord(table)) continue;
      expect(RANKS[table], table).toBeTypeOf('number');
      for (const kind of ['added', 'changed', 'removed'] as const) {
        const words = said(record(table, kind, kind === 'added' ? null : {}, kind === 'removed' ? null : {}));
        expect(words.title, table).toMatch(/^[A-Z$]/);
        expect(`${words.title} ${words.sub.join(' ')}`, table).not.toMatch(/undefined|null|NaN|_/);
      }
    }
  });
  it('has a readable name for every column of every table of the app', async () => {
    const phone = await everyTableFilled(await freshAppRules());
    for (const table of Object.keys(BUSINESS_TABLES).filter(isRecord)) {
      const [one, other = one] = await phone.getAllAsync<Record<string, unknown>>(`SELECT * FROM "${table}"`);
      const added = said(record(table, 'added', null, one!));
      const labels = said(record(table, 'changed', one!, other!)).changes.map(([label]) => label);
      expect([...labels, ...added.facts.map(([label]) => label)].join(), table).not.toMatch(/_|\bjson\b|\bid\b|^is /i);
      expect(new Set(labels).size, `${table}: ${labels.join(', ')}`).toBe(labels.length);
      expect(added.title, table).not.toMatch(/\n/);
      expect(added.title.length, table).toBeLessThan(140);
    }
    phone.close();
  }, 60_000);
  it('finds the name of every record another one points to', async () => {
    const phone = await everyTableFilled(await freshAppRules());
    const unknown: string[] = [];
    for (const { name: table, links } of await readPhoneTables(phone)) {
      if (!isRecord(table)) continue;
      const [row] = await phone.getAllAsync<Record<string, unknown>>(`SELECT * FROM "${table}"`);
      const change = record(table, 'changed', row!, { ...row!, ...Object.fromEntries(links.map(({ column }) => [column, null])) });
      const names = new Map<string, string>();
      for (const { table: other, id } of referencesOf([change])) {
        const found = await phone.getFirstAsync<Record<string, unknown>>(`SELECT * FROM "${other}" WHERE "${KEY_OF[other] ?? 'id'}" = ?`, id);
        if (found !== null) names.set(`${other}/${id}`, nameOfRow(other, found));
        if (found !== null) expect(nameOfRow(other, found), other).not.toBe('');
      }
      expect(JSON.stringify(wordsForSave([change], 1, names)), table).not.toContain('not there any more');
      for (const { column, table: other } of links) {
        const [points] = referencesOf([record(table, 'added', null, { [column]: 'x' })]);
        if (points === undefined) unknown.push(`${table}.${column}`);
        else expect(points.table, `${table}.${column}`).toBe(other);
      }
    }
    phone.close();
    // The price itself is shown.
    expect(unknown).toEqual(['fuel_movements.fuel_price_history_id']);
  }, 60_000);
  it('finds the tables somebody means by a word', () => {
    expect(tablesCalled('truck')).toContain('truck_profiles');
    expect(tablesCalled('LOAD')).toEqual(expect.arrayContaining(['loads', 'quarry_purchases']));
    expect(tablesCalled('zzz')).toEqual([]);
  });
});

describe('an event in the activity log', () => {
  const event = (type: string, over: Partial<AuditedEvent> = {}): AuditedEvent => ({ type: type as never, reason: null, actorName: null, targetName: null, deviceName: null, ...over });
  it('has words for every event the server can write', () => {
    for (const type of SECURITY_AUDIT_EVENT_TYPES) {
      expect(EVENT_WORDS[type], type).toBeDefined();
      const words = wordsForEvent(event(type));
      expect(`${words.tag} ${words.title} ${words.sub.join(' ')}`, type).not.toMatch(/undefined|null|_/);
      expect(words.title, type).toMatch(/^[A-Z]/);
    }
  });
  it('tells a wrong password from a wrong code, and whose account it was', () => {
    expect(wordsForEvent(event('sign_in_failed', { reason: 'invalid_credentials', targetName: 'Sara' }))).toMatchObject({ tag: 'Refused', tone: 'stop', title: 'Wrong password', sub: ['Somebody tried to sign in as Sara'], kind: 'sign_in', place: 'website' });
    expect(wordsForEvent(event('sign_in_failed', { reason: 'invalid_credentials' })).sub).toEqual(['No account has the name that was typed']);
    expect(wordsForEvent(event('sign_in_failed', { reason: 'invalid_code' })).title).toBe('Wrong code');
    expect(wordsForEvent(event('device_sign_in_failed', { reason: 'invalid_credentials', targetName: 'Sara' }))).toMatchObject({ title: 'Wrong password', place: 'device' });
  });
  it('names a removed device, and hides only what the next line says again', () => {
    expect(wordsForEvent(event('device_revoked', { reason: 'owner_revoked', deviceName: 'Old laptop' }))).toMatchObject({ tag: 'Removed', title: 'Old laptop', kind: 'account', place: 'owner_website' });
    expect(wordsForEvent(event('device_revoked', { reason: 'signed_out', deviceName: 'Old laptop' }))).toMatchObject({ tag: 'Signed out', kind: 'sign_in', place: 'device' });
    expect([...HIDDEN_EVENTS].sort()).toEqual(['owner_confirmed', 'person_create_started']);
  });
});
