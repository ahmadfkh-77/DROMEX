import { randomBytes } from 'node:crypto';

import type { Pool, PoolClient } from 'pg';

import type { AppDatabase, AppRules } from '../central/app-rules.ts';
import { sha256 } from '../central/backup-file.ts';
import { addLogos, readLogo } from '../central/logo-folder.ts';
import { ADVISORY_LOCK_KEY } from '../db/migrator.ts';
import { isAppCall, type RecordClass } from './calls.ts';
import { readChangeset } from './changeset.ts';
import { concernsRecords, NotSaved, saveChanges, shortenNumbers, withoutCode, type Person } from './saving.ts';
import { ensureReceiptKey, LOAD_DRAFT, readSetting, readSettings, writeSettings, type SettingChange } from './settings.ts';
import { fillWorkingCopy, logoAddress, readRevision, type WorkingCopy } from './working-copy.ts';

/**
 * The daily work on the website (DEC-730): the screens of the app run in the
 * browser, and each thing they ask of the records is done here, by the app's
 * own record classes on the working copy, and saved in PostgreSQL.
 *
 * One call at a time. That is how the app works on a phone too, and it keeps
 * the copy and the database in step.
 */

export interface AppCall {
  /**
   * Made by the browser for each thing it asks. When the answer was lost on the
   * way, it asks again with the same one, and nothing is done a second time.
   */
  id: string;
  recordClass: string;
  method: string;
  args: unknown[];
  /** Where the person is, as the browser knows it: "today" is their day, as on a phone. */
  timeZone: string;
}

/** Something the app itself says to the person: "Choose a project first." */
export class AppAnswer extends Error {}
/** This cannot be asked. */
export class NoSuchCall extends Error {}
/** Too many are waiting. */
export class TooBusy extends Error {}

export interface AppSite {
  call(person: Person, call: AppCall): Promise<unknown>;
  settings(person: Person): Promise<Record<string, string>>;
  saveSettings(person: Person, changes: readonly SettingChange[]): Promise<void>;
  /** Keeps a logo, and returns where the browser finds it. */
  addLogo(bytes: Uint8Array): Promise<string>;
  logo(fingerprint: string, extension: string): Promise<Uint8Array | null>;
  close(): void;
}

export interface AppSiteOptions {
  pool: Pool;
  /** The app's rules, asked for once, at the first call. */
  rules: () => Promise<AppRules>;
  logoFolder: string;
  now?: () => Date;
}

/** The copy does not fit the database any more. It is made again, and the call is done once more. */
class OutOfStep extends Error {}

const MOST_WAITING = 500;
/** How many answers are remembered, for a browser that has to ask again. More than can wait. */
const MOST_REMEMBERED = 600;

type Records = Record<string, (...args: unknown[]) => Promise<unknown>>;
type RecordsOn = new (db: AppDatabase, preferences: Preferences) => Records;

/** What the app's bitumen records use of its settings. */
interface Preferences {
  getItem(name: string): Promise<string | null>;
  setItem(name: string, value: string): Promise<void>;
}

const PICTURES: ReadonlyArray<[extension: string, begin: readonly number[]]> = [
  ['png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
  ['jpg', [0xff, 0xd8, 0xff]],
];
const LARGEST_LOGO = 2_000_000;

export function createAppSite({ pool, rules: loadRules, logoFolder, now = () => new Date() }: AppSiteOptions): AppSite {
  let copy: WorkingCopy | null = null;
  let rules: Promise<AppRules> | undefined;
  let waiting = 0;
  let last: Promise<unknown> = Promise.resolve();
  const remembered = new Map<string, Promise<unknown>>();

  function inTurn<Result>(action: () => Promise<Result>): Promise<Result> {
    if (waiting >= MOST_WAITING) return Promise.reject(new TooBusy());
    waiting += 1;
    const turn = last.then(action).finally(() => {
      waiting -= 1;
    });
    last = turn.catch(() => undefined);
    return turn;
  }

  function forget(): void {
    copy?.phone.close();
    copy = null;
  }

  async function inTransaction<Result>(begin: string, action: (client: PoolClient) => Promise<Result>): Promise<Result> {
    const client = await pool.connect();
    let broken: Error | undefined;
    const onLost = (cause: Error) => {
      broken = cause;
    };
    client.on('error', onLost);
    try {
      await client.query(begin);
      const result = await action(client);
      await client.query('COMMIT');
      return result;
    } catch (cause) {
      await client.query('ROLLBACK').catch((lost: Error) => {
        broken = lost;
      });
      throw cause;
    } finally {
      client.off('error', onLost);
      client.release(broken);
    }
  }

  /** The copy, made again when somebody else changed the database. */
  async function current(): Promise<WorkingCopy> {
    if (copy !== null && copy.revision !== (await readRevision(pool))) forget();
    if (copy === null) {
      const appRules = await (rules ??= loadRules());
      copy = await inTransaction('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', (client) => fillWorkingCopy(client, appRules));
    }
    return copy;
  }

  async function draftFor(copied: WorkingCopy, userId: string): Promise<void> {
    if (copied.draftOf === userId) return;
    const draft = await readSetting(pool, userId, LOAD_DRAFT);
    await copied.phone.runAsync('DELETE FROM load_drafts');
    if (draft !== null) await copied.phone.runAsync("INSERT INTO load_drafts (id, payload_json, updated_at) VALUES ('current', ?, ?)", draft, now().toISOString());
    copied.draftOf = userId;
  }

  async function once(person: Person, { recordClass, method, args, timeZone }: AppCall, onSaved: () => void): Promise<unknown> {
    const copied = await current();
    await draftFor(copied, person.userId);
    const appRules = await rules!;

    const settings: SettingChange[] = [];
    const preferences: Preferences = {
      getItem: async (name) => settings.findLast(([changed]) => changed === name)?.[1] ?? readSetting(pool, person.userId, name),
      setItem: async (name, value) => {
        settings.push([name, value]);
      },
    };
    const Records = (appRules as unknown as Record<string, RecordsOn>)[`Sqlite${recordClass}`]!;
    let saved: { revision: string; series: Map<string, number> } | undefined;
    let sending = false;

    const zone = process.env['TZ'];
    try {
      const result = await copied.phone.attempt(
        async () => {
          setTimeZone(timeZone);
          try {
            return await new Records(copied.phone, preferences)[method]!(...args);
          } catch (cause) {
            throw answerOf(cause);
          } finally {
            setTimeZone(zone);
          }
        },
        async (changeset) => {
          // The app's own list of what still has to be sent to a cloud.
          await copied.phone.execAsync('DELETE FROM sync_outbox');
          const touched = readChangeset(changeset);
          if (touched.some((row) => row.table === 'load_drafts')) {
            const draft = await copied.phone.getFirstAsync<{ payload_json: string }>('SELECT payload_json FROM load_drafts');
            settings.push([LOAD_DRAFT, draft?.payload_json ?? null]);
          }
          const records = concernsRecords(copied, touched);
          if (!records && settings.length === 0) return;
          if (records) await shortenNumbers(copied, touched);

          await inTransaction('BEGIN', async (client) => {
            await writeSettings(client, person.userId, settings);
            if (!records) return;
            // Never at the same time as a migration, or as a backup that is brought in.
            await client.query('SELECT pg_advisory_xact_lock($1)', [ADVISORY_LOCK_KEY]);
            if ((await readRevision(client)) !== copied.revision) throw new OutOfStep();
            const series = await saveChanges(client, copied, touched, person, now());
            await client.query('UPDATE dromex_app_state SET revision = revision + 1');
            saved = { series, revision: await readRevision(client) };
            sending = true;
          });
          sending = false;
        },
      );
      if (saved !== undefined) {
        Object.assign(copied, saved, { empty: false });
        onSaved();
      }
      return result;
    } catch (cause) {
      // Whether the last word arrived is not known, so the copy may be wrong.
      if (sending) {
        forget();
        onSaved();
      }
      throw cause;
    }
  }

  return {
    call(person, call) {
      if (!isAppCall(call.recordClass, call.method)) return Promise.reject(new NoSuchCall());
      const name = `${person.userId} ${call.id}`;
      const before = remembered.get(name);
      if (before !== undefined) return before;
      let mayHaveSaved = false;
      const onSaved = () => {
        mayHaveSaved = true;
      };
      const answer = inTurn(async () => {
        try {
          return shortened(await once(person, call, onSaved));
        } catch (cause) {
          if (!(cause instanceof OutOfStep)) throw cause;
          forget();
          return shortened(await once(person, call, onSaved));
        }
      });
      remembered.set(name, answer);
      if (remembered.size > MOST_REMEMBERED) remembered.delete(remembered.keys().next().value!);
      // Looking something up twice does no harm, and the lists are long.
      const done = () => void (mayHaveSaved || remembered.delete(name));
      answer.then(done, done);
      return answer;
    },

    async settings({ userId }) {
      await ensureReceiptKey(pool, () => randomBytes(32).toString('hex'));
      return readSettings(pool, userId);
    },

    saveSettings: ({ userId }, changes) => writeSettings(pool, userId, changes),

    async addLogo(bytes) {
      const extension = PICTURES.find(([, begin]) => begin.every((byte, i) => bytes[i] === byte))?.[0];
      if (extension === undefined) throw new NotSaved('Choose a PNG or JPEG picture.');
      if (bytes.length > LARGEST_LOGO) throw new NotSaved('This picture is too large. Choose a smaller one.');
      const logo = { fingerprint: sha256(bytes), extension, bytes };
      const { rows } = await pool.query<{ extension: string }>('SELECT extension FROM dromex_media WHERE fingerprint = $1', [logo.fingerprint]);
      if (rows[0] !== undefined) return logoAddress(logo.fingerprint, rows[0].extension);
      await addLogos(logoFolder, [logo]);
      await pool.query('INSERT INTO dromex_media (fingerprint, extension, byte_count) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [logo.fingerprint, extension, bytes.length]);
      return logoAddress(logo.fingerprint, extension);
    },

    async logo(fingerprint, extension) {
      const { rows } = await pool.query('SELECT 1 FROM dromex_media WHERE fingerprint = $1 AND extension = $2', [fingerprint, extension]);
      return rows.length === 0 ? null : readLogo(logoFolder, { fingerprint, extension });
    },

    close: forget,
  };
}

function setTimeZone(zone: string | undefined): void {
  if (process.env['TZ'] === zone) return;
  if (zone === undefined) delete process.env['TZ'];
  else process.env['TZ'] = zone;
}

/** SQLite's numbers for a name or a record that is there already: a UNIQUE rule and a primary key. */
const TWICE: ReadonlySet<unknown> = new Set([2067, 1555]);

/** What the app says when something is not allowed is meant for the person. A fault in a program is not. */
export function answerOf(cause: unknown): unknown {
  if (!(cause instanceof Error)) return cause;
  // The small database makes its errors in the same way as the app, but with a code. Its words are not for people.
  if ('errcode' in cause) return TWICE.has(cause.errcode) ? new AppAnswer('This is already there. Look for one with the same name, number or plate.') : cause;
  const fromRules = Object.getPrototypeOf(cause) === Error.prototype;
  return fromRules && cause.message !== '' ? new AppAnswer(cause.message) : cause;
}

/** The numbers in the answer, as they were saved. */
function shortened(result: unknown): unknown {
  if (result === undefined) return undefined;
  const text = JSON.stringify(result);
  const short = withoutCode(text);
  return short === text ? result : JSON.parse(short);
}

export type { RecordClass };
