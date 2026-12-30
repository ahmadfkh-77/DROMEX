import { runMutants, type Mutant } from './run-mutants.ts';

/**
 * Shows that the tests of what the real server needs (the front door, secrets
 * from files, the set-up command, the lock of the Owner commands, and signing
 * everybody out after an old backup) are not decoration: each protection is
 * removed on purpose, one at a time, and a test must notice.
 *
 *   node --experimental-strip-types tests/mutation/server-package-mutants.ts unit
 *   node --experimental-strip-types tests/mutation/server-package-mutants.ts db
 *
 * Linux only: the protection of a file does not exist on Windows.
 */

const RUNTIME = 'src/config/runtime.ts';
const ADDRESS = 'src/config/database-address.ts';
const FILE = 'src/config/secret-file.ts';
const SECRETS = 'src/setup/secrets.ts';
const COMMAND = 'src/setup/setup-command.ts';

const DOOR_TESTS = ['tests/unit/front-door.test.ts'];
const SETTINGS_TESTS = ['tests/unit/runtime-config.test.ts'];
const FILE_TESTS = ['tests/unit/secret-file.test.ts'];
const SETUP_TESTS = ['tests/unit/setup-command.test.ts'];
const OWNER = 'src/provisioning/owner-command.ts';
const OWNER_TESTS = ['tests/unit/owner-command.test.ts'];
const RESTORE = 'src/setup/after-restore.ts';
const RESTORED: Pick<Mutant, 'kind' | 'tests'> = { kind: 'db', tests: ['tests/integration/after-restore.test.ts'] };
const DB: Pick<Mutant, 'kind' | 'tests' | 'only'> = { kind: 'db', tests: ['tests/integration/database-users.test.ts'], only: 'the set-up command' };

const PACKAGE: Pick<Mutant, 'kind' | 'tests'> = { kind: 'unit', tests: ['tests/unit/vps-package.test.ts'] };
const WEEKLY: Pick<Mutant, 'kind' | 'file' | 'tests'> = { kind: 'unit', file: 'tools/look-for-repairs.ts', tests: ['tests/unit/weekly-check.test.ts'] };

const MUTANTS: Mutant[] = [
  {
    name: 'a changed version is installed',
    file: '../../vps/dromex',
    find: 'echo "$2  $WORK/$file" | sha256sum --check --status || {',
    replace: 'true || {',
    ...PACKAGE,
  },
  {
    name: 'a version is installed without a fingerprint',
    file: '../../vps/dromex',
    find: '[[ "$fingerprint" =~ ^[0-9a-f]{64}$ ]] || stop',
    replace: 'true || stop',
    ...PACKAGE,
  },
  {
    name: 'a repair of Node is not noticed',
    find: "each['security'] === true && isLater(",
    replace: "each['security'] === true && !isLater(",
    ...WEEKLY,
  },
  {
    name: 'an answer that is no list counts as good news',
    find: 'if (!Array.isArray(answer) || !answer.every(isObject)) throw',
    replace: 'if (!Array.isArray(answer) || !answer.every(isObject)) return [];\n  if (false) throw',
    ...WEEKLY,
  },
  {
    name: 'an audit of nothing counts as good news',
    find: '!isObject(found) || !(Number(counted) > 0)',
    replace: '!isObject(found)',
    ...WEEKLY,
  },
  {
    name: 'a weakness on the server that npm calls small is not told',
    find: '...onServer.map(',
    replace: "...onServer.filter(({ severity }) => severity !== 'low').map(",
    ...WEEKLY,
  },
  {
    name: 'everybody may say who they speak for',
    kind: 'unit',
    file: 'src/server.ts',
    find: 'trustProxy: options.frontDoor ?? false',
    replace: 'trustProxy: true',
    tests: DOOR_TESTS,
  },
  {
    name: 'the front door is not believed, so all visitors look like one',
    kind: 'unit',
    file: 'src/server.ts',
    find: 'trustProxy: options.frontDoor ?? false',
    replace: 'trustProxy: false',
    tests: DOOR_TESTS,
  },
  {
    name: 'the setting of the front door does not reach the server',
    kind: 'unit',
    file: 'src/server.ts',
    find: '    frontDoor: config.frontDoor,\n',
    replace: '',
    tests: DOOR_TESTS,
  },
  {
    name: 'the front door may be a range or a name',
    kind: 'unit',
    file: RUNTIME,
    find: 'if (isIP(address) === 0)',
    replace: 'if (false)',
    tests: SETTINGS_TESTS,
  },
  {
    name: 'the real server starts without knowing its front door',
    kind: 'unit',
    file: RUNTIME,
    find: 'if (!given(value) && !real) return undefined;',
    replace: 'if (!given(value)) return undefined;',
    tests: SETTINGS_TESTS,
  },
  {
    name: 'the real server takes its secret from the environment',
    kind: 'unit',
    file: RUNTIME,
    find: 'given(file) || real ?',
    replace: 'given(file) ?',
    tests: SETTINGS_TESTS,
  },
  {
    name: 'the real server takes the database password from the environment',
    kind: 'unit',
    file: RUNTIME,
    find: 'if (!given(file) && !real) return address;',
    replace: 'if (!given(file)) return address;',
    tests: SETTINGS_TESTS,
  },
  {
    name: 'two server secrets at once, and nobody says which one counts',
    kind: 'unit',
    file: RUNTIME,
    find: "if (given(file) && given(env['DROMEX_AUTH_SECRETS']))",
    replace: 'if (false)',
    tests: SETTINGS_TESTS,
  },
  {
    name: 'a second database password in the address is not noticed',
    kind: 'unit',
    file: RUNTIME,
    find: 'if (holdsPassword(address))',
    replace: 'if (false)',
    tests: SETTINGS_TESTS,
  },
  {
    name: 'a database password as a setting of the address is not noticed',
    kind: 'unit',
    file: ADDRESS,
    find: " || url.searchParams.has('password')",
    replace: '',
    tests: SETTINGS_TESTS,
  },
  {
    name: 'a password with special signs reaches the database changed',
    kind: 'unit',
    file: ADDRESS,
    find: 'url.password = encodeURIComponent(password);',
    replace: 'url.password = password;',
    tests: SETTINGS_TESTS,
  },
  {
    name: 'an address without a user loses its password silently',
    kind: 'unit',
    file: ADDRESS,
    find: "url.hostname === '' || url.username === '' ? null : url",
    replace: 'url',
    tests: SETTINGS_TESTS,
  },
  {
    name: 'a secret that others can read is accepted',
    kind: 'unit',
    file: FILE,
    find: 'const TOO_OPEN = 0o027;',
    replace: 'const TOO_OPEN = 0o020;',
    tests: FILE_TESTS,
  },
  {
    name: 'a secret that the group can change is accepted',
    kind: 'unit',
    file: FILE,
    find: 'const TOO_OPEN = 0o027;',
    replace: 'const TOO_OPEN = 0o007;',
    tests: FILE_TESTS,
  },
  {
    name: 'a link to another file is followed',
    kind: 'unit',
    file: FILE,
    find: 'constants.O_RDONLY | constants.O_NOFOLLOW',
    replace: 'constants.O_RDONLY',
    tests: FILE_TESTS,
  },
  {
    name: 'a file with more than one line is accepted',
    kind: 'unit',
    file: FILE,
    find: '/^([\\x21-\\x7e]+)\\n?$/',
    replace: '/^([\\x21-\\x7e]+)\\n?/',
    tests: FILE_TESTS,
  },
  {
    name: 'half of a file that is too long is accepted',
    kind: 'unit',
    file: FILE,
    find: 'info.size > MAX_BYTES ? Buffer.alloc(0) : readUpToLimit(file)',
    replace: 'readUpToLimit(file).subarray(0, MAX_BYTES)',
    tests: FILE_TESTS,
  },
  {
    name: 'a missing file is shown with its path',
    kind: 'unit',
    file: FILE,
    find: '  } catch {\n    throw notAFile();',
    replace: '  } catch (cause) {\n    throw new SecretFileError(`${name} does not lead to an ordinary file`, { cause });',
    tests: FILE_TESTS,
  },
  {
    name: 'the server may read the password of the master key',
    kind: 'unit',
    file: SECRETS,
    find: 'FOR_THE_SERVER.has(file) ? SERVER_GROUP : undefined',
    replace: 'SERVER_GROUP',
    tests: SETUP_TESTS,
  },
  {
    name: 'the secrets can be read by everybody on the computer',
    kind: 'unit',
    file: SECRETS,
    find: '? 0o400 : 0o440',
    replace: '? 0o444 : 0o444',
    tests: SETUP_TESTS,
  },
  {
    name: 'half made secrets stay behind',
    kind: 'unit',
    file: SECRETS,
    find: '    if (made !== undefined) await rm(made, { recursive: true, force: true });\n',
    replace: '',
    tests: SETUP_TESTS,
  },
  {
    name: 'an existing place for secrets is not noticed',
    kind: 'unit',
    file: SECRETS,
    find: 'if (taken) throw',
    replace: 'if (false) throw',
    tests: SETUP_TESTS,
  },
  {
    name: 'the same signs for every secret',
    kind: 'unit',
    file: SECRETS,
    find: 'SIGNS[byte & 31]',
    replace: 'SIGNS[byte & 0]',
    tests: SETUP_TESTS,
  },
  {
    name: 'anybody may make the secrets',
    kind: 'unit',
    file: COMMAND,
    find: 'if (!machine.isAdministrator())',
    replace: 'if (false)',
    tests: SETUP_TESTS,
  },
  {
    name: 'a password in the typed command is accepted',
    kind: 'unit',
    file: COMMAND,
    find: 'if (holdsPassword(typed))',
    replace: 'if (false)',
    tests: SETUP_TESTS,
  },
  {
    name: 'a refused argument is repeated on the screen',
    kind: 'unit',
    file: COMMAND,
    find: 'Unrecognised argument at position ${index + 1}.',
    replace: 'Unrecognised argument ${argument}.',
    tests: SETUP_TESTS,
  },
  {
    name: 'the Owner commands are locked again by accident',
    kind: 'unit',
    file: 'src/provisioning/lock.ts',
    find: 'boolean = true;',
    replace: 'boolean = false;',
    tests: OWNER_TESTS,
  },
  {
    name: 'a locked Owner command goes on',
    kind: 'unit',
    file: OWNER,
    find: 'if (!machine.unlocked)',
    replace: 'if (false)',
    tests: OWNER_TESTS,
  },
  {
    name: 'an Owner command runs without a person at the screen',
    kind: 'unit',
    file: OWNER,
    find: 'if (terminal.input.isTTY !== true || terminal.output.isTTY !== true)',
    replace: 'if (false)',
    tests: OWNER_TESTS,
  },
  {
    name: 'an Owner command shows what the database said',
    kind: 'unit',
    file: OWNER,
    find: "return ours ? cause.message : 'Something went wrong. No details are shown.';",
    replace: 'return (cause as Error).message;',
    tests: OWNER_TESTS,
  },
  {
    name: 'an old backup keeps everybody signed in',
    file: RESTORE,
    find: 'sessions_revoked_at = GREATEST(sessions_revoked_at, clock_timestamp())',
    replace: 'sessions_revoked_at = sessions_revoked_at',
    ...RESTORED,
  },
  {
    name: 'half a sign-in with a recovery code survives an old backup',
    file: RESTORE,
    find: "    await client.query(`UPDATE dromex_owner_recovery SET step = 'abandoned', ended_at = CURRENT_TIMESTAMP WHERE ended_at IS NULL`);\n",
    replace: '',
    ...RESTORED,
  },
  {
    name: 'a new device gets the number of one that still has its key',
    file: RESTORE,
    find: 'extract(epoch FROM clock_timestamp())::bigint',
    replace: '1',
    ...RESTORED,
  },
  {
    name: 'nobody is told whom the Owner removed since the backup',
    file: RESTORE,
    find: 'now === null ? null : changedPeople(now, backup)',
    replace: '[]',
    ...RESTORED,
  },
  {
    name: 'the tables of the sign-in are made again with every update',
    file: 'src/db/sign-in-tables.ts',
    find: '      if (rows[0]!.there) continue;\n',
    replace: '',
    ...DB,
  },
  {
    name: 'the second file of the sign-in tables is forgotten',
    file: 'src/db/sign-in-tables.ts',
    find: `  { file: '0002_two_factor.sql', last: 'public."twoFactor_userId_idx"' },\n`,
    replace: '',
    ...DB,
  },
  {
    name: 'the rights are not set',
    file: 'src/setup/database.ts',
    find: "    await step('rights', () => applyDatabaseAccess(pool));\n",
    replace: '',
    ...DB,
  },
  {
    name: 'a step that failed is not reported',
    file: 'src/setup/setup-command.ts',
    find: '    return EXIT_REFUSED;\n  }\n}',
    replace: '    return 0;\n  }\n}',
    ...DB,
  },
];

runMutants('server-package', MUTANTS);
