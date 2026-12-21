import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Mutation-style check of the server-only Owner recovery (DEC-583, DEC-714).
 *
 * The recovery tests were written after its code. This script shows they are
 * not decoration: it breaks the code on purpose, one small change at a time,
 * and runs the tests that should notice. A change that no test notices
 * ("survived") fails the script.
 *
 *   node --experimental-strip-types tests/mutation/lost-recovery-mutants.ts unit
 *   node --experimental-strip-types tests/mutation/lost-recovery-mutants.ts db
 *
 * `unit` needs nothing but Node. `db` runs the database tests, so it needs
 * Docker and is run on GitHub's Linux runner (DEC-491). Every mutated file is
 * put back exactly as it was, even if a run is interrupted by an error. It
 * prints names only, never source text or output from the tests.
 */

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

interface Mutant {
  name: string;
  kind: 'unit' | 'db';
  file: string;
  find: string;
  replace: string;
  /** The test files that must fail. */
  tests: string[];
}

const MUTANTS: Mutant[] = [
  // --- Unit tests: no database needed.
  {
    name: 'the command runs instead of refusing',
    kind: 'unit',
    file: 'src/provisioning/owner-lost-recovery-command.ts',
    find: 'io.stderr.write(NOT_ENABLED);\n  return EXIT_REFUSED;',
    replace: 'return 0;',
    tests: ['tests/unit/owner-lost-recovery-command.test.ts'],
  },
  {
    name: 'dashboard cancel skips the fresh password and code',
    kind: 'unit',
    file: 'src/auth/lost-recovery-http.ts',
    find: 'if (!(await deps.confirmation.consume(actor.userId, identity.session.id))) {',
    replace: 'if (false) {',
    tests: ['tests/unit/lost-recovery-http.test.ts'],
  },
  {
    name: 'the sign-in block looks at the wrong state',
    kind: 'unit',
    file: 'src/auth/principal.ts',
    find: "state = 'applying') AS busy",
    replace: "state = 'pending') AS busy",
    tests: ['tests/unit/lost-recovery-applying.test.ts'],
  },
  {
    name: 'a device is never warned',
    kind: 'unit',
    file: 'src/devices/device-http.ts',
    find: 'expiresInSeconds: EXPIRES_IN_SECONDS, ownerRecovery });',
    replace: 'expiresInSeconds: EXPIRES_IN_SECONDS, ownerRecovery: null });',
    tests: ['tests/unit/device-http.test.ts'],
  },
  // --- Database tests: run on GitHub's Linux runner.
  {
    name: 'apply ignores the 24-hour wait',
    kind: 'db',
    file: 'src/auth/lost-recovery.ts',
    find: "if (row.state === 'pending' && !row.due) {",
    replace: 'if (false) {',
    tests: ['tests/integration/lost-recovery.test.ts'],
  },
  {
    name: 'a cancelled recovery can be reopened at any age',
    kind: 'db',
    file: 'src/auth/lost-recovery.ts',
    find: 'if (reopened && !latest.recent) throw',
    replace: 'if (false) throw',
    tests: ['tests/integration/lost-recovery.test.ts'],
  },
  {
    name: 'a recovery being applied can be cancelled',
    kind: 'db',
    file: 'src/auth/lost-recovery.ts',
    find: "WHERE user_id = $1 AND state = 'pending'\n            RETURNING incident_reference",
    replace: "WHERE user_id = $1 AND state IN ('pending', 'applying')\n            RETURNING incident_reference",
    tests: ['tests/integration/lost-recovery.test.ts'],
  },
  {
    name: 'apply does not stamp the password change',
    kind: 'db',
    file: 'src/auth/lost-recovery.ts',
    find: 'credentials_changed_at = clock_timestamp(),',
    replace: 'credentials_changed_at = credentials_changed_at,',
    tests: ['tests/integration/lost-recovery.test.ts'],
  },
  {
    name: 'apply leaves the lost authenticator in place',
    kind: 'db',
    file: 'src/provisioning/owner-lost-recovery.ts',
    find: 'if (snapshot.enabled) {',
    replace: 'if (false) {',
    tests: ['tests/integration/lost-recovery.test.ts'],
  },
  {
    name: 'sign-in is allowed while an apply is in progress',
    kind: 'db',
    file: 'src/auth/config.ts',
    find: 'if (await lostRecoveryApplying(input.database, session.userId)) return false;',
    replace: '// mutated: no check',
    tests: ['tests/integration/lost-recovery.test.ts'],
  },
  {
    name: 'the typed phrase is not checked',
    kind: 'db',
    file: 'src/provisioning/owner-lost-recovery.ts',
    find: 'typed(await deps.terminal.readPhrase(PHRASES[action])) !== PHRASES[action]',
    replace: 'false',
    tests: ['tests/integration/lost-recovery.test.ts'],
  },
  {
    name: 'two different new passwords are accepted',
    kind: 'db',
    file: 'src/provisioning/owner-lost-recovery.ts',
    find: 'first !== second ||',
    replace: 'false ||',
    tests: ['tests/integration/lost-recovery.test.ts'],
  },
  {
    name: 'a second open recovery is allowed',
    kind: 'db',
    file: 'src/auth/lost-recovery.ts',
    find: "if (existing.length > 0) throw new Outcome({ ok: false as const, error: 'already_open' as const });",
    replace: 'if (false) throw new Outcome({ ok: false as const, error: "already_open" as const });',
    tests: ['tests/integration/lost-recovery.test.ts'],
  },
];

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

const kind = process.argv[2];
if (kind !== 'unit' && kind !== 'db') {
  console.error('Usage: lost-recovery-mutants.ts unit|db');
  process.exit(2);
}

const chosen = MUTANTS.filter((mutant) => mutant.kind === kind);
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
