import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { Device, freshDeviceCode, type Reply } from '../helpers/sharing-device.ts';

/**
 * A phone or laptop of the made-up Owner, for vps/rehearse.sh: the app's own
 * code for signing in, working and sharing, and the real server at the other
 * end. After each step the app is closed; what it knows is in its folder.
 *
 *   device-that-shares.ts <folder> <address> sign-in <code> | load <quantity> | share | compare | send | take | another
 *
 * Says one line, without a key and without a record.
 */
const [folder, address, step, value = ''] = process.argv.slice(2);
if (process.env['GITHUB_ACTIONS'] !== 'true' || folder === undefined || !/^https:\/\/[a-z.]+\.example\.test$/.test(address ?? '')) {
  throw new Error('Only for the rehearsal at GitHub: device-that-shares.ts <folder> <address of the made-up server> <step>');
}
const word = basename(folder);
const file = (name: string) => join(folder, name);
const saved = <Found>(name: string, otherwise: Found) => readFile(file(name), 'utf8').then((text) => JSON.parse(text) as Found, () => otherwise);
const save = (name: string, content: string | Uint8Array) => writeFile(file(name), content, { mode: 0o600 });

await mkdir(folder, { recursive: true });
const code = await freshDeviceCode();
const account = new code.AccountSession({
  store: { read: () => readFile(file('account.json'), 'utf8').catch(() => null), write: (text) => save('account.json', text) },
  platform: word === 'laptop' ? 'windows' : 'android',
  holdsRecords: async () => (await device.rows('SELECT 1 FROM loads LIMIT 1')).length > 0,
  post: async (path, body, credential): Promise<Reply> => {
    try {
      const headers = { 'content-type': 'application/json', ...(credential !== undefined && { authorization: `Device ${credential}` }) };
      const answer = await fetch(`${address}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
      return { kind: 'answer', status: answer.status, body: await answer.json().catch(() => null) };
    } catch {
      return { kind: 'unreachable' };
    }
  },
});
await account.load();
const ask = (question: string, body: unknown) => account.askAsDevice(`/api/device/sharing/${question}`, (body ?? {}) as Record<string, unknown>);
const device = await Device.open(code, account.sharingDevice, () => ask, await readFile(file('records.sqlite')).catch(() => undefined));
for (const [name, text] of await saved<Array<[string, string]>>('preferences.json', [])) device.preferences.set(name, text);

/** As the page "Sharing" says it. */
function shared(): string {
  const { shares, trouble, waiting, refused } = device.engine.current;
  if (!shares) return 'does not share';
  return trouble === null && waiting + refused === 0 ? 'all sent' : `${trouble ?? 'no trouble'}, ${waiting} waiting, ${refused} refused`;
}

async function compared(): Promise<string> {
  const { here, server, different, records } = await device.engine.compare();
  const loads = (where: string) => records.filter((record) => record.table === 'loads' && record.where === where).length;
  return `only here ${here} (${loads('here')} loads), only on the server ${server} (${loads('server')} loads), ${different} different`;
}

const steps: Record<string, () => Promise<string>> = {
  'sign-in': async () => {
    const begun = await account.begin(process.env['DROMEX_OWNER_NAME']!, process.env['DROMEX_OWNER_PASSWORD']!);
    if (!begun.ok) return begun.error!;
    const done = await account.finish(value, `Made-up ${word}`);
    return done.ok ? 'in' : done.error!;
  },
  // The same as the last one, with another quantity.
  load: async () => {
    const [last] = await device.rows<Record<string, string>>('SELECT * FROM loads WHERE driver_profile_id IS NOT NULL ORDER BY rowid DESC LIMIT 1');
    const load = {
      vat: { mode: 'none', ratePercent: '' }, recordDate: new Date().toISOString().slice(0, 10), customerId: last!['customer_id'], projectId: '', destinationAddress: 'Made-up site', itemId: last!['item_id'],
      driverId: last!['driver_profile_id'], truckId: last!['truck_profile_id'], driverName: last!['driver_name'], truckPlate: last!['truck_plate'], quantityMethod: 'direct', requestedQuantityKg: '', emptyWeightKg: '',
      fullWeightKg: '', conversionId: '', directQuantity: value, directUnitId: last!['direct_unit_id'], unitPriceUsd: '80', notes: '', driverSignaturePaths: [],
    };
    await device.does('LoadRepository.confirmLoad', load);
    return 'made';
  },
  share: async () => {
    await device.share();
    return shared();
  },
  compare: compared,
  send: async () => {
    await device.join('send');
    return shared();
  },
  take: async () => {
    await device.join('take');
    return shared();
  },
  // The person says of every number that was given twice: "It is another load".
  another: async () => {
    const asked: string[] = [];
    for (let [question] = await device.engine.questions(); question !== undefined; [question] = await device.engine.questions()) {
      if (question.about !== 'number_taken' || asked.length > 9) return `asked about ${question.about}: ${question.title}`;
      asked.push(/LOAD-\d+/.exec(question.title)?.[0] ?? question.title);
      await device.engine.answer(question.id, { choice: 'another' });
      await device.share();
    }
    return `asked about ${asked.join(' and ')}, ${shared()}`;
  },
};
const said = await steps[step ?? '']!();
await save('records.sqlite', await device.phone.serializeAsync());
await save('preferences.json', JSON.stringify([...device.preferences]));
device.close();
console.log(said);
