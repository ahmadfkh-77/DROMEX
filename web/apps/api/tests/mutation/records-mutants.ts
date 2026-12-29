import { runMutants, type Mutant } from './run-mutants.ts';

/**
 * Shows that the tests of bringing records in, taking them out and giving
 * numbers (DEC-718 steps 4 to 6) are not decoration: a safeguard is taken away
 * on purpose, one at a time, and a test must notice.
 *
 *   node --experimental-strip-types tests/mutation/records-mutants.ts unit
 *   node --experimental-strip-types tests/mutation/records-mutants.ts db
 */

const BRING_IN = 'src/central/bring-in.ts';
const FILE = 'src/central/backup-file.ts';
const CHECK = 'src/central/check-records.ts';
const RECORDS = 'src/central/records.ts';
const LOGOS = 'src/central/logo-folder.ts';
const TAKE_OUT = 'src/central/take-out.ts';
const NUMBERS = 'src/central/numbers.ts';
const COMMAND = 'src/central/records-command.ts';

const mutant = (kind: Mutant['kind'], tests: string[], only: string, name: string, file: string, find: string, replace: string): Mutant => ({ name, kind, file, find, replace, tests, only });
const into = (...rest: [only: string, name: string, file: string, find: string, replace: string]) => mutant('db', ['tests/integration/bring-in.test.ts'], ...rest);
const back = (...rest: [only: string, name: string, file: string, find: string, replace: string]) => mutant('db', ['tests/integration/take-out.test.ts'], ...rest);
const giving = (...rest: [only: string, name: string, file: string, find: string, replace: string]) => mutant('db', ['tests/integration/numbers.test.ts'], ...rest);
const series = (...rest: [only: string, name: string, file: string, find: string, replace: string]) => mutant('unit', ['tests/unit/number-series.test.ts'], ...rest);
const typed = (...rest: [only: string, name: string, file: string, find: string, replace: string]) => mutant('unit', ['tests/unit/records-command.test.ts'], ...rest);

const MUTANTS: Mutant[] = [
  into('a check only', 'a check saves', BRING_IN, 'if (options.checkOnly) {', 'if (false) {'),
  into('a second backup', 'records are added to records', BRING_IN, 'if (await hasRecords(client, tables)) throw', 'if (false) throw'),
  into('two at the same moment', 'two at the same moment do not wait for each other', BRING_IN, `await client.query('SELECT pg_advisory_xact_lock($1)', [ADVISORY_LOCK_KEY]);`, ''),
  into('a lost connection', 'logos of a failed run stay behind', BRING_IN, '    await undoLogos();\n    if (lost)', '    if (lost)'),
  into('very last moment', 'an unknown ending is called "nothing saved"', BRING_IN, 'if (lost && committing) {', 'if (false) {'),
  into('no photo', 'the photos of projects are not counted', BRING_IN, `SELECT 'projects', project_id, count(*) FROM project_media GROUP BY project_id`, `SELECT 'projects', project_id, 0 FROM project_media WHERE 0`),
  into('one value', 'a different value is not noticed', RECORDS, 'if (!Object.is(found[i]![name], row[name])) throw', 'if (false) throw'),
  into('one record', 'a lost record is not noticed', RECORDS, 'if (found.length !== expected.length) throw', 'if (false) throw'),
  into('a newer app', 'the database in the backup is newer', FILE, 'if (inside!.user_version > rules.DATABASE_VERSION) throw', 'if (false) throw'),
  into('a database that still opens', 'damage in the database file is not noticed', FILE, 'if (damage.length > 0) throw', 'if (false) throw'),
  into('links to records', 'a broken link is not counted', CHECK, 'problems.push(...(await brokenLinks(backup.phone, table)));', ''),
  into('values of the wrong kind', 'a day that does not exist', CHECK, `'business.day': 'date', `, ''),
  into('values of the wrong kind', 'a number too large to count', CHECK, 'NOT BETWEEN -9007199254740991 AND 9007199254740991', 'IS NULL'),
  into('a logo that is not', 'a missing logo is not counted', CHECK, 'if (missing > 0)', 'if (false)'),
  into('a logo folder', 'a foreign file in the logo folder is taken for the logo', LOGOS, '      await readLogo(folder, logo);\n', ''),

  back('one value', 'the finished backup is not compared', TAKE_OUT, `values += compareRows(table, records.get(table.name)!, await phoneRows(again.phone, table), 'in the backup');`, 'await phoneRows(again.phone, table);'),
  back('one moment', 'records of two moments get mixed', TAKE_OUT, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', 'BEGIN'),
  back('the counters', 'the phone counts from one again', TAKE_OUT, '  await countOnPhone(client, phone);\n', ''),
  back('a logo that is missing', 'a changed logo is taken out', LOGOS, 'if (sha256(bytes) !== logo.fingerprint) throw', 'if (false) throw'),
  back('without records', 'an empty server gives an empty backup', TAKE_OUT, 'if ([...records.values()].every((rows) => rows.length === 0)) throw', 'if (false) throw'),

  giving('when saves fail', 'a number is kept although the save fails', NUMBERS, '    return printed;\n', "    await client.query('COMMIT');\n    await client.query('BEGIN');\n    return printed;\n"),
  giving('outside a transaction', 'a number is given outside a transaction', NUMBERS, "  await client.query('SAVEPOINT dromex_number');\n  await client.query('RELEASE SAVEPOINT dromex_number');\n", ''),
  giving('already on a document', 'a number typed by hand is given again', NUMBERS, 'if (typed.rows.length > 0) continue;', ''),
  giving('moves it on', 'a number typed by hand does not move the series', NUMBERS, 'Number(parts[3]) + 1]', 'Number(parts[3])]'),
  giving('where the phone was', 'the counter of a stock item stays behind', NUMBERS, "if (kind === 'stock_batch') await client", 'if (false) await client'),
  giving('never to another', 'the server may delete a number that was given', 'src/db/database-users.ts', 'dromex_number_issue: HISTORY', 'dromex_number_issue: PASSING'),

  series('when a counter is behind', 'a counter that is behind repeats a load number', NUMBERS, `atLeast('company_load', prefix!, 0, Number(n) + 1)`, 'undefined'),
  series('yearly numbers', 'a series with yearly numbers starts at one', NUMBERS, 'row.loads + 1', '1'),
  series('all phones', 'the numbers of supplier loads are not looked at', NUMBERS, `(n) => atLeast('supplier_load', 'SUP', 0, Number(n) + 1)`, '() => undefined'),
  series('typed by hand', 'an invoice number typed in small letters is overlooked', NUMBERS, '(\\d{1,12})$/i;', '(\\d{1,12})$/;'),

  typed('never writes over', 'a file is written over', COMMAND, 'if (exists) throw', 'if (false) throw'),
  typed('twice', 'a mistyped new password is taken', COMMAND, `!== password) throw`, `=== '') throw`),
  typed('refuses the database', 'a database on another computer', COMMAND, `!['localhost', '127.0.0.1', '::1'].includes(host)`, 'false'),
  typed('refuses the database', 'the address is judged by its first host', COMMAND, 'const { host } = new Client({ connectionString: address });', 'const host = new URL(address).hostname;'),
  typed('never echoes', 'a refused argument is repeated', COMMAND, 'Unrecognised argument at position ${index + 1}.', 'Unrecognised argument ${argument}.'),
];

runMutants('records', MUTANTS);
