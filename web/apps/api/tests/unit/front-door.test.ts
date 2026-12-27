import { Writable } from 'node:stream';

import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import { loadRuntimeConfig } from '../../src/config/runtime.ts';
import { buildServerFromConfig } from '../../src/server.ts';
import { TEST_BASE_URL, TEST_TRUSTED_ORIGIN, UNREACHABLE_DATABASE_URL, settle, syntheticSecret } from '../helpers/auth-settings.ts';

/**
 * Whose address counts. Every attempt limit and the security log use
 * `request.ip`, and the request log shows it, so that is where it is read here.
 * What it means for a sign-in is in the integration test `auth-flow.test.ts`.
 */

const FRONT_DOOR = '172.30.0.2';
const VISITOR = '198.51.100.7';

const servers: FastifyInstance[] = [];

afterEach(async () => {
  await settle();
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

/** The address the server believes the request came from, started from its settings like the real one. */
async function seenAs(frontDoor: string | undefined, from: string, forwardedFor?: string): Promise<unknown> {
  const lines: string[] = [];
  const logStream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(chunk.toString('utf8'));
      done();
    },
  });
  const config = loadRuntimeConfig({
    DATABASE_URL: UNREACHABLE_DATABASE_URL,
    DROMEX_ENVIRONMENT: 'test',
    DROMEX_AUTH_SECRETS: `1:${syntheticSecret()}`,
    DROMEX_AUTH_BASE_URL: TEST_BASE_URL,
    DROMEX_AUTH_TRUSTED_ORIGINS: TEST_TRUSTED_ORIGIN,
    DROMEX_FRONT_DOOR: frontDoor,
  });
  const server = await buildServerFromConfig(config, { logStream });
  servers.push(server);
  const answer = await server.inject({
    method: 'GET',
    url: '/health',
    remoteAddress: from,
    headers: forwardedFor === undefined ? {} : { 'x-forwarded-for': forwardedFor },
  });
  expect(answer.statusCode).toBe(200);
  const incoming = lines.map((line) => JSON.parse(line) as { req?: { remoteAddress?: unknown } }).find((entry) => entry.req !== undefined);
  return incoming?.req?.remoteAddress;
}

describe('the address of a visitor', () => {
  it('is what the front door says', async () => {
    expect(await seenAs(FRONT_DOOR, FRONT_DOOR, VISITOR)).toBe(VISITOR);
  });

  it('is the one the front door added, and not the one a visitor made up', async () => {
    expect(await seenAs(FRONT_DOOR, FRONT_DOOR, `203.0.113.66, ${VISITOR}`)).toBe(VISITOR);
  });

  it('is never taken from somebody who is not the front door', async () => {
    expect(await seenAs(FRONT_DOOR, '172.30.0.3', '203.0.113.66')).toBe('172.30.0.3');
    expect(await seenAs(FRONT_DOOR, '127.0.0.1', '203.0.113.66')).toBe('127.0.0.1');
  });

  it('is the other end of the connection when there is no front door', async () => {
    expect(await seenAs(undefined, FRONT_DOOR, '203.0.113.66')).toBe(FRONT_DOOR);
  });

  it('is found when Linux writes the front door as an IPv6 address', async () => {
    expect(await seenAs(FRONT_DOOR, `::ffff:${FRONT_DOOR}`, VISITOR)).toBe(VISITOR);
  });
});
