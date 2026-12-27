import { writeFile } from 'node:fs/promises';

import { MADE_UP_PASSWORD, scriptedBackup } from '../helpers/made-up-backup.ts';

/** Writes a backup of a phone with made-up records, for vps/rehearse.sh. Says its password, which is as made up as the rest. */
const [target] = process.argv.slice(2);
if (process.env['GITHUB_ACTIONS'] !== 'true' || target === undefined) throw new Error('Only for the rehearsal at GitHub: made-up-backup.ts <new file>');
// One of the app's scripts makes a file by itself when it is not inside a test.
process.env['VITEST'] = 'true';
await writeFile(target, await scriptedBackup('large'), { flag: 'wx', mode: 0o600 });
console.log(MADE_UP_PASSWORD);
