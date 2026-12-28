import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/**
 * A version is what runs on the real server. These tests hold the rules by which
 * GitHub makes one (DEC-728): only from the main version, only after green
 * tests, tried on a fresh machine first, and never changed afterwards. On the
 * branch release-trial the same steps are practised, and nothing is published.
 */

interface Step {
  if?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
}
interface Job {
  if?: string;
  needs?: string | string[];
  permissions?: Record<string, string>;
  outputs?: Record<string, string>;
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
  it('starts only with a version number that somebody sets on purpose, or as a trial', () => {
    expect(workflow.on).toEqual({ push: { tags: ['v[0-9]+.[0-9]+.[0-9]+'], branches: ['release-trial'] } });
  });

  it('never publishes a trial, and leaves out no check for a real version', () => {
    const REAL = "github.ref_type == 'tag'";
    expect(job('publish').if).toBe(REAL);
    // Only what makes no sense for a trial: these three checks, and publishing. "fetch" waits for "publish".
    const conditions = Object.entries(workflow.jobs).flatMap(([name, { if: whole, steps }]) => [...(whole === undefined ? [] : [[name, whole]]), ...steps.filter((step) => step.if !== undefined).map((step) => [name, step.if])]);
    expect(conditions).toEqual([['look', REAL], ['look', REAL], ['look', REAL], ['publish', REAL]]);
    // A trial has a number of its own that no server ever asks for.
    expect(words('build')).toContain('if [ "$GITHUB_REF_TYPE" = tag ]; then version="${GITHUB_REF_NAME#v}"; else version="0.0.$GITHUB_RUN_NUMBER"; fi');
  });

  it('prepares the rules of the app before the server is built, like the tests do', () => {
    // Version 1.0.0 was never made, because this was missing (run 1).
    const tests = parse(read('.github/workflows/web-tests.yml')) as Workflow;
    const builders = [...Object.entries(workflow.jobs), ...Object.entries(tests.jobs)].filter(([, { steps }]) => steps.some(({ run }) => /apps\/api\/Dockerfile|rehearse(-server-package)?\.sh/.test(run ?? '')));
    expect(builders.map(([name]) => name)).toEqual(['build', 'server-package', 'server-life']);
    for (const [name, { steps }] of builders) {
      const at = (part: string | RegExp) => steps.findIndex(({ run, uses }) => (run ?? uses ?? '').search(part) >= 0);
      const order = [at(/^actions\/setup-node@/), at(/^npm ci\b/), at('npm run build:rules --workspace @dromex/api'), at(/apps\/api\/Dockerfile|rehearse(-server-package)?\.sh/)];
      expect(order[0], name).toBeGreaterThan(0);
      expect(order, name).toEqual([...order].sort((a, b) => a - b));
      expect(steps[order[0]!]!.with?.['node-version'], name).toBe(/^FROM node:([\d.]+)-/m.exec(read('web/apps/api/Dockerfile'))![1]);
    }
    // Foreign packages run before the key to the place of the parts is there, and come from no cache.
    const steps = job('build').steps.map(({ run }) => run ?? '');
    expect(steps.findIndex((run) => run.includes('npm run build:rules'))).toBeLessThan(steps.findIndex((run) => run.includes('docker login')));
    expect(text).not.toMatch(/cache:/);
  });

  it('goes one step after the other: look, build, try and update, publish, fetch', () => {
    expect(Object.keys(workflow.jobs)).toEqual(['look', 'build', 'try', 'update', 'publish', 'fetch']);
    expect(job('look').needs).toBeUndefined();
    expect(job('build').needs).toBe('look');
    expect(job('try').needs).toBe('build');
    expect(job('update').needs).toEqual(['look', 'build']);
    expect(job('publish').needs).toEqual(['build', 'try', 'update']);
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
      update: { contents: 'read' },
      publish: { contents: 'write' },
      fetch: { contents: 'read' },
    });
    expect(text).not.toMatch(/secrets\./);
    // The key of the run is only where it is used, and never on the machine that tries the version.
    for (const name of ['try', 'update', 'fetch']) expect(JSON.stringify(job(name))).not.toMatch(/github\.token|docker login/);
  });

  it('names every part with its fingerprint, and uses only exact versions of foreign steps', () => {
    for (const { steps } of Object.values(workflow.jobs)) {
      for (const { uses, with: options } of steps) {
        if (uses === undefined) continue;
        expect(uses).toMatch(/^actions\/(checkout|setup-node)@[0-9a-f]{40}$/);
        if (uses.startsWith('actions/checkout@')) expect(options?.['persist-credentials']).toBe(false);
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

  it('is first tried as the next step after the version that runs on the real server', () => {
    // The newest version that is published is the one the Owner has.
    expect(words('look')).toContain('gh release view --json tagName --jq .tagName');
    expect(job('look').outputs).toEqual({ before: '${{ steps.before.outputs.version }}' });
    const step = job('update').steps.find(({ run }) => run?.includes('try-release.sh'))!;
    expect(step.env?.['BEFORE']).toBe('${{ needs.look.outputs.before }}');
    expect(step.run).toContain('vps/try-release.sh "$VERSION" "$FINGERPRINT" "file://$RUNNER_TEMP/versions" "$BEFORE"');
    const script = read('web/vps/try-release.sh');
    expect(script).toContain('sudo dromex update "$version" "$fingerprint"');
    // The real one is fetched from where the server got it, and not built again.
    expect(script).toContain('from=https://github.com/ahmadfkh-77/DROMEX/releases/download');
  });

  it('is itself tested when it changes', () => {
    const tests = parse(read('.github/workflows/web-tests.yml')) as { on: { push: { paths: string[] } } };
    expect(tests.on.push.paths).toContain('.github/workflows/web-release.yml');
    expect(read('web/vps/rehearse.sh')).toMatch(/^found="\$\(shellcheck .* vps\/try-release\.sh /m);
  });
});
