import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/**
 * A version is what runs on the real server. These tests hold the rules by which
 * GitHub makes one (DEC-728): only from the main version, only after green
 * tests, tried on a fresh machine first, and never changed afterwards.
 */

interface Step {
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
}
interface Job {
  needs?: string | string[];
  permissions?: Record<string, string>;
  steps: Step[];
}
interface Workflow {
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  jobs: Record<string, Job>;
}

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../../../../../${path}`, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const text = read('.github/workflows/web-release.yml');
const workflow = parse(text) as Workflow;
const job = (name: string): Job => {
  const found = workflow.jobs[name];
  if (found === undefined) throw new Error(`no job ${name}`);
  return found;
};
const words = (name: string) => job(name).steps.map((step) => step.run ?? '').join('\n');

describe('how a version for the server is made', () => {
  it('starts only with a version number that somebody sets on purpose', () => {
    expect(workflow.on).toEqual({ push: { tags: ['v[0-9]+.[0-9]+.[0-9]+'] } });
  });

  it('goes one step after the other: look, build, try, publish, fetch', () => {
    expect(Object.keys(workflow.jobs)).toEqual(['look', 'build', 'try', 'publish', 'fetch']);
    expect(job('look').needs).toBeUndefined();
    expect(job('build').needs).toBe('look');
    expect(job('try').needs).toBe('build');
    expect(job('publish').needs).toEqual(['build', 'try']);
    expect(job('fetch').needs).toEqual(['build', 'publish']);
    // A step that may fail, or runs in spite of a failure, would let a bad version through.
    expect(text).not.toMatch(/continue-on-error|always\(\)|failure\(\)|\|\| true/);
  });

  it('takes only what is in the main version and has green tests, and never replaces a version', () => {
    expect(words('look')).toContain('git merge-base --is-ancestor "$GITHUB_SHA" origin/main');
    expect(words('look')).toContain('actions/workflows/web-tests.yml/runs?head_sha=$GITHUB_SHA&status=success');
    expect(words('look')).toContain('gh release view "$GITHUB_REF_NAME"');
    expect(words('publish')).not.toMatch(/--clobber|release (edit|delete|upload)/);
  });

  it('gives each step only the rights it needs, and uses no secret of its own', () => {
    expect(workflow.permissions).toEqual({});
    expect(Object.fromEntries(Object.entries(workflow.jobs).map(([name, { permissions }]) => [name, permissions]))).toEqual({
      look: { actions: 'read', contents: 'read' },
      build: { contents: 'read', packages: 'write' },
      try: { contents: 'read' },
      publish: { contents: 'write' },
      fetch: { contents: 'read' },
    });
    expect(text).not.toMatch(/secrets\./);
    // The key of the run is only where it is used, and never on the machine that tries the version.
    for (const name of ['try', 'fetch']) expect(JSON.stringify(job(name))).not.toMatch(/github\.token|docker login/);
  });

  it('names every part with its fingerprint, and uses only exact versions of foreign steps', () => {
    for (const { steps } of Object.values(workflow.jobs)) {
      for (const { uses, with: options } of steps) {
        if (uses === undefined) continue;
        expect(uses).toMatch(/^actions\/checkout@[0-9a-f]{40}$/);
        expect(options?.['persist-credentials']).toBe(false);
      }
    }
    expect(words('build')).toContain('.RepoDigests');
    expect(words('build')).toMatch(/@sha256:\[0-9a-f\]\{64\}/);
  });

  it('publishes where the server looks, and the very file that was tried', () => {
    const source = /^RELEASE_SOURCE=(.+)$/m.exec(read('web/vps/dromex'))![1]!;
    expect(source).toBe('https://github.com/ahmadfkh-77/DROMEX/releases/download');
    expect(words('fetch')).toContain(`vps/try-release.sh "$VERSION" "$FINGERPRINT" ${source}`);
    expect(words('try')).toContain('vps/try-release.sh "$VERSION" "$FINGERPRINT" "file://');
    expect(words('publish')).toContain('sha256sum --check');
  });

  it('is itself tested when it changes', () => {
    const tests = parse(read('.github/workflows/web-tests.yml')) as { on: { push: { paths: string[] } } };
    expect(tests.on.push.paths).toContain('.github/workflows/web-release.yml');
    expect(read('web/vps/rehearse.sh')).toMatch(/^found="\$\(shellcheck .* vps\/try-release\.sh /m);
  });
});
