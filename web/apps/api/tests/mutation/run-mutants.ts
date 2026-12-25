import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Runs a list of deliberate breakages: each is made, the named tests are run,
 * and the file is put back exactly as it was. A breakage no test notices
 * fails the run. So does a run that broke down by itself, such as a database
 * that did not start: it proves nothing, and is never counted as noticed.
 * Prints the names of tests and the line that failed, never source text or
 * test output.
 */

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

export interface Mutant {
  name: string;
  kind: 'unit' | 'db';
  file: string;
  find: string;
  replace: string;
  /** The test files that must fail. */
  tests: string[];
  /** Runs only the tests with this in their name. The unmodified code still passes all of them first. */
  only?: string;
}

/** The part of Vitest's JSON report that is read. */
export interface Report {
  testResults: Array<{
    name: string;
    status: string;
    assertionResults: Array<{ fullName: string; status: string; failureMessages?: string[] | null }>;
  }>;
}

export type Run = { kind: 'passed' } | { kind: 'failed'; where: string[] } | { kind: 'broken' };

/** What a run says, from its exit status and its report (`null`: there is none). */
export function readRun(status: number | null, report: Report | null): Run {
  if (status === null || report === null) return { kind: 'broken' };
  const where = report.testResults.flatMap((file) => {
    const failed = file.assertionResults.filter((test) => test.status === 'failed');
    if (failed.length === 0) return file.status === 'failed' ? [`${basename(file.name)} could not be prepared`] : [];
    return failed.map((test) => {
      const line = /[\w.-]+\.test\.ts:\d+/.exec((test.failureMessages ?? []).join('\n'));
      return line === null ? test.fullName : `${test.fullName} (${line[0]})`;
    });
  });
  if (where.length > 0) return { kind: 'failed', where };
  const passed = report.testResults.some((file) => file.assertionResults.some((test) => test.status === 'passed'));
  return status === 0 && passed ? { kind: 'passed' } : { kind: 'broken' };
}

function runTests(kind: 'unit' | 'db', tests: string[], only?: string): Run {
  const project = kind === 'unit' ? 'unit' : 'integration';
  const folder = mkdtempSync(join(tmpdir(), 'dromex-mutants-'));
  const path = join(folder, 'report.json');
  try {
    const { status } = spawnSync('npx', ['vitest', 'run', '--project', project, '--reporter=json', `--outputFile="${path}"`, ...tests, ...(only === undefined ? [] : ['-t', `"${only}"`])], {
      cwd: ROOT,
      shell: true,
      stdio: 'ignore',
      timeout: 20 * 60_000,
    });
    let report: Report | null = null;
    try {
      report = JSON.parse(readFileSync(path, 'utf8')) as Report;
    } catch {
      // No report, or half of one: the run broke down.
    }
    return readRun(status, report);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** On GitHub also as an annotation, which can be read without signing in. */
function complain(text: string): void {
  console.error(text);
  if (process.env['GITHUB_ACTIONS'] === 'true') console.log(`::error title=Mutation check::${text.replaceAll('%', '%25').replaceAll('\n', '%0A')}`);
}

function mutate(mutant: Mutant, write = true): () => void {
  const path = new URL(`../../${mutant.file}`, import.meta.url);
  const original = readFileSync(path, 'utf8');
  const crlf = original.includes('\r\n');
  const adapt = (text: string) => (crlf ? text.replaceAll('\n', '\r\n') : text);
  const find = adapt(mutant.find);
  if (original.split(find).length !== 2) throw new Error(`Mutant "${mutant.name}" does not match exactly once in ${mutant.file}.`);
  if (!write) return () => undefined;
  writeFileSync(path, original.replace(find, () => adapt(mutant.replace)));
  return () => writeFileSync(path, original);
}

export function runMutants(name: string, mutants: readonly Mutant[]): never {
  const kind = process.argv[2];
  if (kind !== 'unit' && kind !== 'db') {
    console.error(`Usage: ${name}-mutants.ts unit|db`);
    process.exit(2);
  }

  const chosen = mutants.filter((mutant) => mutant.kind === kind);
  const outcomes: Array<{ name: string; run: Run['kind'] }> = [];
  // One that no longer fits its file is found now, not after the slow part.
  for (const mutant of mutants) mutate(mutant, false);

  // The unmodified code must pass first, or a failure would prove nothing.
  const baselineTests = [...new Set(chosen.flatMap((mutant) => mutant.tests))];
  const baseline = runTests(kind, baselineTests);
  if (baseline.kind !== 'passed') {
    const why = baseline.kind === 'failed' ? baseline.where.join('\n') : 'The run broke down before a test could fail.';
    complain(`The unmodified code does not pass these tests, so the mutation check proves nothing.\n${why}`);
    process.exit(2);
  }

  for (const mutant of chosen) {
    const restore = mutate(mutant);
    try {
      outcomes.push({ name: mutant.name, run: runTests(kind, mutant.tests, mutant.only).kind });
    } finally {
      restore();
    }
  }

  const words = { failed: 'KILLED  ', passed: 'SURVIVED', broken: 'NOT RUN ' };
  for (const outcome of outcomes) console.log(`${words[outcome.run]}  ${outcome.name}`);
  const unproven = outcomes.filter((outcome) => outcome.run !== 'failed');
  console.log(`${outcomes.length - unproven.length} of ${outcomes.length} ${kind} mutants killed.`);
  if (unproven.length > 0) complain(unproven.map((outcome) => `${words[outcome.run]}  ${outcome.name}`).join('\n'));
  process.exit(unproven.length === 0 ? 0 : 1);
}
