import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

import { TEST_BASE_URL, TEST_TRUSTED_ORIGIN, UNREACHABLE_DATABASE_URL, syntheticSecret } from '../helpers/auth-settings.ts';

/**
 * The server as the container starts it: a real Node process, its own
 * environment, and nothing of this test process. Every value is synthetic.
 */

const SERVER_ENTRY = fileURLToPath(new URL('../../src/server.ts', import.meta.url));
// Node 24 strips types by default, as the container runs it. Node 22 (the
// Windows development host) needs the flag, or every child fails before
// reaching DROMEX code.
const STRIP_TYPES = Number(process.versions.node.split('.')[0]) < 23 ? ['--experimental-strip-types'] : [];

/**
 * Runtime compatibility (checkpoint 4D). The container runs the API with plain
 * Node, which strips types but refuses syntax that needs transformation, such
 * as TypeScript parameter properties. Vitest transpiles sources, so only a
 * real Node process can prove the production import path loads.
 */
describe('runtime compatibility of the production import path', { timeout: 60_000 }, () => {
  const MODULES = [
    'src/server.ts',
    'src/auth/owner-recovery.ts',
    'src/setup/setup-command.ts',
    'src/backup/backup-command.ts',
    'src/central/records-command.ts',
    // The Owner's typed commands do not load these yet. They have to work the day they do.
    'src/provisioning/owner-provisioning.ts',
    'src/provisioning/owner-lost-recovery.ts',
    'src/provisioning/terminal-recovery.ts',
  ];

  it.each(MODULES)('%s loads under plain Node type stripping', async (module) => {
    const target = fileURLToPath(new URL(`../../${module}`, import.meta.url));
    const script = `import(${JSON.stringify(pathToFileURL(target).href)}).then(() => console.log('LOADS'), (error) => console.log('REFUSED ' + error.code))`;
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(process.execPath, [...STRIP_TYPES, '--input-type=module', '-e', script], {
        env: { PATH: process.env['PATH'] ?? '' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let text = '';
      child.stdout.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
      child.stderr.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
      child.once('error', reject);
      child.once('exit', () => resolve(text));
    });
    expect(output).toContain('LOADS');
    expect(output).not.toContain('ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX');
  });
});

/**
 * The real entry point, as the container runs it. The child receives only the
 * variables listed here (never this process's environment), so an ambient
 * setting on the test machine cannot change the result.
 */
describe('the API process entry point', { timeout: 120_000 }, () => {
  async function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
      const probe = createServer();
      probe.once('error', reject);
      probe.listen(0, '127.0.0.1', () => {
        const address = probe.address();
        probe.close(() => resolve(typeof address === 'object' && address !== null ? address.port : 0));
      });
    });
  }

  function environment(port: number, extra: Record<string, string> = {}): Record<string, string> {
    return {
      PATH: process.env['PATH'] ?? '',
      ...(process.platform === 'win32' ? { SystemRoot: process.env['SystemRoot'] ?? 'C:\\Windows' } : {}),
      DATABASE_URL: UNREACHABLE_DATABASE_URL,
      API_HOST: '127.0.0.1',
      API_PORT: String(port),
      DROMEX_ENVIRONMENT: 'test',
      DROMEX_AUTH_SECRETS: `1:${syntheticSecret()}`,
      DROMEX_AUTH_BASE_URL: TEST_BASE_URL,
      DROMEX_AUTH_TRUSTED_ORIGINS: TEST_TRUSTED_ORIGIN,
      ...extra,
    };
  }

  interface EntryResult {
    code: number | null;
    output: string;
    health: number | null;
  }

  /** Runs the entry point until it exits or listens; a listening server is probed once and stopped. */
  async function runEntry(env: Record<string, string>, port: number): Promise<EntryResult> {
    const child = spawn(process.execPath, [...STRIP_TYPES, SERVER_ENTRY], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let health: number | null = null;

    return new Promise<EntryResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error(`the API process neither exited nor listened in time:\n${output}`));
      }, 60_000);
      let probing = false;

      const onData = (chunk: Buffer) => {
        output += chunk.toString('utf8');
        if (!probing && output.includes('Server listening')) {
          probing = true;
          void fetch(`http://127.0.0.1:${port}/health`)
            .then((response) => {
              health = response.status;
            })
            .catch(() => {
              health = -1;
            })
            .finally(() => child.kill('SIGTERM'));
        }
      };
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
      child.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        resolve({ code, output, health });
      });
    });
  }

  function expectRefused(result: EntryResult, secrets: string[]): void {
    expect(result.health, result.output).toBeNull();
    expect(result.code, result.output).toBe(1);
    expect(result.output).toMatch(/^The API cannot start: /m);
    expect(result.output).not.toMatch(/\n\s+at /);
    expect(result.output).not.toContain('Server listening');
    for (const secret of secrets) expect(result.output).not.toContain(secret);
  }

  it('starts, answers /health while the database cannot be reached, and knows nothing about email', async () => {
    const port = await freePort();
    const result = await runEntry(environment(port, { RESEND_API_KEY: 'left-over-value', DROMEX_EMAIL_TRANSPORT: 'resend' }), port);

    expect(result.health, result.output).toBe(200);
    expect(result.output).not.toMatch(/email|left-over-value/i);
  });

  it('refuses to start without a setting it needs, naming the setting only', async () => {
    const port = await freePort();
    const secret = syntheticSecret();
    const result = await runEntry(environment(port, { DROMEX_AUTH_SECRETS: secret }), port);

    expectRefused(result, [secret]);
    expect(result.output).toContain('DROMEX_AUTH_SECRETS');
  });
});
