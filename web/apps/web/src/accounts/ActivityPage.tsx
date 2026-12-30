import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ACTIVITY_API, byDay, factsOf, isActivityPage, placeName, shownText, signsOf, startOf, timeText, whoName, type ActivityKind, type ActivityLine, type ActivityPageData, type Days } from './activity.ts';
import { postJson } from './api.ts';
import { OwnerFrame, useOwnerSession } from './OwnerFrame.tsx';
import { Head, LoadFailed } from './parts.tsx';

/**
 * The Owner's activity log at `/owner/activity` (DEC-582, DEC-701, DEC-741):
 * who did what, when and where. It only reads. What is typed into the search
 * is sent in the body, never in the address, and kept nowhere.
 */

const KINDS: ReadonlyArray<readonly [kind: 'all' | ActivityKind, label: string]> = [
  ['all', 'Everything'],
  ['record', 'Records'],
  ['money', 'Money'],
  ['sign_in', 'Sign-ins'],
  ['account', 'Accounts and devices'],
];

interface Asked {
  kind: 'all' | ActivityKind;
  text: string;
  days: Days;
  who: string;
  where: string;
}
const EVERYTHING: Asked = { kind: 'all', text: '', days: 'all', who: '', where: '' };
const KEYS = Object.keys(EVERYTHING) as Array<keyof Asked>;
/** Waits until the typing stops. */
const TYPING_MS = 350;

interface Answer {
  /** The last page that came. It stays while another is looked up, so nothing jumps. */
  page: ActivityPageData | null;
  /** The question it answers. */
  asked: Asked;
  state: 'loading' | 'ready' | 'failed' | 'signed_out' | 'older' | 'older_failed';
}

async function ask({ days, who, where, ...rest }: Asked, before: string | null): Promise<ActivityPageData | 'failed' | 'signed_out'> {
  const result = await postJson(ACTIVITY_API, { ...rest, who: who || null, where: where || null, from: startOf(days, new Date()), before });
  if (result.status === 200 && isActivityPage(result.data)) return result.data;
  return result.status === 401 ? 'signed_out' : 'failed';
}

/** The answer to the last question. The answer to an earlier one that comes late is dropped. */
function useActivity(asked: Asked) {
  const [answer, setAnswer] = useState<Answer>({ page: null, asked, state: 'loading' });
  const turn = useRef(0);

  const load = useCallback(async () => {
    const mine = ++turn.current;
    setAnswer((before) => ({ ...before, state: 'loading' }));
    const page = await ask(asked, null);
    if (mine !== turn.current) return;
    setAnswer((before) => (typeof page === 'string' ? { ...before, state: page } : { page, asked, state: 'ready' }));
  }, [asked]);

  async function loadOlder() {
    const { page } = answer;
    if (page === null || page.more === null) return;
    const mine = ++turn.current;
    setAnswer((before) => ({ ...before, state: 'older' }));
    const next = await ask(asked, page.more);
    if (mine !== turn.current) return;
    if (next === 'signed_out') setAnswer((before) => ({ ...before, state: next }));
    else if (next === 'failed') setAnswer((before) => ({ ...before, state: 'older_failed' }));
    else setAnswer({ page: { ...next, lines: [...page.lines, ...next.lines] }, asked, state: 'ready' });
  }

  useEffect(() => {
    void load();
  }, [load]);
  return { answer, load, loadOlder };
}

export function ActivityPage() {
  const session = useOwnerSession();
  return (
    <OwnerFrame current="activity" about={{ eyebrow: 'Activity log', purpose: 'see the activity log' }} session={session} flash="" change={null} back={() => undefined}>
      <Log />
    </OwnerFrame>
  );
}

function Log() {
  const [asked, setAsked] = useState<Asked>(EVERYTHING);
  const [typed, setTyped] = useState('');
  const { answer, load, loadOlder } = useActivity(asked);
  const { page } = answer;
  const choose = (change: Partial<Asked>) => setAsked((before) => ({ ...before, ...change }));

  useEffect(() => {
    const text = typed.trim();
    const timer = setTimeout(() => setAsked((before) => (before.text === text ? before : { ...before, text })), TYPING_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  return (
    <div className="log-page">
      <div className="stack">
        <Head eyebrow="Activity log" title="Who did what, and when" />
        <form className="panel log-filters" role="search" onSubmit={(event) => event.preventDefault()}>
          <div className="log-fields">
            <label>
              Search
              <input type="search" value={typed} maxLength={100} placeholder="Load number, customer, truck" autoComplete="off" onChange={(event) => setTyped(event.target.value)} />
            </label>
            <label>
              Days
              <select value={asked.days} onChange={(event) => choose({ days: event.target.value as Days })}>
                <option value="all">All days</option>
                <option value="today">Today</option>
                <option value="week">Last 7 days</option>
              </select>
            </label>
            <label>
              Who
              <select value={asked.who} onChange={(event) => choose({ who: event.target.value })}>
                <option value="">Everybody</option>
                {page?.people.map((person) => (
                  <option key={person.id} value={person.id}>
                    {whoName(person)}
                  </option>
                ))}
                <option value="nobody">{whoName(null)}</option>
              </select>
            </label>
            <label>
              Where
              <select value={asked.where} onChange={(event) => choose({ where: event.target.value })}>
                <option value="">Everywhere</option>
                {(['website', 'owner_website', 'server'] as const).map((kind) => (
                  <option key={kind} value={kind}>
                    {placeName({ kind, device: null })}
                  </option>
                ))}
                {page?.devices.map((device) => (
                  <option key={device.id} value={`device:${device.id}`}>
                    {device.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="log-kinds" role="group" aria-label="What to show">
            {KINDS.map(([kind, label]) => (
              <button key={kind} type="button" aria-pressed={asked.kind === kind} onClick={() => choose({ kind })}>
                {label}
              </button>
            ))}
          </div>
        </form>
        {answer.state === 'failed' ? (
          <LoadFailed what="The activity log" retry={() => void load()} />
        ) : answer.state === 'signed_out' ? (
          <div className="notice notice-error" role="alert">
            <p>Your sign-in has ended. Sign in again to see the activity log.</p>
            <a className="text-link" href="/sign-in">
              Sign in
            </a>
          </div>
        ) : page === null ? (
          <p role="status">Loading the activity log…</p>
        ) : (
          <Lines page={page} state={answer.state} everything={KEYS.every((key) => answer.asked[key] === EVERYTHING[key])} loadOlder={() => void loadOlder()} />
        )}
      </div>
    </div>
  );
}

function Lines({ page, state, everything, loadOlder }: { page: ActivityPageData; state: Answer['state']; everything: boolean; loadOlder: () => void }) {
  const now = useMemo(() => new Date(), [page]);
  const list = useRef<HTMLDivElement>(null);
  /** How many lines there were when "Show older" was pressed: the first new one takes the focus. */
  const had = useRef<number | null>(null);
  useEffect(() => {
    if (had.current === null || state === 'older') return;
    if (page.lines.length > had.current) list.current?.querySelectorAll<HTMLElement>('.log-line > button')[had.current]?.focus();
    had.current = null;
  }, [page, state]);

  const count = page.lines.length;
  const busy = state === 'loading' || state === 'older';
  return (
    <div className="panel log" ref={list} aria-busy={state === 'loading'}>
      {count === 0 && <p className="log-none">{everything ? 'Nothing has happened yet.' : 'Nothing found. Try another word, or press “Everything”.'}</p>}
      {byDay(page.lines, now).map((day) => (
        <section key={day.title} aria-label={day.title}>
          <h2>{day.title}</h2>
          <ul>
            {day.lines.map((line) => (
              <LogLine key={line.id} line={line} now={now} />
            ))}
          </ul>
        </section>
      ))}
      <div className="log-foot">
        <p className="help" role="status">
          {state === 'loading' ? 'Looking…' : state === 'older_failed' ? 'The older lines could not be loaded. Check your internet and press again.' : `${count} ${count === 1 ? 'line' : 'lines'}`}
        </p>
        {page.more !== null && (
          <button
            type="button"
            className="button button-quiet"
            aria-disabled={busy}
            onClick={() => {
              if (busy) return;
              had.current = count;
              loadOlder();
            }}
          >
            {state === 'older' ? 'Loading…' : 'Show older'}
          </button>
        )}
      </div>
    </div>
  );
}

function LogLine({ line, now }: { line: ActivityLine; now: Date }) {
  const [open, setOpen] = useState(false);
  const details = `log-${line.id}`;
  return (
    <li className="log-line">
      <button type="button" aria-expanded={open} aria-controls={open ? details : undefined} onClick={() => setOpen(!open)}>
        <time dateTime={line.at}>{timeText(line.at)}</time>
        <span className={`log-tag log-${line.tone}`}>{line.tag}</span>
        <span className="log-what">
          <b>{line.title}</b>
          {line.sub.length > 0 && (
            <small>
              {line.sub.map((part, at) => (
                <span key={at}>
                  {at > 0 && ', '}
                  <bdi>{shownText(part, now)}</bdi>
                </span>
              ))}
            </small>
          )}
          {signsOf(line, now).map((sign) => (
            <span key={sign} className="log-sign">
              {sign}
            </span>
          ))}
        </span>
        <span className="log-who">
          <bdi>{whoName(line.who)}</bdi>
          <small>{placeName(line.place)}</small>
        </span>
        <span className="log-arrow" aria-hidden="true" />
      </button>
      {open && (
        <div className="log-more" id={details}>
          {line.changes.length > 0 && (
            <table>
              <thead>
                <tr>
                  <th scope="col">What</th>
                  <th scope="col">Before</th>
                  <th scope="col">Now</th>
                </tr>
              </thead>
              <tbody>
                {line.changes.map(([label, before, after]) => (
                  <tr key={label}>
                    <td>{label}</td>
                    <td className="log-was" dir="auto">
                      {shownText(before, now)}
                    </td>
                    <td className="log-is" dir="auto">
                      {shownText(after, now)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <dl>
            {factsOf(line, now).map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>
                  <bdi>{value}</bdi>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </li>
  );
}
