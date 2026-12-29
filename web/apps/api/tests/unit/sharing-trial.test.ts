import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { MadeUpServer } from '../helpers/sharing.ts';
import { freshDeviceCode, MadeUpHub, type DeviceCode } from '../helpers/sharing-device.ts';
import { FIRST_DAY, JOBS, plant, trial, type Report, type World } from '../helpers/sharing-trial.ts';

/**
 * The big trial without PostgreSQL (DEC-734, step 5). The same with the real
 * server is in `tests/integration/sharing-trial.test.ts`. More, or a fault once
 * more: DROMEX_TRIAL="first number,how many,steps".
 */

const [FIRST, MANY, STEPS] = (process.env['DROMEX_TRIAL'] ?? '13,6,150').split(',').map(Number) as [number, number, number];
let code: DeviceCode;
const zone = process.env['TZ'];
const reports: Report[] = [];

beforeAll(async () => {
  code = await freshDeviceCode();
}, 60_000);
beforeEach(() => {
  process.env['TZ'] = 'Asia/Beirut';
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(FIRST_DAY) });
});
afterEach(() => {
  vi.useRealTimers();
  if (zone === undefined) delete process.env['TZ'];
  else process.env['TZ'] = zone;
});

async function madeUpWorld(): Promise<World & { close(): void }> {
  const server = await MadeUpServer.start(code, plant);
  const hub = new MadeUpHub(server);
  return {
    door: (device) => hub.door(device),
    website: (action) => hub.website(action),
    everything: hub.everything,
    rows: (sql) => server.copy.phone.getAllAsync(sql),
    restart: async () => undefined,
    close: () => server.close(),
  };
}

describe('weeks of work on a phone, a laptop and the website', () => {
  it.each(Array.from({ length: MANY }, (_, at) => FIRST + at))('end with the same records everywhere (%i)', async (seed) => {
    const world = await madeUpWorld();
    reports.push(await trial(code, world, seed, STEPS));
    world.close();
  }, 240_000);

  it('were really about everything', () => {
    const total = (of: (report: Report) => Map<string, number>) => {
      const all = new Map<string, number>();
      for (const report of reports) for (const [what, times] of of(report)) all.set(what, (all.get(what) ?? 0) + times);
      return new Map([...all].sort());
    };
    const done = total((report) => report.done);
    if (process.env['DROMEX_TRIAL'] !== undefined) console.log(done, total((report) => report.questions), total((report) => report.said), reports.map((report) => report.packets));
    if (MANY < 6) return;
    expect(Object.keys(JOBS).filter((name) => !done.has(name))).toEqual([]);
    expect([...total((report) => report.questions).keys()].map((each) => each.split(':')[0])).toEqual(expect.arrayContaining(['added_twice', 'changed_twice', 'paid_twice']));
  });
});
