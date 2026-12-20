import { Writable } from 'node:stream';

import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  registerAuthenticationGuard,
  registerAuthRoutes,
  type AuthBackend,
  type AuthRoutesDependencies,
  type SignInAudit,
} from '../../src/auth/http.ts';
import type { PasswordAttemptReservation } from '../../src/auth/password-attempts.ts';
import type { Principal } from '../../src/auth/principal.ts';
import type { SecurityAuditEvent } from '../../src/auth/security-audit.ts';
import { createSignInAttemptGate, type SignInAttemptGate } from '../../src/auth/sign-in-attempt-gate.ts';
import { createSignInAudit } from '../../src/auth/sign-in-audit.ts';
import { registerRouteAccessGuard } from '../../src/routeAccess.ts';
import { TEST_BASE_URL, TEST_COOKIE_NAMES, TEST_TRUSTED_ORIGIN } from '../helpers/auth-settings.ts';

// Slice 2: sign-in logging into the existing security audit (section 26.4).
// Successes, failures with a coarse reason, a block once per window, and
// sign-outs are recorded; a password, a code, a cookie, a token, or the typed
// name never is. Recording is best effort: a failure to record never changes
// a response, and is logged by error name only.

const COOKIES = TEST_COOKIE_NAMES;
const CHALLENGE = `${COOKIES.twoFactor}=signed-challenge-value; Max-Age=300; Path=/; HttpOnly; Secure; SameSite=Lax`;
const SESSION = `${COOKIES.sessionToken}=new-signed-session; Max-Age=43200; Path=/; HttpOnly; Secure; SameSite=Lax`;
const NAME = 'Owner@Synthetic.Invalid';
const PASSWORD = 'a synthetic passphrase value';
const CODE = '123456';
const CLIENT = '198.51.100.23';

function jsonResponse(status: number, body: unknown, setCookies: string[] = []): Response {
  const headers = new Headers({ 'content-type': 'application/json' });
  for (const cookie of setCookies) headers.append('set-cookie', cookie);
  return new Response(JSON.stringify(body), { status, headers });
}

const sessionBody = () => ({
  session: { id: 'session_internal_id', token: 'raw-session-token-value', createdAt: '2026-09-13T10:00:00.000Z' },
  user: { id: 'user_owner', name: 'Synthetic Owner', email: 'owner@synthetic.invalid', twoFactorEnabled: true },
});

/** Better Auth's order at sign-in: per-address limit (a 429 here), then the before hook, then the password. */
function backend(options: { signIn?: () => Response; verify?: () => Response; session?: () => Response } = {}) {
  let gate: SignInAttemptGate | null = null;
  return {
    attach(value: SignInAttemptGate) {
      gate = value;
    },
    handle: vi.fn(async (request: Request) => {
      const path = new URL(request.url).pathname;
      if (path.endsWith('/verify-totp')) return (options.verify ?? (() => jsonResponse(200, {}, [SESSION])))();
      if (path.endsWith('/sign-out')) return jsonResponse(200, { success: true }, [`${COOKIES.sessionToken}=; Max-Age=0; Path=/`]);
      const answer = (options.signIn ?? (() => jsonResponse(200, { twoFactorRedirect: true }, [CHALLENGE])))();
      if (answer.status === 429) return answer;
      try {
        await gate?.beforePasswordCheck(request.headers, await request.clone().json());
      } catch {
        return jsonResponse(500, {});
      }
      return answer;
    }),
    // Like Better Auth: no session cookie, no session.
    getSession: vi.fn(async (headers: Headers) =>
      (headers.get('cookie') ?? '').includes(COOKIES.sessionToken)
        ? (options.session ?? (() => jsonResponse(200, sessionBody())))()
        : jsonResponse(200, null),
    ),
    signOut: vi.fn(async () => jsonResponse(200, { success: true })),
  } satisfies AuthBackend & { attach(value: SignInAttemptGate): void };
}

function recorder(failure?: Error) {
  const events: SecurityAuditEvent[] = [];
  const audit: SignInAudit & { record: ReturnType<typeof vi.fn> } = {
    record: vi.fn(async (event: SecurityAuditEvent) => {
      if (failure) throw failure;
      events.push(event);
    }),
    targetOf: vi.fn(async (typed: string) => (typed.toLowerCase() === NAME.toLowerCase() ? 'user_owner' : null)),
  };
  return { audit, events };
}

const OWNER: Principal = {
  userId: 'user_owner',
  status: 'active',
  isOwner: true,
  mfaCompletedAt: new Date('2026-09-13T09:00:00.000Z'),
  credentialsChangedAt: null,
  sessionsRevokedAt: null,
};

function deps(
  auth: AuthBackend & { attach?: (gate: SignInAttemptGate) => void },
  signInAudit: SignInAudit,
  options: { reservation?: PasswordAttemptReservation; replay?: 'accepted' | 'replayed'; principal?: Principal } = {},
): AuthRoutesDependencies {
  const passwordAttempts = {
    reserve: vi.fn(async (): Promise<PasswordAttemptReservation> => options.reservation ?? { allowed: true as const, reachedLimit: false }),
    clear: vi.fn(async () => undefined),
  };
  const signInAttempts = createSignInAttemptGate(passwordAttempts);
  auth.attach?.(signInAttempts);
  return {
    backend: auth,
    principals: { findByUserId: vi.fn(async () => options.principal ?? OWNER) },
    replay: { record: vi.fn(async () => options.replay ?? ('accepted' as const)) },
    recoverySessions: { isRecoverySession: vi.fn(async () => false) },
    ownerRefusals: { recordOwnerRefusal: vi.fn(async () => undefined) },
    passwordAttempts,
    signInAttempts,
    signInAudit,
    cookies: COOKIES,
    baseURL: TEST_BASE_URL,
    trustedOrigins: [TEST_TRUSTED_ORIGIN],
  };
}

const apps: FastifyInstance[] = [];

function capture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk));
      done();
    },
  });
  return { lines, stream };
}

async function buildApp(dependencies: AuthRoutesDependencies, logStream?: Writable): Promise<FastifyInstance> {
  const app = Fastify({ logger: logStream ? { level: 'trace', stream: logStream } : false });
  registerRouteAccessGuard(app);
  registerAuthenticationGuard(app, dependencies);
  registerAuthRoutes(app, dependencies);
  await app.ready();
  apps.push(app);
  return app;
}

const json = { origin: TEST_TRUSTED_ORIGIN, 'content-type': 'application/json' };

function signIn(app: FastifyInstance, email: unknown = NAME) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    remoteAddress: CLIENT,
    headers: json,
    payload: { email, password: PASSWORD },
  });
}

function verify(app: FastifyInstance, code = CODE) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/two-factor/verify-totp',
    remoteAddress: CLIENT,
    headers: { ...json, cookie: `${COOKIES.twoFactor}=signed-challenge-value` },
    payload: { code },
  });
}

function signOut(app: FastifyInstance, cookie?: string) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/sign-out',
    remoteAddress: CLIENT,
    headers: { ...json, ...(cookie ? { cookie } : {}) },
    payload: {},
  });
}

/** Nothing secret, and not the typed name, appears anywhere in the recorded events. */
function expectNothingSecret(events: SecurityAuditEvent[]) {
  const flat = JSON.stringify(events).toLowerCase();
  for (const value of [NAME.toLowerCase(), 'synthetic.invalid', PASSWORD, CODE, 'signed-challenge-value', 'new-signed-session', 'raw-session-token-value']) {
    expect(flat).not.toContain(value.toLowerCase());
  }
}

describe('sign-in logging (transport)', () => {
  afterEach(async () => {
    while (apps.length > 0) await apps.pop()?.close();
    vi.restoreAllMocks();
  });

  it('records a wrong password once, with a coarse reason, the account it named, and the client address only', async () => {
    const { audit, events } = recorder();
    const app = await buildApp(deps(backend({ signIn: () => jsonResponse(401, {}) }), audit));

    expect((await signIn(app)).statusCode).toBe(401);

    expect(events).toEqual([
      expect.objectContaining({
        type: 'sign_in_failed',
        outcome: 'failure',
        actor: null,
        reason: 'invalid_credentials',
        targetUserId: 'user_owner',
        clientAddress: CLIENT,
      }),
    ]);
    expectNothingSecret(events);
  });

  it('records a name with no account the same way, with no target and never the typed name', async () => {
    const { audit, events } = recorder();
    const app = await buildApp(deps(backend({ signIn: () => jsonResponse(401, {}) }), audit));

    const response = await signIn(app, 'nobody@synthetic.invalid');

    expect(response.statusCode).toBe(401);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'sign_in_failed', reason: 'invalid_credentials', targetUserId: null, actor: null });
    expect(JSON.stringify(events)).not.toContain('nobody');
  });

  it('records the block once, on the attempt that filled the window, and nothing for refused attempts', async () => {
    const filled = recorder();
    const app = await buildApp(
      deps(backend({ signIn: () => jsonResponse(401, {}) }), filled.audit, { reservation: { allowed: true, reachedLimit: true } }),
    );
    await signIn(app);
    expect(filled.events.map((event) => [event.type, event.reason])).toEqual([
      ['sign_in_failed', 'invalid_credentials'],
      ['sign_in_blocked', 'password_attempt_limit'],
    ]);
    expect(filled.events[1]).toMatchObject({ targetUserId: 'user_owner', actor: null });

    const refused = recorder();
    const blockedApp = await buildApp(
      deps(backend(), refused.audit, { reservation: { allowed: false, retryAfterSeconds: 300 } }),
    );
    for (let attempt = 0; attempt < 5; attempt += 1) expect((await signIn(blockedApp)).statusCode).toBe(429);
    expect(refused.events).toEqual([]);
    expect(refused.audit.targetOf).not.toHaveBeenCalled();
  });

  it('records nothing for an attempt Better Auth’s per-address limit refused, unless it filled the window', async () => {
    const { audit, events } = recorder();
    const app = await buildApp(deps(backend({ signIn: () => jsonResponse(429, {}) }), audit));
    expect((await signIn(app)).statusCode).toBe(429);
    expect(events).toEqual([]);
  });

  it('records nothing at the password step when the password verified: the second step decides', async () => {
    const { audit, events } = recorder();
    const app = await buildApp(deps(backend(), audit));
    expect((await signIn(app)).statusCode).toBe(200);
    expect(events).toEqual([]);
  });

  it('records a verified sign-in with the actor, and nothing secret', async () => {
    const { audit, events } = recorder();
    const app = await buildApp(deps(backend(), audit));

    const response = await verify(app);

    expect(response.statusCode).toBe(200);
    expect(events).toEqual([
      expect.objectContaining({
        type: 'sign_in_succeeded',
        outcome: 'success',
        actor: { userId: 'user_owner', name: 'Synthetic Owner' },
        reason: null,
        clientAddress: CLIENT,
      }),
    ]);
    expectNothingSecret(events);
  });

  it('records a wrong code without an actor, and a replayed or refused one with the reason', async () => {
    const wrong = recorder();
    const wrongApp = await buildApp(deps(backend({ verify: () => jsonResponse(401, { code: 'INVALID_CODE' }) }), wrong.audit));
    expect((await verify(wrongApp)).statusCode).toBe(401);
    expect(wrong.events).toEqual([expect.objectContaining({ type: 'sign_in_failed', reason: 'invalid_code', actor: null })]);

    // A correct code whose session the principal hook refused is not a wrong code.
    const hookRefused = recorder();
    const hookApp = await buildApp(
      deps(backend({ verify: () => jsonResponse(500, { code: 'FAILED_TO_CREATE_SESSION' }) }), hookRefused.audit),
    );
    expect((await verify(hookApp)).statusCode).toBe(401);
    expect(hookRefused.events).toEqual([expect.objectContaining({ type: 'sign_in_failed', reason: 'not_permitted', actor: null })]);

    const replayed = recorder();
    const replayApp = await buildApp(deps(backend(), replayed.audit, { replay: 'replayed' }));
    expect((await verify(replayApp)).statusCode).toBe(401);
    expect(replayed.events).toEqual([
      expect.objectContaining({ type: 'sign_in_failed', reason: 'code_replayed', actor: { userId: 'user_owner', name: 'Synthetic Owner' } }),
    ]);

    const refused = recorder();
    const refusedApp = await buildApp(deps(backend(), refused.audit, { principal: { ...OWNER, status: 'disabled' } }));
    expect((await verify(refusedApp)).statusCode).toBe(401);
    expect(refused.events).toEqual([expect.objectContaining({ type: 'sign_in_failed', reason: 'not_permitted' })]);
  });

  it('records nothing for a code step with no challenge or a malformed code: nothing reached verification', async () => {
    const { audit, events } = recorder();
    const app = await buildApp(deps(backend(), audit));
    await verify(app, 'abc');
    await app.inject({ method: 'POST', url: '/api/auth/two-factor/verify-totp', headers: json, payload: { code: CODE } });
    expect(events).toEqual([]);
  });

  it('records a sign-out of a real session with its actor, and nothing for a sign-out without one', async () => {
    const { audit, events } = recorder();
    const app = await buildApp(deps(backend(), audit));

    expect((await signOut(app, `${COOKIES.sessionToken}=new-signed-session`)).statusCode).toBe(200);
    expect(events).toEqual([
      expect.objectContaining({ type: 'signed_out', outcome: 'success', actor: { userId: 'user_owner', name: 'Synthetic Owner' } }),
    ]);

    const anonymous = recorder();
    const anonymousApp = await buildApp(deps(backend({ session: () => jsonResponse(200, null) }), anonymous.audit));
    expect((await signOut(anonymousApp)).statusCode).toBe(200);
    expect((await signOut(anonymousApp, `${COOKIES.sessionToken}=unknown`)).statusCode).toBe(200);
    expect(anonymous.events).toEqual([]);
  });

  it('never lets a failure to record change a response, and logs only the error name', async () => {
    const { audit } = recorder(new Error(`synthetic failure mentioning ${NAME} and ${PASSWORD}`));
    const { lines, stream } = capture();
    const app = await buildApp(deps(backend(), audit), stream);

    expect((await verify(app)).statusCode).toBe(200);
    expect((await signOut(app, `${COOKIES.sessionToken}=new-signed-session`)).statusCode).toBe(200);

    const failing = await buildApp(deps(backend({ signIn: () => jsonResponse(401, {}) }), audit), stream);
    expect((await signIn(failing)).statusCode).toBe(401);

    const log = lines.join('\n');
    expect(log).toContain('recording a sign-in event failed');
    expect(log.toLowerCase()).not.toContain(NAME.toLowerCase());
    expect(log).not.toContain(PASSWORD);
    expect(log).not.toContain('synthetic failure');
  });

  it('refuses to start without a sign-in audit', () => {
    const app = Fastify({ logger: false });
    apps.push(app);
    const incomplete = { ...deps(backend(), recorder().audit) } as Partial<AuthRoutesDependencies>;
    delete incomplete.signInAudit;
    expect(() => registerAuthRoutes(app, incomplete as AuthRoutesDependencies)).toThrow(/sign-in audit/i);
  });
});

describe('sign-in audit port', () => {
  it('finds the account a typed name belongs to with one parameterised, case-folded read of Better Auth’s user table', async () => {
    const statements: Array<{ text: string; values: unknown[] }> = [];
    const pool = {
      async query(text: string, values: unknown[]) {
        statements.push({ text, values });
        return { rows: [{ id: 'user_owner' }] };
      },
    };
    const port = createSignInAudit(pool, { record: vi.fn(async () => undefined) });

    expect(await port.targetOf(NAME)).toBe('user_owner');
    expect(statements).toEqual([{ text: expect.stringMatching(/^SELECT id FROM "user" WHERE email = \$1$/), values: [NAME.toLowerCase()] }]);
  });

  it('never returns an identifier the audit would refuse, and never reads for an absurd name', async () => {
    const pool = { query: vi.fn(async () => ({ rows: [{ id: 'not an id; with spaces' }] })) };
    const port = createSignInAudit(pool, { record: vi.fn(async () => undefined) });
    expect(await port.targetOf(NAME)).toBeNull();
    expect(await port.targetOf('a'.repeat(400))).toBeNull();
    expect(pool.query).toHaveBeenCalledTimes(1);
  });
});
