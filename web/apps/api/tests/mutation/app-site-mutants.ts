import { runMutants, type Mutant } from './run-mutants.ts';

/**
 * Shows that the tests of the website for the daily work (DEC-730) are not
 * decoration: each protection is removed on purpose, one at a time, and a test
 * must notice.
 *
 *   node --experimental-strip-types tests/mutation/app-site-mutants.ts unit|db
 */

const HTTP: Pick<Mutant, 'kind' | 'tests'> = { kind: 'unit', tests: ['tests/unit/app-site-http.test.ts'] };
const PACKAGE: Pick<Mutant, 'kind' | 'tests'> = { kind: 'unit', tests: ['tests/unit/vps-package.test.ts'] };
const site = (only: string): Pick<Mutant, 'kind' | 'tests' | 'only'> => ({ kind: 'db', tests: ['tests/integration/app-site.test.ts'], only });

const MAIN = 'src/app-site/app-site.ts';
const DESK = 'src/app-site/desk.ts';
const SAVING = 'src/app-site/saving.ts';

runMutants('website for the daily work', [
  {
    name: 'the words of the small database reach the person',
    file: MAIN,
    find: "if ('errcode' in cause) return",
    replace: "if (cause.name === 'never' && 'errcode' in cause) return",
    kind: 'unit',
    tests: ['tests/unit/app-site-answer.test.ts'],
  },
  {
    name: 'a wrong number arrives as something else',
    file: 'src/app-site/values.ts',
    find: 'if (number !== undefined) place[name] = number;',
    replace: 'if (number === 0) place[name] = number;',
    ...HTTP,
  },
  {
    name: 'a browser may keep records on its disk',
    file: 'src/app-site/app-site-http.ts',
    find: "    reply.header('cache-control', 'no-store');\n",
    replace: '',
    ...HTTP,
  },
  {
    name: 'a browser may change the key of the receipts',
    file: 'src/app-site/settings.ts',
    find: '!NOT_HERE.has(name) && ',
    replace: '',
    ...HTTP,
  },
  {
    name: 'the website may change accounts',
    file: 'src/auth/http.ts',
    find: "from === 'dashboard' || deps.appOrigin === undefined",
    replace: 'deps.appOrigin === undefined',
    ...HTTP,
  },
  {
    name: 'the dashboard may change records',
    file: 'src/auth/http.ts',
    find: "from === 'app' ? [] : deps.trustedOrigins",
    replace: 'deps.trustedOrigins',
    ...HTTP,
  },
  {
    name: 'the address of the daily work also shows what belongs to the Owner',
    file: '../../vps/Caddyfile',
    find: '@needed path /api/device/* ',
    replace: '@needed path /api/* ',
    ...PACKAGE,
  },
  {
    name: 'the daily work may run foreign scripts',
    file: '../../vps/Caddyfile',
    find: "script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; ",
    replace: "script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; ",
    ...PACKAGE,
  },
  {
    name: 'anything can be asked',
    file: MAIN,
    find: 'if (!isAppCall(call.recordClass, call.method)) return',
    replace: 'if (false) return',
    ...site('can only be one of'),
  },
  {
    name: 'a call is done twice when its answer was lost',
    file: MAIN,
    find: 'if (before !== undefined) return before;',
    replace: '',
    ...site('is done once'),
  },
  {
    name: 'somebody gets the answer to the call of another person',
    file: MAIN,
    find: '`${person.userId} ${call.id}`',
    replace: 'call.id',
    ...site('is done once'),
  },
  {
    name: 'records that somebody else changed are not noticed',
    file: DESK,
    find: 'copy !== null && copy.revision !== (await readRevision(pool))',
    replace: 'false',
    ...site('works on a backup'),
  },
  {
    name: 'two servers save over each other',
    file: DESK,
    find: 'if ((await readRevision(client)) !== copied.revision) throw',
    replace: 'if (false) throw',
    ...site('another server was faster'),
  },
  {
    name: 'everybody sees the unfinished load of one person',
    file: MAIN,
    find: 'if (copied.draftOf === userId) return;',
    replace: 'if (copied.draftOf !== null) return;',
    ...site('is the unfinished load'),
  },
  {
    name: 'the settings of one person are those of everybody',
    file: 'src/app-site/settings.ts',
    find: 'OF_THE_COMPANY.has(name) ? null : userId',
    replace: 'null',
    ...site('are the settings'),
  },
  {
    name: 'there is no end to the line of those who wait',
    file: DESK,
    find: 'if (waiting >= MOST_WAITING) return',
    replace: 'if (false) return',
    ...site('far too many'),
  },
  {
    name: 'the day of the server counts, and not the one of the person',
    file: DESK,
    find: '  setTimeZone(timeZone);\n',
    replace: '',
    ...site('knows which day'),
  },
  {
    name: 'a file that is no picture becomes a logo',
    file: 'src/app-site/logos.ts',
    find: 'begin.every((byte, i) => bytes[i] === byte)',
    replace: 'begin.length > 0',
    ...site('must be a picture'),
  },
  {
    name: 'a picture of another website becomes the logo',
    file: SAVING,
    find: 'if (changed[column] === null) throw',
    replace: 'if (false) throw',
    ...site('is kept once'),
  },
  {
    name: 'a photo is saved',
    file: SAVING,
    find: '  await refusePhotos(copy, touched);\n',
    replace: '',
    ...site('holds a photo'),
  },
  {
    name: 'the first record comes without the lists it needs',
    file: SAVING,
    find: 'if (copy.empty) {',
    replace: 'if (false) {',
    ...site('shows the lists of a new phone'),
  },
  {
    name: 'nobody writes down who changed what',
    file: SAVING,
    find: 'await writeHistory(client, records, before, after, person, now);',
    replace: '[] as RecordVersion[];',
    ...site('shows the lists of a new phone'),
  },
  {
    name: 'a Supplier Load keeps the long number',
    file: MAIN,
    find: 'if (changesRecords) await shortenNumbers(copied, touched);',
    replace: '',
    ...site('short number'),
  },
]);
