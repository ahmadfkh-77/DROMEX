import { runMutants, type Mutant } from './run-mutants.ts';

/**
 * Shows that the tests of the backups, the paper and the files of the server
 * (plan for the VPS, step 3) are not decoration: each protection is removed on
 * purpose, one at a time, and a test must notice.
 *
 *   node --experimental-strip-types tests/mutation/backup-mutants.ts unit
 */

const BACKUP: Pick<Mutant, 'kind' | 'tests'> = { kind: 'unit', tests: ['tests/unit/server-backup.test.ts'] };
const PAPER: Pick<Mutant, 'kind' | 'tests'> = { kind: 'unit', tests: ['tests/unit/paper.test.ts'] };
const PACKAGE: Pick<Mutant, 'kind' | 'tests'> = { kind: 'unit', tests: ['tests/unit/vps-package.test.ts'] };

runMutants('backup', [
  {
    name: 'a file in a backup may land anywhere on the server',
    file: 'src/backup/server-backup.ts',
    find: "typeof name !== 'string' || !allowed(name) ||",
    replace: "typeof name !== 'string' ||",
    ...BACKUP,
  },
  {
    name: 'a backup with something missing or added is accepted',
    file: 'src/backup/server-backup.ts',
    find: 'place !== bytes.length || ',
    replace: '',
    ...BACKUP,
  },
  {
    name: 'the last backup of each month is thrown away',
    file: 'src/backup/keep.ts',
    find: '!ofDay && !ofMonth && ',
    replace: '!ofDay && ',
    ...BACKUP,
  },
  {
    name: 'the backups of today are thrown away',
    file: 'src/backup/keep.ts',
    find: 'const ALL_FOR = 2 * 24',
    replace: 'const ALL_FOR = 0 * 24',
    ...BACKUP,
  },
  {
    name: 'a backup is written over another one',
    file: 'src/backup/backup-command.ts',
    find: "if ((await readdir(folder)).includes(name)) throw",
    replace: 'if (false) throw',
    ...BACKUP,
  },
  {
    name: 'half a copy of the database becomes a backup',
    file: 'src/backup/backup-command.ts',
    find: "if (Buffer.from(dump.subarray(0, 5)).toString('latin1') !== 'PGDMP') throw",
    replace: 'if (false) throw',
    ...BACKUP,
  },
  {
    name: 'a mistake on the paper is not noticed',
    file: 'src/setup/paper.ts',
    find: 'signs.slice(length) === checkGroup(secret) ? secret : null',
    replace: 'secret',
    ...PAPER,
  },
  {
    name: 'a new server ignores the password of the backups on the paper',
    file: 'src/setup/secrets.ts',
    find: 'paper?.backup ?? ',
    replace: '',
    ...PAPER,
  },
  {
    name: 'the key of the laptop may change backups',
    file: '../../vps/dromex-copies.conf',
    find: 'internal-sftp -R -d',
    replace: 'internal-sftp -d',
    ...PACKAGE,
  },
  {
    name: 'the front door can see the database',
    file: '../../vps/compose.yaml',
    find: '    networks:\n      outside:\n      door:\n',
    replace: '    networks:\n      data:\n      outside:\n      door:\n',
    ...PACKAGE,
  },
  {
    name: 'the dashboard may run foreign scripts',
    file: '../../vps/Caddyfile',
    find: "script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; ",
    replace: "script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; ",
    ...PACKAGE,
  },
]);
