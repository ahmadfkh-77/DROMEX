import type { ClientBase, Pool } from 'pg';

/**
 * What the app keeps as settings (DEC-730). On a phone they belong to the
 * phone. Here most belong to the person, and a few to the whole company.
 */

type Asks = Pick<ClientBase, 'query'> | Pick<Pool, 'query'>;

/** With this key the app signs the QR code on a receipt, so everybody needs the same one. */
export const RECEIPT_KEY = 'dromex.receipt-qr-key.v1';

const OF_THE_COMPANY: ReadonlySet<string> = new Set([
  RECEIPT_KEY,
  'dromex.bitumen.autoPlaceToday',
  'dromex.appearance.skyline',
  'dromex.appearance.skylineImage',
  'dromex.receipt.include-conversion.v1',
  'dromex.supplier-counters-finished.v1',
]);

/** The unfinished company load. On the phone it has a table of its own. */
export const LOAD_DRAFT = 'dromex.draft.load';

const NAME = /^dromex\.[A-Za-z0-9._-]{1,120}$/;
const LONGEST = 1_500_000;

/** Things that belong to one device or to the server, and are never taken from a browser. */
const NOT_HERE: ReadonlySet<string> = new Set([RECEIPT_KEY, LOAD_DRAFT, 'dromex.account.v1', 'dromex.bluetooth-printer.v1', 'dromex.firebase.owner-session.v1']);

export type SettingChange = [name: string, value: string | null];

export function isSettingChange(change: unknown): change is SettingChange {
  if (!Array.isArray(change) || change.length !== 2) return false;
  const [name, value] = change as unknown[];
  return typeof name === 'string' && NAME.test(name) && !NOT_HERE.has(name) && (value === null || (typeof value === 'string' && value.length <= LONGEST));
}

const ownerOf = (name: string, userId: string) => (OF_THE_COMPANY.has(name) ? null : userId);

/** Everything the app may find in its settings, for this person. */
export async function readSettings(asks: Asks, userId: string): Promise<Record<string, string>> {
  const { rows } = await asks.query<{ name: string; value: string }>('SELECT name, value FROM dromex_app_setting WHERE (user_id = $1 OR user_id IS NULL) AND name <> $2 ORDER BY name', [userId, LOAD_DRAFT]);
  return Object.fromEntries(rows.map((row) => [row.name, row.value]));
}

export async function readSetting(asks: Asks, userId: string, name: string): Promise<string | null> {
  const { rows } = await asks.query<{ value: string }>('SELECT value FROM dromex_app_setting WHERE user_id IS NOT DISTINCT FROM $1 AND name = $2', [ownerOf(name, userId), name]);
  return rows[0]?.value ?? null;
}

export async function writeSettings(asks: Asks, userId: string, changes: readonly SettingChange[]): Promise<void> {
  for (const [name, value] of changes) {
    if (value === null) await asks.query('DELETE FROM dromex_app_setting WHERE user_id IS NOT DISTINCT FROM $1 AND name = $2', [ownerOf(name, userId), name]);
    else {
      await asks.query(
        `INSERT INTO dromex_app_setting (user_id, name, value) VALUES ($1, $2, $3)
         ON CONFLICT ON CONSTRAINT dromex_app_setting_once DO UPDATE SET value = EXCLUDED.value, saved_at = now()`,
        [ownerOf(name, userId), name, value],
      );
    }
  }
}

/** The receipt key is made once, by the server. Two browsers can never make two. */
export async function ensureReceiptKey(asks: Asks, make: () => string): Promise<void> {
  await asks.query('INSERT INTO dromex_app_setting (user_id, name, value) VALUES (NULL, $1, $2) ON CONFLICT DO NOTHING', [RECEIPT_KEY, make()]);
}
