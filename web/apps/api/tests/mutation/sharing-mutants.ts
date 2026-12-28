import { runMutants, type Mutant } from './run-mutants.ts';

/**
 * Shows that the tests of sharing (DEC-734) are not decoration: each
 * protection is removed on purpose, one at a time, and a test must notice.
 *
 *   node --experimental-strip-types tests/mutation/sharing-mutants.ts unit|db
 */

const HTTP: Pick<Mutant, 'kind' | 'tests'> = { kind: 'unit', tests: ['tests/unit/sharing-http.test.ts'] };
const FORM: Pick<Mutant, 'kind' | 'tests'> = { kind: 'unit', tests: ['tests/unit/sharing-packet.test.ts'] };
const doing = (only: string): Pick<Mutant, 'kind' | 'tests' | 'only' | 'file'> => ({ kind: 'unit', file: 'src/sharing/apply-packet.ts', tests: ['tests/unit/sharing-apply.test.ts'], only });
const sharing = (only: string): Pick<Mutant, 'kind' | 'tests' | 'only' | 'file'> => ({ kind: 'db', file: 'src/sharing/sharing.ts', tests: ['tests/integration/sharing.test.ts'], only });

runMutants('sharing between devices', [
  {
    name: 'a device that was removed still shares',
    file: 'src/sharing/sharing-http.ts',
    find: 'if (holder === null) return reply.code(401).send(UNAUTHORIZED);',
    replace: "if (holder === null) return void askedBy.set(request, { userId: 'x', deviceId: '1' });",
    ...HTTP,
  },
  {
    name: 'staff shares everything',
    file: 'src/sharing/sharing-http.ts',
    find: 'holder.account.isOwner !== true',
    replace: 'false',
    ...HTTP,
  },
  {
    name: 'what somebody typed is logged',
    file: 'src/sharing/sharing-http.ts',
    find: "errorCode: errorCode(cause), what: name }, 'sharing failed'",
    replace: "message: String(cause), what: name }, 'sharing failed'",
    ...HTTP,
  },
  {
    name: 'a device writes into any table',
    file: 'src/sharing/packet.ts',
    find: "typeof given['table'] !== 'string' || !Object.hasOwn(BUSINESS_TABLES, given['table'])",
    replace: "typeof given['table'] !== 'string'",
    ...FORM,
  },
  {
    name: 'the last one who saves wins, and nobody hears of it',
    find: 'if (had !== has && ',
    replace: 'if (false && ',
    ...doing('was faster'),
  },
  {
    name: 'a price the server worked out counts as a change by a person',
    find: 'if (rule === undefined || (rule.when !== undefined &&',
    replace: 'if (true || (rule!.when !== undefined &&',
    ...doing('is no change by a person'),
  },
  {
    name: 'what a device worked out for itself is taken',
    find: '    if (NEVER_TAKEN.has(name)) continue;\n',
    replace: '',
    ...doing('only worked out for itself'),
  },
  {
    name: 'a device takes away what the app never takes away',
    find: "if ((removed.length > 0 && !rights.includes('DELETE'))",
    replace: 'if ((false)',
    ...doing('never takes away'),
  },
  {
    name: 'a record gets a second number',
    find: 'if (own !== null && own[column] !== null) {',
    replace: 'if (false) {',
    ...doing('stay with a record'),
  },
  {
    name: 'the count of the batches goes back',
    find: '  await keepFilledIn(copy, touches);\n',
    replace: '',
    ...doing('count on for the next record'),
  },
  {
    name: 'a load is paid twice',
    find: '  await settleMoney(copy, rules, money);\n',
    replace: '',
    ...doing('may take money'),
  },
  {
    name: 'two people take the last of a batch',
    find: '  await refuseMoreThanThereIs(copy, rules, touches, byHand, known);\n',
    replace: '',
    ...doing('nobody takes more'),
  },
  {
    name: 'an old measure counts',
    find: '  await refuseOldMeasure(copy, rules, touches, known);\n',
    replace: '',
    ...doing('what somebody measured'),
  },
  {
    name: 'a load is moved twice',
    find: 'if ((await copy.phone.getFirstAsync(tooLittle, record.id)) !== null) throw',
    replace: 'if (false) throw',
    ...doing('by one of two people'),
  },
  {
    name: 'a record points to nothing',
    find: '  await refuseBrokenLinks(copy, touches);\n',
    replace: '',
    ...doing('point to something'),
  },
  {
    name: 'a packet that comes twice is not known any more',
    find: 'if (before[0] !== undefined) {',
    replace: 'if (false) {',
    ...sharing('that comes twice'),
  },
  {
    name: 'one device gets the answer of another',
    find: 'before[0].device_id !== device.deviceId || ',
    replace: '',
    ...sharing('that comes twice'),
  },
  {
    name: 'a device that never joined takes everything',
    find: 'if ((await codeOf(pool, device)) === null) throw',
    replace: 'if (false) throw',
    ...sharing('comes before everything else'),
  },
  {
    name: 'an app of another version writes',
    find: 'if (packet.databaseVersion !== rules.DATABASE_VERSION) throw',
    replace: 'if (false) throw',
    ...sharing('of another version'),
  },
  {
    name: 'a refused packet is forgotten',
    find: "      await desk.inTransaction('BEGIN', (client) => keep(client, device, packet, fingerprint, refusal));\n",
    replace: '      void refusal;\n',
    ...sharing('that is refused is kept'),
  },
  {
    name: 'a hole in what happened is not noticed',
    find: 'rows.some((row, i) => Number(row.revision) !== from + 1 + i)',
    replace: 'false',
    ...sharing('never with a hole'),
  },
  {
    name: 'a restored server goes on as if nothing was lost',
    find: '(await markerAt(client, from)) !== after',
    replace: 'false',
    ...sharing('another past'),
  },
  {
    name: 'a packet only PostgreSQL refuses comes again for ever',
    find: "cause.schema === 'business'",
    replace: 'false',
    ...sharing('only PostgreSQL refuses'),
  },
  {
    name: 'the receipts printed so far cannot be checked any more',
    ...sharing('hands out the key'),
    file: 'src/central/bring-in.ts',
    find: 'if (backup.receiptKey !== null) {',
    replace: 'if (false) {',
  },
]);
