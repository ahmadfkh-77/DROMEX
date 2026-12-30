import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { MadeUpServer } from '../helpers/sharing.ts';
import { Device, freshDeviceCode, MadeUpHub, type DeviceCode } from '../helpers/sharing-device.ts';
import { dice, FIRST_DAY, JOBS, plant } from '../helpers/sharing-trial.ts';

/**
 * Days of random work on two devices and on the website, and in the middle an
 * old copy of the server is put back (OQ-216). Everybody works on before the
 * devices have sent back what they still have, and every question gets a random
 * answer. At the end all have the same records, and nothing is gone but what
 * somebody left out. DROMEX_PUT_BACK="101,40" plays 40 others.
 */

const [FIRST, MANY] = (process.env['DROMEX_PUT_BACK'] ?? '1,8').split(',').map(Number) as [number, number];
const CONCRETE = 'a load of concrete';

let code: DeviceCode;
const asked = new Set<string>();
const zone = process.env['TZ'];

beforeAll(async () => {
  process.env['TZ'] = 'Asia/Beirut';
  code = await freshDeviceCode();
}, 60_000);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(FIRST_DAY) });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
afterAll(() => {
  if (zone === undefined) delete process.env['TZ'];
  else process.env['TZ'] = zone;
});

describe('an old copy of the server is put back in the middle of the work', () => {
  it.each(Array.from({ length: MANY }, (_, at) => FIRST + at))('and nothing is lost (%i)', async (seed) => {
    const chance = dice(seed);
    vi.spyOn(Math, 'random').mockImplementation(dice(seed + 5_000_000).roll);
    const hub = new MadeUpHub(await MadeUpServer.start(code, plant));
    const devices = [await Device.open(code, '1', (id) => hub.door(id)), await Device.open(code, '2', (id) => hub.door(id))];
    for (const device of devices) await device.join();

    let now = FIRST_DAY;
    const work = async (only?: string) => {
      const device = devices[chance.upTo(3)];
      now += chance.upTo(40) * 60_000;
      vi.setSystemTime(new Date(now));
      const job = JOBS[only ?? chance.one(Object.keys(JOBS))]!;
      const day = new Date(now - chance.upTo(3) * 86_400_000).toISOString().slice(0, 10);
      try {
        if (device) await job({ does: device.does, rows: device.rows, device }, chance, day);
        else await hub.website((does) => job({ does, rows: (sql) => hub.server.copy.phone.getAllAsync(sql), device: null }, chance, day));
      } catch (cause) {
        // The app says that this does not go, such as cancelling something twice.
        if (cause instanceof TypeError) throw cause;
      }
      return device;
    };
    const many = async (times: number, loads: number, sends: boolean) => {
      for (let time = 0; time < times; time += 1) {
        const device = await work(chance.roll() < loads ? CONCRETE : undefined);
        if (sends && chance.roll() < 0.6) await device?.share();
      }
    };

    await many(25, 0, true);
    for (const device of devices) await device.share();
    const copy = await hub.server.copy.phone.serializeAsync();
    await many(30, 0.25, true);
    await hub.putBack(copy);
    devices[0]!.id = '11';
    devices[1]!.id = '12';

    /** Also what waits, and is not on the page as long as a question is open. */
    const loadsOf = async (device: Device) => {
      const waiting = (await device.rows<{ rows: string }>("SELECT rows_json AS rows FROM sharing_packets WHERE state <> 'saved'")).flatMap(({ rows }) => JSON.parse(rows) as Array<{ table: string; added?: Array<{ id: string }> }>);
      return new Set([...(await device.rows<{ id: string }>('SELECT id FROM loads')), ...waiting.filter(({ table }) => table === 'loads').flatMap(({ added }) => added ?? [])].map(({ id }) => id));
    };
    const known = new Set<string>();
    const remember = async () => {
      for (const { id } of await hub.server.copy.phone.getAllAsync<{ id: string }>('SELECT id FROM loads')) known.add(id);
      for (const device of devices) for (const id of await loadsOf(device)) known.add(id);
    };
    await many(12, 0.4, false);
    await remember();

    const answerAll = async (device: Device) => {
      await device.share();
      if (device.engine.current.trouble === 'compare') await device.join('send');
      for (let round = 0; round < 60; round += 1) {
        const questions = await device.engine.questions();
        if (questions.length === 0) return;
        const question = chance.one(questions);
        const choice = question.about === 'number_taken' && chance.roll() < 0.8 ? 'another' : chance.one(question.choices);
        asked.add(question.about);
        expect(question.about, question.title).not.toBe('not_possible');
        const before = await loadsOf(device);
        try {
          await device.engine.answer(question.id, { choice, ...(choice === 'corrected' && { text: `${question.correct!.value} ${chance.upTo(999)}`.slice(0, 40) }) });
        } catch (cause) {
          if (cause instanceof TypeError) throw cause;
        }
        const after = await loadsOf(device);
        const gone = [...before].filter((id) => !after.has(id));
        // Only "it is the same load, entered twice" takes one away, and only that one.
        expect(gone.length, `${question.title}: ${choice}`).toBeLessThanOrEqual(question.about === 'number_taken' && (choice === 'same' || choice === 'mine') ? 1 : 0);
        for (const id of gone) known.delete(id);
        await device.share();
      }
      expect(await device.engine.questions()).toEqual([]);
    };
    for (const device of chance.roll() < 0.5 ? devices : [...devices].reverse()) {
      await answerAll(device);
      if (chance.roll() < 0.5) await work(CONCRETE);
      await remember();
    }
    for (let round = 0; round < 4; round += 1) for (const device of devices) await answerAll(device);

    const all = await hub.everything();
    for (const device of devices) {
      expect(device.engine.current).toMatchObject({ waiting: 0, refused: 0, trouble: null });
      const own = await device.everything();
      for (const table of new Set([...Object.keys(all), ...Object.keys(own)])) expect(own[table], `${table} on ${device.id}`).toEqual(all[table]);
    }
    const there = new Set((await hub.server.copy.phone.getAllAsync<{ id: string }>('SELECT id FROM loads')).map(({ id }) => id));
    expect([...known].filter((id) => !there.has(id))).toEqual([]);
    for (const number of ['load_number', 'transaction_number']) expect(await hub.server.copy.phone.getAllAsync(`SELECT ${number} FROM loads GROUP BY 1 HAVING count(*) > 1 OR ${number} IS NULL`)).toEqual([]);
    expect(hub.broken).toEqual([]);
    for (const device of devices) device.close();
  }, 30_000);

  it('and people were asked about more than numbers', () => {
    expect([...asked]).toContain('number_taken');
    expect(asked.size).toBeGreaterThan(1);
  });
});
