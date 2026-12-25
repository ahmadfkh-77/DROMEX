import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { Pool } from 'pg';
import type { TestProject } from 'vitest/node';

import { createDatabaseUsers, type DatabasePasswords } from '../../src/db/database-users.ts';
import { syntheticSecret } from '../helpers/auth-settings.ts';

declare module 'vitest' {
  interface ProvidedContext {
    /** The administrator of the throwaway PostgreSQL. Makes and drops databases, nothing else. */
    testDatabaseUri: string;
    /** The three users of DEC-718, made once per run because users belong to the whole PostgreSQL. */
    databasePasswords: DatabasePasswords;
    databaseContainer: string;
  }
}

/** The local development service. Tests must never touch it. */
const DEVELOPMENT_PORT = '5433';
const DEVELOPMENT_DATABASE = 'dromex_dev';

/**
 * Fails loudly rather than letting a misconfiguration write into development
 * data. A test suite that silently runs against the development database is
 * far worse than one that refuses to start.
 */
export function assertNotDevelopmentDatabase(uri: string): void {
  const parsed = new URL(uri);

  if (parsed.port === DEVELOPMENT_PORT) {
    throw new Error(
      `Refusing to run tests against port ${DEVELOPMENT_PORT}: that is the development database.`,
    );
  }

  if (parsed.pathname.replace(/^\//, '') === DEVELOPMENT_DATABASE) {
    throw new Error(
      `Refusing to run tests against database "${DEVELOPMENT_DATABASE}": that is the development database.`,
    );
  }
}

let container: StartedPostgreSqlContainer | undefined;

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  container = await new PostgreSqlContainer('postgres:18.6-trixie')
    .withDatabase('dromex_test')
    .withUsername('dromex_test')
    .withPassword('dromex_test_local_only')
    .start();

  const uri = container.getConnectionUri();
  assertNotDevelopmentDatabase(uri);

  const passwords = { master: syntheticSecret(), server: syntheticSecret(), reader: syntheticSecret() };
  const admin = new Pool({ connectionString: uri, max: 1 });
  await createDatabaseUsers(admin, passwords);
  await admin.end();

  project.provide('testDatabaseUri', uri);
  project.provide('databasePasswords', passwords);
  project.provide('databaseContainer', container.getId());

  return async () => {
    await container?.stop();
  };
}
