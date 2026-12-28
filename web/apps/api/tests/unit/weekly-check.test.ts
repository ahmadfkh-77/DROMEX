import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { databaseRepair, doorRepairs, nodeRepair, packageRepairs, versionsOf } from '../../tools/look-for-repairs.ts';

/**
 * Nobody of us reads every day whether a part of the server has a known
 * weakness, so GitHub looks once a week and sends the Owner an email when
 * something must be repaired (DEC-495, DEC-732). What it cannot read is an
 * alarm too: silence must always mean that everything was looked at.
 */

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../../../../../${path}`, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

const release = (version: string, security: boolean) => ({ version, date: '2026-01-01', security });

describe('Node', () => {
  const INDEX = [release('v26.1.0', true), release('v24.24.0', true), release('v24.23.0', false), release('v24.22.3', true), release('v24.20.0', false), release('v22.30.0', true)];

  it('needs a repair when a later version of the same line repairs a weakness', () => {
    expect(nodeRepair('24.20.0', INDEX)).toMatch(/Node 24\.20\.0.*24\.24\.0/);
    expect(nodeRepair('24.23.0', INDEX)).toMatch(/24\.24\.0/);
  });

  it('is good when later versions only bring something new, or belong to another line', () => {
    expect(nodeRepair('24.24.0', INDEX)).toBeNull();
    expect(nodeRepair('24.24.0', [release('v24.25.0', false), ...INDEX])).toBeNull();
  });

  it('compares numbers, not letters', () => {
    expect(nodeRepair('24.9.0', [release('v24.10.0', true), release('v24.9.0', false)])).toMatch(/24\.10\.0/);
    expect(nodeRepair('24.10.0', [release('v24.10.0', false), release('v24.9.0', true)])).toBeNull();
  });

  it.each([['nothing', []], ['another answer', { error: 'busy' }], ['a list without our line', [release('v26.1.0', true)]]])('does not take %s for good news', (_what, answer) => {
    expect(() => nodeRepair('24.24.0', answer)).toThrow(/Node/);
  });
});

describe('PostgreSQL', () => {
  const LIST = [{ major: '18', latestMinor: '7', supported: true }, { major: '17', latestMinor: '9', supported: true }];

  it('needs a repair when there is a later version of the same line, or none any more', () => {
    expect(databaseRepair('18.6', LIST)).toMatch(/PostgreSQL 18\.6.*18\.7/);
    expect(databaseRepair('18.7', LIST)).toBeNull();
    expect(databaseRepair('18.9', [{ major: '18', latestMinor: '10', supported: true }])).toMatch(/18\.10/);
    expect(databaseRepair('18.7', [{ major: '18', latestMinor: '7', supported: false }])).toMatch(/no repairs any more/);
  });

  it.each([['nothing', []], ['another answer', {}], ['no number', [{ major: '18', supported: true }]]])('does not take %s for good news', (_what, answer) => {
    expect(() => databaseRepair('18.7', answer)).toThrow(/PostgreSQL/);
  });
});

describe('the front door', () => {
  it('needs a repair when a known weakness is in our version', () => {
    expect(doorRepairs('2.11.9', [])).toEqual([]);
    expect(doorRepairs('2.11.9', [{ ghsa_id: 'GHSA-aaaa', severity: 'high', summary: 'Made up' }])).toEqual([expect.stringMatching(/Caddy 2\.11\.9.*GHSA-aaaa.*high/)]);
  });

  it('does not take another answer for good news', () => {
    expect(() => doorRepairs('2.11.9', { message: 'API rate limit exceeded' })).toThrow(/Caddy/);
  });
});

describe('the packages', () => {
  const report = (vulnerabilities: Record<string, string>) => ({
    auditReportVersion: 2,
    vulnerabilities: Object.fromEntries(Object.entries(vulnerabilities).map(([name, severity]) => [name, { name, severity }])),
    metadata: { dependencies: { total: 300 } },
  });

  it('need a repair for every weakness in what runs on the server, and for a heavy one in our tools', () => {
    expect(packageRepairs(report({}), report({}))).toEqual([]);
    expect(packageRepairs(report({ fastify: 'low' }), report({ fastify: 'low', vitest: 'moderate' }))).toEqual([expect.stringMatching(/fastify.*low/)]);
    expect(packageRepairs(report({}), report({ vitest: 'moderate' }))).toEqual([]);
    expect(packageRepairs(report({}), report({ vite: 'critical', 'source-map-js': 'high' }))).toEqual([expect.stringMatching(/vite.*critical/), expect.stringMatching(/source-map-js.*high/)]);
  });

  it.each([
    ['an error', { error: { code: 'ENOAUDIT' } }],
    ['an empty answer', {}],
    ['a list of no packages at all', { ...report({}), metadata: { dependencies: { total: 0 } } }],
  ])('do not take %s for good news', (_what, answer) => {
    expect(() => packageRepairs(answer, report({}))).toThrow(/npm/);
    expect(() => packageRepairs(report({}), answer)).toThrow(/npm/);
  });
});

describe('our own versions', () => {
  it('are read from where they are really chosen', () => {
    const ours = versionsOf(read);
    expect(ours).toEqual({ node: expect.stringMatching(/^24\.\d+\.\d+$/), database: expect.stringMatching(/^18\.\d+$/), door: expect.stringMatching(/^2\.\d+\.\d+$/) });
    expect(() => versionsOf(() => 'FROM scratch')).toThrow(/version/);
  });

  // The tests prove nothing about the server if they run with other versions.
  it('are the same in the package, in the tests and in the practice', () => {
    const { node, database } = versionsOf(read);
    const places = ['web-tests', 'web-release', 'web-demo', 'web-weekly'].map((name) => `.github/workflows/${name}.yml`);
    places.push('web/apps/api/Dockerfile', 'web/apps/web/Dockerfile', 'web/docker/docker-compose.dev.yml', 'web/docker/rehearse-server-package.sh', 'web/vps/rehearse.sh', 'web/apps/api/tests/setup/global-setup.ts');
    for (const place of places) {
      const text = read(place);
      expect(new Set([...text.matchAll(/(?:\bnode:|node-version: '|Node\.js )(\d+\.\d+\.\d+)/g)].map((found) => found[1])), place).toEqual(new Set(/\.yml$|Dockerfile$/.test(place) && !place.includes('compose') ? [node] : []));
      for (const [, found] of text.matchAll(/postgres:(\d+\.\d+)-trixie/g)) expect(found, place).toBe(database);
    }
    expect(read('web/apps/api/tests/setup/global-setup.ts')).toContain(`postgres:${database}-trixie`);
  });
});

describe('the weekly look at GitHub', () => {
  const text = read('.github/workflows/web-weekly.yml');
  const workflow = parse(text) as {
    on: { schedule: { cron: string }[]; push: { branches: string[]; paths: string[] }; workflow_dispatch: unknown };
    permissions: Record<string, string>;
    jobs: Record<string, { permissions?: unknown; steps: { uses?: string; run?: string; with?: Record<string, unknown>; 'continue-on-error'?: boolean }[] }>;
  };

  it('comes by itself every week, and is tried when it changes', () => {
    expect(workflow.on.schedule).toEqual([{ cron: expect.stringMatching(/^\d+ \d+ \* \* [1-5]$/) }]);
    expect(Object.keys(workflow.on)).toContain('workflow_dispatch');
    expect(workflow.on.push.branches).toEqual(['verify/**']);
    expect(workflow.on.push.paths).toEqual(['web/apps/api/tools/look-for-repairs.ts', '.github/workflows/web-weekly.yml']);
  });

  it('may only read, installs nothing, and cannot fail quietly', () => {
    expect(workflow.permissions).toEqual({ contents: 'read' });
    expect(Object.values(workflow.jobs).map((job) => job.permissions)).toEqual([undefined]);
    const steps = Object.values(workflow.jobs).flatMap((job) => job.steps);
    for (const { uses } of steps) if (uses !== undefined) expect(uses).toMatch(/^actions\/(checkout|setup-node)@[0-9a-f]{40}$/);
    expect(steps.find(({ uses }) => uses?.startsWith('actions/checkout@'))?.with?.['persist-credentials']).toBe(false);
    expect(text).not.toMatch(/secrets\.|npm (ci|install)|npx|continue-on-error|\|\| true/);
    expect(steps.map(({ run }) => run ?? '').join('\n')).toContain('tools/look-for-repairs.ts');
  });
});
