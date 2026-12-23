import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Page } from '@playwright/test';
import { Pool } from 'pg';

/**
 * Records each demonstration step: what was expected, what was seen, a
 * screenshot, and server-side evidence read from the disposable database.
 *
 * A step never throws: a failure is recorded as a failure and the demo goes
 * on, so one broken screen does not hide the rest. Evidence reads only columns
 * whose names do not suggest a secret (hash, secret, token, key, credential),
 * and every account is synthetic.
 */

export type Label = 'OLD (to be removed)' | 'NEW' | 'NOT BUILT' | 'INFO';

export interface Step {
  n: number;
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
  const sql = `SELECT ${keep.map((c) => `"${c}"`).join(', ')} FROM ${name} ORDER BY ${order} LIMIT ${limit}`;
  return table((await db().query(sql)).rows);
}

export async function sql(text: string): Promise<string> {
  return table((await db().query(text)).rows);
}

export function pool_(): Pool {
  return db();
}

export interface Seen {
  observed: string;
  page?: Page;
  evidence?: () => Promise<string>;
}

/** Runs one step. Never throws. */
export async function step(title: string, label: Label, expected: string, run: () => Promise<Seen>): Promise<Seen | null> {
  counter += 1;
  const n = counter;
  const rec: Step = { n, title, label, expected, observed: '', status: 'pass', screenshot: null, evidence: null };
  let seen: Seen | null = null;
  try {
    seen = await run();
    rec.observed = seen.observed;
    if (label === 'INFO' || label === 'NOT BUILT') rec.status = 'info';
  } catch (error) {
    rec.status = 'fail';
    rec.observed = `The step did not complete (${error instanceof Error ? error.name : 'error'}): ${
      error instanceof Error ? error.message.split('\n')[0]!.slice(0, 200) : ''
    }`;
  }
  const page = seen?.page;
  if (page !== undefined) {
    try {
      const file = `${String(n).padStart(2, '0')}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 50)}.png`;
      await page.screenshot({ path: join(OUT, file), fullPage: true });
      rec.screenshot = file;
    } catch {
      /* a missing screenshot is not a failed step */
    }
  }
  if (seen?.evidence !== undefined) {
    try {
      rec.evidence = await seen.evidence();
    } catch (error) {
      rec.evidence = `(evidence could not be read: ${error instanceof Error ? error.name : 'error'})`;
    }
  }
  steps.push(rec);
  // eslint-disable-next-line no-console
  console.log(`[${rec.status.toUpperCase()}] ${n}. ${title}: ${rec.observed.slice(0, 160)}`);
  return seen;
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
  for (const s of steps) {
    lines.push(`## ${s.n}. ${s.title}`, '', `- Kind: ${s.label}`, `- Result: ${s.status.toUpperCase()}`, `- Expected: ${s.expected}`, `- Seen: ${s.observed}`);
    if (s.screenshot !== null) lines.push(`- Screenshot: ${s.screenshot}`);
    if (s.evidence !== null) lines.push('', 'Server side (from the disposable database):', '', s.evidence);
    lines.push('');
  }
  writeFileSync(join(OUT, 'report.md'), lines.join('\n'));
  writeFileSync(join(OUT, 'steps.json'), JSON.stringify(steps, null, 2));
  const summary = process.env['GITHUB_STEP_SUMMARY'];
  if (summary !== undefined && summary !== '') appendFileSync(summary, `${lines.join('\n')}\n`);
}
