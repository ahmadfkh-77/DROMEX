import type { Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';

import Fastify, { type FastifyInstance } from 'fastify';

import { createActivityLog } from './activity/activity.ts';
import { registerActivityRoutes } from './activity/activity-http.ts';
import { createAppSite } from './app-site/app-site.ts';
import { registerAppSiteRoutes } from './app-site/app-site-http.ts';
import { createDesk } from './app-site/desk.ts';
import { createLogos } from './app-site/logos.ts';
import { createOwnPassword } from './accounts/own-password.ts';
import { passwordExpired } from './accounts/password-use.ts';
import { createPeopleService } from './accounts/people.ts';
import { registerPeopleRoutes } from './accounts/people-http.ts';
import { createPersonAuthenticator } from './accounts/person-authenticator.ts';
import { createPersonLock } from './accounts/person-lock.ts';
import { createSessionControl } from './accounts/session-control.ts';
import { authCookieNames, type AuthSettings } from './auth/config.ts';
import {
  registerAuthenticationGuard,
  registerAuthRoutes,
  type AuthRoutesDependencies,
} from './auth/http.ts';
import { createLostRecoveryStore } from './auth/lost-recovery.ts';
import { registerLostRecoveryRoutes } from './auth/lost-recovery-http.ts';
import { registerConfirmationRoutes, type ConfirmationFactors } from './auth/confirmation-http.ts';
import { deriveServerKeys, type ServerKeyPurpose } from './auth/derived-keys.ts';
import { createOwnerConfirmation } from './auth/owner-confirmation.ts';
import { createRecoveryAttemptLimit } from './auth/recovery-attempts.ts';
import { createAuth } from './auth/instance.ts';
import { createPasswordAttemptLimiter } from './auth/password-attempts.ts';
import { commonPasswordBlocklistSize } from './auth/password-policy.ts';
import { createOwnerRecovery } from './auth/owner-recovery.ts';
import { createPrincipalRepository } from './auth/principal.ts';
import { registerRecoveryRoutes, type RecoveryBackend } from './auth/recovery-http.ts';
import { createSecurityAudit, securityEvent } from './auth/security-audit.ts';
import { createSignInAttemptGate } from './auth/sign-in-attempt-gate.ts';
import { createSignInAudit } from './auth/sign-in-audit.ts';
import { createTotpReplayGuard } from './auth/totp-replay.ts';
import { loadAppRules } from './central/app-rules.ts';
import { loadRuntimeConfig, type AppSiteSettings, type RuntimeConfig } from './config/runtime.ts';
import { checkDatabase, createPool } from './db.ts';
import { refusePowerfulDatabaseUser } from './db/database-users.ts';
import { registerDeviceRoutes } from './devices/device-http.ts';
import { createDeviceIdentity } from './devices/device-identity.ts';
import { createDeviceRegistry } from './devices/device-registry.ts';
import { createDeviceSignIn } from './devices/device-sign-in.ts';
import { registerRouteAccessGuard } from './routeAccess.ts';
import { createSharing } from './sharing/sharing.ts';
import { registerSharingRoutes } from './sharing/sharing-http.ts';

export interface BuildServerOptions {
  /** PostgreSQL connection string. Required; there is no ambient fallback. */
  databaseUrl: string;
  /** Authentication settings. Required now that authentication routes exist. */
  auth: AuthSettings;
  /** The staff switch (DEC-717). Off unless given: only the Owner may sign in on the apps. */
  staffDeviceSignIn?: boolean;
  /**
   * The exact address of the front door (Caddy). Only what comes from there may
   * say which visitor it speaks for. Without it the visitor is whoever is at the
   * other end of the connection, and nobody can claim to be another.
   */
  frontDoor?: string;
  /** The website for the daily work (DEC-730), and sharing with the apps (DEC-734). Without it there are no such routes. */
  appSite?: AppSiteSettings;
  /** Structured request logging. Off in tests, on for the running server. */
  logger?: boolean;
  /** Captures structured logs, so tests can prove what is never written. */
  logStream?: Writable;
}

/** The audit column accepts only an address; anything else is recorded as unknown. */
const AUDITABLE_ADDRESS = /^[0-9A-Fa-f:.]{1,45}$/;

/**
 * Defence in depth. Fastify's default serializers already record only the
 * method, URL, host, and socket address of a request, never its headers or
 * body; these paths keep that true if a log call ever adds headers.
 */
/**
 * The Better Auth server API calls Owner recovery needs (DEC-436). The
 * runtime options are typed as plain `BetterAuthOptions`, so the two-factor
 * plugin's endpoints are not visible on `auth.api` to the type system; their
 * presence is checked at startup instead, and a missing one refuses to build.
 */
interface RecoveryServerApi {
  revokeSessions(input: { headers: Headers; asResponse: true }): Promise<Response>;
  revokeOtherSessions(input: { headers: Headers; asResponse: true }): Promise<Response>;
  disableTwoFactor(input: { headers: Headers; body: { password: string }; asResponse: true }): Promise<Response>;
  enableTwoFactor(input: {
    headers: Headers;
    body: { password: string; method: 'totp' };
    asResponse: true;
  }): Promise<Response>;
  viewBackupCodes(input: { body: { userId: string } }): Promise<{ backupCodes: string[] }>;
}

function recoveryBackendOf(api: unknown): RecoveryBackend {
  const recoveryApi = api as RecoveryServerApi;
  for (const name of ['revokeSessions', 'revokeOtherSessions', 'disableTwoFactor', 'enableTwoFactor', 'viewBackupCodes'] as const) {
    if (typeof (recoveryApi as unknown as Record<string, unknown>)[name] !== 'function') {
      throw new Error('The configured authentication system lacks the Owner recovery API.');
    }
  }
  return {
    revokeSessions: (headers) => recoveryApi.revokeSessions({ headers, asResponse: true }),
    revokeOtherSessions: (headers) => recoveryApi.revokeOtherSessions({ headers, asResponse: true }),
    disableTwoFactor: (headers, password) =>
      recoveryApi.disableTwoFactor({ headers, body: { password }, asResponse: true }),
    enableTwoFactor: (headers, password) =>
      recoveryApi.enableTwoFactor({ headers, body: { password, method: 'totp' }, asResponse: true }),
    viewRecoveryCodes: async (userId) => (await recoveryApi.viewBackupCodes({ body: { userId } })).backupCodes,
  };
}

interface ConfirmationServerApi {
  verifyPassword(input: { headers: Headers; body: { password: string }; asResponse: true }): Promise<Response>;
  verifyTOTP(input: { headers: Headers; body: { code: string }; asResponse: true }): Promise<Response>;
}

/**
 * Server-side Better Auth calls for the Owner's confirmation, never routed.
 * Neither counts attempts for a signed-in user, so the confirmation route does.
 */
function confirmationFactorsOf(api: unknown): ConfirmationFactors {
  const factorApi = api as ConfirmationServerApi;
  if (typeof factorApi?.verifyPassword !== 'function' || typeof factorApi.verifyTOTP !== 'function') {
    throw new Error('The configured authentication system lacks the Owner confirmation API.');
  }
  return {
    password: (headers, password) => factorApi.verifyPassword({ headers, body: { password }, asResponse: true }),
    code: (headers, code) => factorApi.verifyTOTP({ headers, body: { code }, asResponse: true }),
  };
}

const LOG_REDACTIONS = [
  'req.headers.cookie',
  'req.headers.authorization',
  'res.headers["set-cookie"]',
  'headers.cookie',
  'headers.authorization',
];

export async function buildServer(options: BuildServerOptions): Promise<FastifyInstance> {
  if (!options?.auth) {
    throw new Error('Authentication configuration is required to build the API server.');
  }
  if (!options.databaseUrl) {
    throw new Error('A database URL is required to build the API server.');
  }

  const logging = options.logStream !== undefined || options.logger === true;
  const app = Fastify({
    // Every attempt limit and the security log count `request.ip`.
    trustProxy: options.frontDoor ?? false,
    logger: logging
      ? {
          level: options.logStream ? 'trace' : 'info',
          redact: LOG_REDACTIONS,
          ...(options.logStream ? { stream: options.logStream } : {}),
        }
      : false,
  });

  // DEC-488: a missing or altered common-password blocklist stops startup.
  commonPasswordBlocklistSize();

  // One pool serves readiness, Better Auth, and principal lookups alike.
  const pool = createPool(options.databaseUrl, (errorCode) =>
    app.log.error({ errorCode }, 'database pool reported an error; the failed connection was discarded'),
  );

  // Section 26.2: keyed by the typed name under a key derived from the newest
  // authentication secret. A rotation restarts every count, which only ever
  // shortens a block. The sign-in reservation runs inside Better Auth's before
  // hook, after its per-address limit (sign-in-attempt-gate.ts).
  let passwordAttempts: ReturnType<typeof createPasswordAttemptLimiter>;
  try {
    passwordAttempts = createPasswordAttemptLimiter(pool, deriveServerKeys(options.auth.secrets, 'password-attempt')[0]!, Date.now, {
      onPruneError: (code) => app.log.error({ errorCode: code }, 'password attempt pruning failed'),
    });
  } catch (cause) {
    await pool.end().catch(() => undefined);
    throw cause;
  }
  const signInAttempts = createSignInAttemptGate(passwordAttempts);
  // Recovery, the Owner's confirmation, and signing in on a device count apart
  // from the website's sign-in (DEC-710, DEC-711, DEC-717): the same table,
  // each under its own key.
  const attemptsFor = (purpose: Extract<ServerKeyPurpose, `${string}-attempt`>) =>
    createPasswordAttemptLimiter(pool, deriveServerKeys(options.auth.secrets, purpose)[0]!, Date.now, {
      onPruneError: (code) => app.log.error({ errorCode: code }, 'password attempt pruning failed'),
    });

  let auth: ReturnType<typeof createAuth>;
  try {
    auth = createAuth({
      ...options.auth,
      // People sign in on the website for the daily work too.
      trustedOrigins: [...options.auth.trustedOrigins, ...(options.appSite === undefined ? [] : [options.appSite.origin])],
      database: pool,
      beforeSignInPasswordCheck: signInAttempts.beforePasswordCheck,
    });
  } catch (cause) {
    await pool.end().catch(() => undefined);
    throw cause;
  }

  let recoveryBackend: RecoveryBackend;
  try {
    recoveryBackend = recoveryBackendOf(auth.api);
  } catch (cause) {
    await pool.end().catch(() => undefined);
    throw cause;
  }
  const audit = createSecurityAudit(pool);
  const recovery = createOwnerRecovery(pool, audit);

  // People whose accounts the Owner creates (DEC-716). Owns the
  // server-internal, never-routed ability to create their identity.
  const people = createPeopleService({
    pool,
    audit,
    settings: options.auth,
    // The only route into Better Auth's session store (DEC-431).
    sessions: createSessionControl(auth),
    authenticators: createPersonAuthenticator(auth),
    onCleanupError: (name) => app.log.error({ errorName: name }, 'person session cleanup failed'),
  });

  const authDependencies: AuthRoutesDependencies = {
    backend: {
      handle: (request) => auth.handler(request),
      getSession: (headers) => auth.api.getSession({ headers, asResponse: true }),
      signOut: (headers) => auth.api.signOut({ headers, asResponse: true }),
    },
    principals: createPrincipalRepository(pool),
    replay: createTotpReplayGuard(pool),
    recoverySessions: recovery,
    ownerRefusals: {
      recordOwnerRefusal: (actor, clientAddress) =>
        audit.record(
          securityEvent('owner_route_refused', 'failure', actor, null, AUDITABLE_ADDRESS.test(clientAddress) ? clientAddress : null),
        ),
    },
    passwordAttempts,
    signInAttempts,
    // Section 26.4: sign-in, failure, block, and sign-out events.
    signInAudit: createSignInAudit(pool, audit),
    cookies: authCookieNames(auth.options),
    // Already validated and normalised by createAuth, which would have thrown.
    baseURL: new URL(options.auth.baseURL).origin,
    trustedOrigins: options.auth.trustedOrigins,
    appOrigin: options.appSite?.origin,
  };

  // Both guards are installed before any route: registration-time
  // classification, then request-time enforcement of it.
  registerRouteAccessGuard(app);
  registerAuthenticationGuard(app, authDependencies);

  // Liveness only: answers "is this process up". It must never consult a
  // dependency, or an orchestrator would restart a healthy process whenever
  // the database blips.
  //
  // Explicitly public: an orchestrator probes this before any session can
  // exist. "Public" here is a recorded decision, not an omission.
  app.get('/health', { config: { access: 'public' } }, async () => ({ status: 'ok' }));

  // Readiness: answers "can this process serve traffic". Public for the same
  // reason as /health, and it already returns a generic body that leaks no
  // infrastructure detail to an unauthenticated caller.
  app.get('/ready', { config: { access: 'public' } }, async (_request, reply) => {
    try {
      await checkDatabase(pool);
      return { status: 'ready' };
    } catch (cause) {
      // The detail goes to the log, never to the caller. Connection strings,
      // host names, and driver errors identify internal infrastructure to an
      // unauthenticated client (OWASP A10). The generic body is asserted by a
      // test so a later refactor cannot quietly reintroduce a leak.
      app.log.error({ err: cause }, 'readiness check failed');
      return reply.code(503).send({ status: 'not_ready' });
    }
  });

  // Owner recovery (DEC-436). Registered before the authentication routes so
  // its sign-out hooks are in place for them.
  registerRecoveryRoutes(app, {
    ...authDependencies,
    recovery,
    audit,
    recoveryBackend,
    recoveryAttempts: createRecoveryAttemptLimit(attemptsFor('recovery-attempt'), attemptsFor('recovery-address-attempt')),
  });
  const confirmation = createOwnerConfirmation(pool);
  registerConfirmationRoutes(app, {
    auth: authDependencies,
    factors: confirmationFactorsOf(auth.api),
    confirmation,
    attempts: attemptsFor('confirmation-attempt'),
    audit,
  });
  const lostRecovery = createLostRecoveryStore(pool, audit);
  registerLostRecoveryRoutes(app, { auth: authDependencies, store: lostRecovery, confirmation });
  registerAuthRoutes(app, authDependencies);
  registerPeopleRoutes(app, { people, confirmation, staffSignIn: options.staffDeviceSignIn === true });
  // Signing in on the phone and Windows apps (section 26.2, DEC-717). Keys are
  // derived per purpose from every retained authentication secret, newest
  // first, so a secret rotation keeps existing devices signed in for as long
  // as the old secret is retained.
  const staffAllowed = options.staffDeviceSignIn === true;
  const devices = createDeviceRegistry({
    pool,
    audit,
    staffAllowed,
    keys: {
      next: deriveServerKeys(options.auth.secrets, 'device-credential-next'),
      tag: deriveServerKeys(options.auth.secrets, 'device-credential-tag'),
    },
  });
  // Owns the server-internal, never-routed ability to check a password and a code.
  const deviceIdentity = createDeviceIdentity({ settings: options.auth, pool, staffAllowed });
  const lock = createPersonLock(pool);
  const nameAttempts = attemptsFor('device-sign-in-name-attempt');
  const signIn = createDeviceSignIn({
    identity: deviceIdentity,
    registry: devices,
    replay: authDependencies.replay,
    ticketKeys: deriveServerKeys(options.auth.secrets, 'device-sign-in-ticket'),
    attempts: { name: nameAttempts, place: attemptsFor('device-sign-in-address-attempt') },
    audit,
    targetOf: authDependencies.signInAudit.targetOf,
    passwords: { expired: (userId) => passwordExpired(pool, userId) },
    lock,
  });
  const ownPassword = createOwnPassword({
    pool,
    settings: options.auth,
    audit,
    lock,
    devices,
    identity: deviceIdentity,
    replay: authDependencies.replay,
    attempts: nameAttempts,
  });
  registerDeviceRoutes(app, { devices, signIn, ownPassword, confirmation, recovery: lostRecovery });
  // Who did what, when and where. It only reads (DEC-582).
  registerActivityRoutes(app, { log: createActivityLog({ pool }) });

  // Everybody who changes records does it at the same desk, one after the other.
  const desk = createDesk({ pool, rules: () => loadAppRules() });
  if (options.appSite !== undefined) {
    const logos = createLogos({ pool, folder: options.appSite.logoFolder });
    registerAppSiteRoutes(app, createAppSite({ pool, desk, logos }));
    registerSharingRoutes(app, { sharing: createSharing({ pool, desk, logos }), devices });
  }

  app.addHook('onClose', async () => {
    desk.close();
    await pool.end().catch(() => undefined);
  });

  return app;
}

/** Builds the API from validated runtime configuration, as the entry point does. */
export async function buildServerFromConfig(
  config: RuntimeConfig,
  options: Pick<BuildServerOptions, 'logger' | 'logStream'> = {},
): Promise<FastifyInstance> {
  if (config.auth.environment === 'production') {
    // Asked once, before anything is served: the real server never runs with a
    // key that can change tables (DEC-429, DEC-718).
    const pool = createPool(config.databaseUrl);
    try {
      await refusePowerfulDatabaseUser(pool);
    } finally {
      await pool.end();
    }
  }
  return buildServer({
    databaseUrl: config.databaseUrl,
    auth: config.auth,
    staffDeviceSignIn: config.staffDeviceSignIn,
    frontDoor: config.frontDoor,
    appSite: config.appSite,
    ...options,
  });
}

function exitWithConfigurationError(cause: unknown): never {
  // Messages from configuration validation name variables, never values.
  const message = cause instanceof Error ? cause.message : 'Unknown configuration error.';
  process.stderr.write(`The API cannot start: ${message}\n`);
  process.exit(1);
}

// Runs only when this file is the process entry point, so importing
// buildServer from a test never binds a port or reads the environment. The
// container's CMD runs this file directly, which is what makes the service
// actually listen. Without this the container starts, does nothing, and
// exits 0.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let config: RuntimeConfig;
  let app: FastifyInstance;

  try {
    config = loadRuntimeConfig(process.env);
    app = await buildServerFromConfig(config, { logger: true });
  } catch (cause) {
    exitWithConfigurationError(cause);
  }

  try {
    await app.listen({ port: config.port, host: config.host });
  } catch (cause) {
    app.log.error({ err: cause }, 'the API failed to start');
    process.exit(1);
  }

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      void app.close().then(() => process.exit(0));
    });
  }
}
