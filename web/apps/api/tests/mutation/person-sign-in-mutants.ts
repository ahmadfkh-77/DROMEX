import { runMutants, type Mutant } from './run-mutants.ts';

/**
 * Shows that the tests of a person's first sign-in, authenticator reset, and
 * own password change (DEC-717) are not decoration: each safety rule is
 * removed on purpose, one at a time, and a test must notice.
 *
 *   node --experimental-strip-types tests/mutation/person-sign-in-mutants.ts unit
 *   node --experimental-strip-types tests/mutation/person-sign-in-mutants.ts db
 *
 * `db` needs Docker and is run on GitHub's Linux runner (DEC-491).
 */

const SERVICE = 'src/devices/device-sign-in.ts';
const IDENTITY = 'src/devices/device-identity.ts';
const REGISTRY = 'src/devices/device-registry.ts';
const CREDENTIAL = 'src/devices/device-credential.ts';
const PEOPLE = 'src/accounts/people.ts';
const OWN = 'src/accounts/own-password.ts';
const USE = 'src/accounts/password-use.ts';
const SERVICE_TESTS = ['tests/unit/device-sign-in.test.ts'];
const DATABASE_TESTS = ['tests/integration/person-sign-in.test.ts'];

const MUTANTS: Mutant[] = [
  // --- Unit tests: no database needed.
  {
    name: 'a password nobody used in 72 hours still works',
    kind: 'unit',
    file: SERVICE,
    find: '      if (await deps.passwords.expired(checked.userId)) {',
    replace: '      if (false) {',
    tests: SERVICE_TESTS,
  },
  {
    name: 'a first sign-in is finished as if a code had been asked for',
    kind: 'unit',
    file: SERVICE,
    find: "      if (challenge !== null) return { ok: false, error: 'sign_in_expired' };\n",
    replace: '',
    tests: SERVICE_TESTS,
  },
  {
    name: 'the code of a first sign-in is not marked used',
    kind: 'unit',
    file: SERVICE,
    find: "(await replay.record(ticket.userId, code)) === 'accepted' ? await check() : 'replayed'",
    replace: 'await check()',
    tests: SERVICE_TESTS,
  },
  {
    name: 'an authenticator is connected without keeping the Owner’s changes out',
    kind: 'unit',
    file: SERVICE,
    find: `      const connected = await lock(
        () => complete({ ...step, code, device, place }, () => identity.connectAuthenticator(address, password, code, userId)),
        WAIT_MS,
      );`,
    replace: `      const connected = {
        held: true as const,
        value: await complete({ ...step, code, device, place }, () => identity.connectAuthenticator(address, password, code, userId)),
      };`,
    tests: SERVICE_TESTS,
  },
  {
    name: 'every device survives a password change',
    kind: 'unit',
    file: CREDENTIAL,
    find: 'device.confirmedAt?.getTime() ?? Number.NEGATIVE_INFINITY',
    replace: 'Number.POSITIVE_INFINITY',
    tests: ['tests/unit/device-credential.test.ts'],
  },
  {
    name: 'the newest reason replaces the first one in the device list',
    kind: 'unit',
    file: CREDENTIAL,
    find: '(first === null || at.getTime() < first.at.getTime())',
    replace: '(first === null || at.getTime() > first.at.getTime())',
    tests: ['tests/unit/device-credential.test.ts'],
  },
  {
    name: 'a copied sign-in hides behind an earlier reason',
    kind: 'unit',
    file: CREDENTIAL,
    find: "  if (own?.reason === 'copied') return own;\n",
    replace: '',
    tests: ['tests/unit/device-credential.test.ts'],
  },
  {
    name: 'an authenticator that is still there counts as removed',
    kind: 'unit',
    file: 'src/accounts/person-authenticator.ts',
    find: "      if ((await adapter.findOne(theirs)) !== null) throw new Error('An authenticator was not confirmed removed.');\n",
    replace: '',
    tests: ['tests/unit/person-authenticator-boundary.test.ts'],
  },
  // --- Database tests: disposable PostgreSQL and real Better Auth.
  {
    name: 'a first sign-in is possible while staff sign-in is off',
    kind: 'db',
    file: IDENTITY,
    find: "       OR (p.status = 'pending' AND $2\n",
    replace: "       OR (p.status = 'pending'\n",
    tests: DATABASE_TESTS,
  },
  {
    name: 'an invited account can set itself up on a device',
    kind: 'db',
    file: IDENTITY,
    find: '\n           AND EXISTS (SELECT 1 FROM dromex_person d WHERE d.user_id = p.user_id AND d.completed_at IS NOT NULL)',
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'the moment of access is not ended after connecting an authenticator',
    kind: 'db',
    file: IDENTITY,
    find: '        await auth.api.revokeSessions({ headers: headers(cookie) });\n',
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'the first use of a password is not recorded',
    kind: 'db',
    file: REGISTRY,
    find: '        await recordPasswordUse(client, userId, deviceId, waiting);\n',
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'an unused password works for ever',
    kind: 'db',
    file: USE,
    find: '        WHERE unused.use_by < clock_timestamp()\n          AND EXISTS',
    replace: '        WHERE FALSE\n          AND EXISTS',
    tests: DATABASE_TESTS,
  },
  {
    name: 'a password the person chose expires too',
    kind: 'db',
    file: USE,
    find: "   WHERE latest.kind <> 'own'\n     AND NOT EXISTS",
    replace: '   WHERE NOT EXISTS',
    tests: DATABASE_TESTS,
  },
  {
    name: 'an authenticator can be reset again at once',
    kind: 'db',
    file: PEOPLE,
    find: "        if (rows[0] !== undefined) return { ok: false, error: 'authenticator_reset_recently', retryAt: rows[0].retry_at.toISOString() };\n",
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'a reset keeps the person active until it is finished',
    kind: 'db',
    file: PEOPLE,
    find: "endPersonAccess(client, userId, { status: 'disabled', withoutAuthenticator: true })",
    replace: 'endPersonAccess(client, userId)',
    tests: DATABASE_TESTS,
  },
  {
    name: 'a reactivated person keeps the old authenticator',
    kind: 'db',
    file: PEOPLE,
    find: '        await transaction(client, () => endPersonAccess(client, userId, { withoutAuthenticator: true }));\n        await authenticators.remove(userId);\n',
    replace: '        await transaction(client, () => endPersonAccess(client, userId, { withoutAuthenticator: true }));\n',
    tests: DATABASE_TESTS,
  },
  {
    name: 'an authenticator connected half way outlives the password it was connected with',
    kind: 'db',
    file: PEOPLE,
    find: "        if (person.status === 'pending') await authenticators.remove(userId);\n",
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'an own password is changed without a code',
    kind: 'db',
    file: OWN,
    find: "        if (answer !== 'right') return refuse('invalid_code', { ok: false, error: 'invalid_code' });\n",
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'an own password is changed with a code already used',
    kind: 'db',
    file: OWN,
    find: "        if ((await replay.record(checked.userId, code)) !== 'accepted') return refuse('code_replayed', { ok: false, error: 'invalid_code' });\n",
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'the Owner’s password can be changed from a device',
    kind: 'db',
    file: OWN,
    find: "      if (asking.account.isOwner) return { ok: false, error: 'owner_not_here' };\n",
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'an own password change leaves the other devices signed in while it is saved',
    kind: 'db',
    file: OWN,
    find: '    await transaction(client, () => endPersonAccess(client, userId));\n',
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'wrong tries at an own password are not counted',
    kind: 'db',
    file: OWN,
    find: "      if (!reserved.allowed) return { ok: false, error: 'too_many_requests', retryAfterSeconds: reserved.retryAfterSeconds };\n",
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'permissions that were only given count as an end',
    kind: 'db',
    file: REGISTRY,
    find: '     WHERE NOT permissions_before <@ permissions_after OR (all_projects_before AND NOT all_projects_after)\n',
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'the device list does not know who was signed out everywhere',
    kind: 'db',
    file: REGISTRY,
    find: "    SELECT user_id, 'signed_out_everywhere', changed_at FROM dromex_person_sign_out\n    UNION ALL\n",
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'a device that no longer works can still change the password',
    kind: 'db',
    file: REGISTRY,
    find: '      if (principal === null || !deviceUsableFor(principal, state, staffAllowed)) return null;\n      return { deviceId',
    replace: '      if (principal === null) return null;\n      return { deviceId',
    tests: DATABASE_TESTS,
  },
];

runMutants('person-sign-in', MUTANTS);
