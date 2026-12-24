import { runMutants, type Mutant } from './run-mutants.ts';

/**
 * Shows that the tests of signing in on the phone and Windows apps (DEC-717)
 * are not decoration: each safety rule is removed on purpose, one at a time,
 * and a test must notice.
 *
 *   node --experimental-strip-types tests/mutation/device-sign-in-mutants.ts unit
 *   node --experimental-strip-types tests/mutation/device-sign-in-mutants.ts db
 *
 * `db` needs Docker and is run on GitHub's Linux runner (DEC-491).
 */

const SERVICE = 'src/devices/device-sign-in.ts';
const IDENTITY = 'src/devices/device-identity.ts';
const REGISTRY = 'src/devices/device-registry.ts';
const CREDENTIAL = 'src/devices/device-credential.ts';
const SERVICE_TESTS = ['tests/unit/device-sign-in.test.ts'];
const CREDENTIAL_TESTS = ['tests/unit/device-credential.test.ts'];
const DATABASE_TESTS = ['tests/integration/device-app-sign-in.test.ts'];

const MUTANTS: Mutant[] = [
  // --- Unit tests: no database needed.
  {
    name: 'staff sign-in is on without being turned on',
    kind: 'unit',
    file: 'src/config/runtime.ts',
    find: "staffDeviceSignIn: parseBoolean(env, 'DROMEX_STAFF_DEVICE_SIGN_IN'),",
    replace: 'staffDeviceSignIn: true,',
    tests: ['tests/unit/runtime-config.test.ts'],
  },
  {
    name: 'a device of a person works with the staff switch off',
    kind: 'unit',
    file: CREDENTIAL,
    find: '  if (principal.isOwner !== true && staffAllowed !== true) return false;\n',
    replace: '',
    tests: CREDENTIAL_TESTS,
  },
  {
    name: 'a deactivated person is not told so when the device was also removed',
    kind: 'unit',
    file: CREDENTIAL,
    find: "  if (principal?.status === 'disabled') return 'deactivated';\n",
    replace: '',
    tests: CREDENTIAL_TESTS,
  },
  {
    name: 'an unfinished sign-in never runs out',
    kind: 'unit',
    file: 'src/devices/sign-in-ticket.ts',
    find: 'return nowMs - ticket.startedAtMs <= SIGN_IN_TICKET_SECONDS * 1000 ? ticket : null;',
    replace: 'return ticket;',
    tests: ['tests/unit/sign-in-ticket.test.ts'],
  },
  {
    name: 'a paused name is checked anyway',
    kind: 'unit',
    file: SERVICE,
    find: 'if (!forName.allowed) return',
    replace: 'if (false) return',
    tests: SERVICE_TESTS,
  },
  {
    name: 'a paused address is checked anyway',
    kind: 'unit',
    file: SERVICE,
    find: 'if (!fromPlace.allowed) return',
    replace: 'if (false) return',
    tests: SERVICE_TESTS,
  },
  {
    name: 'codes can be guessed without a limit',
    kind: 'unit',
    file: SERVICE,
    find: 'if (!reserved.allowed) return',
    replace: 'if (false) return',
    tests: SERVICE_TESTS,
  },
  {
    name: 'a used code is accepted again',
    kind: 'unit',
    file: SERVICE,
    find: "(await replay.record(ticket.userId, code)) === 'accepted'",
    replace: "(await replay.record(ticket.userId, code)) !== ''",
    tests: SERVICE_TESTS,
  },
  {
    name: 'the answer shows that the password of somebody who may not sign in was right',
    kind: 'unit',
    file: SERVICE,
    find: "place_attempt_limit', null, place);\n        return { ok: false, error: 'invalid_credentials' };",
    replace: "place_attempt_limit', null, place);\n        return { ok: false, error: checked.kind === 'wrong' ? 'invalid_credentials' : ('not_permitted' as 'invalid_credentials') };",
    tests: SERVICE_TESTS,
  },
  {
    name: 'an Owner recovery is shown on everybody’s devices',
    kind: 'unit',
    file: 'src/devices/device-http.ts',
    find: '(result.isOwner ? deps.recovery?.open() : null)',
    replace: 'deps.recovery?.open()',
    tests: ['tests/unit/device-http.test.ts'],
  },
  // --- Database tests.
  {
    name: 'the password step ignores the staff switch',
    kind: 'db',
    file: IDENTITY,
    find: 'AND (p.is_owner OR $2)',
    replace: 'AND (p.is_owner OR $2 OR TRUE)',
    tests: DATABASE_TESTS,
  },
  {
    name: 'somebody waiting or deactivated may sign in',
    kind: 'db',
    file: IDENTITY,
    find: "((p.status = 'active' AND p.mfa_completed_at IS NOT NULL AND (p.is_owner OR $2))",
    replace: '((p.is_owner OR $2)',
    tests: DATABASE_TESTS,
  },
  {
    name: 'a sign-in begins while a password reset is being written',
    kind: 'db',
    file: IDENTITY,
    find: 'if (await passwordResetInProgress(pool, session.userId)) return false;',
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'a sign-in begins while an Owner recovery is applied',
    kind: 'db',
    file: IDENTITY,
    find: 'if (await lostRecoveryApplying(pool, session.userId)) return false;',
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'nobody confirms that the moment of website access is gone',
    kind: 'db',
    file: IDENTITY,
    find: "    if (rows[0]?.left !== false) throw new Error('A momentary session was not confirmed gone.');\n",
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'a session that could not be ended lasts as long as a website one',
    kind: 'db',
    file: IDENTITY,
    find: '    session: { ...options.session, expiresIn: MOMENT_SECONDS, updateAge: MOMENT_SECONDS },\n',
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'signing in on a device ends every website session',
    kind: 'db',
    file: IDENTITY,
    find: 'await auth.api.revokeSession({ body: { token }, headers: headers(cookie) });',
    replace: 'await auth.api.revokeSessions({ headers: headers(cookie) });',
    tests: DATABASE_TESTS,
  },
  {
    name: 'a password changed half way through is not noticed',
    kind: 'db',
    file: REGISTRY,
    find: '!deviceUsableFor(principal, { createdAt: signedInAt }, staffAllowed)) {',
    replace: '!deviceUsableFor(principal, { createdAt: new Date(Date.now() + 60_000) }, staffAllowed)) {',
    tests: DATABASE_TESTS,
  },
  {
    name: 'a device is given to a second person',
    kind: 'db',
    file: REGISTRY,
    find: "return refuse('device_taken');",
    replace: '{}',
    tests: DATABASE_TESTS,
  },
  {
    name: 'a person may use any number of devices',
    kind: 'db',
    file: REGISTRY,
    find: "return refuse('device_limit');",
    replace: '{}',
    tests: DATABASE_TESTS,
  },
  {
    name: 'devices that stopped working still count',
    kind: 'db',
    file: REGISTRY,
    find: ".filter((row) => viewOf(row, found!, staffAllowed).status === 'active').length",
    replace: '.length',
    tests: DATABASE_TESTS,
  },
  {
    name: 'anyone may list everybody’s devices',
    kind: 'db',
    file: REGISTRY,
    find: "if (!isActiveOwner(await principalFor(pool, actor.userId, null))) return { ok: false, error: 'forbidden' };",
    replace: '',
    tests: DATABASE_TESTS,
  },
  {
    name: 'anyone may remove a device',
    kind: 'db',
    file: REGISTRY,
    find: "if (!isActiveOwner(owner)) throw new Outcome({ ok: false as const, error: 'forbidden' as const });",
    replace: "if (owner === null) throw new Error('unreachable');",
    tests: DATABASE_TESTS,
  },
  {
    name: 'a forged credential is told why the device stopped',
    kind: 'db',
    file: REGISTRY,
    find: 'if (parsed === null || !verifyCredentialTag(parsed, keys)) return { ok: false, reason: null };',
    replace: 'if (parsed === null) return { ok: false, reason: null };',
    tests: DATABASE_TESTS,
  },
  {
    name: 'a forged credential signs a device out',
    kind: 'db',
    file: REGISTRY,
    find: 'if (parsed === null || !verifyCredentialTag(parsed, keys)) return false;',
    replace: 'if (parsed === null) return false;',
    tests: DATABASE_TESTS,
  },
];

runMutants('device-sign-in', MUTANTS);
