import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Looks whether a part of the server has a known weakness that is repaired in a
 * later version (DEC-495, DEC-732). GitHub runs it once a week
 * (web-weekly.yml); when it fails, GitHub sends the Owner an email.
 *
 *   node tools/look-for-repairs.ts
 *
 * It only reads public lists, and changes and installs nothing. A list that
 * cannot be read, or looks different from before, is an alarm too.
 */

const HOW = 'Make a new version of the server.';

export interface Versions {
  node: string;
  database: string;
  door: string;
}

/** Read where they are chosen for the real server. */
export function versionsOf(read: (path: string) => string): Versions {
  const find = (path: string, pattern: RegExp): string => {
    const found = pattern.exec(read(path))?.[1];
    if (found === undefined) throw new Error(`There is no version in ${path}.`);
    return found;
  };
  return {
    node: find('web/apps/api/Dockerfile', /^FROM node:(\d+\.\d+\.\d+)-[a-z-]+$/m),
    database: find('.github/workflows/web-release.yml', /^ +database=postgres:(\d+\.\d+)-[a-z]+$/m),
    door: find('web/apps/web/Dockerfile', /^FROM caddy:(\d+\.\d+\.\d+)-/m),
  };
}

const numbers = (version: string): number[] => version.replace(/^v/, '').split('.').map(Number);

function isLater(one: string, other: string): boolean {
  const [a, b] = [numbers(one), numbers(other)];
  const at = a.findIndex((part, index) => part !== b[index]);
  return at !== -1 && a[at]! > b[at]!;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const listOf = (answer: unknown, who: string): Record<string, unknown>[] => {
  if (!Array.isArray(answer) || !answer.every(isObject)) throw new Error(`The list of ${who} could not be understood.`);
  return answer;
};

export function nodeRepair(ours: string, answer: unknown): string | null {
  const line = `v${ours.split('.')[0]}.`;
  const same = listOf(answer, 'Node').filter((each) => typeof each['version'] === 'string' && each['version'].startsWith(line));
  if (same.length === 0) throw new Error(`The list of Node has no version ${line}x.`);
  const repairs = same.filter((each) => each['security'] === true && isLater(each['version'] as string, ours)).map((each) => each['version'] as string);
  if (repairs.length === 0) return null;
  const newest = repairs.reduce((best, each) => (isLater(each, best) ? each : best));
  return `Node ${ours} has known weaknesses. They are repaired in ${newest.slice(1)}. ${HOW}`;
}

export function databaseRepair(ours: string, answer: unknown): string | null {
  const [major, minor] = ours.split('.');
  const line = listOf(answer, 'PostgreSQL').find((each) => each['major'] === major);
  if (line === undefined || !/^\d+$/.test(String(line['latestMinor']))) throw new Error(`The list of PostgreSQL has no version ${major}.`);
  if (line['supported'] !== true) return `PostgreSQL ${major} gets no repairs any more. ${HOW}`;
  // Each of these small versions holds repairs, and nothing else.
  return Number(line['latestMinor']) > Number(minor) ? `PostgreSQL ${ours} is old. The repairs are in ${major}.${String(line['latestMinor'])}. ${HOW}` : null;
}

export function doorRepairs(ours: string, answer: unknown): string[] {
  return listOf(answer, 'Caddy').map((each) => `Caddy ${ours} has a known weakness: ${String(each['ghsa_id'])} (${String(each['severity'])}). ${HOW}`);
}

function weaknessesOf(answer: unknown): { name: string; severity: string }[] {
  const found = isObject(answer) ? answer['vulnerabilities'] : undefined;
  const counted = isObject(answer) && isObject(answer['metadata']) && isObject(answer['metadata']['dependencies']) ? answer['metadata']['dependencies']['total'] : 0;
  if (!isObject(found) || !(Number(counted) > 0)) throw new Error('The answer of npm about the packages could not be understood.');
  return Object.entries(found).map(([name, each]) => ({ name, severity: isObject(each) ? String(each['severity']) : 'unknown' }));
}

/** In what runs on the server every weakness counts. Our tools never meet a stranger, so there only a heavy one does. */
export function packageRepairs(server: unknown, everything: unknown): string[] {
  const onServer = weaknessesOf(server);
  const names = new Set(onServer.map(({ name }) => name));
  const tools = weaknessesOf(everything).filter(({ name, severity }) => !names.has(name) && !['info', 'low', 'moderate'].includes(severity));
  return [
    ...onServer.map(({ name, severity }) => `The package ${name} on the server has a known weakness (${severity}). ${HOW}`),
    ...tools.map(({ name, severity }) => `The package ${name}, one of our tools, has a known weakness (${severity}). Take a later version of it.`),
  ];
}

async function listFrom(address: string, key?: string): Promise<unknown> {
  const headers = { 'user-agent': 'look-for-repairs', ...(key === undefined ? {} : { authorization: `Bearer ${key}` }) };
  for (let tried = 1; ; tried += 1) {
    try {
      const reply = await fetch(address, { headers, signal: AbortSignal.timeout(30_000) });
      if (!reply.ok) throw new Error(`answer ${reply.status}`);
      return await reply.json();
    } catch (cause) {
      if (tried === 3) throw new Error(`${new URL(address).host} did not give its list (${(cause as Error).message}).`, { cause });
      await new Promise((done) => setTimeout(done, tried * 5_000));
    }
  }
}

/**
 * Asks with the list of the packages alone. What the server gets is chosen as in
 * its Dockerfile. The website for the daily work also has packages of the phone
 * app in it: those are not looked at here.
 * npm ends with 1 when it found something, so only its
 * words count.
 */
function askNpm(...only: string[]): unknown {
  const { stdout, stderr } = spawnSync(['npm', 'audit', '--json', '--package-lock-only', ...only].join(' '), { cwd: fileURLToPath(new URL('../../../', import.meta.url)), encoding: 'utf8', shell: true, timeout: 120_000, maxBuffer: 50_000_000 });
  try {
    return JSON.parse(stdout) as unknown;
  } catch {
    throw new Error(`npm did not answer: ${stderr.trim().split('\n').at(-1) ?? ''}`);
  }
}

async function main(): Promise<void> {
  const ours = versionsOf((path) => readFileSync(fileURLToPath(new URL(`../../../../${path}`, import.meta.url)), 'utf8').replaceAll('\r\n', '\n'));
  const looks: [string, () => Promise<(string | null)[]>][] = [
    ['Node', async () => [nodeRepair(ours.node, await listFrom('https://nodejs.org/dist/index.json'))]],
    ['PostgreSQL', async () => [databaseRepair(ours.database, await listFrom('https://www.postgresql.org/versions.json'))]],
    ['Caddy', async () => doorRepairs(ours.door, await listFrom(`https://api.github.com/advisories?ecosystem=go&affects=github.com/caddyserver/caddy/v2@${ours.door}`, process.env['GH_TOKEN']))],
    ['the packages', async () => packageRepairs(askNpm('--omit=dev', '--omit=optional'), askNpm())],
  ];
  // All at the same time, because each waits for somebody else.
  const seen = await Promise.all(looks.map(async ([what, look]): Promise<[string, string[]]> => {
    try {
      return [what, (await look()).filter((each) => each !== null)];
    } catch (cause) {
      return [what, [`It could not be looked at. ${(cause as Error).message}`]];
    }
  }));
  let bad = false;
  for (const [what, found] of seen) {
    for (const each of found) console.log(`::error title=${what}::${each}`);
    if (found.length === 0) console.log(`${what}: good`);
    bad ||= found.length > 0;
  }
  console.log(bad ? 'Something must be repaired.' : `Everything is up to date: Node ${ours.node}, PostgreSQL ${ours.database}, Caddy ${ours.door} and the packages.`);
  process.exitCode = bad ? 1 : 0;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) await main();
