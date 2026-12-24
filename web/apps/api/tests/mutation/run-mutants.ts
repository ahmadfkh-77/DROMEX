import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Runs a list of deliberate breakages: each is made, the named tests are run,
 * and the file is put back exactly as it was. A breakage no test notices
 * fails the run. Prints names only, never source text or test output.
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
}

function runTests(kind: 'unit' | 'db', tests: string[]): number {
  const project = kind === 'unit' ? 'unit' : 'integration';
  const result = spawnSync('npx', ['vitest', 'run', '--project', project, ...tests], {
    cwd: ROOT,
    shell: true,
    stdio: 'ignore',
    timeout: 20 * 60_000,
  });
  return result.status ?? 1;
}

function mutate(mutant: Mutant): () => void {
  const path = new URL(`../../${mutant.file}`, import.meta.url);
  const original = readFileSync(path, 'utf8');
  const crlf = original.includes('\r\n');
  const adapt = (text: string) => (crlf ? text.replaceAll('\n', '\r\n') : text);
  const find = adapt(mutant.find);
  if (original.split(find).length !== 2) throw new Error(`Mutant "${mutant.name}" does not match exactly once in ${mutant.file}.`);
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
  const outcomes: Array<{ name: string; killed: boolean }> = [];

  // The unmodified code must pass first, or a failure would prove nothing.
  const baselineTests = [...new Set(chosen.flatMap((mutant) => mutant.tests))];
  if (runTests(kind, baselineTests) !== 0) {
    console.error('The unmodified code does not pass these tests, so the mutation check proves nothing.');
    process.exit(2);
  }

  for (const mutant of chosen) {
    const restore = mutate(mutant);
    try {
      outcomes.push({ name: mutant.name, killed: runTests(kind, mutant.tests) !== 0 });
    } finally {
      restore();
    }
  }

  for (const outcome of outcomes) console.log(`${outcome.killed ? 'KILLED  ' : 'SURVIVED'}  ${outcome.name}`);
  const survivors = outcomes.filter((outcome) => !outcome.killed);
  console.log(`${outcomes.length - survivors.length} of ${outcomes.length} ${kind} mutants killed.`);
  process.exit(survivors.length === 0 ? 0 : 1);
}
