import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { buildServer } from '../../src/server.ts';
import { UNREACHABLE_DATABASE_URL, settle, syntheticAuthSettings } from '../helpers/auth-settings.ts';
import { createSourceTree } from '../helpers/source-tree.ts';

/**
 * DEC-444 (5), DEC-716: only two server-internal Better Auth instances can
 * create an identity, one for the Owner and one for the people the Owner
 * creates, and the server has no sign-up surface at all. Architectural tests
 * over the source tree and the built server; none needs a database.
 */

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const OWNER_IDENTITY = join(SRC, 'provisioning', 'owner-identity.ts');
/** People the Owner creates (DEC-716); its own boundary is person-identity-boundary.test.ts. */
const PERSON_IDENTITY = 'accounts/person-identity.ts';
const RUNTIME_INSTANCE = join(SRC, 'auth', 'instance.ts');

// Every source file is read once and shared by all the scans below.
const tree = createSourceTree(SRC);

const label = (file: string) => relative(SRC, file).replaceAll('\\', '/');

describe('sign-up capability boundary (DEC-444 (5), DEC-716)', () => {
  const servers: Array<{ close(): Promise<unknown> }> = [];

  beforeAll(async () => {
    await tree.files();
  });

  afterEach(async () => {
    // Only a built server needs time for Better Auth's schema probe to settle.
    if (servers.length > 0) await settle();
    while (servers.length > 0) await servers.pop()!.close();
  });

  it('keeps sign-up-capable Better Auth construction to exactly the two approved internal modules', async () => {
    const signUp: string[] = [];
    const enabledSignUp: string[] = [];
    const constructions: string[] = [];
    for (const file of await tree.files()) {
      const code = await tree.code(file);
      if (/\bsignUpEmail\b/.test(code)) signUp.push(label(file));
      if (/disableSignUp:\s*false/.test(code)) enabledSignUp.push(label(file));
      if (/\bbetterAuth\s*\(/.test(code)) constructions.push(label(file));
    }
    expect(signUp.sort()).toEqual([PERSON_IDENTITY, label(OWNER_IDENTITY)].sort());
    expect(enabledSignUp.sort()).toEqual([PERSON_IDENTITY, label(OWNER_IDENTITY)].sort());
    // The terminal recovery identity (DEC-437) and the password writer
    // (DEC-487 (2)) build instances too, with sign-up still disabled.
    expect(constructions.sort()).toEqual(
      [
        PERSON_IDENTITY,
        label(RUNTIME_INSTANCE),
        label(OWNER_IDENTITY),
        'provisioning/terminal-recovery-identity.ts',
        'accounts/password-writer.ts',
        // Checks a password and a code for signing in on a device (DEC-717).
        'devices/device-identity.ts',
      ].sort(),
    );
  });

  it('keeps the runtime instance free of sign-up', async () => {
    const runtime = await tree.code(join(SRC, 'auth', 'config.ts'));
    expect(runtime).toMatch(/disableSignUp:\s*true/);
  });

  it('adds no sign-up route to the built server, and every sign-up path is a plain 404', async () => {
    const app = await buildServer({ databaseUrl: UNREACHABLE_DATABASE_URL, auth: syntheticAuthSettings() });
    servers.push(app);
    await app.ready();

    const routes = [...app.routeAccess.keys()];
    expect(routes.length).toBeGreaterThan(10);
    expect(routes.filter((route) => /sign-?up|register|signup/i.test(route))).toEqual([]);

    for (const url of [
      '/api/auth/sign-up/email',
      '/api/auth/sign-up',
      '/sign-up/email',
      '/sign-up',
      '/api/sign-up',
      '/api/invitation/sign-up',
      '/api/invitation/sign-up/email',
      '/api/auth/two-factor/enable',
      '/api/auth/two-factor/generate-backup-codes',
    ]) {
      const response = await app.inject({
        method: 'POST',
        url,
        headers: { origin: 'http://127.0.0.1:5173', 'content-type': 'application/json' },
        payload: { name: 'Synthetic', email: 'synthetic@example.test', password: 'synthetic passphrase only' },
      });
      expect(response.statusCode, url).toBe(404);
      expect(response.json()).toEqual({ error: 'not_found' });
    }
  });
});
