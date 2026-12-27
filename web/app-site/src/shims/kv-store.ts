/**
 * expo-sqlite/kv-store: the settings of the app and its unfinished forms. They
 * are read once when the website starts, and every change is sent to the server
 * a moment later, so they are there on the next computer too.
 */
import { isSettingChange, type SettingChange } from '../../../apps/api/src/app-site/settings';
import { answerOf, request } from '../server';

const kept = new Map<string, string>();
/** Not sent yet, by name. The last one counts. */
let waiting = new Map<string, string | null>();
let timer: ReturnType<typeof setTimeout> | undefined;
let sending: Promise<void> | null = null;

const SOON_MS = 600;
const MOST_AT_ONCE = 50;

export async function loadSettings(): Promise<void> {
  const { settings } = (await answerOf('GET', '/api/app/settings')) as { settings: Record<string, string> };
  kept.clear();
  for (const [name, value] of Object.entries(settings)) kept.set(name, value);
}

const take = (): SettingChange[] => {
  const changes = [...waiting].slice(0, MOST_AT_ONCE);
  for (const [name] of changes) waiting.delete(name);
  return changes;
};

/** Sends what is waiting. Something that could not be sent waits for the next time. */
export async function sendSettings(): Promise<void> {
  clearTimeout(timer);
  timer = undefined;
  if (sending !== null) await sending;
  if (waiting.size === 0) return;
  const changes = take();
  sending = answerOf('POST', '/api/app/settings', { changes }).then(
    () => undefined,
    () => {
      waiting = new Map([...changes, ...waiting]);
      later(10_000);
    },
  );
  await sending;
  sending = null;
  if (waiting.size > 0 && timer === undefined) await sendSettings();
}

function later(ms = SOON_MS): void {
  if (timer !== undefined) clearTimeout(timer);
  timer = setTimeout(() => void sendSettings(), ms);
}

export const settingsAreWaiting = () => waiting.size > 0 || sending !== null;

/** Somebody else is signed in now: what is still waiting must not be saved under their name. */
export function forgetSettings(): void {
  clearTimeout(timer);
  timer = undefined;
  waiting.clear();
}

/** The page is closing or hidden: the last words, without waiting for an answer. */
export function sendLastSettings(): void {
  if (waiting.size > 0) void request('POST', '/api/app/settings', { changes: take() }, true);
}

function change(name: string, value: string | null): void {
  if (value === null) kept.delete(name);
  else kept.set(name, value);
  // A few belong to one device or to the server. Those stay in this page only.
  if (!isSettingChange([name, value])) return;
  waiting.set(name, value);
  later();
}

const Storage = {
  getItem: async (name: string) => kept.get(name) ?? null,
  setItem: async (name: string, value: string) => change(name, value),
  removeItem: async (name: string) => change(name, null),
  getAllKeys: async () => [...kept.keys()],
  multiGet: async (names: string[]) => names.map((name): [string, string | null] => [name, kept.get(name) ?? null]),
  multiSet: async (pairs: Array<[string, string]>) => pairs.forEach(([name, value]) => change(name, value)),
  multiRemove: async (names: string[]) => names.forEach((name) => change(name, null)),
};

export default Storage;
