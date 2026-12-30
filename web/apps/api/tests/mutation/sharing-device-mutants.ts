import { runMutants, type Mutant } from './run-mutants.ts';

/**
 * Shows that the tests of sharing on a phone or laptop (DEC-734, steps 2 to 4)
 * are not decoration: each protection in the app's own code is removed on
 * purpose, one at a time, and a test must notice.
 *
 *   node --experimental-strip-types tests/mutation/sharing-device-mutants.ts unit
 */

type Where = Pick<Mutant, 'kind' | 'tests' | 'only' | 'file'>;
const from =
  (path: string) =>
  (tests: 'device' | 'questions' | 'numbers' | 'same-number', only: string): Where => ({ kind: 'unit', file: `../../../src/${path}`, tests: [`tests/unit/sharing-${tests}.test.ts`], only });
const settling = from('data/sharing/settle.ts');
const noting = from('data/sharing/notes.ts');
const asking = from('data/sharing/questions.ts');
const engine = from('services/sharing/SharingEngine.ts');
const speaking = from('data/sharing/spoken.ts');

runMutants('sharing on a device', [
  {
    name: 'a save that waits disappears when news arrives',
    find: 'for(const packet of again)await doAgain(raw,tables,packet);',
    replace: 'void doAgain;',
    ...settling('device', 'the own save on top of the news'),
  },
  {
    name: 'a save that does not fit is half there',
    find: "fits?'RELEASE sharing_again':'ROLLBACK TO sharing_again; RELEASE sharing_again'",
    replace: "'RELEASE sharing_again'",
    ...settling('device', 'the same plate twice'),
  },
  {
    name: 'a record loses the number that came in the meantime',
    find: 'if(row[column]!==waitingNumber(id))continue;',
    replace: 'continue;',
    ...settling('device', 'has the number as soon as it came'),
  },
  {
    name: 'a load loses the number that came in the meantime',
    find: 'if(numbers)changed={...changed,...numbers};',
    replace: '',
    ...settling('device', 'has the number as soon as it came'),
  },
  {
    name: 'photos of a project go away while the project waits',
    find: "async function photosOut(raw:Raw):Promise<void>{\n",
    replace: "async function photosOut(raw:Raw):Promise<void>{\n  await raw.execAsync('DELETE FROM project_media WHERE project_id NOT IN (SELECT id FROM projects)');\n",
    ...settling('device', 'photos of a project that still waits'),
  },
  {
    name: 'photos do not come back to their record',
    find: '  await photosBack(raw);\n',
    replace: '',
    ...settling('device', 'photos of a project that still waits'),
  },
  {
    name: 'the next save of the same record is refused, because of the own one before it',
    find: 'for(const [table,id,version] of answer.records)became.set(`${table} ${id}`,version);',
    replace: '',
    ...settling('device', 'neither is in the way of the other'),
  },
  {
    name: 'a link that leads nowhere is put in',
    find: 'if(await broken(raw,somethingWent?null:names))throw',
    replace: 'if(false)throw',
    ...settling('device', 'does not fit together'),
  },
  {
    name: 'an own save is out of sight between its answer and the news',
    find: "AND (revision IS NULL OR revision<=?)",
    replace: 'AND (1 OR revision<=?)',
    ...settling('device', 'stays in sight'),
  },
  {
    name: 'a save on top of a waiting one overwrites what somebody else did',
    find: 'if(waiting.has(name)){found.push([table,id,waiting.get(name)!]);continue;}',
    replace: '',
    ...noting('device', 'as if the person had seen'),
  },
  {
    name: 'an open page overwrites the news',
    find: 'onPage.has(name)?onPage.get(name)!:await versionNow(raw,table,id)',
    replace: 'await versionNow(raw,table,id)',
    ...noting('device', 'since before the news'),
  },
  {
    name: 'a new page counts as an old one for ever',
    find: 'looked(){onPage.clear();}',
    replace: 'looked(){}',
    ...noting('device', 'a page opened after the news'),
  },
  {
    name: 'the engine does not say what arrived while a page was open',
    find: 'this.notes!.arrived(before);',
    replace: '',
    ...engine('device', 'since before the news'),
  },
  {
    name: 'a packet is made anew when its answer was lost',
    find: 'if(packet.sent_json!==null)return packet.sent_json;',
    replace: '',
    ...engine('device', 'the save goes in its old form'),
  },
  {
    name: 'a server with another past is not noticed',
    find: "if(page.startAgain){await this.mustCompare();throw new Stop('compare');}",
    replace: '',
    ...engine('device', 'a backup of the server was put back'),
  },
  {
    name: 'a device that must compare goes on by itself',
    find: "if(state.must_compare===1)throw new Stop('compare');",
    replace: '',
    ...engine('device', 'a backup of the server was put back'),
  },
  {
    name: 'two versions of the app are mixed',
    find: "if(page.databaseVersion!==DATABASE_VERSION)throw new Stop(page.databaseVersion>DATABASE_VERSION?'update_app':'update_server');",
    replace: '',
    ...engine('device', 'another version of the app'),
  },
  {
    name: 'a device that signed in again keeps the code of the old one',
    find: 'if(device!==state.device){',
    replace: 'if(false){',
    ...engine('device', 'gives the device a new code'),
  },
  {
    name: 'what builds on a refused save is sent',
    find: "const held=heldBack(packets,packet=>packet.state==='refused');",
    replace: 'const held=new Set<PacketRow>();',
    ...engine('device', 'only what builds on it waits too'),
  },
  {
    name: 'one save the server cannot read stops all the others',
    find: "status===400||status===413||status===422||errorOf(said)==='packet_changed'?",
    replace: 'false?',
    ...engine('questions', 'can be left out or tried again'),
  },
  {
    name: 'a logo is fetched each time',
    find: 'if(files.has(fingerprint))continue;',
    replace: '',
    ...engine('device', 'is fetched once'),
  },
  {
    name: 'counting photos stops the records',
    find: 'await this.tellPhotos().catch(()=>{});',
    replace: 'await this.tellPhotos();',
    ...engine('numbers', 'never hold up the records'),
  },
  {
    name: 'a question nobody has to be asked is asked',
    find: 'while(await this.alone(raw=>answerByItself(raw,this.notes!.tables,this.deps.newId,this.deps.preferences)));',
    replace: 'while(false);',
    ...engine('questions', 'both cancelled the same thing'),
  },
  {
    name: 'a question comes before this device has what it is about',
    find: "packet.state==='refused'&&await canSee(raw,packet)",
    replace: "packet.state==='refused'",
    ...asking('questions', 'comes up only when this device has'),
  },
  {
    name: 'a cancellation of one of two counts for both',
    find: '      if(different.length)return false;\n',
    replace: '',
    ...asking('questions', 'when only one of them cancelled'),
  },
  {
    name: 'a person is asked about something both typed the same',
    find: "Object.keys(row).filter(column=>column!=='updated_at'&&row[column]!==server[column])",
    replace: "['asked']",
    ...asking('questions', 'when both typed the same'),
  },
  {
    name: 'something is still asked when nothing stands in the way',
    find: "await isFreeNow(raw,tables,packet)?'mine':",
    replace: '',
    ...asking('questions', 'when nothing stands in the way now'),
  },
  {
    name: 'an answer makes a mixture of two lists',
    find: '  await putInOrder(raw,tables);\n',
    replace: '',
    ...asking('questions', 'is never a mixture'),
  },
  {
    name: 'two versions of a load have the same number',
    find: "added.push({...row,version:await nextVersion(row['load_id']!)});",
    replace: 'added.push(row);',
    ...asking('questions', 'keeps every version of both'),
  },
  {
    name: 'a load made here keeps a truck that is not there',
    find: 'await changeLater(raw,packet,packets,moved,',
    replace: 'await changeLater(raw,packet,[],moved,',
    ...asking('questions', 'is one truck, and the load made here'),
  },
  {
    name: 'photos of the own report go away',
    find: '  await movePhotos(raw,table,from,to);\n  return moved(rows);',
    replace: '  return moved(rows);',
    ...asking('questions', 'stays the report of that day'),
  },
  {
    name: 'later saves keep the wrong plate',
    find: 'await changeLater(raw,packet,packets,change,record=>record);\n    return change(rows);',
    replace: 'return change(rows);',
    ...asking('questions', 'or another truck, with the right plate'),
  },
  {
    name: 'a plate that is in the list is taken again',
    find: 'if(keyText(keyOf(table,there))!==key&&await sharedRule(raw,table,fixed(row),there))throw',
    replace: 'if(false)throw',
    ...asking('questions', 'or another truck, with the right plate'),
  },
  {
    name: 'a name is corrected, and its key is not',
    find: 'table.columns.includes(`${column}_key`)&&{',
    replace: 'false&&{',
    ...asking('questions', 'a name that is also a key'),
  },
  {
    name: 'money that was taken twice can only be thrown away',
    find: "if(moneyFor(rows,about).length)question.choices=['theirs','in_advance'];",
    replace: 'if(moneyFor(rows,about).length);',
    ...asking('questions', 'the second payment can be left out'),
  },
  {
    name: 'a load that was paid elsewhere is asked about as a second payment',
    find: "question.about='still_paid';",
    replace: "question.about='paid_twice';",
    ...asking('questions', 'cannot be cancelled over money'),
  },
  {
    name: 'the server is told of a question it never heard of',
    find: "const answers=ONLY_HERE.has(packet.reason??'')?null:",
    replace: 'const answers=',
    ...asking('questions', 'can be left out or tried again'),
  },
  {
    name: 'a page saves the words instead of the number that came',
    find: 'await numberOf(db,id)??waitingNumber(id)',
    replace: 'waitingNumber(id)',
    ...speaking('numbers', 'still open when the number came'),
  },
  {
    name: 'words from before the app was closed stand for nothing',
    find: 'if(found.some(words=>!records.has(words)))await readAgain();',
    replace: '',
    ...speaking('numbers', 'after the app was closed in between'),
  },
  {
    name: 'a page shows what the database keeps for a number that waits',
    find: 'for(const row of rows)read(row);return rows;',
    replace: 'return rows;',
    ...speaking('numbers', 'is never the text the database keeps'),
  },
  {
    name: 'a device that shares no longer gives numbers a second time',
    ...from('data/sharing/leave.ts')('device', 'counts on by itself'),
    find: 'if(shared)await countAfterServer(db);',
    replace: '',
  },
  {
    name: 'Needs Attention counts what was sent long ago',
    ...from('data/repositories/SqliteWorkspaceRepository.ts')('device', 'counts what really waits'),
    find: 'CASE WHEN EXISTS(SELECT 1 FROM sharing_state) THEN',
    replace: 'CASE WHEN 0 THEN',
  },
  {
    name: 'a new device has to send its empty settings',
    ...from('data/sharing/compare.ts')('device', 'has nothing to send'),
    find: 'isAsTheAppMadeIt(table.name,row)||',
    replace: '',
  },
  {
    name: 'what a person changed on a new device is lost',
    ...from('data/sharing/sharedTables.ts')('device', 'what a person already changed'),
    find: "row['updated_at']===row['created_at']",
    replace: 'true',
  },
  {
    name: 'an answer about one record throws away all that a device sends back',
    ...from('data/sharing/questions.ts')('same-number', 'when the person leaves out'),
    find: 'rows=everything?await whatStays(raw,tables,packet,rows)??[]:[];',
    replace: 'rows=[];',
  },
  {
    name: 'a measurement that has to be done again takes the batch with it',
    ...from('data/sharing/questions.ts')('same-number', 'has to be done again'),
    find: 'const own=isWorkedOut(packet,[name,id,version])?[]:',
    replace: 'const own=',
  },
  {
    name: 'a question about something that was taken away long ago never comes',
    ...from('services/sharing/SharingEngine.ts')('same-number', 'taken away on the server before'),
    find: '          await this.alone(hasEverything);\n',
    replace: '',
  },
  {
    name: 'a transaction number that was given twice stays',
    ...from('data/sharing/questions.ts')('same-number', 'transaction number that was given twice'),
    find: "await hasTransactionTwice(raw,packet)?'another':",
    replace: '',
  },
  {
    name: 'a device counts from the beginning again',
    ...from('data/sharing/compare.ts')('same-number', 'stand in the way of the next load'),
    find: 'await useCode(raw,code,own.rows);',
    replace: 'await useCode(raw,code);',
  },
  {
    name: 'a logo is never sent to a server that lost it',
    ...from('data/sharing/compare.ts')('same-number', 'with a logo that the old copy'),
    find: "  await raw.runAsync('DELETE FROM sharing_logos WHERE uri NOT IN (SELECT value FROM json_each(?))',JSON.stringify(logosIn(server.rows)));\n",
    replace: '',
  },
  {
    name: 'a cancelled fill is sent, although it can never change',
    ...from('data/sharing/compare.ts')('same-number', 'a cancelled one never changes again'),
    find: "      if(IS_FINAL[table.name]?.(other)){note(row,'different');continue;}\n",
    replace: '',
  },
  {
    name: 'the same logo counts as a difference',
    ...from('data/sharing/compare.ts')('device', 'the same logo in files with other names'),
    find: '&&samePicture(mine[column]!,other[column]!)',
    replace: '&&false',
  },
]);
