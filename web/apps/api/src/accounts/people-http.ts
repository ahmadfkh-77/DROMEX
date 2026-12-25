import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import { FORBIDDEN, INTERNAL_ERROR, UNAUTHORIZED, errorName } from '../auth/http.ts';
import type { OwnerConfirmation } from '../auth/owner-confirmation.ts';
import { PERMISSION_AREAS } from '../permissions/catalogue.ts';
import type { ConfirmChange, PeopleService, PersonRefusalCode, PersonResult } from './people.ts';

/**
 * The Owner's people routes (DEC-716, section 27), with the list of ticks the
 * page draws from (DEC-707). Each is classified `owner`,
 * so the authentication guard admits only a fully authenticated, MFA-complete
 * Owner session and, for POST, a trusted Origin; the service checks the Owner
 * again (DEC-428).
 *
 * Every POST needs the password-and-code confirmation of DEC-710, made in the
 * same session at most ten minutes earlier, and uses it up: one confirmation,
 * one change.
 *
 * Responses are never cached. A password the server made is in the one
 * response to the request that made it, and nowhere else.
 */

export const OWNER_PEOPLE_PATH = '/api/owner/people';
export const OWNER_PERMISSIONS_PATH = '/api/owner/permissions';

const BODY_LIMIT = 4096;
/** Every tick at once, and a reason. */
const PERMISSIONS_BODY_LIMIT = 16_384;
const INVALID_REQUEST = { error: 'invalid_request' } as const;
const AUDITABLE_ADDRESS = /^[0-9A-Fa-f:.]{1,45}$/;

const STATUS: Record<PersonRefusalCode, number> = {
  forbidden: 403,
  confirmation_required: 403,
  busy: 409,
  not_found: 404,
  owner_protected: 409,
  name_taken: 409,
  invalid_reason: 400,
  person_deactivated: 409,
  person_not_deactivated: 409,
  no_authenticator: 409,
  changed_elsewhere: 409,
  no_change: 409,
};

/** An object with every required key and no key beyond the optional ones, or `null`. */
function read(body: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> | null {
  const value = body === undefined || body === null ? {} : body;
  if (typeof value !== 'object' || Array.isArray(value)) return null;
  const keys = Object.keys(value);
  if (required.some((key) => !keys.includes(key))) return null;
  if (keys.some((key) => !required.includes(key) && !optional.includes(key))) return null;
  return value as Record<string, unknown>;
}

/** `null` asks the server to make one; `undefined` means the value given is not text. */
function passwordOf(body: Record<string, unknown>): string | null | undefined {
  if (!('password' in body)) return null;
  return typeof body['password'] === 'string' ? body['password'] : undefined;
}

export interface PeopleRoutesDependencies {
  people: PeopleService;
  confirmation: Pick<OwnerConfirmation, 'consume'>;
  /** Whether people the Owner created may sign in on the apps yet. The page says so when they may not. */
  staffSignIn: boolean;
}

type Params = { userId: string };
interface Caller {
  actor: { userId: string; name: string };
  address: string | null;
  confirm: ConfirmChange;
}

export function registerPeopleRoutes(app: FastifyInstance, { people, confirmation, staffSignIn }: PeopleRoutesDependencies): void {
  if (typeof people?.create !== 'function') throw new Error('The people routes require the people service.');
  if (typeof confirmation?.consume !== 'function') throw new Error('The people routes require the Owner confirmation.');

  function route(
    method: 'GET' | 'POST',
    url: string,
    handler: (request: FastifyRequest<{ Params: Params }>, reply: FastifyReply, caller: Caller) => Promise<unknown>,
    bodyLimit = BODY_LIMIT,
  ): void {
    app.route<{ Params: Params }>({
      method,
      url,
      config: { access: 'owner' },
      ...(method === 'POST' ? { bodyLimit } : {}),
      onSend: async (_request, reply, payload) => {
        reply.header('cache-control', 'no-store');
        return payload;
      },
      handler: async (request, reply) => {
        const identity = request.dromexIdentity;
        if (identity === null) return reply.code(401).send(UNAUTHORIZED);
        try {
          return await handler(request, reply, {
            actor: { userId: identity.user.id, name: identity.user.name },
            address: AUDITABLE_ADDRESS.test(request.ip) ? request.ip : null,
            confirm: () => confirmation.consume(identity.user.id, identity.session.id),
          });
        } catch (error) {
          request.log.error({ errorName: errorName(error) }, 'a people operation failed');
          return reply.code(500).send(INTERNAL_ERROR);
        }
      },
    });
  }

  function send(reply: FastifyReply, result: PersonResult, success = 200): FastifyReply {
    if (result.ok) return reply.code(success).send({ person: result.person, password: result.password });
    if (result.error === 'invalid_input') return reply.code(400).send({ error: result.error, fields: result.fields });
    if (result.error === 'invalid_permissions') return reply.code(400).send({ error: result.error, problem: result.problem });
    if (result.error === 'authenticator_reset_recently') return reply.code(409).send({ error: result.error, retryAt: result.retryAt });
    if (result.error === 'forbidden') return reply.code(403).send(FORBIDDEN);
    return reply.code(STATUS[result.error]).send({ error: result.error });
  }

  route('GET', OWNER_PERMISSIONS_PATH, async (_request, reply) => reply.send({ areas: PERMISSION_AREAS }));

  route(
    'POST',
    `${OWNER_PEOPLE_PATH}/:userId/permissions`,
    async (request, reply, { actor, address, confirm }) => {
      const body = read(request.body, ['version', 'permissions', 'allProjects', 'reason']);
      if (body === null || !Number.isSafeInteger(body['version']) || typeof body['allProjects'] !== 'boolean') {
        return reply.code(400).send(INVALID_REQUEST);
      }
      const input = { version: body['version'], permissions: body['permissions'], allProjects: body['allProjects'], reason: body['reason'] };
      return send(reply, await people.setPermissions(actor, request.params.userId, input, address, confirm));
    },
    PERMISSIONS_BODY_LIMIT,
  );

  route('GET', OWNER_PEOPLE_PATH, async (_request, reply, { actor }) => {
    const result = await people.list(actor);
    return result.ok ? reply.send({ people: result.people, staffSignIn }) : reply.code(403).send(FORBIDDEN);
  });

  route('GET', `${OWNER_PEOPLE_PATH}/:userId`, async (request, reply, { actor }) => {
    const result = await people.detail(actor, request.params.userId);
    if (result.ok) return reply.send({ person: result.person, staffSignIn });
    return result.error === 'forbidden' ? reply.code(403).send(FORBIDDEN) : reply.code(404).send({ error: result.error });
  });

  route('POST', OWNER_PEOPLE_PATH, async (request, reply, { actor, address, confirm }) => {
    const body = read(request.body, ['name', 'signInName'], ['password']);
    const password = body === null ? undefined : passwordOf(body);
    if (body === null || password === undefined) return reply.code(400).send(INVALID_REQUEST);
    return send(reply, await people.create(actor, { name: body['name'], signInName: body['signInName'], password }, address, confirm), 201);
  });

  route('POST', `${OWNER_PEOPLE_PATH}/:userId/password`, async (request, reply, { actor, address, confirm }) => {
    const body = read(request.body, [], ['password']);
    const password = body === null ? undefined : passwordOf(body);
    if (password === undefined) return reply.code(400).send(INVALID_REQUEST);
    return send(reply, await people.setPassword(actor, request.params.userId, password, address, confirm));
  });

  route('POST', `${OWNER_PEOPLE_PATH}/:userId/sign-out`, async (request, reply, { actor, address, confirm }) => {
    if (read(request.body, []) === null) return reply.code(400).send(INVALID_REQUEST);
    return send(reply, await people.signOutEverywhere(actor, request.params.userId, address, confirm));
  });

  route('POST', `${OWNER_PEOPLE_PATH}/:userId/authenticator`, async (request, reply, { actor, address, confirm }) => {
    const body = read(request.body, ['reason'], ['password']);
    const password = body === null ? undefined : passwordOf(body);
    if (body === null || password === undefined) return reply.code(400).send(INVALID_REQUEST);
    return send(reply, await people.resetAuthenticator(actor, request.params.userId, { reason: body['reason'], password }, address, confirm));
  });

  route('POST', `${OWNER_PEOPLE_PATH}/:userId/deactivate`, async (request, reply, { actor, address, confirm }) => {
    const body = read(request.body, ['reason']);
    if (body === null) return reply.code(400).send(INVALID_REQUEST);
    return send(reply, await people.deactivate(actor, request.params.userId, body['reason'], address, confirm));
  });

  route('POST', `${OWNER_PEOPLE_PATH}/:userId/reactivate`, async (request, reply, { actor, address, confirm }) => {
    const body = read(request.body, ['reason'], ['password']);
    const password = body === null ? undefined : passwordOf(body);
    if (body === null || password === undefined) return reply.code(400).send(INVALID_REQUEST);
    return send(reply, await people.reactivate(actor, request.params.userId, { reason: body['reason'], password }, address, confirm));
  });
}
