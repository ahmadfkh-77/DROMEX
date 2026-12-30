/**
 * The activity log as the page writes it (DEC-582, DEC-741). The server says
 * what happened, in words; days and times are written here, in the reader's
 * own time.
 */

export const ACTIVITY_API = '/api/owner/activity';

export type ActivityKind = 'record' | 'money' | 'sign_in' | 'account';
export type Shown = string | { at: string } | { dayOf: string } | { day: string };

export interface ActivityLine {
  id: string;
  kind: ActivityKind;
  at: string;
  receivedAt: string | null;
  who: { name: string; isOwner: boolean } | null;
  place: { kind: 'website' | 'owner_website' | 'device' | 'server'; device: string | null };
  address: string | null;
  ownDay: string | null;
  tag: string;
  tone: 'good' | 'edit' | 'stop' | 'calm';
  title: string;
  sub: Shown[];
  facts: Array<[label: string, value: Shown]>;
  changes: Array<[label: string, before: Shown, now: Shown]>;
}
export interface ActivityPageData {
  lines: ActivityLine[];
  more: string | null;
  people: Array<{ id: string; name: string; isOwner: boolean }>;
  devices: Array<{ id: string; name: string }>;
}

// -- What the server answered -------------------------------------------------

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isMoment = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const isShown = (value: unknown) => typeof value === 'string' || (isObject(value) && ['at', 'dayOf', 'day'].some((key) => typeof value[key] === 'string'));
const isRow = (value: unknown, length: number) => Array.isArray(value) && value.length === length && typeof value[0] === 'string' && value.slice(1).every(isShown);

function isLine(value: unknown): value is ActivityLine {
  if (!isObject(value) || !isObject(value['place'])) return false;
  return (
    ['id', 'kind', 'tag', 'tone', 'title'].every((key) => typeof value[key] === 'string') &&
    isMoment(value['at']) &&
    [value['receivedAt'], value['ownDay']].every((each) => each === null || isMoment(each)) &&
    (value['address'] === null || typeof value['address'] === 'string') &&
    (value['who'] === null || (isObject(value['who']) && typeof value['who']['name'] === 'string')) &&
    Array.isArray(value['sub']) && value['sub'].every(isShown) &&
    Array.isArray(value['facts']) && value['facts'].every((each) => isRow(each, 2)) &&
    Array.isArray(value['changes']) && value['changes'].every((each) => isRow(each, 3))
  );
}
const isNamed = (value: unknown) => isObject(value) && typeof value['id'] === 'string' && typeof value['name'] === 'string';

export function isActivityPage(data: unknown): data is ActivityPageData {
  if (!isObject(data)) return false;
  const { lines, more, people, devices } = data;
  return (
    Array.isArray(lines) && lines.every(isLine) && (more === null || typeof more === 'string') && Array.isArray(people) && people.every(isNamed) && Array.isArray(devices) && devices.every(isNamed)
  );
}

// -- Days and times -----------------------------------------------------------

const WEEKDAY = new Intl.DateTimeFormat('en-GB', { weekday: 'long' });
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long' });
const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const midnight = (date: Date, daysBefore = 0) => new Date(date.getFullYear(), date.getMonth(), date.getDate() - daysBefore);
const sameDay = (one: Date, other: Date) => midnight(one).getTime() === midnight(other).getTime();

export const timeText = (iso: string) => TIME.format(new Date(iso));
const dayText = (date: Date, now: Date) => `${DAY.format(date)}${date.getFullYear() === now.getFullYear() ? '' : ` ${date.getFullYear()}`}`;

function dayHeading(date: Date, now: Date): string {
  const words = `${WEEKDAY.format(date)} ${dayText(date, now)}`;
  if (sameDay(date, now)) return `Today, ${words}`;
  return sameDay(date, midnight(now, 1)) ? `Yesterday, ${words}` : words;
}

/** The lines, in their own order, under the day each was done. */
export function byDay(lines: readonly ActivityLine[], now: Date): Array<{ title: string; lines: ActivityLine[] }> {
  const days: Array<{ title: string; lines: ActivityLine[] }> = [];
  for (const line of lines) {
    const title = dayHeading(new Date(line.at), now);
    const last = days.at(-1);
    if (last?.title === title) last.lines.push(line);
    else days.push({ title, lines: [line] });
  }
  return days;
}

export type Days = 'all' | 'today' | 'week';
export const startOf = (days: Days, now: Date): string | null => (days === 'all' ? null : midnight(now, days === 'today' ? 0 : 6).toISOString());

/** A value in the details. */
export function shownText(value: Shown, now: Date): string {
  if (typeof value === 'string') return value === '' ? 'Nothing' : value;
  if ('at' in value) return `${dayText(new Date(value.at), now)}, ${timeText(value.at)}`;
  if ('dayOf' in value) return dayText(new Date(value.dayOf), now);
  const [year, month, day] = value.day.split('-').map(Number);
  const date = new Date(year ?? NaN, (month ?? NaN) - 1, day ?? NaN);
  return Number.isNaN(date.getTime()) ? value.day : dayText(date, now);
}

// -- Who and where ------------------------------------------------------------

export const whoName = (who: ActivityLine['who']) => (who === null ? 'Not signed in' : who.isOwner ? 'Owner' : who.name);

const PLACES = { website: 'Website', owner_website: 'Owner website', server: 'Server' } as const;
export const placeName = ({ kind, device }: ActivityLine['place']) => (kind === 'device' ? (device ?? 'A phone or laptop') : PLACES[kind]);

/** A phone sends at once, or within some minutes. Later than this is worth a sign. */
const LATER = 5 * 60_000;

/** What is easily missed: the record is for another day, or it came later. */
export function signsOf(line: ActivityLine, now: Date): string[] {
  const signs: string[] = [];
  if (line.ownDay !== null && !sameDay(new Date(line.ownDay), new Date(line.at))) {
    const [label] = line.facts.find(([, value]) => typeof value === 'object' && 'dayOf' in value && value.dayOf === line.ownDay) ?? ['Date'];
    signs.push(`${label}: ${shownText({ dayOf: line.ownDay }, now)}`);
  }
  if (line.receivedAt !== null && Date.parse(line.receivedAt) - Date.parse(line.at) > LATER) signs.push('Came later');
  return signs;
}

export function factsOf(line: ActivityLine, now: Date): Array<[label: string, value: string]> {
  const record = line.kind === 'record' || line.kind === 'money';
  const facts: Array<[string, string]> = [
    [record ? 'Done at' : 'When', shownText({ at: line.at }, now)],
    [record ? 'Done on' : 'Where', placeName(line.place)],
  ];
  if (line.receivedAt !== null) facts.push(['Reached the server', shownText({ at: line.receivedAt }, now)]);
  if (line.address !== null) facts.push(['Internet address', line.address]);
  return [...facts, ...line.facts.map(([label, value]): [string, string] => [label, shownText(value, now)])];
}
