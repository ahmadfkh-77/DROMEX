import { personAddress } from '../accounts/person-input.ts';
import { normalizeSignInName, type PasswordAttemptLimiter, type ReturningAttemptLimiter } from '../auth/password-attempts.ts';
import { securityEvent, type SecurityAudit } from '../auth/security-audit.ts';
import type { TotpReplayGuard } from '../auth/totp-replay.ts';
import type { DeviceIdentityPort } from './device-identity.ts';
import type { DeviceAccount, DeviceRegistry, NewDevice } from './device-registry.ts';
import { openSignInTicket, sealSignInTicket } from './sign-in-ticket.ts';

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
  now?: () => number;
}

type Paused = { ok: false; error: 'too_many_requests'; retryAfterSeconds: number };
export type StartResult = { ok: true; signIn: string } | { ok: false; error: 'invalid_credentials' } | Paused;
export type FinishResult =
  | { ok: true; credential: string; account: DeviceAccount }
  | { ok: false; error: 'invalid_code' | 'sign_in_expired' | 'device_limit' | 'device_taken' }
  | Paused;

export interface DeviceSignIn {
  /** `place`: the client's network address. */
  start(input: { name: string; password: string }, place: string): Promise<StartResult>;
  finish(input: { signIn: string; code: string; device: NewDevice }, place: string): Promise<FinishResult>;
}

const AUDITABLE_ADDRESS = /^[0-9A-Fa-f:.]{1,45}$/;
/** As long as Better Auth locks the authenticator (createTwoFactorPlugin). */
const LOCKED_SECONDS = 900;

/** The Owner types an email; everybody else types the short name the Owner gave them. */
function addressOf(typed: string): string {
  const name = normalizeSignInName(typed);
  return name.includes('@') ? name : personAddress(name);
}

export function createDeviceSignIn(deps: DeviceSignInDependencies): DeviceSignIn {
  const { identity, registry, replay, ticketKeys, attempts } = deps;
  const now = deps.now ?? Date.now;
  if (ticketKeys.length === 0) throw new Error('Signing in on a device requires a server key.');

  function record(type: 'device_sign_in_failed' | 'device_sign_in_blocked', reason: string, targetUserId: string | null, place: string) {
    return deps.audit.record(
      securityEvent(type, 'failure', null, null, AUDITABLE_ADDRESS.test(place) ? place : null, { reason, targetUserId }),
    );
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
      const right = checked.kind === 'code_needed';
      const target = right ? checked.userId : await deps.targetOf(address);
      if (!right) await record('device_sign_in_failed', checked.kind === 'wrong' ? 'invalid_credentials' : 'not_permitted', target, place);
      if (forName.reachedLimit) await record('device_sign_in_blocked', 'name_attempt_limit', target, place);
      if (!right) {
        if (fromPlace.reachedLimit) await record('device_sign_in_blocked', 'place_attempt_limit', null, place);
        return { ok: false, error: 'invalid_credentials' };
      }

      await attempts.place.giveBack(place);
      return { ok: true, signIn: sealSignInTicket({ challenge: checked.challenge, userId: checked.userId, address, startedAtMs }, ticketKeys) };
    },

    async finish({ signIn, code, device }, place) {
      const ticket = openSignInTicket(signIn, ticketKeys, now());
      if (ticket === null) return { ok: false, error: 'sign_in_expired' };
      const reserved = await attempts.name.reserve(ticket.address);
      if (!reserved.allowed) return { ok: false, error: 'too_many_requests', retryAfterSeconds: reserved.retryAfterSeconds };

      const checked =
        (await replay.record(ticket.userId, code)) === 'accepted'
          ? await identity.checkCode(ticket.challenge, code, ticket.userId)
          : 'replayed';

      if (checked === 'locked') {
        await record('device_sign_in_blocked', 'authenticator_locked', ticket.userId, place);
        return { ok: false, error: 'too_many_requests', retryAfterSeconds: LOCKED_SECONDS };
      }
      if (checked !== 'right') {
        const reason = { wrong: 'invalid_code', replayed: 'code_replayed', over: 'sign_in_over', refused: 'not_permitted' }[checked];
        await record('device_sign_in_failed', reason, ticket.userId, place);
        if (reserved.reachedLimit) await record('device_sign_in_blocked', 'name_attempt_limit', ticket.userId, place);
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
    },
  };
}
