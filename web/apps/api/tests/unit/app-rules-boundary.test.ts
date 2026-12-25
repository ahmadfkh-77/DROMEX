import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { APP_RULES_FILE } from '../../src/central/app-rules.ts';
import { buildAppRules, bundleAppCode, type AppCodeBundle } from '../../tools/build-app-rules.ts';

// DEC-718 (2): what may go into the app's rules on the server, and that the
// built file is never edited or committed.

const REPOSITORY = fileURLToPath(new URL('../../../../../', import.meta.url));
const git = (...args: string[]) => promisify(execFile)('git', ['-C', REPOSITORY, ...args]).then((result) => result.stdout.trim());

let folder: string;
let bundle: AppCodeBundle;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'dromex-app-rules-boundary-'));
  bundle = await buildAppRules(join(folder, 'app-rules.mjs'));
}, 60_000);

afterAll(() => rm(folder, { recursive: true, force: true }));

/** Tries to build one line of code as if it were part of the server's list. */
async function build(code: string): Promise<AppCodeBundle> {
  const entry = join(folder, `entry-${Math.random().toString(36).slice(2)}.mjs`);
  await writeFile(entry, code);
  return bundleAppCode(entry, `${entry}.out.mjs`);
}

describe('what goes into the app\'s rules on the server', () => {
  it('is only the app\'s records, rules and backup format, and three small packages', () => {
    expect([...new Set(bundle.files.map((file) => file.split('/').slice(0, file.startsWith('src/services/') ? 3 : 2).join('/')))].sort()).toEqual([
      'src/data',
      'src/domain',
      'src/services/backup',
    ]);
    expect(bundle.packages.filter((name) => !['@noble/ciphers', '@noble/hashes', 'fflate'].includes(name))).toEqual([]);
  });

  it('refuses anything that belongs to the phone', async () => {
    await expect(build("export * from '@app/src/data/repositories/SqliteBackupRepository';")).rejects.toThrow(/may not use "(expo|react-native)/);
    await expect(build("export * from '@app/src/config/server';")).rejects.toThrow('may not use "src/config/server');
    await expect(build("export * from 'better-auth';")).rejects.toThrow('may not use "better-auth"');
  }, 60_000);

  it('uses the same versions of those packages as the phone app', async () => {
    const versions = async (lock: string, folders: string[]) => {
      const { packages } = JSON.parse(await readFile(join(REPOSITORY, lock), 'utf8')) as { packages: Record<string, { version: string; integrity: string } | undefined> };
      return ['fflate', '@noble/ciphers', '@noble/hashes'].map((name) => {
        const found = folders.map((each) => packages[`${each}node_modules/${name}`]).find((entry) => entry !== undefined);
        return [name, found?.version, found?.integrity];
      });
    };
    expect(await versions('web/package-lock.json', ['apps/api/', ''])).toEqual(await versions('package-lock.json', ['']));
  });

  it('is never committed', async () => {
    const file = fileURLToPath(APP_RULES_FILE);
    expect(await git('check-ignore', '--', file)).not.toBe('');
    expect(await git('ls-files', '--', file)).toBe('');
  });

  it('is tested on GitHub whenever the app\'s part of it changes', async () => {
    const workflow = await readFile(join(REPOSITORY, '.github/workflows/web-tests.yml'), 'utf8');
    const watched = [...workflow.slice(0, workflow.indexOf('workflow_dispatch')).matchAll(/^\s+- '([^']+)\/\*\*'$/gm)].map((match) => `${match[1]}/`);
    expect(bundle.files.length).toBeGreaterThan(20);
    expect(bundle.files.filter((file) => !watched.some((each) => file.startsWith(each)))).toEqual([]);
  });
});
