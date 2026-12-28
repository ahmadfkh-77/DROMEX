import { readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { beforeAll, describe, expect, it, vi } from 'vitest';

import * as authenticatorModule from '../../src/accounts/person-authenticator.ts';
import { createSourceTree } from '../helpers/source-tree.ts';

// DEC-717: the Owner resets a lost authenticator. Better Auth offers no
// supported way to remove somebody else's, so one small module does exactly
// what its own "disable" does, and is pinned to the version that was read.

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const MODULE = join(SRC, 'accounts', 'person-authenticator.ts');
const tree = createSourceTree(SRC);
const label = (file: string) => relative(SRC, file).replaceAll('\\', '/');

function fakeAuth(left: unknown = null) {
  const calls: unknown[][] = [];
  const record =
    (name: string, result: unknown = undefined) =>
    async (...args: unknown[]) => {
      calls.push([name, ...args]);
      return result;
    };
  const context = {
    internalAdapter: { updateUser: vi.fn(record('updateUser')) },
    adapter: { deleteMany: vi.fn(record('deleteMany')), findOne: vi.fn(record('findOne', left)) },
  };
  return { auth: { $context: Promise.resolve(context) } as never, calls };
}

describe('removing a person’s authenticator', () => {
  beforeAll(async () => {
    await tree.files();
  });

  it('is built by the server alone, and offers one thing', async () => {
    const importers: string[] = [];
    for (const file of await tree.files()) if ((await tree.importsOf(file)).includes(MODULE)) importers.push(label(file));
    expect(importers.sort()).toEqual(['accounts/people.ts', 'server.ts']);
    expect(await tree.code(join(SRC, 'accounts', 'people.ts'))).toMatch(/import type \{ PersonAuthenticatorPort \} from '\.\/person-authenticator\.ts';/);
    expect(Object.keys(authenticatorModule)).toEqual(['createPersonAuthenticator']);
    expect(Object.keys(authenticatorModule.createPersonAuthenticator(fakeAuth().auth))).toEqual(['remove']);
  });

  it('does what Better Auth’s own “disable” does, for this person only, and confirms it', async () => {
    const { auth, calls } = fakeAuth();
    await authenticatorModule.createPersonAuthenticator(auth).remove('user_person');
    const where = [{ field: 'userId', value: 'user_person' }];
    expect(calls).toEqual([
      ['updateUser', 'user_person', { twoFactorEnabled: false }],
      ['deleteMany', { model: 'twoFactor', where }],
      ['findOne', { model: 'twoFactor', where }],
    ]);
  });

  it('fails when the authenticator is still there afterwards', async () => {
    await expect(authenticatorModule.createPersonAuthenticator(fakeAuth({ id: 'left' }).auth).remove('user_person')).rejects.toThrow(/not confirmed removed/);
  });

  it('is never routed, prints nothing, and writes no SQL', async () => {
    const code = await tree.code(MODULE);
    expect(code).not.toMatch(/\.handler\b|fastify|toNodeHandler|process\.env|console\.|betterAuth\s*\(|\bquery\s*\(/i);
    expect(new Set([...code.matchAll(/\b(?:internalAdapter|adapter)\.(\w+)\(/g)].map((match) => match[1]))).toEqual(new Set(['updateUser', 'deleteMany', 'findOne']));
  });

  it('matches the Better Auth version it was written from: read its “disable” again before changing this', async () => {
    // Wherever npm put the one that the server uses.
    const main = import.meta.resolve('better-auth');
    const root = main.slice(0, main.lastIndexOf('/better-auth/') + '/better-auth/'.length);
    expect((JSON.parse(await readFile(new URL('package.json', root), 'utf8')) as { version: string }).version).toBe('1.7.31');
    const source = await readFile(new URL('dist/plugins/two-factor/index.mjs', root), 'utf8');
    const disable = source.slice(source.indexOf('disableTwoFactor: createAuthEndpoint'));
    expect(disable).toMatch(/internalAdapter\.updateUser\(user\.id, \{ twoFactorEnabled: false \}\);\s*await ctx\.context\.adapter\.delete\(\{\s*model: opts\.twoFactorTable,/);
  });
});
