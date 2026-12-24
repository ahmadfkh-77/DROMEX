import { personAddress } from '../accounts/person-input.ts';
import type { PersonLock } from '../accounts/person-lock.ts';
import { normalizeSignInName, type PasswordAttemptLimiter, type ReturningAttemptLimiter } from '../auth/password-attempts.ts';
import { securityEvent, type SecurityAudit } from '../auth/security-audit.ts';
import type { TotpReplayGuard } from '../auth/totp-replay.ts';
import type { CodeCheck, DeviceIdentityPort } from './device-identity.ts';
import type { DeviceAccount, DeviceRegistry, NewDevice } from './device-registry.ts';
import { openSignInTicket, sealSignInTicket, type SignInTicket } from './sign-in-ticket.ts';

/**
 * Signing in on the phone and Windows apps (DEC-717, section 28.4): the name
 * and password, then one code, given for this device only.
 *
 * - A wrong name, a wrong password, and a right password of somebody who may
 *   not sign in get the same answer. Only the security log knows which it was.
 * - Every try is counted before anything is checked, per address and per name,
 *   apart from the website, so an attack on one never closes the other. A
 *   right password gives the address its try back. The name keeps it until the
 *   code is right too, so knowing the password buys no extra guesses at a code.
 * - A code is marked used before it is checked, so two devices can never be
 *   added with one code.
 * - The device is added last, by the registry, which checks the person again.
 *
 * A person the Owner created signs in the first time with the password the
 * Owner gave them, connects an authenticator, and becomes active only with a
 * right code from it. They give the password again with that code, so that the
 * ticket never has to carry anything that could sign somebody in. An
 * Owner-made password that nobody used for 72 hours is refused, and said to be
 * so only to somebody who typed it right.
 */

export interface DeviceSignInDependencies {
  identity: DeviceIdentityPort;
  registry: Pick<DeviceRegistry, 'register'>;
  replay: TotpReplayGuard;
  /** Newest first; see sign-in-ticket.ts. */
  ticketKeys: readonly Buffer[];
  attempts: { name: PasswordAttemptLimiter; place: ReturningAttemptLimiter };
  audit: Pick<SecurityAudit, 'record'>;
  /** The account an address belongs to, for the log only. */
  targetOf(address: string): Promise<string | null>;
  /** Whether the person's present password was made by the Owner and not used in time. */
  passwords: { expired(userId: string): Promise<boolean> };
  /** Keeps the Owner from changing a person while they connect an authenticator. */
  lock: PersonLock;
  now?: () => number;
}

type Paused = { ok: false; error: 'too_many_requests'; retryAfterSeconds: number };
export type StartResult =
  /** `setup`: the authenticator key to connect first, as a link and as text. `null` when only a code is needed. */
  | { ok: true; signIn: string; setup: { uri: string; key: string } | null }
  | { ok: false; error: 'invalid_credentials' | 'password_expired' | 'busy' }
  | Paused;
type Refused = { ok: false; error: 'invalid_code' | 'sign_in_expired' | 'device_limit' | 'device_taken' } | Paused;
export type FinishResult =
  | { ok: true; credential: string; account: DeviceAccount }
  | Refused
  | { ok: false; error: 'busy' };

export interface DeviceSignIn {
  /** `place`: the client's network address. */
  start(input: { name: string; password: string }, place: string): Promise<StartResult>;
  finish(input: { signIn: string; code: string; device: NewDevice }, place: string): Promise<FinishResult>;
  /** Finishes a first sign-in: connects the authenticator with a code from it, and adds the device. */
  connect(input: { signIn: string; password: string; code: string; device: NewDevice }, place: string): Promise<FinishResult>;
}

const AUDITABLE_ADDRESS = /^[0-9A-Fa-f:.]{1,45}$/;
/** As long as Better Auth locks the authenticator (createTwoFactorPlugin). */
const LOCKED_SECONDS = 900;
/** One change to a person takes well under a second. */
const WAIT_MS = 3_000;

/** The Owner types an email; everybody else types the short name the Owner gave them. */
function addressOf(typed: string): string {
  const name = normalizeSignInName(typed);
  return name.includes('@') ? name : personAddress(name);
}

export function createDeviceSignIn(deps: DeviceSignInDependencies): DeviceSignIn {
  const { identity, registry, replay, ticketKeys, attempts, lock } = deps;
  const now = deps.now ?? Date.now;
  if (ticketKeys.length === 0) throw new Error('Signing in on a device requires a server key.');

  function record(type: 'device_sign_in_failed' | 'device_sign_in_blocked', reason: string, targetUserId: string | null, place: string) {
    return deps.audit.record(
      securityEvent(type, 'failure', null, null, AUDITABLE_ADDRESS.test(place) ? place : null, { reason, targetUserId }),
    );
  }

  type Step = { ticket: SignInTicket; reachedLimit: boolean; code: string; device: NewDevice; place: string };

  /** The ticket, once this try is counted. */
  async function continued(signIn: string): Promise<{ ticket: SignInTicket; reachedLimit: boolean } | Refused> {
    const ticket = openSignInTicket(signIn, ticketKeys, now());
    if (ticket === null) return { ok: false, error: 'sign_in_expired' };
    const reserved = await attempts.name.reserve(ticket.address);
    if (!reserved.allowed) return { ok: false, error: 'too_many_requests', retryAfterSeconds: reserved.retryAfterSeconds };
    return { ticket, reachedLimit: reserved.reachedLimit };
  }

  /** Marks the code used, checks it with `check`, and only then adds the device. */
  async function complete({ ticket, reachedLimit, code, device, place }: Step, check: () => Promise<CodeCheck>): Promise<FinishResult> {
    const checked = (await replay.record(ticket.userId, code)) === 'accepted' ? await check() : 'replayed';

    if (checked === 'locked') {
      await record('device_sign_in_blocked', 'authenticator_locked', ticket.userId, place);
      return { ok: false, error: 'too_many_requests', retryAfterSeconds: LOCKED_SECONDS };
    }
    if (checked !== 'right') {
      const reason = { wrong: 'invalid_code', replayed: 'code_replayed', over: 'sign_in_over', refused: 'not_permitted' }[checked];
      await record('device_sign_in_failed', reason, ticket.userId, place);
      if (reachedLimit) await record('device_sign_in_blocked', 'name_attempt_limit', ticket.userId, place);
      return { ok: false, error: checked === 'wrong' || checked === 'replayed' ? 'invalid_code' : 'sign_in_expired' };
    }

    const registered = await registry.register({ userId: ticket.userId, signedInAt: new Date(ticket.startedAtMs) }, device, place);
    if (!registered.ok) {
      if (registered.error !== 'not_permitted') return { ok: false, error: registered.error };
      await record('device_sign_in_failed', 'not_permitted', ticket.userId, place);
      return { ok: false, error: 'sign_in_expired' };
    }
    await attempts.name.clear(ticket.address);
    return { ok: true, credential: registered.credential, account: registered.account };
  }

  return {
    async start({ name, password }, place) {
      const address = addressOf(name);
      const fromPlace = await attempts.place.reserve(place);
      if (!fromPlace.allowed) return { ok: false, error: 'too_many_requests', retryAfterSeconds: fromPlace.retryAfterSeconds };
      const forName = await attempts.name.reserve(address);
      if (!forName.allowed) return { ok: false, error: 'too_many_requests', retryAfterSeconds: forName.retryAfterSeconds };

      const startedAtMs = now();
      const checked = await identity.checkPassword(address, password);
      const right = checked.kind === 'code_needed' || checked.kind === 'setup_needed';
      const target = right ? checked.userId : await deps.targetOf(address);
      if (!right) await record('device_sign_in_failed', checked.kind === 'wrong' ? 'invalid_credentials' : 'not_permitted', target, place);
      if (forName.reachedLimit) await record('device_sign_in_blocked', 'name_attempt_limit', target, place);
      if (!right) {
        if (fromPlace.reachedLimit) await record('device_sign_in_blocked', 'place_attempt_limit', null, place);
        return { ok: false, error: 'invalid_credentials' };
      }

      await attempts.place.giveBack(place);
      if (await deps.passwords.expired(checked.userId)) {
        await record('device_sign_in_failed', 'password_expired', checked.userId, place);
        return { ok: false, error: 'password_expired' };
      }
      const ticket = { userId: checked.userId, address, startedAtMs };
      if (checked.kind === 'code_needed') {
        return { ok: true, signIn: sealSignInTicket({ ...ticket, challenge: checked.challenge }, ticketKeys), setup: null };
      }

      const begun = await lock(() => identity.beginAuthenticator(address, password, checked.userId), WAIT_MS);
      if (!begun.held) return { ok: false, error: 'busy' };
      if (begun.value === 'refused') {
        await record('device_sign_in_failed', 'not_permitted', checked.userId, place);
        return { ok: false, error: 'invalid_credentials' };
      }
      const { uri } = begun.value;
      const key = new URL(uri).searchParams.get('secret');
      if (key === null) throw new Error('Better Auth made an authenticator link without a key.');
      return { ok: true, signIn: sealSignInTicket({ ...ticket, challenge: null }, ticketKeys), setup: { uri, key } };
    },

    async finish({ signIn, code, device }, place) {
      const step = await continued(signIn);
      if ('ok' in step) return step;
      const { challenge, userId } = step.ticket;
      if (challenge === null) return { ok: false, error: 'sign_in_expired' };
      return complete({ ...step, code, device, place }, () => identity.checkCode(challenge, code, userId));
    },

    async connect({ signIn, password, code, device }, place) {
      const step = await continued(signIn);
      if ('ok' in step) return step;
      const { challenge, address, userId } = step.ticket;
      if (challenge !== null) return { ok: false, error: 'sign_in_expired' };
      const connected = await lock(
        () => complete({ ...step, code, device, place }, () => identity.connectAuthenticator(address, password, code, userId)),
        WAIT_MS,
      );
      return connected.held ? connected.value : { ok: false, error: 'busy' };
    },
  };
}
