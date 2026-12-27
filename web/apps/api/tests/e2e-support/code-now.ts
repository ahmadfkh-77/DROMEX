import { readFile, writeFile } from 'node:fs/promises';

import { TotpSequence } from '../helpers/totp.ts';

/**
 * The authenticator app of the made-up Owner, for vps/rehearse.sh. Says a code
 * that is good now and that it never said before: DROMEX takes each one once.
 */
const [app, newKey] = process.argv.slice(2);
if (process.env['GITHUB_ACTIONS'] !== 'true' || app === undefined) throw new Error('Only for the rehearsal at GitHub: code-now.ts <file of the app> [<new key>]');
let { key, used } = JSON.parse(await readFile(app, 'utf8').catch(() => '{"key":"","used":[]}')) as { key: string; used: string[] };
if (newKey && newKey !== key) [key, used] = [newKey, []];
const codes = new TotpSequence(key);
let code = await codes.next();
while (used.includes(code)) code = await codes.next();
await writeFile(app, JSON.stringify({ key, used: [...used, code] }), { mode: 0o600 });
console.log(code);
