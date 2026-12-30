import type { Pool } from 'pg';

import type { SecurityAuditEventType } from '../auth/security-audit.ts';
import { ENDED_ON_DEVICE, EVENT_WORDS, eventsCalled, HIDDEN_EVENTS, wordsForEvent } from './event-words.ts';
import { KEY_OF, MONEY_TABLES, nameOfRow, NOT_COUNTED, PRICE_COLUMNS, RANKS, referencesOf, tablesCalled, wordsForSave, type ChangedRecord, type Json, type Words } from './record-words.ts';

/**
 * The Owner's activity log (DEC-582, DEC-701, DEC-741): who did what, when and
 * where. It only reads. What it shows was written down when it happened:
 *
 * - `dromex_change`: every save of a record, from the website, a phone or a
 *   laptop. All rows of one save have the same moment of arrival, which is
 *   the moment its transaction began, and become one line.
 * - `dromex_audit_event`: sign-ins, accounts and devices.
 * - `dromex_import`: a backup that was brought in.
 *
 * Newest first, by when it was done, not by when the server heard of it. The
 * Owner is checked again here, whoever asks (DEC-428).
 */

export type ActivityKind = 'record' | 'money' | 'sign_in' | 'account';
export type PlaceKind = 'website' | 'owner_website' | 'device' | 'server';

export interface Question {
  kind: 'all' | ActivityKind;
  /** Words to look for. Empty: none. */
  text: string;
  /** An account, or `nobody`: done by somebody who was not signed in, or by the server. */
  who: string | null;
  /** `website`, `owner_website`, `server`, or `device:` and the number of one of its sign-ins. */
  where: string | null;
  /** Nothing from before this moment. */
  from: string | null;
  /** Where the page before this one ended: its {@link Page.more}. */
  before: string | null;
}

export interface Line extends Words {
  id: string;
  kind: ActivityKind;
  /** When it was done, by the clock of the device. */
  at: string;
  /** When the server heard of it. Only for what a phone or laptop sent. */
  receivedAt: string | null;
  who: { name: string; isOwner: boolean } | null;
  place: { kind: PlaceKind; device: string | null };
  /** The internet address, of sign-ins and changes of accounts. */
  address: string | null;
  /** The date a new record itself carries: the one among the facts as `dayOf`. */
  ownDay: string | null;
}
export interface Page {
  ok: true;
  lines: Line[];
  more: string | null;
  people: Array<{ id: string; name: string; isOwner: boolean }>;
  devices: Array<{ id: string; name: string }>;
}
export interface ActivityLog {
  page(actor: { userId: string }, question: Question): Promise<Page | { ok: false; error: 'forbidden' }>;
}

export const LINES_ON_A_PAGE = 50;
/** So many records of one save are looked at. The rest are only counted. */
const RECORDS_OF_A_SAVE = 12;

const MICROSECONDS = (moment: string) => `(extract(epoch FROM ${moment}) * 1000000)::bigint`;
/** Lines of the same microsecond keep one order: by where they come from, and then by their number. */
const SOURCE = { import: 0, save: 1, event: 2 } as const;

interface Found {
  /** Microseconds since 1970. */
  us: bigint;
  source: number;
  id: bigint;
  line: Line;
}
const newestFirst = (one: Found, other: Found) => {
  for (const [a, b] of [[one.us, other.us], [BigInt(one.source), BigInt(other.source)], [one.id, other.id]] as const) if (a !== b) return a < b ? 1 : -1;
  return 0;
};

/** For `LIKE`: the typed text itself, wherever it stands. */
const anywhere = (typed: string) => `%${typed.replaceAll(/[\\%_]/g, (sign) => `\\${sign}`)}%`;

const SAVES = `
  SELECT us::text, first_id::text AS id, made_at, received_at, changed_by_user_id AS user_id, device_id::text, counted::int, ids::text[]
    FROM (
      SELECT ${MICROSECONDS('max(c.made_at)')} AS us, min(c.id) AS first_id, max(c.made_at) AS made_at, c.received_at, c.changed_by_user_id, c.device_id,
             count(*) FILTER (WHERE c.table_name <> ALL($3::text[])) AS counted,
             (array_agg(c.id ORDER BY COALESCE(r.rank, 999), c.kind <> 'added', c.id))[1:${RECORDS_OF_A_SAVE}] AS ids,
             (array_agg(c.table_name ORDER BY COALESCE(r.rank, 999), c.kind <> 'added', c.id))[1] = ANY($4::text[]) AS about_money,
             -- The CASE stands inside, so that no record is opened that need not be.
             bool_or(CASE WHEN $5 = 'money' AND c.kind = 'changed' THEN EXISTS (
               SELECT 1 FROM unnest($6::text[]) AS price (name) WHERE (c.before_json::json ->> price.name) IS DISTINCT FROM (c.after_json::json ->> price.name)) END) AS price_changed,
             bool_or(CASE WHEN $7::text IS NOT NULL THEN
               c.table_name = ANY($8::text[]) OR c.changed_by_user_id = ANY($9::text[]) OR c.device_id = ANY($10::bigint[])
               OR EXISTS (SELECT 1 FROM json_each_text(COALESCE(c.after_json, c.before_json)::json) AS part
                           WHERE part.key !~ '(^id|_id|_key|_json|_uri)$' AND left(part.value, 1) NOT IN ('[', '{') AND part.value ILIKE $7) END) AS found
        FROM dromex_change c LEFT JOIN unnest($1::text[], $2::int[]) AS r (table_name, rank) ON r.table_name = c.table_name
       WHERE ($11::text IS NULL OR c.changed_by_user_id = $11)
         AND (NOT $12::boolean OR c.device_id IS NULL)
         AND ($13::bigint[] IS NULL OR c.device_id = ANY($13))
         AND ($14::timestamptz IS NULL OR c.made_at >= $14)
       GROUP BY c.received_at, c.changed_by_user_id, c.device_id
    ) AS save
   WHERE CASE $5 WHEN 'money' THEN about_money OR COALESCE(price_changed, FALSE) WHEN 'record' THEN NOT about_money ELSE TRUE END
     AND ($7 IS NULL OR found)
     AND ($15::bigint IS NULL OR (us, ${SOURCE.save}, first_id) < ($15, $16::int, $17::bigint))
   ORDER BY save.us DESC, save.first_id DESC LIMIT $18`;

const EVENTS = `
  SELECT * FROM (
    SELECT ${MICROSECONDS('e.occurred_at')} AS us, e.id, e.occurred_at, e.event_type, e.reason, e.client_address, e.actor_user_id, e.target_user_id, e.device_id,
           -- Whoever is refused at the sign-in has not shown who they are.
           CASE WHEN e.outcome = 'failure' AND w.kind = 'sign_in' THEN NULL ELSE e.actor_user_id END AS user_id,
           CASE WHEN e.event_type = 'device_revoked' AND e.reason = ANY($4::text[]) THEN 'sign_in' ELSE w.kind END AS kind,
           CASE WHEN e.event_type = 'device_revoked' AND e.reason = ANY($4::text[]) THEN 'device' ELSE w.place END AS place,
           device.name AS device_name
      FROM dromex_audit_event e
      JOIN unnest($1::text[], $2::text[], $3::text[]) AS w (event_type, kind, place) ON w.event_type = e.event_type
      LEFT JOIN dromex_device device ON device.id = e.device_id
  ) AS event
   WHERE ($5 = 'all' OR kind = $5)
     AND ($6::text IS NULL OR actor_user_id = ANY($16::text[]) OR target_user_id = ANY($16) OR device_name ILIKE $6 OR client_address ILIKE $6 OR event_type = ANY($7::text[]))
     AND ($8::text IS NULL OR CASE WHEN $8 = 'nobody' THEN user_id IS NULL ELSE user_id = $8 END)
     AND ($9::text IS NULL OR place = $9)
     AND ($10::bigint[] IS NULL OR device_id = ANY($10))
     AND ($11::timestamptz IS NULL OR occurred_at >= $11)
     AND ($12::bigint IS NULL OR (us, ${SOURCE.event}, id) < ($12, $13::int, $14::bigint))
   ORDER BY us DESC, id DESC LIMIT $15`;

const SHOWN_EVENTS = (Object.keys(EVENT_WORDS) as SecurityAuditEventType[]).filter((type) => !HIDDEN_EVENTS.includes(type));
const RANKED = Object.entries(RANKS);

export function createActivityLog({ pool }: { pool: Pick<Pool, 'query'> }): ActivityLog {
  async function isOwner(userId: string): Promise<boolean> {
    const { rowCount } = await pool.query(`SELECT 1 FROM dromex_principal WHERE user_id = $1 AND is_owner AND status = 'active' AND mfa_completed_at IS NOT NULL`, [userId]);
    return rowCount === 1;
  }

  /** One device signs in again and again. Here all its sign-ins are one: the same person, kind and name. */
  async function devicesNow() {
    const { rows } = await pool.query<{ id: string; ids: string[]; name: string }>(
      `SELECT max(id)::text AS id, array_agg(id::text) AS ids, name FROM dromex_device GROUP BY user_id, platform, name ORDER BY max(id) DESC`,
    );
    return rows;
  }
  async function peopleNow() {
    const { rows } = await pool.query<{ id: string; name: string; isOwner: boolean }>(
      `SELECT u.id, u.name, COALESCE(p.is_owner, FALSE) AS "isOwner" FROM "user" u LEFT JOIN dromex_principal p ON p.user_id = u.id ORDER BY 3 DESC, u.name, u.id`,
    );
    return rows;
  }

  async function namesOf(records: readonly ChangedRecord[]): Promise<Map<string, string>> {
    const wanted = new Map<string, string[]>();
    for (const { table, id } of referencesOf(records)) wanted.set(table, [...(wanted.get(table) ?? []), id]);
    const names = new Map<string, string>();
    for (const [table, ids] of wanted) {
      // The names of the tables and columns are the ones written down in record-words.ts.
      const key = KEY_OF[table] ?? 'id';
      const { rows } = await pool.query<Record<string, unknown>>(`SELECT * FROM business."${table}" WHERE "${key}" = ANY($1)`, [ids]);
      for (const row of rows) names.set(`${table}/${String(row[key])}`, nameOfRow(table, row as Json));
    }
    return names;
  }

  return {
    async page(actor, question) {
      if (!(await isOwner(actor.userId))) return { ok: false, error: 'forbidden' };
      const devices = await devicesNow();
      const people = await peopleNow();
      const person = new Map(people.map((each) => [each.id, { name: each.name, isOwner: each.isOwner }]));
      const deviceName = new Map(devices.flatMap(({ ids, name }) => ids.map((id) => [id, name] as const)));

      const { kind, text, from } = question;
      const typed = text === '' ? null : anywhere(text);
      const contains = (words: string) => words.toLowerCase().includes(text.toLowerCase());
      // The page calls the Owner "Owner", whatever name the account has.
      const peopleCalled = typed === null ? [] : people.filter(({ name, isOwner: owner }) => contains(name) || (owner && contains('Owner'))).map(({ id }) => id);
      const calledName = (id: string | null) => (id === null ? null : person.get(id)?.isOwner ? 'the Owner' : (person.get(id)?.name ?? null));
      const [beforeUs, beforeSource, beforeId] = question.before?.split('.') ?? [null, null, null];
      const onDevice = question.where?.startsWith('device:') ? question.where.slice('device:'.length) : null;
      const deviceIds = onDevice === null ? null : (devices.find(({ ids }) => ids.includes(onDevice))?.ids ?? []);
      const place = onDevice === null ? question.where : 'device';
      const most = LINES_ON_A_PAGE + 1;
      const found: Found[] = [];

      if ((kind === 'all' || kind === 'record' || kind === 'money') && question.who !== 'nobody' && (place === null || place === 'website' || place === 'device')) {
        const { rows: saves } = await pool.query<{ us: string; id: string; made_at: Date; received_at: Date; user_id: string; device_id: string | null; counted: number; ids: string[] }>(SAVES, [
          RANKED.map(([table]) => table),
          RANKED.map(([, rank]) => rank),
          NOT_COUNTED,
          MONEY_TABLES,
          kind,
          PRICE_COLUMNS,
          typed,
          tablesCalled(text),
          peopleCalled,
          typed === null ? [] : devices.filter(({ name }) => contains(name)).flatMap(({ ids }) => ids),
          question.who,
          place === 'website',
          deviceIds,
          from,
          beforeUs,
          beforeSource,
          beforeId,
          most,
        ]);
        const { rows } = await pool.query<{ id: string; table_name: string; record_id: string; kind: ChangedRecord['kind']; before_json: string | null; after_json: string | null }>(
          'SELECT id::text, table_name, record_id, kind, before_json, after_json FROM dromex_change WHERE id = ANY($1::bigint[])',
          [saves.flatMap(({ ids }) => ids)],
        );
        const read = (json: string | null) => (json === null ? null : (JSON.parse(json) as Json));
        const records = new Map(rows.map((row) => [row.id, { table: row.table_name, id: row.record_id, kind: row.kind, before: read(row.before_json), after: read(row.after_json) } satisfies ChangedRecord]));
        const names = await namesOf([...records.values()]);
        for (const save of saves) {
          const { ownDay, ...words } = wordsForSave(save.ids.flatMap((id) => records.get(id) ?? []), save.counted, names);
          const about = records.get(save.ids[0]!)?.table ?? '';
          found.push({
            us: BigInt(save.us),
            source: SOURCE.save,
            id: BigInt(save.id),
            line: {
              id: `s${save.id}`,
              kind: MONEY_TABLES.includes(about) || words.title.startsWith('Price of') ? 'money' : 'record',
              at: save.made_at.toISOString(),
              receivedAt: save.device_id === null ? null : save.received_at.toISOString(),
              who: person.get(save.user_id) ?? null,
              place: save.device_id === null ? { kind: 'website', device: null } : { kind: 'device', device: deviceName.get(save.device_id) ?? null },
              address: null,
              ownDay,
              ...words,
            },
          });
        }
      }

      if (kind === 'all' || kind === 'sign_in' || kind === 'account') {
        const { rows } = await pool.query<{
          us: string; id: string; occurred_at: Date; event_type: SecurityAuditEventType; reason: string | null; client_address: string | null;
          actor_user_id: string | null; target_user_id: string | null; user_id: string | null; kind: 'sign_in' | 'account'; place: PlaceKind; device_name: string | null;
        }>(EVENTS, [
          SHOWN_EVENTS,
          SHOWN_EVENTS.map((type) => EVENT_WORDS[type].kind),
          SHOWN_EVENTS.map((type) => EVENT_WORDS[type].place),
          ENDED_ON_DEVICE,
          kind,
          typed,
          eventsCalled(text),
          question.who,
          place,
          deviceIds,
          from,
          beforeUs,
          beforeSource,
          beforeId,
          most,
          peopleCalled,
        ]);
        for (const row of rows) {
          const { kind: _kind, place: _place, ...words } = wordsForEvent({ type: row.event_type, reason: row.reason, actorName: calledName(row.actor_user_id), targetName: calledName(row.target_user_id), deviceName: row.device_name });
          found.push({
            us: BigInt(row.us),
            source: SOURCE.event,
            id: BigInt(row.id),
            line: {
              id: `e${row.id}`,
              kind: row.kind,
              at: row.occurred_at.toISOString(),
              receivedAt: null,
              who: row.user_id === null ? null : (person.get(row.user_id) ?? null),
              place: { kind: row.place, device: row.place === 'device' ? row.device_name : null },
              address: row.client_address,
              ownDay: null,
              ...words,
            },
          });
        }
      }

      if ((kind === 'all' || kind === 'record') && (question.who === null || question.who === 'nobody') && (place === null || place === 'server')) {
        const { rows } = await pool.query<{ us: string; id: string; brought_in_at: Date; backup_made_at: Date; counts_json: string }>(
          `SELECT ${MICROSECONDS('brought_in_at')}::text AS us, id::text, brought_in_at, backup_made_at, counts_json FROM dromex_import
            WHERE ($1::timestamptz IS NULL OR brought_in_at >= $1)
              AND ($2::bigint IS NULL OR (${MICROSECONDS('brought_in_at')}, ${SOURCE.import}, id) < ($2, $3::int, $4::bigint))
            ORDER BY id DESC LIMIT $5`,
          [from, beforeUs, beforeSource, beforeId, most],
        );
        const words = { tag: 'Brought in', title: 'The records of a backup' };
        for (const row of rows) {
          if (typed !== null && !contains(`${words.tag} ${words.title}`)) continue;
          const count = Object.values(JSON.parse(row.counts_json) as Record<string, number>).reduce((all, each) => all + each, 0);
          found.push({
            us: BigInt(row.us),
            source: SOURCE.import,
            id: BigInt(row.id),
            line: {
              id: `i${row.id}`,
              kind: 'record',
              at: row.brought_in_at.toISOString(),
              receivedAt: null,
              who: null,
              place: { kind: 'server', device: null },
              address: null,
              ownDay: null,
              ...words,
              tone: 'good',
              sub: ['With a typed command on the server'],
              facts: [['Backup made at', { at: row.backup_made_at.toISOString() }], ['Records', count.toLocaleString('en-US')]],
              changes: [],
            },
          });
        }
      }

      found.sort(newestFirst);
      const shown = found.slice(0, LINES_ON_A_PAGE);
      const last = shown.at(-1);
      return {
        ok: true,
        lines: shown.map(({ line }) => line),
        more: found.length > LINES_ON_A_PAGE && last !== undefined ? `${last.us}.${last.source}.${last.id}` : null,
        people,
        devices: devices.map(({ id, name }) => ({ id, name })),
      };
    },
  };
}
