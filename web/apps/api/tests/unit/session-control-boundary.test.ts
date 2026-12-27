import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import * as sessionControlModule from '../../src/accounts/session-control.ts';
import { createSessionControl } from '../../src/accounts/session-control.ts';

/**
 * Checkpoint 4E: the Owner revokes another person's sessions through Better
 * Auth's own session store, never by DROMEX SQL (DEC-431) and never through
 * the excluded admin plugin (DEC-422). The one module allowed to reach that
 * store is small, never routed, and limited to two session operations.
 * Architectural and behavioural tests; none needs a database.
 */

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const SESSION_CONTROL = join(SRC, 'accounts', 'session-control.ts');
const SERVER = join(SRC, 'server.ts');

async function sourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return sourceFiles(path);
      return Promise.resolve(entry.name.endsWith('.ts') ? [path] : []);
    }),
  );
  return nested.flat();
}

async function importsOf(file: string): Promise<string[]> {
  const text = await readFile(file, 'utf8');
  return [...text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)]
    .map((match) => match[1]!)
    .filter((specifier) => specifier.startsWith('.'))
    .map((specifier) => resolve(dirname(file), specifier));
}

async function codeOf(file: string): Promise<string> {
  const text = await readFile(file, 'utf8');
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const label = (file: string) => relative(SRC, file).replaceAll('\\', '/');

interface FakeSession {
  id: string;
  token: string;
  userId: string;
}

function fakeAuth(sessions: FakeSession[]) {
  const internalAdapter = {
    listSessions: vi.fn(async (userId: string) => sessions.filter((session) => session.userId === userId)),
    deleteUserSessions: vi.fn(async (userId: string) => {
      for (let index = sessions.length - 1; index >= 0; index -= 1) {
        if (sessions[index]!.userId === userId) sessions.splice(index, 1);
      }
    }),
  };
  return { auth: { $context: Promise.resolve({ internalAdapter }) }, internalAdapter };
}

describe('Owner session-revocation capability boundary (checkpoint 4E)', () => {
  it('is built by the server, and by the typed Owner command, and handed on as a port', async () => {
    const importers: string[] = [];
    for (const file of await sourceFiles(SRC)) {
      if ((await importsOf(file)).includes(SESSION_CONTROL)) importers.push(label(file));
    }
    // DEC-727: for the recovery of an Owner who lost everything (DEC-583).
    expect(importers.sort()).toEqual(['accounts/people.ts', 'provisioning/owner-command.ts', label(SERVER)]);
    // The people service knows its shape only; the server gives it the port.
    const people = await readFile(join(SRC, 'accounts', 'people.ts'), 'utf8');
    expect(people).toMatch(/import type \{ SessionControlPort \} from '\.\/session-control\.ts';/);
    expect(people).not.toMatch(/createSessionControl/);
  });

  it('exports only its constructor', () => {
    expect(Object.keys(sessionControlModule)).toEqual(['createSessionControl']);
  });

  it('is the only module that reaches Better Auth’s internal session store; two others only correct a name and remove an authenticator', async () => {
    const reaching: string[] = [];
    for (const file of await sourceFiles(SRC)) {
      if (/\$context|internalAdapter/.test(await codeOf(file))) reaching.push(label(file));
    }
    expect(reaching.sort()).toEqual(['accounts/person-authenticator.ts', 'accounts/person-identity.ts', 'accounts/session-control.ts']);
    const person = await codeOf(join(SRC, 'accounts', 'person-identity.ts'));
    expect([...person.matchAll(/internalAdapter\.(\w+)\(([^)]*)\)/g)].map((match) => [match[1], match[2]])).toEqual([['updateUser', 'userId, { name }']]);
    expect(person.match(/\$context|internalAdapter/g)).toHaveLength(2);
  });

  it('uses exactly two session operations, and no user, account, or session-creating call', async () => {
    const code = await codeOf(SESSION_CONTROL);
    const used = [...code.matchAll(/internalAdapter\.(\w+)/g)].map((match) => match[1]).sort();
    expect([...new Set(used)]).toEqual(['deleteUserSessions', 'listSessions']);
    expect(code).not.toMatch(/\.handler\b|fastify|toNodeHandler|process\.env|dotenv|betterAuth\s*\(/i);
    expect(code).not.toMatch(/\bquery\s*\(/);
  });

  it('revokes every session of one user and reports how many remain', async () => {
    const sessions: FakeSession[] = [
      { id: 's1', token: 'token-one', userId: 'admin' },
      { id: 's2', token: 'token-two', userId: 'admin' },
      { id: 's3', token: 'token-three', userId: 'other' },
    ];
    const { auth, internalAdapter } = fakeAuth(sessions);

    expect(await createSessionControl(auth).revokeAllSessions('admin')).toEqual({ remaining: 0 });
    expect(internalAdapter.deleteUserSessions).toHaveBeenCalledWith('admin');
    expect(sessions.map((session) => session.id)).toEqual(['s3']);
  });

  it('reports sessions a failed deletion left behind, and never returns a token', async () => {
    const sessions: FakeSession[] = [{ id: 's1', token: 'token-one', userId: 'admin' }];
    const { auth, internalAdapter } = fakeAuth(sessions);
    internalAdapter.deleteUserSessions.mockImplementationOnce(async () => undefined);

    const result = await createSessionControl(auth).revokeAllSessions('admin');

    expect(result).toEqual({ remaining: 1 });
    expect(JSON.stringify(result)).not.toContain('token');
  });
});
