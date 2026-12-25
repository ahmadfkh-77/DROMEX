import { runMutants, type Mutant } from './run-mutants.ts';

/**
 * Shows that the tests of the Owner's people accounts (DEC-716) are not
 * decoration: each safety rule is removed on purpose, one at a time, and a
 * test must notice.
 *
 *   node --experimental-strip-types tests/mutation/people-mutants.ts unit
 *   node --experimental-strip-types tests/mutation/people-mutants.ts db
 *
 * `db` needs Docker and is run on GitHub's Linux runner (DEC-491).
 */

const PEOPLE = 'src/accounts/people.ts';
const DATABASE_TESTS = ['tests/integration/people.test.ts'];
const HTTP_TESTS = ['tests/unit/people-http.test.ts'];
const INPUT_TESTS = ['tests/unit/person-input.test.ts'];

const MUTANTS: Mutant[] = [
  {
    name: 'an account that is not the Owner’s may sign in to the website',
    kind: 'unit',
    file: 'src/auth/config.ts',
    find: " || principal.isOwner !== true) {\n              return false;",
    replace: ') {\n              return false;',
    tests: ['tests/unit/auth-config.test.ts'],
  },
  {
    name: 'a change needs no password and code',
    kind: 'unit',
    file: 'src/accounts/people-http.ts',
    find: 'confirm: () => confirmation.consume(identity.user.id, identity.session.id),',
    replace: 'confirm: async () => true,',
    tests: HTTP_TESTS,
  },
  {
    name: 'unknown fields in a request are ignored',
    kind: 'unit',
    file: 'src/accounts/people-http.ts',
    find: 'if (keys.some((key) => !required.includes(key) && !optional.includes(key))) return null;',
    replace: '',
    tests: HTTP_TESTS,
  },
  {
    name: 'a disguised name is accepted',
    kind: 'unit',
    file: 'src/accounts/person-input.ts',
    find: ' || UNSAFE_IN_NAME.test(name)) fields',
    replace: ') fields',
    tests: INPUT_TESTS,
  },
  {
    name: 'a typed password skips the policy',
    kind: 'unit',
    file: 'src/accounts/person-input.ts',
    find: 'return result.ok ? null : result.reason;',
    replace: 'return null;',
    tests: INPUT_TESTS,
  },
  {
    name: 'the service does not check for the Owner itself',
    kind: 'db',
    file: PEOPLE,
    find: "if (rows[0]?.ok !== true) throw new Refusal('forbidden');",
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'the service changes something without a confirmation',
    kind: 'db',
    file: PEOPLE,
    find: "if ((await confirm()) !== true) throw new Refusal('confirmation_required', target);",
    replace: 'await confirm();',
    tests: DATABASE_TESTS,
  },
  {
    name: 'the Owner can be changed like anybody else',
    kind: 'db',
    file: PEOPLE,
    find: "if (userId === actor.userId) throw new Refusal('owner_protected', userId);",
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'an identity made elsewhere is adopted',
    kind: 'db',
    file: PEOPLE,
    find: ' || (reserved === undefined && existing !== undefined)) throw',
    replace: ') throw',
    tests: DATABASE_TESTS,
  },
  {
    name: 'two changes may run at once',
    kind: 'db',
    file: 'src/accounts/person-lock.ts',
    find: 'if (rows[0]?.held === true) {',
    replace: 'if (rows[0] !== undefined) {',
    tests: DATABASE_TESTS,
  },
  {
    name: 'a finished creation keeps the interrupted attempt’s password',
    kind: 'db',
    file: PEOPLE,
    find: 'await writePassword({ userId: existing.id, signInName }, password);',
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'a new password does not end the sessions first',
    kind: 'db',
    file: PEOPLE,
    find: '        await transaction(client, () => endPersonAccess(client, userId));\n',
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'a new password is not stamped',
    kind: 'db',
    file: PEOPLE,
    find: 'await endPersonAccess(client, userId, { password: true });',
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'signing out everywhere is only written down',
    kind: 'db',
    file: PEOPLE,
    find: "          await endPersonAccess(client, userId);\n          await client.query(`INSERT INTO dromex_person_sign_out",
    replace: "          await client.query(`INSERT INTO dromex_person_sign_out",
    tests: DATABASE_TESTS,
  },
  {
    name: 'somebody deactivated is signed out as if they were not',
    kind: 'db',
    file: PEOPLE,
    find: "        if (person.status === 'disabled') throw new Refusal('person_deactivated');\n        await requireConfirmed(confirm, userId);\n\n        began(userId);\n        await transaction(client, async () => {\n          await endPersonAccess(client, userId);\n          await client",
    replace: "        await requireConfirmed(confirm, userId);\n\n        began(userId);\n        await transaction(client, async () => {\n          await endPersonAccess(client, userId);\n          await client",
    tests: DATABASE_TESTS,
  },
  {
    name: 'a reactivated person is active before connecting an authenticator again',
    kind: 'db',
    file: PEOPLE,
    find: "await endPersonAccess(client, userId, { status: 'pending', password: true });\n          await recordPassword(client, userId, 'reactivated'",
    replace: "await endPersonAccess(client, userId, { status: 'active', password: true });\n          await recordPassword(client, userId, 'reactivated'",
    tests: DATABASE_TESTS,
  },
  {
    name: 'a session left behind is not recorded',
    kind: 'db',
    file: PEOPLE,
    find: 'if (remaining === 0) return;',
    replace: 'return;',
    tests: DATABASE_TESTS,
  },
  {
    name: 'the older account routes reach a created person',
    kind: 'db',
    file: 'src/accounts/admin-accounts.ts',
    find: "const NOT_A_PERSON = 'NOT EXISTS (SELECT 1 FROM dromex_person d WHERE d.user_id = p.user_id)';",
    replace: "const NOT_A_PERSON = 'TRUE';",
    tests: DATABASE_TESTS,
  },
  {
    name: 'a created person can ask for a password-reset email',
    kind: 'db',
    file: 'src/password-reset/password-reset.ts',
    find: "if (account.isPerson) return 'not_eligible';",
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'a created person’s address can be invited',
    kind: 'db',
    file: 'src/invitations/admin-invitations.ts',
    find: 'if (email === null || isPersonAddress(email))',
    replace: 'if (email === null)',
    tests: DATABASE_TESTS,
  },
  // --- Permissions (DEC-707).
  {
    name: 'an action is allowed without View',
    kind: 'unit',
    file: 'src/permissions/permissions.ts',
    find: "if (!ticked.has(`${area}.view`)) return { ok: false, error: 'needs_view' };",
    replace: '',
    tests: ['tests/unit/permissions.test.ts'],
  },
  {
    name: 'a project’s records are shown without projects',
    kind: 'unit',
    file: 'src/permissions/permissions.ts',
    find: 'return projectId === null || set.allProjects;',
    replace: 'return true;',
    tests: ['tests/unit/permissions.test.ts'],
  },
  {
    name: 'somebody not active may act',
    kind: 'db',
    file: 'src/permissions/permissions.ts',
    find: " AND p.status = 'active' AND p.mfa_completed_at IS NOT NULL",
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'a save from an old page overwrites a newer one',
    kind: 'db',
    file: PEOPLE,
    find: "if (input.version !== person.version) throw new Refusal('changed_elsewhere');",
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'taking a tick away leaves the sessions',
    kind: 'db',
    file: PEOPLE,
    find: 'if (difference.takesAway) await endPersonAccess(client, userId);',
    replace: '',
    tests: DATABASE_TESTS,
  },
];

runMutants('people', MUTANTS);
