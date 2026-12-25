import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import { buildServer } from '../../src/server.ts';
import { settle, syntheticAuthSettings } from '../helpers/auth-settings.ts';

// Port 1 is reserved and closed. Route classification is a startup-time
// concern and must be provable with Docker stopped, so these stay unit tests.
const UNREACHABLE_DATABASE_URL = 'postgresql://unused:unused@127.0.0.1:1/unused';

function build(): Promise<FastifyInstance> {
  return buildServer({ databaseUrl: UNREACHABLE_DATABASE_URL, auth: syntheticAuthSettings() });
}

describe('route access classification (default-deny registration)', () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await settle();
    await app?.close();
    app = undefined;
  });

  it('refuses to register a route that declares no access classification', async () => {
    app = await build();

    expect(() => {
      app!.get('/forgot-to-classify', async () => ({ ok: true }));
    }).toThrow(/access/i);
  });

  it('refuses to register a route whose access classification is not recognised', async () => {
    app = await build();

    expect(() => {
      app!.get(
        '/typo',
        // @ts-expect-error deliberately invalid: the guard must reject
        // unknown values at runtime, not just in the type system.
        { config: { access: 'mfa-challange' } },
        async () => ({ ok: true }),
      );
    }).toThrow(/access/i);
  });

  it('accepts each of the ten recognised classifications', async () => {
    app = await build();

    expect(() => {
      app!.get('/a', { config: { access: 'public' } }, async () => ({ ok: true }));
      app!.get('/b', { config: { access: 'guest-only' } }, async () => ({ ok: true }));
      app!.get('/c', { config: { access: 'authenticated' } }, async () => ({ ok: true }));
      app!.post('/d', { config: { access: 'session-cleanup' } }, async () => ({ ok: true }));
      app!.post('/e', { config: { access: 'mfa-challenge' } }, async () => ({ ok: true }));
      app!.post('/f', { config: { access: 'recovery' } }, async () => ({ ok: true }));
      app!.get('/g', { config: { access: 'owner' } }, async () => ({ ok: true }));
      app!.post('/h', { config: { access: 'invitation' } }, async () => ({ ok: true }));
      app!.post('/i', { config: { access: 'password-reset' } }, async () => ({ ok: true }));
      app!.post('/api/device/j', { config: { access: 'device-credential' } }, async () => ({ ok: true }));
    }).not.toThrow();
  });

  it('accepts the device-credential classification only for POST routes under /api/device/ (section 26.2)', async () => {
    app = await build();

    expect(() => app!.post('/api/device/probe', { config: { access: 'device-credential' } }, async () => ({ ok: true }))).not.toThrow();
    for (const misplaced of ['/api/owner/devices/probe', '/api/devicex/probe', '/device/probe', '/api/device']) {
      expect(() => app!.post(misplaced, { config: { access: 'device-credential' } }, async () => ({ ok: true })), misplaced).toThrow(
        /device-credential/,
      );
    }
    expect(() => app!.get('/api/device/read', { config: { access: 'device-credential' } }, async () => ({ ok: true }))).toThrow(
      /device-credential/,
    );
  });

  it('lets a device-credential route reach its own handler without any session work, and never fills an identity', async () => {
    app = await build();
    let identity: unknown = 'unset';
    app.post('/api/device/probe', { config: { access: 'device-credential' } }, async (request) => {
      identity = request.dromexIdentity;
      return { reached: true };
    });
    await app.ready();

    const response = await app.inject({ method: 'POST', url: '/api/device/probe', payload: {} });
    expect(response.statusCode).toBe(200);
    expect(identity).toBeNull();
  });

  it('refuses a recovery-classified route that brings no recovery gate of its own', async () => {
    app = await build();
    app.post('/unguarded-recovery', { config: { access: 'recovery' } }, async () => ({ reached: true }));
    await app.ready();

    const response = await app.inject({ method: 'POST', url: '/unguarded-recovery', payload: {} });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: 'unauthorized' });
  });

  it('records /health and /ready as explicitly public', async () => {
    app = await build();
    await app.ready();

    expect(app.routeAccess.get('GET /health')).toBe('public');
    expect(app.routeAccess.get('GET /ready')).toBe('public');
  });

  it('keeps /health and /ready serving their existing responses', async () => {
    app = await build();
    await app.ready();

    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toEqual({ status: 'ok' });

    const ready = await app.inject({ method: 'GET', url: '/ready' });
    expect(ready.statusCode).toBe(503);
    expect(ready.json()).toEqual({ status: 'not_ready' });
  });

  it('exposes exactly the approved route surface and nothing else', async () => {
    app = await build();
    await app.ready();

    expect([...app.routeAccess.entries()].sort(([a], [b]) => a.localeCompare(b))).toEqual([
      ['GET /api/owner/accounts', 'owner'],
      ['GET /api/owner/accounts/:userId', 'owner'],
      ['GET /api/owner/devices', 'owner'],
      ['GET /api/owner/invitations', 'owner'],
      ['GET /api/owner/people', 'owner'],
      ['GET /api/owner/people/:userId', 'owner'],
      ['GET /api/owner/permissions', 'owner'],
      ['GET /api/owner/recovery/lost', 'owner'],
      ['GET /api/session', 'authenticated'],
      ['GET /health', 'public'],
      ['GET /ready', 'public'],
      ['HEAD /api/owner/accounts', 'owner'],
      ['HEAD /api/owner/accounts/:userId', 'owner'],
      ['HEAD /api/owner/devices', 'owner'],
      ['HEAD /api/owner/invitations', 'owner'],
      ['HEAD /api/owner/people', 'owner'],
      ['HEAD /api/owner/people/:userId', 'owner'],
      ['HEAD /api/owner/permissions', 'owner'],
      ['HEAD /api/owner/recovery/lost', 'owner'],
      ['HEAD /api/session', 'authenticated'],
      ['HEAD /health', 'public'],
      ['HEAD /ready', 'public'],
      ['POST /api/auth/recovery/authenticator/start', 'recovery'],
      ['POST /api/auth/recovery/authenticator/verify', 'recovery'],
      ['POST /api/auth/recovery/verify-code', 'mfa-challenge'],
      ['POST /api/auth/sign-in/email', 'guest-only'],
      ['POST /api/auth/sign-out', 'session-cleanup'],
      ['POST /api/auth/two-factor/verify-totp', 'mfa-challenge'],
      ['POST /api/device/credential', 'device-credential'],
      ['POST /api/device/password', 'device-credential'],
      ['POST /api/device/sign-in', 'device-credential'],
      ['POST /api/device/sign-in/code', 'device-credential'],
      ['POST /api/device/sign-in/setup', 'device-credential'],
      ['POST /api/device/sign-out', 'device-credential'],
      ['POST /api/invitation/complete', 'invitation'],
      ['POST /api/invitation/inspect', 'invitation'],
      ['POST /api/invitation/password', 'invitation'],
      ['POST /api/invitation/totp', 'invitation'],
      ['POST /api/owner/accounts/:userId/disable', 'owner'],
      ['POST /api/owner/accounts/:userId/enable', 'owner'],
      ['POST /api/owner/accounts/:userId/sessions/:sessionRef/revoke', 'owner'],
      ['POST /api/owner/accounts/:userId/sessions/revoke-all', 'owner'],
      ['POST /api/owner/confirmation', 'owner'],
      ['POST /api/owner/devices/:deviceId/revoke', 'owner'],
      ['POST /api/owner/invitations', 'owner'],
      ['POST /api/owner/invitations/:id/cancel', 'owner'],
      ['POST /api/owner/invitations/:id/resend', 'owner'],
      ['POST /api/owner/people', 'owner'],
      ['POST /api/owner/people/:userId/authenticator', 'owner'],
      ['POST /api/owner/people/:userId/deactivate', 'owner'],
      ['POST /api/owner/people/:userId/password', 'owner'],
      ['POST /api/owner/people/:userId/permissions', 'owner'],
      ['POST /api/owner/people/:userId/reactivate', 'owner'],
      ['POST /api/owner/people/:userId/sign-out', 'owner'],
      ['POST /api/owner/recovery/lost/cancel', 'owner'],
      ['POST /api/password-reset/complete', 'password-reset'],
      ['POST /api/password-reset/inspect', 'password-reset'],
      ['POST /api/password-reset/request', 'password-reset'],
    ]);
  });

  it('refuses every password-reset route from a missing or foreign Origin, before any database work (DEC-487)', async () => {
    app = await build();
    await app.ready();

    for (const url of ['/api/password-reset/request', '/api/password-reset/inspect', '/api/password-reset/complete']) {
      for (const headers of [{}, { origin: 'https://evil.example' }, { origin: 'http://127.0.0.1:5173.evil.example' }]) {
        const response = await app.inject({
          method: 'POST',
          url,
          headers: { ...headers, 'content-type': 'application/json' },
          payload: { email: 'person@example.test' },
        });
        expect(response.statusCode, url).toBe(403);
        expect(response.json()).toEqual({ error: 'forbidden' });
        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.headers['referrer-policy']).toBe('no-referrer');
      }
    }
  });

  it('refuses every Owner invitation route without a session, before any database work', async () => {
    app = await build();
    await app.ready();

    for (const [method, url] of [
      ['GET', '/api/owner/invitations'],
      ['POST', '/api/owner/invitations'],
      ['POST', '/api/owner/invitations/1/resend'],
      ['POST', '/api/owner/invitations/1/cancel'],
    ] as const) {
      const response = await app.inject({
        method,
        url,
        headers: { origin: 'http://127.0.0.1:5173', 'content-type': 'application/json' },
        ...(method === 'POST' ? { payload: { email: 'new.admin@example.test' } } : {}),
      });
      expect(response.statusCode, `${method} ${url}`).toBe(401);
      expect(response.json()).toEqual({ error: 'unauthorized' });
    }
  });

  it('refuses every Owner account route without a session, before any database work (checkpoint 4E)', async () => {
    app = await build();
    await app.ready();

    const target = 'user_synthetic_admin';
    for (const [method, url] of [
      ['GET', '/api/owner/accounts'],
      ['GET', `/api/owner/accounts/${target}`],
      ['POST', `/api/owner/accounts/${target}/disable`],
      ['POST', `/api/owner/accounts/${target}/enable`],
      ['POST', `/api/owner/accounts/${target}/sessions/revoke-all`],
      ['POST', `/api/owner/accounts/${target}/sessions/${'0'.repeat(32)}/revoke`],
    ] as const) {
      const response = await app.inject({
        method,
        url,
        headers: { origin: 'http://127.0.0.1:5173', 'content-type': 'application/json' },
        ...(method === 'POST' ? { payload: { reason: 'Synthetic reason' } } : {}),
      });
      expect(response.statusCode, `${method} ${url}`).toBe(401);
      expect(response.json()).toEqual({ error: 'unauthorized' });
    }
  });

  it('refuses every Owner device and people route without a session, before any database work (section 26.2, DEC-716)', async () => {
    app = await build();
    await app.ready();

    const target = 'user_synthetic_person';
    for (const [method, url] of [
      ['GET', '/api/owner/devices'],
      ['POST', '/api/owner/devices/1/revoke'],
      ['GET', '/api/owner/people'],
      ['GET', `/api/owner/people/${target}`],
      ['POST', '/api/owner/people'],
      ['POST', `/api/owner/people/${target}/password`],
      ['POST', `/api/owner/people/${target}/authenticator`],
      ['POST', `/api/owner/people/${target}/deactivate`],
      ['POST', `/api/owner/people/${target}/reactivate`],
      ['GET', '/api/owner/permissions'],
      ['POST', `/api/owner/people/${target}/permissions`],
    ] as const) {
      const response = await app.inject({
        method,
        url,
        headers: { origin: 'http://127.0.0.1:5173', 'content-type': 'application/json' },
        ...(method === 'POST' ? { payload: {} } : {}),
      });
      expect(response.statusCode, `${method} ${url}`).toBe(401);
      expect(response.json()).toEqual({ error: 'unauthorized' });
    }
  });

  it('refuses a malformed or forged device credential before any database work', async () => {
    app = await build();
    await app.ready();

    // The second is well-formed with a tag no server key made.
    for (const credential of ['raw-session-token-value', `dxc1.1.1.${'A'.repeat(43)}.${'A'.repeat(43)}`]) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/device/credential',
        headers: { 'content-type': 'application/json' },
        payload: { credential },
      });
      // The database is unreachable: any query would have answered 500.
      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({ error: 'unauthorized' });
    }
  });

  it('refuses every state-changing Owner account route from a missing or foreign Origin, before resolving a session', async () => {
    app = await build();
    await app.ready();

    for (const url of [
      '/api/owner/people',
      '/api/owner/people/user_x/password',
      '/api/owner/people/user_x/authenticator',
      '/api/owner/people/user_x/deactivate',
      '/api/owner/people/user_x/reactivate',
      '/api/owner/people/user_x/permissions',
      '/api/owner/accounts/user_x/disable',
      '/api/owner/accounts/user_x/enable',
      '/api/owner/accounts/user_x/sessions/revoke-all',
      `/api/owner/accounts/user_x/sessions/${'a'.repeat(32)}/revoke`,
    ]) {
      for (const headers of [{}, { origin: 'https://evil.example.test' }, { origin: 'null' }]) {
        const response = await app.inject({ method: 'POST', url, headers, payload: {} });
        expect(response.statusCode, url).toBe(403);
        expect(response.json()).toEqual({ error: 'forbidden' });
      }
    }
  });

  it('refuses a state-changing Owner route without a trusted Origin, even before resolving a session', async () => {
    app = await build();
    app.post('/owner-probe', { config: { access: 'owner' } }, async () => ({ reached: true }));
    await app.ready();

    for (const headers of [{}, { origin: 'https://evil.example.test' }, { origin: 'null' }]) {
      const response = await app.inject({ method: 'POST', url: '/owner-probe', headers, payload: {} });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ error: 'forbidden' });
    }
  });

  it('refuses every invitation-classified request without a trusted Origin, before its handler runs (DEC-444)', async () => {
    app = await build();
    let reached = 0;
    app.post('/invitation-probe', { config: { access: 'invitation' } }, async () => {
      reached += 1;
      return { reached: true };
    });
    await app.ready();

    for (const headers of [{}, { origin: 'https://evil.example.test' }, { origin: 'null' }, { origin: 'http://127.0.0.1:5173/extra' }]) {
      const response = await app.inject({ method: 'POST', url: '/invitation-probe', headers, payload: {} });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ error: 'forbidden' });
    }
    expect(reached).toBe(0);

    const trusted = await app.inject({ method: 'POST', url: '/invitation-probe', headers: { origin: 'http://127.0.0.1:5173' }, payload: {} });
    expect(trusted.statusCode).toBe(200);
    expect(reached).toBe(1);
  });

  it('refuses every acceptance route from an untrusted Origin or without JSON, before any database work', async () => {
    app = await build();
    await app.ready();

    for (const url of ['/api/invitation/inspect', '/api/invitation/password', '/api/invitation/totp', '/api/invitation/complete']) {
      const hostile = await app.inject({
        method: 'POST',
        url,
        headers: { origin: 'https://evil.example.test', 'content-type': 'application/json' },
        payload: { token: 'x' },
      });
      expect(hostile.statusCode, url).toBe(403);
      expect(hostile.json()).toEqual({ error: 'forbidden' });

      const form = await app.inject({
        method: 'POST',
        url,
        headers: { origin: 'http://127.0.0.1:5173', 'content-type': 'text/plain' },
        payload: '{"token":"x"}',
      });
      expect(form.statusCode, url).toBe(415);
      expect(form.json()).toEqual({ error: 'unsupported_media_type' });
      expect(form.headers['cache-control']).toBe('no-store');
      expect(form.headers['referrer-policy']).toBe('no-referrer');
    }
  });

  it('refuses to build without authentication configuration', async () => {
    await expect(buildServer({ databaseUrl: UNREACHABLE_DATABASE_URL } as never)).rejects.toThrow(
      /authentication configuration/i,
    );
  });
});
