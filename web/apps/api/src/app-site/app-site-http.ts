import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import { FORBIDDEN, INTERNAL_ERROR, errorCode, errorName } from '../auth/http.ts';
import { AppAnswer, NoSuchCall, type AppCall, type AppSite } from './app-site.ts';
import { TooBusy } from './desk.ts';
import { NotSaved } from './saving.ts';
import { isSettingChange } from './settings.ts';

/**
 * What the website for the daily work may ask (DEC-730). Every route is for the
 * Owner alone until permissions are checked per call (DEC-707, DEC-709), and a
 * change is only taken from the website's own address: see the guard in
 * `auth/http.ts`.
 *
 * Nothing a person typed and nothing from a record is ever logged.
 */

export const APP_SITE_PREFIX = '/api/app/';

/** A signature is a drawing, and a report can be long. */
const CALL_LIMIT = 4_000_000;
/** As text a picture is a third larger. */
const LOGO_LIMIT = 3_000_000;
const MOST_SETTINGS = 50;
const ZONE = /^[A-Za-z][A-Za-z0-9_+\-/]{1,63}$/;
const CALL_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const LOGO = /^([0-9a-f]{64})\.([a-z0-9]{1,8})$/;
export const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const INVALID_REQUEST = { error: 'invalid_request' } as const;
const NOT_FOUND = { error: 'not_found' } as const;
const BUSY = { error: 'busy' } as const;
const PICTURES: Readonly<Record<string, string>> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

export const isZone = (value: unknown): value is string => {
  if (typeof value !== 'string' || !ZONE.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

/** An object with exactly these keys, or null. */
export function read(body: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const own = Object.keys(body);
  return own.length === keys.length && keys.every((key) => own.includes(key)) ? (body as Record<string, unknown>) : null;
}

/** Left out on purpose. JSON has no word for it, and would make it null. */
const LEFT_OUT = 'dromexLeftOut';
const isLeftOut = (value: unknown) => typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length === 1 && (value as Record<string, unknown>)[LEFT_OUT] === true;

function readCall(body: unknown): AppCall | null {
  const given = read(body, ['id', 'recordClass', 'method', 'args', 'timeZone']);
  if (given === null) return null;
  const { id, recordClass, method, args, timeZone } = given;
  if (typeof id !== 'string' || !CALL_ID.test(id) || typeof recordClass !== 'string' || typeof method !== 'string' || !Array.isArray(args) || args.length > 10 || !isZone(timeZone)) return null;
  return { id, recordClass, method, args: args.map((arg) => (isLeftOut(arg) ? undefined : (arg as unknown))), timeZone };
}

export function registerAppSiteRoutes(app: FastifyInstance, site: AppSite): void {
  /** What went wrong, in a form a browser may have. */
  async function answering(request: FastifyRequest, reply: FastifyReply, what: string, action: (person: { userId: string }) => Promise<unknown>): Promise<FastifyReply> {
    reply.header('cache-control', 'no-store');
    const identity = request.dromexIdentity;
    // The guard has checked this already. Never rely on one check alone (DEC-428).
    if (identity === null || identity.principal.isOwner !== true) return reply.code(403).send(FORBIDDEN);
    try {
      return reply.send(await action({ userId: identity.user.id }));
    } catch (cause) {
      if (cause instanceof AppAnswer || cause instanceof NotSaved) return reply.code(422).send({ error: 'refused', message: cause.message });
      if (cause instanceof NoSuchCall) return reply.code(404).send(NOT_FOUND);
      if (cause instanceof TooBusy) return reply.code(503).header('retry-after', '5').send(BUSY);
      request.log.error({ errorName: errorName(cause), errorCode: errorCode(cause), what }, 'the website could not do this');
      return reply.code(500).send(INTERNAL_ERROR);
    }
  }

  app.post(`${APP_SITE_PREFIX}call`, { config: { access: 'owner' }, bodyLimit: CALL_LIMIT }, (request, reply) => {
    const call = readCall(request.body);
    if (call === null) return reply.code(400).send(INVALID_REQUEST);
    return answering(request, reply, `${call.recordClass}.${call.method}`.slice(0, 100), async (person) => ({ result: await site.call(person, call) }));
  });

  app.get(`${APP_SITE_PREFIX}settings`, { config: { access: 'owner' } }, (request, reply) =>
    answering(request, reply, 'settings', async (person) => ({ settings: await site.settings(person) })),
  );

  app.post(`${APP_SITE_PREFIX}settings`, { config: { access: 'owner' }, bodyLimit: CALL_LIMIT }, (request, reply) => {
    const changes = read(request.body, ['changes'])?.['changes'];
    if (!Array.isArray(changes) || changes.length > MOST_SETTINGS || !changes.every(isSettingChange)) return reply.code(400).send(INVALID_REQUEST);
    return answering(request, reply, 'settings', async (person) => {
      await site.saveSettings(person, changes);
      return { saved: true };
    });
  });

  app.post(`${APP_SITE_PREFIX}logos`, { config: { access: 'owner' }, bodyLimit: LOGO_LIMIT }, (request, reply) => {
    const picture = read(request.body, ['picture'])?.['picture'];
    if (typeof picture !== 'string' || !BASE64.test(picture)) return reply.code(400).send(INVALID_REQUEST);
    return answering(request, reply, 'logo', async () => ({ address: await site.addLogo(new Uint8Array(Buffer.from(picture, 'base64'))) }));
  });

  app.get<{ Params: { name: string } }>(`${APP_SITE_PREFIX}logos/:name`, { config: { access: 'owner' } }, async (request, reply) => {
    const [, fingerprint, extension] = LOGO.exec(request.params.name) ?? [];
    const type = PICTURES[extension ?? ''];
    if (fingerprint === undefined || type === undefined) return reply.code(404).send(NOT_FOUND);
    return answering(request, reply, 'logo', async () => {
      const bytes = await site.logo(fingerprint, extension!);
      if (bytes === null) throw new NoSuchCall();
      // The name says exactly what is in it, so it can be kept.
      reply.header('cache-control', 'private, max-age=31536000, immutable').header('x-content-type-options', 'nosniff').type(type);
      return Buffer.from(bytes);
    });
  });
}
