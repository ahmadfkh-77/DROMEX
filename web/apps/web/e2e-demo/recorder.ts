import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Locator, Page } from '@playwright/test';
import { Pool } from 'pg';

/**
 * Records each demonstration step: what was expected, what was seen, a
 * screenshot, and server-side evidence read from the disposable database.
 *
 * A step never throws: a failure is recorded as a failure and the demo goes
 * on, so one broken screen does not hide the rest. Evidence reads only columns
 * whose names do not suggest a secret (hash, secret, token, key, credential),
 * and every account is synthetic. The report is public, so a value that was
 * handed to `hide` is blanked in every word that is kept.
 */

export type Label = 'OLD (to be removed)' | 'NEW' | 'NOT BUILT' | 'INFO';

export interface Step {
  n: number;
  flow: string;
  title: string;
  label: Label;
  expected: string;
  observed: string;
  status: 'pass' | 'fail' | 'info';
  screenshot: string | null;
  evidence: string | null;
}

export const OUT = process.env['DEMO_OUT'] ?? 'demo-output';
mkdirSync(OUT, { recursive: true });

const steps: Step[] = [];
let counter = 0;
let currentFlow = '';

/** The heading the following steps belong to. */
export function flow(name: string): void {
  currentFlow = name;
}

const hidden = new Set<string>();

/** Never let this value into the report: a made-up password, key or seed. */
export function hide(value: string | null | undefined): void {
  if (value !== null && value !== undefined && value.length >= 6) hidden.add(value);
}

function clean(text: string): string {
  let kept = text;
  for (const value of hidden) kept = kept.replaceAll(value, '[hidden]');
  return kept;
}

const SECRETISH = /hash|secret|token|key|credential|password|totp/i;

let pool: Pool | null = null;
function db(): Pool {
  pool ??= new Pool({ connectionString: process.env['DATABASE_URL'], max: 1 });
  return pool;
}

export async function closeEvidence(): Promise<void> {
  await pool?.end();
  pool = null;
}

function table(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return '(no rows)';
  const cols = Object.keys(rows[0]!);
  const cell = (v: unknown) => (v instanceof Date ? v.toISOString() : v === null || v === undefined ? '' : String(v)).replace(/\|/g, '/');
  return [
    `| ${cols.join(' | ')} |`,
    `| ${cols.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${cols.map((c) => cell(r[c])).join(' | ')} |`),
  ].join('\n');
}

/** Rows of a table with every secret-looking column left out. */
export async function safeRows(name: string, order = '1', limit = 30): Promise<string> {
  if (!/^[a-z_]+$/.test(name)) throw new Error('bad table name');
  const cols = await db().query<{ column_name: string }>(
    "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position",
    [name],
  );
  const keep = cols.rows.map((c) => c.column_name).filter((c) => !SECRETISH.test(c));
  if (keep.length === 0) return '(table not found)';
  const text = `SELECT ${keep.map((c) => `"${c}"`).join(', ')} FROM ${name} ORDER BY ${order} LIMIT ${limit}`;
  return table((await db().query(text)).rows);
}

export async function sql(text: string, values: unknown[] = []): Promise<string> {
  return table((await db().query(text, values)).rows);
}

export function pool_(): Pool {
  return db();
}

export interface Seen {
  observed: string;
  page?: Page;
  /** Painted over in the screenshot. */
  cover?: Locator[];
  evidence?: () => Promise<string>;
}

/** Runs one step. Never throws. */
export async function step(title: string, label: Label, expected: string, run: () => Promise<Seen>, ifItFails?: Page): Promise<Seen | null> {
  counter += 1;
  const n = counter;
  const rec: Step = { n, flow: currentFlow, title, label, expected, observed: '', status: 'pass', screenshot: null, evidence: null };
  let seen: Seen | null = null;
  try {
    seen = await run();
    rec.observed = clean(seen.observed);
    if (label === 'INFO' || label === 'NOT BUILT') rec.status = 'info';
  } catch (error) {
    rec.status = 'fail';
    rec.observed = clean(
      `The step did not complete (${error instanceof Error ? error.name : 'error'}): ${error instanceof Error ? error.message.split('\n')[0]!.slice(0, 200) : ''}`,
    );
  }
  const page = seen === null ? ifItFails : seen.page;
  if (page !== undefined) {
    try {
      const file = `${String(n).padStart(2, '0')}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50)}.png`;
      // The one-time password is covered on every picture, also when a step fails on that screen.
      const cover = [page.getByTestId('one-time-password'), ...(seen?.cover ?? [])];
      await page.screenshot({ path: join(OUT, file), fullPage: true, mask: cover, maskColor: '#173f67' });
      rec.screenshot = file;
    } catch {
      /* a missing screenshot is not a failed step */
    }
  }
  if (seen?.evidence !== undefined) {
    try {
      rec.evidence = clean(await seen.evidence());
    } catch (error) {
      rec.evidence = `(evidence could not be read: ${error instanceof Error ? error.name : 'error'})`;
    }
  }
  steps.push(rec);
  // eslint-disable-next-line no-console
  console.log(`[${rec.status.toUpperCase()}] ${n}. ${title}: ${rec.observed.slice(0, 160)}`);
  return seen;
}

const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const BOARDS = {
  terminal: 'Not a web page: this is what the server shows in its terminal',
  messages: 'Not a DROMEX screen: what a phone and the server said to each other',
  rows: 'Not a DROMEX screen: rows read from the throwaway database',
} as const;

/** The rows of a `table` as HTML. */
function htmlRows(text: string): string {
  const cells = (line: string) => line.slice(2, -2).split(' | ').map(escape);
  const [head, , ...rest] = text.split('\n');
  if (rest.length === 0) return `<pre>${escape(text)}</pre>`;
  return `<table><tr><th>${cells(head!).join('</th><th>')}</th></tr>${rest.map((line) => `<tr><td>${cells(line).join('</td><td>')}</td></tr>`).join('')}</table>`;
}

/** Shows text that has no DROMEX page, so that it can be photographed too. It says so itself. */
export async function board(page: Page, kind: keyof typeof BOARDS, title: string, text: string): Promise<void> {
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>
    body{margin:0;padding:28px;background:#f5f2ec;color:#17212b;font:16px/1.5 system-ui,Arial,sans-serif}
    small{display:block;color:#5b6570;margin-bottom:6px}h1{font-size:24px;margin:0 0 14px;color:#173f67}
    pre{margin:0;padding:18px;border:1px solid #ddd7cc;border-radius:8px;white-space:pre-wrap;overflow-wrap:anywhere;font:15px/1.55 Consolas,monospace;
    background:${kind === 'terminal' ? '#12202c;color:#e8edf2' : '#fff'}}
    table{border-collapse:collapse;background:#fff;font-size:13px}td,th{border:1px solid #ddd7cc;padding:5px 8px;text-align:left;vertical-align:top;overflow-wrap:anywhere}
  </style><small>${escape(BOARDS[kind])}</small><h1>${escape(title)}</h1>${kind === 'rows' ? htmlRows(clean(text)) : `<pre>${escape(clean(text))}</pre>`}`);
}

export function writeReport(): void {
  const pass = steps.filter((s) => s.status === 'pass').length;
  const fail = steps.filter((s) => s.status === 'fail').length;
  const info = steps.filter((s) => s.status === 'info').length;
  const lines: string[] = [
    '# DROMEX web demonstration (fake server, fake data)',
    '',
    'This is a demonstration on a disposable database with synthetic accounts. It is not proof; proof is the normal web test run.',
    '',
    `Steps: ${steps.length}. Worked as expected: ${pass}. Did not: ${fail}. Information or not built: ${info}.`,
    '',
  ];
  let heading = '';
  for (const s of steps) {
    if (s.flow !== heading) lines.push(`# ${(heading = s.flow)}`, '');
    lines.push(`## ${s.n}. ${s.title}`, '', `- Kind: ${s.label}`, `- Result: ${s.status.toUpperCase()}`, `- Expected: ${s.expected}`, `- Seen: ${s.observed}`);
    if (s.screenshot !== null) lines.push(`- Screenshot: ${s.screenshot}`);
    if (s.evidence !== null) lines.push('', 'Server side (from the disposable database):', '', s.evidence);
    lines.push('');
  }
  writeFileSync(join(OUT, 'report.md'), clean(lines.join('\n')));
  writeFileSync(join(OUT, 'steps.json'), clean(JSON.stringify(steps, null, 2)));
  const summary = process.env['GITHUB_STEP_SUMMARY'];
  // The summary stays on the public page as long as the run itself, so it holds only the step names and results.
  if (summary !== undefined && summary !== '') {
    appendFileSync(summary, `${[...lines.slice(0, 6), table(steps.map((s) => ({ step: s.n, name: s.title, kind: s.label, result: s.status })))].join('\n')}\n`);
  }
}
