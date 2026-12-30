import { Writable } from 'node:stream';

import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OWNER_ACTIVITY_PATH, readQuestion, registerActivityRoutes } from '../../src/activity/activity-http.ts';
import type { ActivityLog } from '../../src/activity/activity.ts';
import { registerAuthenticationGuard, type AuthRoutesDependencies } from '../../src/auth/http.ts';
import type { Principal } from '../../src/auth/principal.ts';
import { registerRouteAccessGuard } from '../../src/routeAccess.ts';
import { TEST_BASE_URL, TEST_COOKIE_NAMES, TEST_TRUSTED_ORIGIN } from '../helpers/auth-settings.ts';

/** The activity log at the HTTP layer (DEC-582, DEC-741): only the Owner, only questions we know, and nothing of it in an address or a log. */

const NOW = Date.parse('2026-12-30T08:00:00.000Z');
const COOKIE = `${TEST_COOKIE_NAMES.sessionToken}=owner-signed-session`;
const EVERYTHING = { kind: 'all', text: '', who: null, where: null, from: null, before: null };
const OWNER: Principal = { userId: 'user_owner', status: 'active', isOwner: true, mfaCompletedAt: new Date(NOW - 86_400_000), credentialsChangedAt: null, sessionsRevokedAt: null };
const PAGE = { ok: true as const, lines: [], more: null, people: [], devices: [] };

let app: FastifyInstance | undefined;
let lines: string[] = [];
afterEach(async () => {
  await app?.close();
  app = undefined;
  lines = [];
});

async function build(log: ActivityLog, principal: Principal = OWNER) {
  app = Fastify({ logger: { level: 'info', stream: new Writable({ write: (chunk, _encoding, done) => (lines.push(String(chunk)), done()) }) } });
  registerRouteAccessGuard(app);
  registerAuthenticationGuard(app, {
    backend: {
      handle: async () => new Response('{}', { status: 404 }),
      signOut: async () => new Response('{}'),
      getSession: async (headers: Headers) =>
        Response.json(
          (headers.get('cookie') ?? '').includes(COOKIE)
            ? { session: { id: 'session_internal_id', createdAt: new Date(NOW).toISOString() }, user: { id: principal.userId, name: 'Synthetic Owner', email: 'owner@synthetic.invalid', twoFactorEnabled: true } }
            : null,
        ),
    },
    principals: { findByUserId: async () => principal },
    replay: { record: async () => 'accepted' },
    recoverySessions: { isRecoverySession: async () => false },
    ownerRefusals: { recordOwnerRefusal: async () => undefined },
    passwordAttempts: { reserve: async () => ({ allowed: true, reachedLimit: false }), clear: async () => undefined },
    signInAttempts: { open: () => ({ ref: 'x', outcome: () => null, close: () => undefined }) },
    signInAudit: { record: async () => undefined, targetOf: async () => null },
    cookies: TEST_COOKIE_NAMES,
    baseURL: TEST_BASE_URL,
    trustedOrigins: [TEST_TRUSTED_ORIGIN],
  } as unknown as AuthRoutesDependencies);
  registerActivityRoutes(app, { log });
  await app.ready();
  return app;
}
const ask = (body: unknown, headers: Record<string, string> = { cookie: COOKIE, origin: TEST_TRUSTED_ORIGIN }) => app!.inject({ method: 'POST', url: OWNER_ACTIVITY_PATH, headers: { 'content-type': 'application/json', ...headers }, payload: JSON.stringify(body) });

describe('asking for the activity log', () => {
  it('answers the Owner, never kept by the browser, and with nothing of the search in the server’s log', async () => {
    const log = { page: vi.fn(async () => PAGE) };
    await build(log);
    const answer = await ask({ ...EVERYTHING, text: '  Cedar Developments ' });
    expect(answer.statusCode).toBe(200);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.json()).toEqual({ lines: [], more: null, people: [], devices: [] });
    expect(log.page).toHaveBeenCalledWith({ userId: 'user_owner' }, { ...EVERYTHING, text: 'Cedar Developments' });
    expect(lines.join('')).not.toContain('Cedar');
  });
  it('answers nobody else', async () => {
    const log = { page: vi.fn(async () => PAGE) };
    await build(log, { ...OWNER, isOwner: false });
    expect((await ask(EVERYTHING)).statusCode).toBe(403);
    expect((await ask(EVERYTHING, { origin: TEST_TRUSTED_ORIGIN })).statusCode).toBe(401);
    expect((await ask(EVERYTHING, { cookie: COOKIE, origin: 'https://other.example' })).statusCode).toBe(403);
    expect(log.page).not.toHaveBeenCalled();
  });
  it('refuses the page when the log itself says that this is not the Owner', async () => {
    await build({ page: async () => ({ ok: false, error: 'forbidden' }) });
    expect((await ask(EVERYTHING)).statusCode).toBe(403);
  });
  it('says nothing about a fault', async () => {
    await build({ page: async () => Promise.reject(new Error('secret detail')) });
    const answer = await ask(EVERYTHING);
    expect(answer.statusCode).toBe(500);
    expect(answer.body + lines.join('')).not.toContain('secret detail');
  });
  it('knows what may be asked', () => {
    expect(readQuestion(EVERYTHING)).toEqual(EVERYTHING);
    expect(readQuestion({ ...EVERYTHING, kind: 'money', who: 'nobody', where: 'device:7', from: '2026-12-29T22:00:00.000Z', before: '1798600000000000.1.55' })).not.toBeNull();
    for (const wrong of [
      null, [], {}, { ...EVERYTHING, more: 1 }, { ...EVERYTHING, kind: 'x' }, { ...EVERYTHING, text: 5 }, { ...EVERYTHING, text: 'a'.repeat(101) }, { ...EVERYTHING, text: 'a\u0000' },
      { ...EVERYTHING, who: 'a b' }, { ...EVERYTHING, where: 'phone' }, { ...EVERYTHING, where: 'device:0' }, { ...EVERYTHING, from: 'yesterday' }, { ...EVERYTHING, before: '1.9.1' }, { ...EVERYTHING, before: "1.1.1' OR" },
    ])
      expect(readQuestion(wrong), JSON.stringify(wrong)).toBeNull();
  });
});
