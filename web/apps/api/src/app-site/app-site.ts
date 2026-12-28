import { randomBytes } from 'node:crypto';

import type { Pool } from 'pg';

import type { AppDatabase, AppRules } from '../central/app-rules.ts';
import { isAppCall, type RecordClass } from './calls.ts';
import type { Desk } from './desk.ts';
import type { Logos } from './logos.ts';
import { shortenNumbers, withoutCode, type Person } from './saving.ts';
import { ensureReceiptKey, LOAD_DRAFT, readSetting, readSettings, writeSettings, type SettingChange } from './settings.ts';
import { logoAddress, type WorkingCopy } from './working-copy.ts';

/**
 * The daily work on the website (DEC-730): the screens of the app run in the
 * browser, and each thing they ask of the records is done here, by the app's
 * own record classes at the desk (`desk.ts`), and saved in PostgreSQL.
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

export interface AppSite {
  call(person: Person, call: AppCall): Promise<unknown>;
  settings(person: Person): Promise<Record<string, string>>;
  saveSettings(person: Person, changes: readonly SettingChange[]): Promise<void>;
  /** Keeps a logo, and returns where the browser finds it. */
  addLogo(bytes: Uint8Array): Promise<string>;
  logo(fingerprint: string, extension: string): Promise<Uint8Array | null>;
}

export interface AppSiteOptions {
  pool: Pool;
  /** Where records are changed, one after the other. Shared with whatever else changes them. */
  desk: Desk;
  logos: Logos;
  now?: () => Date;
}

/** How many answers are remembered, for a browser that has to ask again. More than can wait. */
const MOST_REMEMBERED = 600;

type Records = Record<string, (...args: unknown[]) => Promise<unknown>>;
type RecordsOn = new (db: AppDatabase, preferences: Preferences) => Records;

/** What the app's bitumen records use of its settings. */
interface Preferences {
  getItem(name: string): Promise<string | null>;
  setItem(name: string, value: string): Promise<void>;
}

export function createAppSite({ pool, desk, logos, now = () => new Date() }: AppSiteOptions): AppSite {
  const remembered = new Map<string, Promise<unknown>>();

  async function draftFor(copied: WorkingCopy, userId: string): Promise<void> {
    if (copied.draftOf === userId) return;
    const draft = await readSetting(pool, userId, LOAD_DRAFT);
    await copied.phone.runAsync('DELETE FROM load_drafts');
    if (draft !== null) await copied.phone.runAsync("INSERT INTO load_drafts (id, payload_json, updated_at) VALUES ('current', ?, ?)", draft, now().toISOString());
    copied.draftOf = userId;
  }

  async function once(copied: WorkingCopy, person: Person, { recordClass, method, args, timeZone }: AppCall, onSaved: () => void): Promise<unknown> {
    await draftFor(copied, person.userId);
    const appRules = await desk.rules();

    const settings: SettingChange[] = [];
    const preferences: Preferences = {
      getItem: async (name) => settings.findLast(([changed]) => changed === name)?.[1] ?? readSetting(pool, person.userId, name),
      setItem: async (name, value) => {
        settings.push([name, value]);
      },
    };
    const Records = (appRules as unknown as Record<string, RecordsOn>)[`Sqlite${recordClass}`]!;
    return desk.change(copied, {
      person,
      madeAt: now(),
      timeZone,
      onSaved,
      action: async () => {
        try {
          return await new Records(copied.phone, preferences)[method]!(...args);
        } catch (cause) {
          throw answerOf(cause);
        }
      },
      alongside: async (touched, changesRecords) => {
        if (touched.some((row) => row.table === 'load_drafts')) {
          const draft = await copied.phone.getFirstAsync<{ payload_json: string }>('SELECT payload_json FROM load_drafts');
          settings.push([LOAD_DRAFT, draft?.payload_json ?? null]);
        }
        if (changesRecords) await shortenNumbers(copied, touched);
        return settings.length === 0 ? null : (client) => writeSettings(client, person.userId, settings);
      },
    });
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
      const answer = desk.inTurn(async (copied) => shortened(await once(copied, person, call, onSaved)));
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
      const { fingerprint, extension } = await logos.add(bytes);
      return logoAddress(fingerprint, extension);
    },

    async logo(fingerprint, extension) {
      const found = await logos.read(fingerprint);
      return found?.extension === extension ? found.bytes : null;
    },
  };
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
