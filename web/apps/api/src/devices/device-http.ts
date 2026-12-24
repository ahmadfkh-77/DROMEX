import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import type { OwnPassword } from '../accounts/own-password.ts';
import { PASSWORD_MAX_LENGTH } from '../auth/config.ts';
import { FORBIDDEN, INTERNAL_ERROR, UNAUTHORIZED, errorName, type AuthenticatedIdentity } from '../auth/http.ts';
import type { OwnerConfirmation } from '../auth/owner-confirmation.ts';
import type { LostRecoveryStore } from '../auth/lost-recovery.ts';
import { DEVICE_IDLE_EXPIRY_DAYS } from './device-credential.ts';
import type { DevicePlatform, DeviceRegistry, NewDevice } from './device-registry.ts';
import type { DeviceSignIn } from './device-sign-in.ts';
import { SIGN_IN_TICKET_SECONDS } from './sign-in-ticket.ts';

/**
 * Devices over HTTP (section 26.2, DEC-580, DEC-717). Eight routes, and nothing
 * else. The apps use the first six; the dashboard uses the last two.
 *
 * 1. `POST /api/device/sign-in`: a name and a password. The answer is a sealed
 *    sign-in, good for ten minutes, that still needs a code. A person who has
 *    yet to connect an authenticator is also given its key, in this one answer.
 * 2. `POST /api/device/sign-in/code`: that sign-in, one authenticator code, and
 *    what the app says about its device. The answer is the device's first
 *    credential and whose it is.
 * 3. `POST /api/device/sign-in/setup`: the same for that person, with their
 *    password again.
 * 4. `POST /api/device/credential`: exchanges a device credential for the next
 *    one. A stopped device is told why, in one fixed word, but only when it
 *    shows a credential this server made for it.
 * 5. `POST /api/device/sign-out`: ends the device with its own credential.
 * 6. `POST /api/device/password`: a person's own new password, with the present
 *    one and a code. This device stays signed in; the others stop.
 * 7. `GET /api/owner/devices` (`owner`): everybody's devices. No credential or
 *    hash is ever shown.
 * 8. `POST /api/owner/devices/:deviceId/revoke` (`owner`): removes any of them.
 *    Needs the Owner's confirmation, at most ten minutes old.
 *
 * The first six are `device-credential` routes: no cookie or session is read or
 * set, and no Origin is required, because an app is not a browser and the body
 * is not sent along by one on its own, so there is nothing to forge cross-site.
 */

const EXPIRES_IN_SECONDS = DEVICE_IDLE_EXPIRY_DAYS * 24 * 60 * 60;
const OWNER_DEVICES_PATH = '/api/owner/devices';
const BODY_LIMIT = 1024;
/** Room for a sealed sign-in, a long name, and a password. */
const SIGN_IN_BODY_LIMIT = 8192;

const INVALID_REQUEST = { error: 'invalid_request' } as const;
const CONFIRMATION_REQUIRED = { error: 'confirmation_required' } as const;
const PLATFORMS = new Set<DevicePlatform>(['android', 'windows']);
const DEVICE_ID = /^[1-9][0-9]{0,17}$/;
/** A control character, or a bidirectional embedding, override, or isolate, which could disguise the name. */
const UNSAFE_CHARACTER = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/;
const MAX_NAME_LENGTH = 60;
const MAX_SIGN_IN_NAME_LENGTH = 320;
const MAX_SIGN_IN_LENGTH = 4096;
/** Longer than any the policy accepts, so that it can answer "too long". */
const MAX_NEW_PASSWORD_LENGTH = 1000;
const SIX_DIGITS = /^[0-9]{6}$/;
const ACCOUNT_ID = /^[A-Za-z0-9_-]{1,255}$/;
const AUDITABLE_ADDRESS = /^[0-9A-Fa-f:.]{1,45}$/;

export interface DeviceRoutesDependencies {
  devices: DeviceRegistry;
  signIn: DeviceSignIn;
  ownPassword: OwnPassword;
  confirmation: Pick<OwnerConfirmation, 'isRecent'>;
  /** A pending server-started Owner recovery is shown on the Owner's own devices as a warning (DEC-583, DEC-717). */
  recovery?: Pick<LostRecoveryStore, 'open'>;
}

function addressOf(request: FastifyRequest): string | null {
  return AUDITABLE_ADDRESS.test(request.ip) ? request.ip : null;
}

function actorOf(identity: AuthenticatedIdentity) {
  return { userId: identity.user.id, name: identity.user.name };
}

/** The body's fields when it has exactly these keys, given sorted. */
function exactly(body: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const actual = Object.keys(body).sort();
  return actual.length === keys.length && actual.every((key, index) => key === keys[index]) ? (body as Record<string, unknown>) : null;
}

const textUpTo = (value: unknown, limit: number): value is string => typeof value === 'string' && value.length >= 1 && value.length <= limit;

/** Exactly `{ name, password }`. */
function readNameAndPassword(body: unknown): { name: string; password: string } | null {
  const fields = exactly(body, ['name', 'password']);
  if (fields === null || !textUpTo(fields.name, MAX_SIGN_IN_NAME_LENGTH) || !textUpTo(fields.password, PASSWORD_MAX_LENGTH)) return null;
  return { name: fields.name, password: fields.password };
}

/** Exactly `{ hasRecords, heldBy, name, platform }`, with a safe one-line name of 1 to 60 characters. */
function readDevice(value: unknown): NewDevice | null {
  const fields = exactly(value, ['hasRecords', 'heldBy', 'name', 'platform']);
  if (fields === null) return null;
  const { hasRecords, heldBy, name, platform } = fields;
  if (typeof platform !== 'string' || !PLATFORMS.has(platform as DevicePlatform)) return null;
  if (typeof name !== 'string' || name !== name.trim() || UNSAFE_CHARACTER.test(name)) return null;
  const length = [...name].length;
  if (length < 1 || length > MAX_NAME_LENGTH) return null;
  if (typeof hasRecords !== 'boolean') return null;
  if (heldBy !== null && (typeof heldBy !== 'string' || !ACCOUNT_ID.test(heldBy))) return null;
  return { name, platform: platform as DevicePlatform, heldBy, hasRecords };
}

const isCode = (value: unknown): value is string => typeof value === 'string' && SIX_DIGITS.test(value);

/** Exactly `{ code, device, signIn }`. */
function readCode(body: unknown): { signIn: string; code: string; device: NewDevice } | null {
  const fields = exactly(body, ['code', 'device', 'signIn']);
  if (fields === null || !textUpTo(fields.signIn, MAX_SIGN_IN_LENGTH) || !isCode(fields.code)) return null;
  const device = readDevice(fields.device);
  return device === null ? null : { signIn: fields.signIn, code: fields.code, device };
}

/** Exactly `{ code, device, password, signIn }`. */
function readSetup(body: unknown): { signIn: string; password: string; code: string; device: NewDevice } | null {
  const fields = exactly(body, ['code', 'device', 'password', 'signIn']);
  if (fields === null || !textUpTo(fields.password, PASSWORD_MAX_LENGTH)) return null;
  const { password, ...rest } = fields;
  const read = readCode(rest);
  return read === null ? null : { ...read, password };
}

/** Exactly `{ code, credential, newPassword, password }`. The policy judges the new password later, and says why. */
function readOwnPassword(body: unknown): { credential: string; password: string; newPassword: string; code: string } | null {
  const fields = exactly(body, ['code', 'credential', 'newPassword', 'password']);
  if (fields === null || !textUpTo(fields.credential, 200) || !isCode(fields.code)) return null;
  if (!textUpTo(fields.password, PASSWORD_MAX_LENGTH) || !textUpTo(fields.newPassword, MAX_NEW_PASSWORD_LENGTH)) return null;
  return { credential: fields.credential, password: fields.password, newPassword: fields.newPassword, code: fields.code };
}

/** Exactly `{ credential: "<text>" }`. */
function readCredential(body: unknown): string | null {
  const fields = exactly(body, ['credential']);
  return fields !== null && textUpTo(fields.credential, 200) ? fields.credential : null;
}

function isEmptyBody(body: unknown): boolean {
  return body === undefined || body === null || (typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 0);
}

export function registerDeviceRoutes(app: FastifyInstance, deps: DeviceRoutesDependencies): void {
  if (typeof deps?.devices?.present !== 'function') throw new Error('Device sign-in requires the device registry.');
  if (typeof deps.signIn?.start !== 'function') throw new Error('Device sign-in requires the sign-in service.');
  if (typeof deps.ownPassword?.change !== 'function') throw new Error('Device sign-in requires the own-password service.');
  if (typeof deps.confirmation?.isRecent !== 'function') throw new Error('Device sign-in requires the Owner confirmation.');

  const noStore = async (_request: FastifyRequest, reply: FastifyReply, payload: unknown) => {
    reply.header('cache-control', 'no-store');
    return payload;
  };

  const forApps = (bodyLimit: number) => ({ config: { access: 'device-credential' as const }, bodyLimit, onSend: noStore });

  function refuse(reply: FastifyReply, refusal: { error: string; retryAfterSeconds?: number }) {
    if (refusal.error === 'too_many_requests') {
      return reply.header('retry-after', String(refusal.retryAfterSeconds)).code(429).send({ error: refusal.error });
    }
    const conflict = refusal.error === 'device_limit' || refusal.error === 'device_taken' || refusal.error === 'busy';
    return reply.code(conflict ? 409 : 401).send({ error: refusal.error });
  }

  /** The guard filled the identity; the Owner is checked again here (DEC-428). */
  function ownerOf(request: FastifyRequest): AuthenticatedIdentity | null {
    const identity = request.dromexIdentity;
    return identity !== null && identity.principal.isOwner === true ? identity : null;
  }

  app.post('/api/device/sign-in', forApps(SIGN_IN_BODY_LIMIT), async (request, reply) => {
    const input = readNameAndPassword(request.body);
    if (input === null) return reply.code(400).send(INVALID_REQUEST);
    try {
      const result = await deps.signIn.start(input, request.ip);
      return result.ok ? reply.send({ signIn: result.signIn, expiresInSeconds: SIGN_IN_TICKET_SECONDS, setup: result.setup }) : refuse(reply, result);
    } catch (error) {
      request.log.error({ errorName: errorName(error) }, 'checking a device sign-in failed');
      return reply.code(500).send(INTERNAL_ERROR);
    }
  });

  app.post('/api/device/sign-in/code', forApps(SIGN_IN_BODY_LIMIT), async (request, reply) => {
    const input = readCode(request.body);
    if (input === null) return reply.code(400).send(INVALID_REQUEST);
    try {
      const result = await deps.signIn.finish(input, request.ip);
      return result.ok
        ? reply.code(201).send({ credential: result.credential, expiresInSeconds: EXPIRES_IN_SECONDS, account: result.account })
        : refuse(reply, result);
    } catch (error) {
      request.log.error({ errorName: errorName(error) }, 'finishing a device sign-in failed');
      return reply.code(500).send(INTERNAL_ERROR);
    }
  });

  app.post('/api/device/sign-in/setup', forApps(SIGN_IN_BODY_LIMIT), async (request, reply) => {
    const input = readSetup(request.body);
    if (input === null) return reply.code(400).send(INVALID_REQUEST);
    try {
      const result = await deps.signIn.connect(input, request.ip);
      return result.ok
        ? reply.code(201).send({ credential: result.credential, expiresInSeconds: EXPIRES_IN_SECONDS, account: result.account })
        : refuse(reply, result);
    } catch (error) {
      request.log.error({ errorName: errorName(error) }, 'finishing a first sign-in failed');
      return reply.code(500).send(INTERNAL_ERROR);
    }
  });

  app.post('/api/device/password', forApps(SIGN_IN_BODY_LIMIT), async (request, reply) => {
    const input = readOwnPassword(request.body);
    if (input === null) return reply.code(400).send(INVALID_REQUEST);
    try {
      const result = await deps.ownPassword.change(input, request.ip);
      if (result.ok) return reply.send({ changed: true });
      if (result.error === 'new_password_refused') return reply.code(400).send({ error: result.error, reason: result.reason });
      if (result.error === 'owner_not_here') return reply.code(403).send({ error: result.error });
      return refuse(reply, result);
    } catch (error) {
      request.log.error({ errorName: errorName(error) }, 'changing an own password failed');
      return reply.code(500).send(INTERNAL_ERROR);
    }
  });

  app.post('/api/device/sign-out', forApps(BODY_LIMIT), async (request, reply) => {
    const credential = readCredential(request.body);
    if (credential === null) return reply.code(401).send(UNAUTHORIZED);
    try {
      return (await deps.devices.signOut(credential, addressOf(request))) ? reply.send({ signedOut: true }) : reply.code(401).send(UNAUTHORIZED);
    } catch (error) {
      request.log.error({ errorName: errorName(error) }, 'signing a device out failed');
      return reply.code(500).send(INTERNAL_ERROR);
    }
  });

  app.get(OWNER_DEVICES_PATH, { config: { access: 'owner' }, onSend: noStore }, async (request, reply) => {
    const identity = ownerOf(request);
    if (identity === null) return reply.code(403).send(FORBIDDEN);
    try {
      const result = await deps.devices.list(actorOf(identity));
      return result.ok ? reply.send({ devices: result.devices }) : reply.code(403).send(FORBIDDEN);
    } catch (error) {
      request.log.error({ errorName: errorName(error) }, 'listing devices failed');
      return reply.code(500).send(INTERNAL_ERROR);
    }
  });

  app.post<{ Params: { deviceId: string } }>(
    `${OWNER_DEVICES_PATH}/:deviceId/revoke`,
    { config: { access: 'owner' }, bodyLimit: BODY_LIMIT, onSend: noStore },
    async (request, reply) => {
      const identity = ownerOf(request);
      if (identity === null) return reply.code(403).send(FORBIDDEN);
      if (!isEmptyBody(request.body)) return reply.code(400).send(INVALID_REQUEST);
      const { deviceId } = request.params;
      if (!DEVICE_ID.test(deviceId)) return reply.code(404).send({ error: 'not_found' });
      try {
        if (!(await deps.confirmation.isRecent(identity.user.id, identity.session.id))) {
          await deps.devices.recordRefusal(actorOf(identity), 'not_confirmed', addressOf(request), deviceId).catch((error: unknown) => {
            request.log.warn({ errorName: errorName(error) }, 'recording a device refusal failed');
          });
          return reply.code(403).send(CONFIRMATION_REQUIRED);
        }
        const result = await deps.devices.revoke(actorOf(identity), deviceId, addressOf(request));
        if (result.ok) return reply.send({ device: result.device });
        if (result.error === 'forbidden') return reply.code(403).send(FORBIDDEN);
        return reply.code(result.error === 'not_found' ? 404 : 409).send({ error: result.error });
      } catch (error) {
        request.log.error({ errorName: errorName(error) }, 'revoking a device failed');
        return reply.code(500).send(INTERNAL_ERROR);
      }
    },
  );

  app.post('/api/device/credential', forApps(BODY_LIMIT), async (request, reply) => {
    const credential = readCredential(request.body);
    if (credential === null) return reply.code(401).send(UNAUTHORIZED);
    try {
      const result = await deps.devices.present(credential, addressOf(request));
      if (!result.ok) return reply.code(401).send(result.reason === null ? UNAUTHORIZED : { ...UNAUTHORIZED, reason: result.reason });
      // A failed lookup never withholds the credential: the warning is advice only.
      const ownerRecovery = await ((result.isOwner ? deps.recovery?.open() : null) ?? Promise.resolve(null)).catch((error: unknown) => {
        request.log.warn({ errorName: errorName(error) }, 'reading the lost-recovery warning failed');
        return null;
      });
      return reply.code(200).send({ credential: result.credential, expiresInSeconds: EXPIRES_IN_SECONDS, ownerRecovery });
    } catch (error) {
      request.log.error({ errorName: errorName(error) }, 'exchanging a device credential failed');
      return reply.code(500).send(INTERNAL_ERROR);
    }
  });
}
