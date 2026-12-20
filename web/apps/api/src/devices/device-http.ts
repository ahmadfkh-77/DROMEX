import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import {
  FORBIDDEN,
  INTERNAL_ERROR,
  UNAUTHORIZED,
  errorName,
  expiredCookie,
  type AuthRoutesDependencies,
  type AuthenticatedIdentity,
} from '../auth/http.ts';
import { DEVICE_IDLE_EXPIRY_DAYS } from './device-credential.ts';
import type { DevicePlatform, DeviceRegistry } from './device-registry.ts';

/**
 * Device sign-in over HTTP (section 26.2, DEC-580, DEC-593 (3), DEC-601).
 * Four routes, and nothing else:
 *
 * 1. `POST /api/owner/devices` (`owner`): from an Owner sign-in at most ten
 *    minutes old (password and authenticator code), registers one device,
 *    then deletes that sign-in session by its identifier through Better
 *    Auth's session store, confirms it is gone, and expires its cookie. The
 *    app keeps only the device credential. Better Auth's sign-out route is not
 *    used: in 1.7.4 it reports success even when its deletion failed. If the
 *    session is not confirmed gone, the device is withdrawn and no credential
 *    is returned.
 * 2. `GET /api/owner/devices` (`owner`): the Owner's devices. No credential
 *    or hash is ever shown.
 * 3. `POST /api/owner/devices/:deviceId/revoke` (`owner`): removing a device
 *    is an account action, so it needs a sign-in at most ten minutes old.
 * 4. `POST /api/device/credential` (`device-credential`): exchanges a device
 *    credential, sent in the body, for the next one. No cookie or session is
 *    read, no Origin is required (a device is not a browser and the body is
 *    not an ambient credential, so there is nothing to forge cross-site), and
 *    every refusal is one generic 401.
 *
 * DROMEX has no password-and-code re-check yet (DEC-497 is not implemented),
 * so "fresh" here means the session itself began with a full password and
 * authenticator sign-in no more than ten minutes ago.
 *
 * Origin: the Owner routes are cookie-authenticated, so the authentication
 * guard requires an exact trusted Origin on every POST, as for every Owner
 * route. A device app calling the registration route must send a configured
 * trusted origin; for a client that is not a browser that header is a
 * convention, not a security control.
 */

export const FRESH_SIGN_IN_SECONDS = 10 * 60;
const EXPIRES_IN_SECONDS = DEVICE_IDLE_EXPIRY_DAYS * 24 * 60 * 60;
const OWNER_DEVICES_PATH = '/api/owner/devices';
const DEVICE_CREDENTIAL_PATH = '/api/device/credential';
const BODY_LIMIT = 1024;

const INVALID_REQUEST = { error: 'invalid_request' } as const;
const REAUTHENTICATION_REQUIRED = { error: 'reauthentication_required' } as const;
const PLATFORMS = new Set<DevicePlatform>(['android', 'windows']);
const DEVICE_ID = /^[1-9][0-9]{0,17}$/;
/** A control character, or a bidirectional embedding, override, or isolate, which could disguise the name. */
const UNSAFE_CHARACTER = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/;
const MAX_NAME_LENGTH = 60;
const AUDITABLE_ADDRESS = /^[0-9A-Fa-f:.]{1,45}$/;

export interface DeviceRoutesDependencies {
  auth: AuthRoutesDependencies;
  devices: DeviceRegistry;
  /**
   * Better Auth's session store, through the Owner's session-control port
   * (DEC-431). `revokeSession` deletes one session of the user and answers
   * whether it found one.
   */
  sessions: { revokeSession(userId: string, sessionId: string): Promise<boolean> };
  /** The clock sign-in sessions are stamped with. */
  now?: () => number;
}

function addressOf(request: FastifyRequest): string | null {
  return AUDITABLE_ADDRESS.test(request.ip) ? request.ip : null;
}

function actorOf(identity: AuthenticatedIdentity) {
  return { userId: identity.user.id, name: identity.user.name };
}

/** Exactly `{ name, platform }`, with a safe one-line name of 1 to 60 characters. */
export function readRegistration(body: unknown): { name: string; platform: DevicePlatform } | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const keys = Object.keys(body).sort();
  if (keys.length !== 2 || keys[0] !== 'name' || keys[1] !== 'platform') return null;
  const { name, platform } = body as { name: unknown; platform: unknown };
  if (typeof platform !== 'string' || !PLATFORMS.has(platform as DevicePlatform)) return null;
  if (typeof name !== 'string' || name !== name.trim() || UNSAFE_CHARACTER.test(name)) return null;
  const length = [...name].length;
  if (length < 1 || length > MAX_NAME_LENGTH) return null;
  return { name, platform: platform as DevicePlatform };
}

/** Exactly `{ credential: "<text>" }`. */
function readCredential(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'credential') return null;
  const { credential } = body as { credential: unknown };
  return typeof credential === 'string' && credential.length <= 200 ? credential : null;
}

function isEmptyBody(body: unknown): boolean {
  return body === undefined || body === null || (typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 0);
}

export function registerDeviceRoutes(app: FastifyInstance, deps: DeviceRoutesDependencies): void {
  if (typeof deps?.devices?.present !== 'function') throw new Error('Device sign-in requires the device registry.');
  if (typeof deps.auth?.backend?.getSession !== 'function') throw new Error('Device sign-in requires the authentication backend.');
  if (typeof deps.sessions?.revokeSession !== 'function') throw new Error('Device sign-in requires the session store.');
  const now = deps.now ?? Date.now;

  const noStore = async (_request: FastifyRequest, reply: FastifyReply, payload: unknown) => {
    reply.header('cache-control', 'no-store');
    return payload;
  };

  /** A sign-in at most ten minutes old, on the clock Better Auth stamps sessions with. */
  function isFresh(identity: AuthenticatedIdentity): boolean {
    const age = now() - identity.session.createdAt.getTime();
    return Number.isFinite(age) && age >= 0 && age <= FRESH_SIGN_IN_SECONDS * 1000;
  }

  /** The guard filled the identity; the Owner is checked again here (DEC-428). */
  function ownerOf(request: FastifyRequest): AuthenticatedIdentity | null {
    const identity = request.dromexIdentity;
    return identity !== null && identity.principal.isOwner === true ? identity : null;
  }

  async function refuseStale(
    request: FastifyRequest,
    reply: FastifyReply,
    identity: AuthenticatedIdentity,
    type: 'device_registration_refused' | 'device_revocation_refused',
    deviceId: string | null,
  ) {
    await deps.devices.recordRefusal(actorOf(identity), type, 'session_not_fresh', addressOf(request), deviceId).catch((error: unknown) => {
      request.log.warn({ errorName: errorName(error) }, 'recording a device refusal failed');
    });
    return reply.code(403).send(REAUTHENTICATION_REQUIRED);
  }

  app.post(
    OWNER_DEVICES_PATH,
    { config: { access: 'owner' }, bodyLimit: BODY_LIMIT, onSend: noStore },
    async (request, reply) => {
      const identity = ownerOf(request);
      if (identity === null) return reply.code(403).send(FORBIDDEN);
      const input = readRegistration(request.body);
      if (input === null) return reply.code(400).send(INVALID_REQUEST);
      if (!isFresh(identity)) return refuseStale(request, reply, identity, 'device_registration_refused', null);

      let registered;
      try {
        registered = await deps.devices.register(actorOf(identity), input, addressOf(request));
      } catch (error) {
        request.log.error({ errorName: errorName(error) }, 'registering a device failed');
        return reply.code(500).send(INTERNAL_ERROR);
      }
      if (!registered.ok) {
        return registered.error === 'forbidden' ? reply.code(403).send(FORBIDDEN) : reply.code(409).send({ error: registered.error });
      }

      // The sign-in session that registered the device ends now. Without that,
      // the device would hold a full Owner session as well as its credential.
      // The first deletion must find it (the store's listing is limited, so
      // "not found" is not "gone"), and a second one must find nothing.
      try {
        const ended = await deps.sessions.revokeSession(identity.user.id, identity.session.id);
        if (!ended || (await deps.sessions.revokeSession(identity.user.id, identity.session.id))) {
          throw new Error('The registering session was not confirmed gone.');
        }
      } catch (error) {
        request.log.error({ errorName: errorName(error) }, 'ending the registering session failed');
        await deps.devices.abandonRegistration(actorOf(identity), registered.deviceId, addressOf(request)).catch((abandonError: unknown) => {
          request.log.error({ errorName: errorName(abandonError) }, 'withdrawing an incomplete device registration failed');
        });
        return reply.code(500).send(INTERNAL_ERROR);
      }

      reply.header('set-cookie', [
        expiredCookie(deps.auth.cookies.sessionToken),
        expiredCookie(deps.auth.cookies.twoFactor),
        expiredCookie(deps.auth.cookies.trustDevice),
      ]);
      return reply.code(201).send({ deviceId: registered.deviceId, credential: registered.credential, expiresInSeconds: EXPIRES_IN_SECONDS });
    },
  );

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
      if (!isFresh(identity)) return refuseStale(request, reply, identity, 'device_revocation_refused', deviceId);
      try {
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

  app.post(
    DEVICE_CREDENTIAL_PATH,
    { config: { access: 'device-credential' }, bodyLimit: BODY_LIMIT, onSend: noStore },
    async (request, reply) => {
      const credential = readCredential(request.body);
      if (credential === null) return reply.code(401).send(UNAUTHORIZED);
      try {
        const result = await deps.devices.present(credential, addressOf(request));
        if (!result.ok) return reply.code(401).send(UNAUTHORIZED);
        return reply.code(200).send({ credential: result.credential, expiresInSeconds: EXPIRES_IN_SECONDS });
      } catch (error) {
        request.log.error({ errorName: errorName(error) }, 'exchanging a device credential failed');
        return reply.code(500).send(INTERNAL_ERROR);
      }
    },
  );
}
