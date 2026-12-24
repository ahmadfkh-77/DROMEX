import { runMutants, type Mutant } from './run-mutants.ts';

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

runMutants('lost-recovery', MUTANTS);
