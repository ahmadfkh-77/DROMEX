import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import * as personIdentityModule from '../../src/accounts/person-identity.ts';
import { UNREACHABLE_DATABASE_URL, settle, syntheticAuthSettings } from '../helpers/auth-settings.ts';
import { createSourceTree } from '../helpers/source-tree.ts';

// DEC-716: the only code that can create a person's identity is reachable from
// the people service alone, is never routed, and never signs anyone in.

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const PERSON_IDENTITY = join(SRC, 'accounts', 'person-identity.ts');
const PEOPLE = join(SRC, 'accounts', 'people.ts');
const PEOPLE_HTTP = join(SRC, 'accounts', 'people-http.ts');
const tree = createSourceTree(SRC);
const label = (file: string) => relative(SRC, file).replaceAll('\\', '/');

async function importersOf(target: string): Promise<string[]> {
  const importers: string[] = [];
  for (const file of await tree.files()) {
    if ((await tree.importsOf(file)).includes(target)) importers.push(label(file));
  }
  return importers.sort();
}

describe('the ability to create a person', () => {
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

  it('is imported by the people service alone, and that service by its routes and the server', async () => {
    expect(await importersOf(PERSON_IDENTITY)).toEqual(['accounts/people.ts']);
    expect(await importersOf(PEOPLE)).toEqual(['accounts/people-http.ts', 'server.ts']);
    expect(await importersOf(PEOPLE_HTTP)).toEqual(['server.ts']);
  });

  it('exports only its constructor, which returns exactly two operations', () => {
    expect(Object.keys(personIdentityModule)).toEqual(['createPersonIdentity']);
    const port = personIdentityModule.createPersonIdentity(syntheticAuthSettings(), pool);
    expect(Object.keys(port).sort()).toEqual(['create', 'rename']);
  });

  it('is never mounted, reads no environment, prints nothing, sends no email, and never creates a session', async () => {
    const code = await tree.code(PERSON_IDENTITY);
    expect(code).not.toMatch(/\.handler\b|fastify|toNodeHandler|process\.env|dotenv|console\./i);
    expect(code).not.toMatch(/return\s+auth\b|export\s+(const|let)\s+auth\b/);
    expect(code).not.toMatch(/send[A-Z]\w*|transport/);
    expect(code).toMatch(/logger:\s*\{\s*disabled:\s*true\s*\}/);
    expect(code).toMatch(/autoSignIn:\s*false/);
    expect(code).toMatch(/before:\s*async\s*\(\)\s*=>\s*false/);
  });

  it('refuses a password the policy refuses, before Better Auth or the database is asked', async () => {
    const port = personIdentityModule.createPersonIdentity(syntheticAuthSettings(), pool);
    await expect(port.create({ name: 'Synthetic', email: 'person@staff.dromex.invalid', password: 'too short' })).rejects.toThrow(
      /password policy/,
    );
  });

  it('lets the service and its routes log one thing only: the class of an unexpected error', async () => {
    const service = await tree.code(PEOPLE);
    const routes = await tree.code(PEOPLE_HTTP);
    expect(service).not.toMatch(/console\.|\blog\b/);
    expect(routes).not.toMatch(/console\./);
    expect([...routes.matchAll(/log\.\w+\(([^;]*)\);/g)].map((match) => match[1])).toEqual([
      "{ errorName: errorName(error) }, 'a people operation failed'",
    ]);
  });
});
