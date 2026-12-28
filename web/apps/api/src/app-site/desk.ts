import type { Pool, PoolClient } from 'pg';

import type { AppRules } from '../central/app-rules.ts';
import { ADVISORY_LOCK_KEY } from '../db/migrator.ts';
import { readChangeset, type TouchedRow } from './changeset.ts';
import { concernsRecords, saveChanges, type Person, type SavedChanges } from './saving.ts';
import { fillWorkingCopy, readRevision, type WorkingCopy } from './working-copy.ts';

/**
 * The one place where records are changed, for the website (DEC-730) and for
 * what a phone or laptop sends (DEC-734). The app's own code works on a copy in
 * memory; what it changed is saved in PostgreSQL, or nothing is.
 *
 * One change at a time. That is how the app works on a phone too, and it keeps
 * the copy and the database in step.
 */

/** Too many are waiting. */
export class TooBusy extends Error {}

/** The copy does not fit the database any more. It is made again, and the work is done once more. */
class OutOfStep extends Error {}

const MOST_WAITING = 500;

/** What a save became: its number, and the version of each record. */
export interface Saved extends SavedChanges {
  revision: number;
}

export interface Change<Result> {
  person: Person;
  /** When the person did it. */
  madeAt: Date;
  /** Where the person is: "today" is their day, as on a phone. */
  timeZone: string;
  /** The app's code, working on the copy. */
  action: () => Promise<Result>;
  /**
   * After the action, with the rows it touched. Returns what else belongs in the
   * same transaction, or null when there is nothing.
   */
  alongside?: (touched: readonly TouchedRow[], changesRecords: boolean) => Promise<((client: PoolClient, saved: Saved | null) => Promise<void>) | null>;
  /** Called when something was saved, or may have been. */
  onSaved?: () => void;
}

export interface Desk {
  rules(): Promise<AppRules>;
  /** Does this when everything before it is done, with a copy that fits the database. */
  inTurn<Result>(action: (copy: WorkingCopy) => Promise<Result>): Promise<Result>;
  /** Only inside {@link inTurn}. */
  change<Result>(copy: WorkingCopy, change: Change<Result>): Promise<Result>;
  inTransaction<Result>(begin: string, action: (client: PoolClient) => Promise<Result>): Promise<Result>;
  close(): void;
}

export interface DeskOptions {
  pool: Pool;
  /** The app's rules, asked for once, at the first call. */
  rules: () => Promise<AppRules>;
}

export function createDesk({ pool, rules: loadRules }: DeskOptions): Desk {
  let copy: WorkingCopy | null = null;
  let loaded: Promise<AppRules> | undefined;
  let waiting = 0;
  let last: Promise<unknown> = Promise.resolve();
  const rules = () => (loaded ??= loadRules());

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
      const appRules = await rules();
      copy = await inTransaction('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', (client) => fillWorkingCopy(client, appRules));
    }
    return copy;
  }

  async function save(client: PoolClient, copied: WorkingCopy, touched: readonly TouchedRow[], person: Person, madeAt: Date): Promise<Saved> {
    // Never at the same time as a migration, or as a backup that is brought in.
    await client.query('SELECT pg_advisory_xact_lock($1)', [ADVISORY_LOCK_KEY]);
    if ((await readRevision(client)) !== copied.revision) throw new OutOfStep();
    const saved = await saveChanges(client, copied, touched, person, madeAt);
    const { rows } = await client.query<{ revision: string }>('UPDATE dromex_app_state SET revision = revision + 1 RETURNING revision');
    const revision = Number(rows[0]!.revision);
    await client.query('INSERT INTO dromex_save (revision, rows_json, records_json, changed_by_user_id, device_id, made_at) VALUES ($1, $2, $3, $4, $5, $6)', [
      revision,
      JSON.stringify(saved.rows),
      JSON.stringify(saved.records),
      person.userId,
      person.deviceId ?? null,
      madeAt,
    ]);
    return { ...saved, revision };
  }

  return {
    rules,

    inTurn(action) {
      if (waiting >= MOST_WAITING) return Promise.reject(new TooBusy());
      waiting += 1;
      const once = async () => action(await current());
      const turn = last
        .then(async () => {
          try {
            return await once();
          } catch (cause) {
            if (!(cause instanceof OutOfStep)) throw cause;
            forget();
            return await once();
          }
        })
        .finally(() => {
          waiting -= 1;
        });
      last = turn.catch(() => undefined);
      return turn;
    },

    async change(copied, { person, madeAt, timeZone, action, alongside, onSaved = () => undefined }) {
      let saved: Saved | null = null;
      let revision = '';
      let sending = false;
      try {
        const result = await copied.phone.attempt(
          () => inZone(timeZone, action),
          async (changeset) => {
            // The app's own list of what still has to be sent to a cloud.
            await copied.phone.execAsync('DELETE FROM sync_outbox');
            const touched = readChangeset(changeset);
            const changesRecords = concernsRecords(copied, touched);
            const other = (await alongside?.(touched, changesRecords)) ?? null;
            if (!changesRecords && other === null) return;
            await inTransaction('BEGIN', async (client) => {
              if (changesRecords) {
                saved = await save(client, copied, touched, person, madeAt);
                revision = await readRevision(client);
              }
              await other?.(client, saved);
              sending = true;
            });
            sending = false;
          },
        );
        if (saved !== null) {
          Object.assign(copied, { revision, series: (saved as Saved).series, empty: false });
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
    },

    inTransaction,
    close: forget,
  };
}

async function inZone<Result>(timeZone: string, action: () => Promise<Result>): Promise<Result> {
  const before = process.env['TZ'];
  setTimeZone(timeZone);
  try {
    return await action();
  } finally {
    setTimeZone(before);
  }
}

function setTimeZone(zone: string | undefined): void {
  if (process.env['TZ'] === zone) return;
  if (zone === undefined) delete process.env['TZ'];
  else process.env['TZ'] = zone;
}
