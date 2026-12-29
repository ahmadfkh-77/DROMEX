import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import type { KeyPart } from '../app-site/changeset.ts';
import { BASE64, read } from '../app-site/app-site-http.ts';
import { TooBusy } from '../app-site/desk.ts';
import { NotSaved } from '../app-site/saving.ts';
import { FORBIDDEN, INTERNAL_ERROR, UNAUTHORIZED, errorCode, errorName } from '../auth/http.ts';
import { BUSINESS_TABLES } from '../central/tables.ts';
import type { DeviceRegistry } from '../devices/device-registry.ts';
import { BadPacket } from './apply-packet.ts';
import { readPacket } from './packet.ts';
import { MOST_PHOTO_NOTES, NoRecords, NoSuchQuestion, NotJoined, PacketChanged, UpdateNeeded, WITH_PHOTOS, type Device, type PhotoCount, type Place, type Sharing } from './sharing.ts';

/**
 * Sharing over HTTP (DEC-734): seven addresses for the phone and Windows apps.
 *
 * Every one asks for the credential of a device that is signed in, in the
 * header `Authorization: Device <credential>`, and checks it before anything of
 * the body is read. No cookie is looked at. Until permissions are checked per
 * record only the Owner's own devices share (DEC-707).
 *
 * Nothing from a record, and never the credential, is logged.
 */

export const SHARING_PREFIX = '/api/device/sharing/';

/** A signature is a drawing, and a report can be long. */
const PACKET_LIMIT = 4_000_000;
/** As text a picture is a third larger. */
const LOGO_LIMIT = 3_000_000;
const PHOTOS_LIMIT = 2_000_000;
const QUESTION_LIMIT = 4096;

const INVALID_REQUEST = { error: 'invalid_request' } as const;
const CREDENTIAL = /^Device ([A-Za-z0-9._-]{1,200})$/;
const FINGERPRINT = /^[0-9a-f]{64}$/;
const isMarker = (value: unknown): value is string => typeof value === 'string' && value.length <= 60;
const isKeyPart = (value: unknown): value is KeyPart => (typeof value === 'string' && value.length <= 500) || (typeof value === 'number' && Number.isFinite(value));

function readPlace(value: unknown): Place | null {
  const { marker, table, after } = read(value, ['marker', 'table', 'after']) ?? {};
  if (!isMarker(marker) || typeof table !== 'string' || !Object.hasOwn(BUSINESS_TABLES, table)) return null;
  return Array.isArray(after) && after.length < 10 && after.every(isKeyPart) ? { marker, table, after } : null;
}

const isPhotoCount = (value: unknown): value is PhotoCount =>
  Array.isArray(value) && value.length === 3 && WITH_PHOTOS.has(value[0]) && typeof value[1] === 'string' && value[1].length > 0 && value[1].length <= 500 && Number.isInteger(value[2]) && value[2] > 0 && value[2] < 100_000;

export interface SharingRoutesDependencies {
  sharing: Sharing;
  devices: Pick<DeviceRegistry, 'holder'>;
}

export function registerSharingRoutes(app: FastifyInstance, { sharing, devices }: SharingRoutesDependencies): void {
  const askedBy = new WeakMap<FastifyRequest, Device>();

  /** Before the body: a stranger cannot make the server read four megabytes. */
  async function whoAsks(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | undefined> {
    reply.header('cache-control', 'no-store');
    const credential = CREDENTIAL.exec(request.headers.authorization ?? '')?.[1];
    if (credential === undefined) return reply.code(401).send(UNAUTHORIZED);
    try {
      const holder = await devices.holder(credential);
      if (holder === null) return reply.code(401).send(UNAUTHORIZED);
      if (holder.account.isOwner !== true) return reply.code(403).send(FORBIDDEN);
      askedBy.set(request, { userId: holder.account.id, deviceId: holder.deviceId });
      return undefined;
    } catch (cause) {
      request.log.error({ errorName: errorName(cause), errorCode: errorCode(cause) }, 'checking a device failed');
      return reply.code(500).send(INTERNAL_ERROR);
    }
  }

  function route<Asked>(name: string, bodyLimit: number, readBody: (body: unknown) => Asked | null, answer: (device: Device, asked: Asked) => Promise<unknown>): void {
    app.post(`${SHARING_PREFIX}${name}`, { config: { access: 'device-credential' }, bodyLimit, onRequest: whoAsks }, async (request, reply) => {
      const device = askedBy.get(request);
      if (device === undefined) return reply.code(401).send(UNAUTHORIZED);
      const asked = readBody(request.body);
      if (asked === null) return reply.code(400).send(INVALID_REQUEST);
      try {
        return await reply.send(await answer(device, asked));
      } catch (cause) {
        if (cause instanceof NotSaved) return reply.code(422).send({ error: 'refused', message: cause.message });
        if (cause instanceof BadPacket || cause instanceof NoSuchQuestion) return reply.code(400).send(INVALID_REQUEST);
        if (cause instanceof NotJoined) return reply.code(409).send({ error: 'not_joined' });
        if (cause instanceof NoRecords) return reply.code(409).send({ error: 'no_records' });
        if (cause instanceof PacketChanged) return reply.code(409).send({ error: 'packet_changed' });
        if (cause instanceof UpdateNeeded) return reply.code(409).send({ error: 'update_needed', databaseVersion: cause.databaseVersion });
        if (cause instanceof TooBusy) return reply.code(503).header('retry-after', '5').send({ error: 'busy' });
        request.log.error({ errorName: errorName(cause), errorCode: errorCode(cause), what: name }, 'sharing failed');
        return reply.code(500).send(INTERNAL_ERROR);
      }
    });
  }

  route('join', QUESTION_LIMIT, (body) => read(body, []), (device) => sharing.join(device));
  route(
    'records',
    QUESTION_LIMIT,
    (body) => {
      const given = read(body, ['from']);
      if (given === null) return null;
      if (given['from'] === null) return { from: null };
      const from = readPlace(given['from']);
      return from === null ? null : { from };
    },
    (device, { from }) => sharing.records(device, from),
  );
  route(
    'changes',
    QUESTION_LIMIT,
    (body) => {
      const after = read(body, ['after'])?.['after'];
      return isMarker(after) ? { after } : null;
    },
    (device, { after }) => sharing.changes(device, after),
  );
  route('packets', PACKET_LIMIT, readPacket, (device, packet) => sharing.packet(device, packet));
  route(
    'logos',
    LOGO_LIMIT,
    (body) => {
      const picture = read(body, ['picture'])?.['picture'];
      return typeof picture === 'string' && BASE64.test(picture) ? { picture } : null;
    },
    (device, { picture }) => sharing.addLogo(device, new Uint8Array(Buffer.from(picture, 'base64'))),
  );
  route(
    'logo',
    QUESTION_LIMIT,
    (body) => {
      const fingerprint = read(body, ['fingerprint'])?.['fingerprint'];
      return typeof fingerprint === 'string' && FINGERPRINT.test(fingerprint) ? { fingerprint } : null;
    },
    async (device, { fingerprint }) => {
      const found = await sharing.logo(device, fingerprint);
      return { logo: found === null ? null : { extension: found.extension, picture: Buffer.from(found.bytes).toString('base64') } };
    },
  );
  route(
    'photos',
    PHOTOS_LIMIT,
    (body) => {
      const photos = read(body, ['photos'])?.['photos'];
      if (!Array.isArray(photos) || photos.length > MOST_PHOTO_NOTES || !photos.every(isPhotoCount)) return null;
      return new Set(photos.map(([table, id]) => `${table} ${id}`)).size === photos.length ? { photos } : null;
    },
    async (device, { photos }) => ({ photos: await sharing.photos(device, photos) }),
  );
}
