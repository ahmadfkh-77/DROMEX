import { runMutants, type Mutant } from './run-mutants.ts';

/**
 * Shows that the tests of the three database users (DEC-718, step 2) are not
 * decoration: each limit is removed on purpose, one at a time, and a test must
 * notice.
 *
 *   node --experimental-strip-types tests/mutation/database-users-mutants.ts unit
 *   node --experimental-strip-types tests/mutation/database-users-mutants.ts db
 */

const USERS = 'src/db/database-users.ts';
const UNIT = ['tests/unit/database-users.test.ts'];
const DB = ['tests/integration/database-users.test.ts'];

const MUTANTS: Mutant[] = [
  {
    name: 'the server may change history',
    kind: 'unit',
    file: USERS,
    find: "const HISTORY: readonly Right[] = ['SELECT', 'INSERT'];",
    replace: "const HISTORY: readonly Right[] = ['SELECT', 'INSERT', 'UPDATE'];",
    tests: UNIT,
  },
  {
    name: 'the server may delete a device',
    kind: 'unit',
    file: USERS,
    find: '  dromex_device: RECORD,',
    replace: '  dromex_device: PASSING,',
    tests: UNIT,
  },
  {
    name: 'the server may change a table it only looks at',
    kind: 'unit',
    file: USERS,
    find: '  dromex_terminal_recovery: READ,',
    replace: '  dromex_terminal_recovery: RECORD,',
    tests: UNIT,
  },
  {
    name: 'a table the server needs is closed to it',
    kind: 'unit',
    file: USERS,
    find: '  dromex_terminal_recovery_session: READ,',
    replace: '  dromex_terminal_recovery_session: NOTHING,',
    tests: UNIT,
  },
  {
    name: 'a table without a rule',
    kind: 'unit',
    file: USERS,
    find: '  dromex_person_password_use: HISTORY,\n',
    replace: '',
    tests: UNIT,
  },
  {
    name: 'a short password',
    kind: 'unit',
    file: USERS,
    find: '{32,128}',
    replace: '{0,128}',
    tests: UNIT,
  },
  {
    name: 'one password for two users',
    kind: 'unit',
    file: USERS,
    find: ' || new Set(all).size !== all.length',
    replace: '',
    tests: UNIT,
  },
  {
    name: 'the browser tests on GitHub run with the master key',
    kind: 'unit',
    file: 'tests/e2e-support/seed.ts',
    find: 'DATABASE_URL=${keys.serverUrl}',
    replace: 'DATABASE_URL=${keys.masterUrl}',
    tests: ['tests/unit/e2e-seed-boundary.test.ts'],
  },
  {
    name: 'the users are administrators',
    kind: 'db',
    file: USERS,
    find: 'LOGIN NOSUPERUSER',
    replace: 'LOGIN SUPERUSER',
    tests: DB,
  },
  {
    name: 'the password itself is sent to the database',
    kind: 'db',
    file: USERS,
    find: "PASSWORD '${fingerprintOf(passwords[key])}'",
    replace: "PASSWORD '${passwords[key]}'",
    tests: DB,
  },
  {
    name: 'the reader key may write until it is stopped by its rights',
    kind: 'db',
    file: USERS,
    find: "    await client.query('ALTER ROLE dromex_reader SET default_transaction_read_only = on');\n",
    replace: "    await client.query('ALTER ROLE dromex_reader RESET default_transaction_read_only');\n",
    tests: DB,
  },
  {
    name: 'the reader key may add rows',
    kind: 'db',
    file: USERS,
    find: 'GRANT SELECT ON ALL TABLES IN SCHEMA ${schemas} TO dromex_reader;',
    replace: 'GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA ${schemas} TO dromex_reader;',
    tests: DB,
  },
  {
    name: 'the reader key cannot read the number series, so a backup fails',
    kind: 'db',
    file: USERS,
    find: '      GRANT SELECT ON ALL SEQUENCES IN SCHEMA ${schemas} TO dromex_reader;\n',
    replace: '',
    tests: DB,
  },
  {
    name: 'everybody may make tables for a moment',
    kind: 'db',
    file: USERS,
    find: '      REVOKE ALL ON DATABASE ${rows[0]!.name} FROM ${everybody};\n',
    replace: '',
    tests: DB,
  },
  {
    name: 'a right to make tables, added by hand, stays',
    kind: 'db',
    file: USERS,
    find: '      REVOKE ALL ON SCHEMA ${schemas} FROM ${everybody};\n',
    replace: '',
    tests: DB,
  },
  {
    name: 'rights on tables, added by hand, stay',
    kind: 'db',
    file: USERS,
    find: '      REVOKE ALL ON ALL TABLES IN SCHEMA ${schemas} FROM ${everybody};\n',
    replace: '',
    tests: DB,
  },
  {
    name: 'rights on number series, added by hand, stay',
    kind: 'db',
    file: USERS,
    find: '      REVOKE ALL ON ALL SEQUENCES IN SCHEMA ${schemas} FROM ${everybody};\n',
    replace: '',
    tests: DB,
  },
  {
    name: 'everybody may run the functions',
    kind: 'db',
    file: USERS,
    find: '      REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ${schemas} FROM ${everybody};\n',
    replace: '',
    tests: DB,
  },
  {
    name: 'a new table without a rule is accepted',
    kind: 'db',
    file: USERS,
    find: 'if (unknown.length > 0 || missing.length > 0) {',
    replace: 'if (missing.length > 0) {',
    tests: DB,
  },
  {
    name: 'the server cannot take the number of a new device',
    kind: 'db',
    file: USERS,
    find: "const SERVER_SEQUENCES = ['dromex_device_id_seq'];",
    replace: 'const SERVER_SEQUENCES: string[] = [];',
    tests: DB,
  },
  {
    name: 'two runs at the same moment get in each other’s way',
    kind: 'db',
    file: USERS,
    find: "    await client.query('SELECT pg_advisory_xact_lock($1)', [ADVISORY_LOCK_KEY]);\n",
    replace: '',
    tests: DB,
  },
  {
    name: 'the business records are left out of the check of the key',
    kind: 'db',
    file: USERS,
    find: "const SCHEMAS = ['public', 'business'];",
    replace: "const SCHEMAS = ['public'];",
    tests: DB,
  },
  {
    name: 'the real server starts with any key',
    kind: 'db',
    file: 'src/server.ts',
    find: '      await refusePowerfulDatabaseUser(pool);\n',
    replace: '',
    tests: DB,
  },
  {
    name: 'the real server starts when its key cannot be checked',
    kind: 'db',
    file: USERS,
    find: `    throw new Error("the server's database user could not be checked.");`,
    replace: '    return;',
    tests: DB,
  },
];

runMutants('database-users', MUTANTS);
