/**
 * The website on this computer, for trying the screens: the built files, the
 * front door's own rules for a page, and the app's record classes on a database
 * in the memory. There is no PostgreSQL and no real sign-in here (any password
 * and the code 123456), and everything is gone when it stops. The tests at
 * GitHub use this one too, and then the real server.
 *
 *   node tests/practice-server.ts [--made-up] [--port 5180]
 */
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import { isAppCall } from '../../apps/api/src/app-site/calls.ts';
import { loadAppRules } from '../../apps/api/src/central/app-rules.ts';
import { openPhoneDatabase, type PhoneDatabase } from '../../apps/api/src/central/phone-database.ts';

const built = new URL('../built/', import.meta.url);
const port = Number(process.argv[process.argv.indexOf('--port') + 1]) || 5180;
const TYPES: Readonly<Record<string, string>> = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', png: 'image/png', jpg: 'image/jpeg' };

const caddy = await readFile(new URL('../../vps/Caddyfile', import.meta.url), 'utf8');
const PAGE_RULES = /DROMEX_APP_ADDRESS\} \{[\s\S]*?Content-Security-Policy "([^"]+)"/.exec(caddy)![1]!;

const rules = await loadAppRules();
let phone: PhoneDatabase;
if (process.argv.includes('--made-up')) {
  // One of the app's scripts would otherwise also write its backup into a folder.
  process.env['VITEST'] = 'no';
  const { MADE_UP_PASSWORD, scriptedBackup } = await import('../../apps/api/tests/helpers/made-up-backup.ts');
  const contents = rules.decodeBackupArchive(await rules.decryptBackupBytes(await scriptedBackup('large'), MADE_UP_PASSWORD));
  phone = openPhoneDatabase(rules.openableImage((contents as unknown as { databaseBytes: Uint8Array }).databaseBytes));
} else phone = openPhoneDatabase();
await rules.migrateDatabase(phone);

const settings = new Map<string, string>([['dromex.receipt-qr-key.v1', 'a'.repeat(64)]]);
const logos = new Map<string, Buffer>();
const answers = new Map<string, unknown>();
/** Who is signed in, by the cookie of the browser. */
const signedIn = new Set<string>();
let last: Promise<unknown> = Promise.resolve();

type Records = Record<string, (...args: unknown[]) => Promise<unknown>>;
async function call({ recordClass, method, args }: { recordClass: string; method: string; args: unknown[] }): Promise<unknown> {
  const Repository = (rules as unknown as Record<string, new (db: PhoneDatabase, preferences: object) => Records>)[`Sqlite${recordClass}`]!;
  const preferences = { getItem: async (name: string) => settings.get(name) ?? null, setItem: async (name: string, value: string) => void settings.set(name, value) };
  const given = args.map((arg) => ((arg as { dromexLeftOut?: boolean } | null)?.dromexLeftOut === true ? undefined : arg));
  return new Repository(phone, preferences)[method]!(...given);
}

async function bodyOf(request: IncomingMessage): Promise<never> {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  return JSON.parse(Buffer.concat(parts).toString() || '{}') as never;
}

const PERSON = { user: { id: 'made-up', name: 'Made-up Owner', email: 'owner@example.com' }, isOwner: true };

async function answer(request: IncomingMessage, path: string, response: ServerResponse): Promise<[number, unknown]> {
  const post = request.method === 'POST';
  const visitor = /practice=([\w-]+)/.exec(request.headers.cookie ?? '')?.[1] ?? '';
  if (post && path === '/api/auth/sign-in/email') return ((await bodyOf(request)) as { password: string }).password === 'wrong' ? [401, { error: 'unauthenticated' }] : [200, { mfaRequired: true }];
  if (post && path === '/api/auth/two-factor/verify-totp') {
    if (((await bodyOf(request)) as { code: string }).code !== '123456') return [401, { error: 'unauthenticated' }];
    const name = randomUUID();
    signedIn.add(name);
    response.setHeader('set-cookie', `practice=${name}; HttpOnly; SameSite=Strict; Path=/`);
    return [200, { authenticated: true }];
  }
  if (!signedIn.has(visitor)) return [401, { error: 'unauthenticated' }];
  if (post && path === '/api/auth/sign-out') return signedIn.delete(visitor), [200, { signedOut: true }];
  if (path === '/api/session') return [200, PERSON];
  if (path === '/api/app/settings') {
    if (post) for (const [name, value] of ((await bodyOf(request)) as { changes: Array<[string, string | null]> }).changes) value === null ? settings.delete(name) : settings.set(name, value);
    return [200, post ? { saved: true } : { settings: Object.fromEntries(settings) }];
  }
  if (post && path === '/api/app/logos') {
    const bytes = Buffer.from(((await bodyOf(request)) as { picture: string }).picture, 'base64');
    const name = `${createHash('sha256').update(bytes).digest('hex')}.${bytes[0] === 0x89 ? 'png' : 'jpg'}`;
    logos.set(name, bytes);
    return [200, { address: `/api/app/logos/${name}` }];
  }
  if (post && path === '/api/app/call') {
    // As over the internet, where no answer is there at once.
    await new Promise((done) => setTimeout(done, 40 + Math.random() * 80));
    // As on the real server: the app's own list for a cloud is thrown away.
    await phone.execAsync('DELETE FROM sync_outbox');
    const asked = (await bodyOf(request)) as { id: string; recordClass: string; method: string; args: unknown[] };
    if (!isAppCall(asked.recordClass, asked.method)) return console.log('NOT ON THE LIST', asked.recordClass, asked.method), [404, { error: 'not_found' }];
    if (!answers.has(asked.id)) {
      const turn = last.then(() => call(asked));
      last = turn.catch(() => undefined);
      answers.set(asked.id, turn.then((result) => [200, { result }], (cause: Error) => (Object.getPrototypeOf(cause) === Error.prototype ? [422, { error: 'refused', message: cause.message }] : (console.log(asked.recordClass, asked.method, cause), [500, { error: 'internal_error' }]))));
    }
    return (await answers.get(asked.id)) as [number, unknown];
  }
  return [404, { error: 'not_found' }];
}

function send(response: ServerResponse, status: number, type: string, bytes: Buffer): void {
  const small = gzipSync(bytes);
  response.writeHead(status, { 'content-type': type, 'content-encoding': 'gzip', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'content-security-policy': PAGE_RULES }).end(small);
}

createServer(async (request, response) => {
  const path = new URL(request.url!, 'http://localhost').pathname;
  try {
    if (path.startsWith('/api/app/logos/') && logos.has(path.slice(15))) return send(response, 200, TYPES[path.split('.').pop()!]!, logos.get(path.slice(15))!);
    if (path.startsWith('/api/')) {
      const [status, data] = await answer(request, path, response);
      return send(response, status, 'application/json; charset=utf-8', Buffer.from(JSON.stringify(data)));
    }
    const file = path === '/' ? 'index.html' : /^\/(assets\/[\w.-]+|icon\.png)$/.exec(path)?.[1];
    if (file === undefined) return send(response, 404, 'text/plain; charset=utf-8', Buffer.from('Not here.'));
    send(response, 200, TYPES[file.split('.').pop()!]!, await readFile(fileURLToPath(new URL(file, built))));
  } catch (cause) {
    console.log(path, cause);
    if (!response.headersSent) response.writeHead(500).end();
  }
}).listen(port, '127.0.0.1', () => console.log(`Ready: http://127.0.0.1:${port}`));
