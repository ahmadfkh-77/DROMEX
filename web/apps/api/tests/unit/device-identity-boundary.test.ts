import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import * as deviceIdentityModule from '../../src/devices/device-identity.ts';
import { UNREACHABLE_DATABASE_URL, settle, syntheticAuthSettings } from '../helpers/auth-settings.ts';
import { createSourceTree } from '../helpers/source-tree.ts';

// DEC-717: the code that checks a password and a code for a device signs in
// for a moment inside the server. It is never routed, and what it could open
// is reachable from the server's start-up alone.

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const IDENTITY = join(SRC, 'devices', 'device-identity.ts');
const tree = createSourceTree(SRC);
const label = (file: string) => relative(SRC, file).replaceAll('\\', '/');

describe('checking a person for a device', () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = new Pool({ connectionString: UNREACHABLE_DATABASE_URL });
    pool.on('error', () => undefined);
    await tree.files();
  });

  afterAll(async () => {
    await settle();
    await pool.end();
  });

  it('is used by the sign-in and the own-password services and built by the server, and nothing else', async () => {
    const importers: string[] = [];
    for (const file of await tree.files()) if ((await tree.importsOf(file)).includes(IDENTITY)) importers.push(label(file));
    expect(importers.sort()).toEqual(['accounts/own-password.ts', 'devices/device-sign-in.ts', 'server.ts']);
    expect(Object.keys(deviceIdentityModule)).toEqual(['createDeviceIdentity']);
    const port = deviceIdentityModule.createDeviceIdentity({ settings: syntheticAuthSettings(), pool, staffAllowed: false });
    expect(Object.keys(port).sort()).toEqual(['beginAuthenticator', 'checkCode', 'checkPassword', 'connectAuthenticator']);
  });

  it('is never mounted, reads no environment, prints nothing, and cannot create an account', async () => {
    const code = await tree.code(IDENTITY);
    expect(code).not.toMatch(/\.handler\b|fastify|toNodeHandler|process\.env|dotenv|console\./i);
    expect(code).not.toMatch(/return\s+auth\b|export\s+(const|let)\s+auth\b/);
    expect(code).not.toMatch(/disableSignUp:\s*false|signUpEmail/);
    expect(code).toMatch(/logger:\s*\{\s*disabled:\s*true\s*\}/);
  });

  it('lets nothing in the device sign-in log more than the class of an error', async () => {
    for (const name of ['device-identity.ts', 'device-sign-in.ts', 'sign-in-ticket.ts', 'device-registry.ts']) {
      expect(await tree.code(join(SRC, 'devices', name)), name).not.toMatch(/console\.|\blog\.\w+\(/);
    }
    const routes = await tree.code(join(SRC, 'devices', 'device-http.ts'));
    for (const [, inside] of routes.matchAll(/log\.\w+\(([^;]*)\);/g)) expect(inside).toMatch(/^\{ errorName: errorName\(\w+\) \}, '[^']+'$/);
  });
});
