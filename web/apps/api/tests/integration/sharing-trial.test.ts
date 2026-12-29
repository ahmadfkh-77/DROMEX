import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Fastify from 'fastify';
import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createAppSite } from '../../src/app-site/app-site.ts';
import { createDesk } from '../../src/app-site/desk.ts';
import { createLogos } from '../../src/app-site/logos.ts';
import type { AppRules } from '../../src/central/app-rules.ts';
import { openBackup } from '../../src/central/backup-file.ts';
import { bringIn } from '../../src/central/bring-in.ts';
import { registerRouteAccessGuard } from '../../src/routeAccess.ts';
import { registerSharingRoutes } from '../../src/sharing/sharing-http.ts';
import { createSharing } from '../../src/sharing/sharing.ts';
import { migrateAuthSchema } from '../helpers/auth-fixtures.ts';
import { createEphemeralDatabase, type EphemeralDatabase } from '../helpers/db.ts';
import { backupOf, MADE_UP_PASSWORD } from '../helpers/made-up-backup.ts';
import { emptyPhoneDatabase, freshAppRules } from '../helpers/phone-schema.ts';
import { calls, COMPANY, ZONE, type Do } from '../helpers/sharing.ts';
import { Device, freshDeviceCode, type DeviceCode, type Door } from '../helpers/sharing-device.ts';
import { FIRST_DAY, plant, trial, type World } from '../helpers/sharing-trial.ts';

/**
 * The big trial with the real server (DEC-734, step 5): its addresses, its
 * database with the server's own key, the website, and the records of a phone's
 * backup file. The same without a database is in
 * `tests/unit/sharing-trial.test.ts`. Every record is made up.
 */

const [FIRST, MANY, STEPS] = (process.env['DROMEX_TRIAL'] ?? '1,3,150').split(',').map(Number) as [number, number, number];
const OWNER = 'the_owner';
const zone = process.env['TZ'];
let rules: AppRules;
let code: DeviceCode;
let ready: EphemeralDatabase;
const cleanUp: Array<() => unknown> = [];

beforeAll(async () => {
  process.env['TZ'] = ZONE;
  [rules, code, ready] = await Promise.all([freshAppRules(), freshDeviceCode(), createEphemeralDatabase()]);
  const master = new Pool({ connectionString: ready.uri });
  await migrateAuthSchema(master);
  await master.query(`INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES ($1, $1, $1 || '@synthetic.invalid', TRUE, now(), now())`, [OWNER]);
  await master.end();
});
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date(FIRST_DAY) }));
afterEach(async () => {
  for (const each of cleanUp.splice(0).reverse()) await each();
  vi.useRealTimers();
});
afterAll(async () => {
  if (zone === undefined) delete process.env['TZ'];
  else process.env['TZ'] = zone;
  await ready?.drop();
});

async function realWorld(): Promise<World & { mirror: Device }> {
  const database = await createEphemeralDatabase(ready);
  const master = new Pool({ connectionString: database.uri });
  const pool = new Pool({ connectionString: database.serverUri });
  for (const each of [master, pool]) each.on('error', () => undefined);
  const folder = await mkdtemp(join(tmpdir(), 'dromex-logos-'));
  cleanUp.push(() => database.drop(), () => master.end(), () => pool.end(), () => rm(folder, { recursive: true, force: true }));

  // The records of a phone, from its backup file.
  const phone = await emptyPhoneDatabase(rules);
  await phone.execAsync(COMPANY);
  await plant(calls(rules, phone));
  const backup = await openBackup(await backupOf(rules, phone, []), MADE_UP_PASSWORD, rules);
  const { saved, problems } = await bringIn({ master, backup, logoFolder: folder, checkOnly: false });
  expect([saved, problems]).toEqual([true, []]);
  backup.phone.close();
  phone.close();

  const start = async () => {
    const desk = createDesk({ pool, rules: async () => rules });
    const logos = createLogos({ pool, folder });
    const app = Fastify();
    registerRouteAccessGuard(app);
    registerSharingRoutes(app, {
      sharing: createSharing({ pool, desk, logos }),
      devices: { holder: async (deviceId) => ({ deviceId, account: { id: OWNER, name: 'Synthetic Owner', isOwner: true } }) },
    });
    await app.ready();
    return { app, site: createAppSite({ pool, desk, logos }), stop: async () => void (await app.close(), desk.close()) };
  };
  let server = await start();
  cleanUp.push(() => server.stop());

  const registered = new Map<string, string>();
  const deviceIdOf = async (name: string) => {
    if (!registered.has(name)) {
      const { rows } = await master.query<{ id: string }>(
        `INSERT INTO dromex_device (user_id, name, platform, credential_generation, current_credential_hash) VALUES ($1, $2, 'android', 1, $3) RETURNING id`,
        [OWNER, name, createHash('sha256').update(name).digest()],
      );
      registered.set(name, rows[0]!.id);
    }
    return registered.get(name)!;
  };
  const door = (name: string): Door => async (question, body) => {
    const headers = { authorization: `Device ${await deviceIdOf(name)}` };
    const answer = await server.app.inject({ method: 'POST', url: `/api/device/sharing/${question}`, headers, payload: body as object });
    if (answer.statusCode >= 400 && answer.statusCode !== 409) throw new TypeError(`The server said ${answer.statusCode} to ${question}: ${answer.body} ${JSON.stringify(body).slice(0, 2000)}`);
    return { kind: 'answer', status: answer.statusCode, body: answer.json() };
  };

  const does: Do = async (call, ...args) => {
    const [recordClass, method] = call.split('.') as [string, string];
    return JSON.parse(JSON.stringify((await server.site.call({ userId: OWNER }, { id: randomUUID(), recordClass, method, args, timeZone: ZONE })) ?? null));
  };

  /** Somebody who only reads, always with the internet: how this test looks into the server with the words of SQLite. */
  const mirror = await Device.open(code, 'mirror', door);
  await mirror.join();
  cleanUp.push(() => mirror.close());
  let newcomers = 0;
  return {
    door,
    mirror,
    website: (action) => action(does),
    rows: async (sql) => {
      await mirror.share();
      return mirror.rows(sql);
    },
    // What a new phone gets that joins now, straight from the tables of the server.
    everything: async () => {
      const newcomer = await Device.open(code, `newcomer ${(newcomers += 1)}`, door);
      await newcomer.join();
      const all = await newcomer.everything();
      newcomer.close();
      return all;
    },
    restart: async () => {
      await server.stop();
      server = await start();
    },
  };
}

describe('weeks of work on a phone, a laptop and the website, with the real server', () => {
  it.each(Array.from({ length: MANY }, (_, at) => FIRST + at))('end with the same records everywhere (%i)', async (seed) => {
    const began = performance.now();
    const world = await realWorld();
    const { packets, questions, done } = await trial(code, world, seed, STEPS);
    expect(await world.mirror.everything()).toEqual(await world.everything());
    const work = [...done.values()].reduce((sum, times) => sum + times, 0);
    console.log(`TRIAL ${seed}: ${work} pieces of work, ${packets} saves sent, ${[...questions.values()].reduce((sum, times) => sum + times, 0)} questions, ${Math.round((performance.now() - began) / 1000)} s`);
    expect(packets).toBeGreaterThan(20);
  }, 600_000);
});
