import {dayInWords,detailsOf,differencesOf,kindOf,mainOf,thingOf,valueInWords,type RecordRow,type SharingAnswer,type SharingQuestion,type WaitingSave} from '../../domain/sharing';
import {inWords} from '../../domain/waitingNumber';
import type {BitumenPreferenceStore} from '../repositories/BitumenRepository';
import {raiseVersions,versionNow,type NotedVersion} from './notes';
import {mentions,withoutThese,type RecordName} from './leaveOut';
import {isNumberRule,numberAgain,numberIn,transactionsAgain} from './numberAgain';
import {keyOf,keyText,quoted,type Raw,type RecordVersion,type Row,type SharedTable,type TableRows,type Value} from './rows';
import {numberOf,settle,type Tables} from './settle';
import {isRecordTable,MAY_BE_REMOVED,PART_OF,WORKED_OUT} from './sharedTables';
import {NUMBERED,WAITING} from './waitingNumbers';

/**
 * DEC-734. What the server could not decide alone, in the words of the person, and what becomes of the save after the
 * answer. Until there is one, the save stays as it was made here, and nothing on the server is touched.
 */

type Packet={place:number;id:string;made_at:string;rows_json:string;records_json:string;sent_json:string|null;state:string;reason:string|null;about_json:string|null};
const PACKETS="SELECT place,id,made_at,rows_json,records_json,sent_json,state,reason,about_json FROM sharing_packets WHERE state<>'saved' ORDER BY place";
const rowsOf=(packet:Pick<Packet,'rows_json'>)=>JSON.parse(packet.rows_json) as TableRows[];
const anyRow=(rows:TableRows)=>rows.added?.[0]??rows.changed?.[0];

/**
 * The saves that cannot go before a refused one is answered, because they would be refused too: they change the same
 * record, or they speak of a record that was added there.
 */
export function heldBack<T extends Pick<Packet,'records_json'|'rows_json'>>(packets:readonly T[],isRefused:(packet:T)=>boolean):Set<T>{
  const records=new Set<string>(),added:string[]=[],held=new Set<T>();
  for(const packet of packets){
    const own=JSON.parse(packet.records_json) as NotedVersion[],refused=isRefused(packet);
    if(!refused){
      if(!own.some(([table,id])=>records.has(`${table} ${id}`))&&!added.some(id=>packet.rows_json.includes(id)))continue;
      held.add(packet);
    }
    for(const [table,id,version] of own){records.add(`${table} ${id}`);if(version===null)added.push(JSON.stringify(id),`:${id}`);}
  }
  return held;
}

async function titleOf(raw:Raw,rows:readonly TableRows[],between:string):Promise<{title:string;table:string}>{
  const main=mainOf(rows);
  if(!main)return{title:'Record',table:''};
  const row=anyRow(main);
  let details=row?detailsOf(main.table,row):[];
  // A payment says for what it was.
  if(main.table==='payment_entries'&&row)details=[...details.slice(0,1),`for ${await nameOf(raw,'loads',row['load_id'])??await nameOf(raw,'quarry_purchases',row['quarry_purchase_id'])??await nameOf(raw,'fuel_movements',row['fuel_movement_id'])??'an opening balance'}`];
  return{title:inWords(details.length?`${kindOf(main.table)}${between}${details.join(' · ')}`:kindOf(main.table)),table:main.table};
}

export async function readWaiting(raw:Raw,most=20):Promise<WaitingSave[]>{
  const found:WaitingSave[]=[];
  for(const packet of (await raw.getAllAsync<Packet>(PACKETS)).filter(each=>each.state==='waiting').slice(0,most))found.push({id:packet.id,madeAt:packet.made_at,title:(await titleOf(raw,rowsOf(packet),' · ')).title});
  return found;
}

export async function describeRecords(raw:Raw,tables:Tables,records:ReadonlyArray<{table:string;id:string}>):Promise<string[]>{
  const found:string[]=[];
  for(const {table,id} of records){
    const row=await raw.getFirstAsync<Row>(`SELECT * FROM "${table}" WHERE "${tables.get(table)!.keys[0]}"=?`,id),moment=row&&(row['confirmed_at']??row['delivered_at']??row['created_at']);
    const details=row?[row['purchase_number'],...detailsOf(table,row),/^\d{4}-\d\d-\d\dT/.test(String(moment))?dayInWords(localDay(new Date(String(moment)))):null].filter(value=>value!==null&&value!==undefined):[];
    found.push(inWords([kindOf(table),...new Set(details)].join(' · ')));
  }
  return found;
}
const localDay=(date:Date)=>`${date.getFullYear()}-${date.getMonth()+1}-${date.getDate()}`;

const NAMES=['load_number','purchase_number','batch_number','name','plate','title','label','name_en','item_name','work_date','equipment_name','party_name'];
/** What a person calls the record with this ID. */
async function nameOf(raw:Raw,table:string,id:Value|undefined):Promise<string|null>{
  if(id===null||id===undefined)return null;
  const key=(await raw.getAllAsync<{name:string;pk:number}>(`SELECT name,pk FROM pragma_table_info('${table}')`)).find(column=>column.pk===1)?.name;
  const row=key&&await raw.getFirstAsync<Row>(`SELECT * FROM "${table}" WHERE "${key}"=?`,id);
  if(!row)return null;
  const name=NAMES.map(column=>row[column]).find(value=>typeof value==='string'&&value!=='');
  return name===undefined?null:inWords(String(name));
}

/** A value as the person knows it. */
async function say(raw:Raw,table:string,column:string,value:Value):Promise<string>{
  const said=valueInWords(column,value);
  if(said!==null)return inWords(said);
  const link=await raw.getFirstAsync<{to:string}>(`SELECT "table" AS "to" FROM pragma_foreign_key_list('${table}') WHERE "from"=?`,column);
  return(link&&await nameOf(raw,link.to,value))??'Another one';
}

/** The row as the server has it, whatever this device did with it since. */
async function serverRow(raw:Raw,table:SharedTable,key:Value[]):Promise<Row|null>{
  const kept=await raw.getFirstAsync<{row_before:string|null}>('SELECT row_before FROM sharing_base WHERE table_name=? AND row_key=?',table.name,keyText(key));
  if(!kept)return raw.getFirstAsync<Row>(`SELECT ${quoted(table.columns)} FROM "${table.name}" WHERE ${table.keys.map(name=>`"${name}"=?`).join(' AND ')}`,...key);
  if(kept.row_before===null)return null;
  const values=Object.values((await raw.getFirstAsync<Row>(`SELECT * FROM (VALUES (${kept.row_before}))`))!).slice(table.placed?1:0);
  return Object.fromEntries(table.columns.map((column,at)=>[column,values[at]!]));
}

/** The rule of the table by which only one of these two rows may be there. */
async function sharedRule(raw:Raw,table:SharedTable,mine:Row,other:Row):Promise<string[]|null>{
  const same=(column:string)=>mine[column]!==null&&other[column]!==null&&String(mine[column]).toLowerCase()===String(other[column]).toLowerCase();
  const rules=await raw.getAllAsync<{columns:string;sql:string|null}>(`SELECT (SELECT group_concat(name) FROM pragma_index_info(i.name)) AS columns,(SELECT sql FROM sqlite_schema WHERE name=i.name) AS sql FROM pragma_index_list('${table.name}') i WHERE i."unique"=1 AND i.origin<>'pk'`);
  for(const {columns,sql} of rules){
    const all=columns.split(',');
    if(!all.every(same))continue;
    // Some rules only count for some rows, such as names that are in use.
    const only=/ WHERE ([\s\S]+)$/i.exec(sql??'')?.[1];
    const counts=async(row:Row)=>only===undefined||await raw.getFirstAsync(`SELECT 1 AS yes FROM (SELECT ${table.columns.map(column=>`? AS "${column}"`).join(',')}) WHERE ${only}`,...table.columns.map(column=>row[column]??null))!==null;
    if(await counts(mine)&&await counts(other))return all;
  }
  return null;
}
/** What a person can type anew, so that both may be there. */
function typedColumn(table:SharedTable,rule:readonly string[]):string|null{
  const last=rule[rule.length-1]!,typed=last.endsWith('_key')&&table.columns.includes(last.slice(0,-4))?last.slice(0,-4):last;
  return['plate','name','name_en','label','identifier','symbol','internal_code'].includes(typed)?typed:null;
}
const COLUMN_WORDS:Readonly<Record<string,string>>={plate:'plate',identifier:'identifier',symbol:'symbol',internal_code:'code'};

/** One question at a time per save, the oldest first. */
export async function readQuestions(raw:Raw,tables:Tables):Promise<SharingQuestion[]>{
  const packets=await raw.getAllAsync<Packet>(PACKETS),questions:SharingQuestion[]=[];
  for(const packet of packets)if(packet.state==='refused'&&await canSee(raw,packet))questions.push(await questionOf(raw,tables,packet,packets));
  return questions;
}
/** Whether this device has what the server spoke of. The internet can go between the answer to a save and what others did. */
async function canSee(raw:Raw,packet:Packet):Promise<boolean>{
  for(const[table,id,version]of JSON.parse(packet.about_json??'[]') as RecordVersion[])if(version>(await versionNow(raw,table,id)??0))return false;
  return true;
}

/**
 * Everything that happened on the server is here by now. What a question speaks of and this device still never heard of
 * was taken away there before the device began to share, so nothing about it will ever come.
 */
export async function hasEverything(raw:Raw):Promise<void>{
  const unseen:RecordVersion[]=[];
  for(const packet of await raw.getAllAsync<Packet>(PACKETS))if(packet.state==='refused')
    for(const record of JSON.parse(packet.about_json??'[]') as RecordVersion[])if(record[2]>(await versionNow(raw,record[0],record[1])??0))unseen.push(record);
  if(unseen.length)await raiseVersions(raw,unseen);
}

async function questionOf(raw:Raw,tables:Tables,packet:Packet,packets:readonly Packet[]):Promise<SharingQuestion>{
  const rows=rowsOf(packet),about=JSON.parse(packet.about_json??'[]') as RecordVersion[];
  let{title,table}=await titleOf(raw,rows,': ');
  if(await isEverything(raw,packet)){
    const left=await whatStays(raw,tables,packet,rows),stay=new Set(left?.flatMap(each=>[...(each.changed??[]),...(each.added??[])]));
    const asked=rows.map((each):TableRows=>({...each,changed:each.changed?.filter(row=>!stay.has(row)),added:each.added?.filter(row=>!stay.has(row))}));
    if(left)({title,table}=await titleOf(raw,cleaned(asked),': '));
    else if(rows.filter(each=>isRecordTable(each.table)).flatMap(each=>[...(each.changed??[]),...(each.added??[])]).length>1)title='Everything that only this device has';
  }
  const question:SharingQuestion={id:packet.id,about:'not_possible',table,title,madeAt:packet.made_at,differences:[],choices:['theirs','mine'],correct:null,
    other:about[0]?await nameOf(raw,about[0][0],about[0][1]):null,held:[...heldBack(packets,each=>each===packet)].filter(each=>each.state==='waiting').length};

  const twice=await numberTwice(raw,tables,packet);
  if(twice){
    const{table:{name},row,isNew,other}=twice;
    question.about='number_taken';question.table=name;question.thing=thingOf(name,row as RecordRow);question.recordId=String(keyOf(twice.table,row)[0]);
    question.title=inWords(`${kindOf(name)}: ${[...new Set([numberIn(name,row),...detailsOf(name,row)].filter(Boolean))].join(' · ')}`);
    // Two loads of the same minute look the same in words.
    question.differences=(await differences(raw,name,other,row)).filter(each=>each.server!==each.mine);
    question.choices=['another',...(isNew?['same' as const]:['theirs' as const]),...(isNew&&name==='loads'?['mine' as const]:[])];
  }else if(packet.reason==='changed_elsewhere'){
    question.about='changed_twice';
    for(const [name,id,version] of about){
      const record=tables.get(name);
      if(!record)continue;
      if(isWorkedOut(packet,[name,id,version])){if(about.length===1)question.choices=['theirs'];continue;}
      const mine=rows.find(each=>each.table===name),row=[...(mine?.changed??[]),...(mine?.added??[])].find(each=>String(keyOf(record,each)[0])===id);
      if(row){
        const server=await serverRow(raw,record,keyOf(record,row));
        if(about.length===1)question.title=inWords([kindOf(name),detailsOf(name,server??row).join(' · ')].filter(Boolean).join(': '));
        if(!server)question.differences.push({label:kindOf(name),server:'Taken away',mine:'Still in use'});
        else question.differences.push(...await differences(raw,name,server,row));
      }
      for(const [part,whole] of Object.entries(PART_OF)){
        const parts=whole.table===name?rows.find(each=>each.table===part):undefined;
        if(parts)question.differences.push({label:kindOf(part),server:'As on the server',mine:'Changed here'});
      }
      // Something worked out from a figure that is no longer true, such as a measurement. It has to be done again.
      if(!row&&!question.differences.length)question.choices=['theirs'];
    }
  }else if(packet.reason==='taken'&&about[0]){
    const [name,id]=about[0],record=tables.get(name),mine=rows.find(each=>each.table===name);
    const other=record&&await serverRow(raw,record,[id]);
    if(record&&other&&isRecordTable(name)){
      let column:string|null=null,isNew=false,found:Row|undefined;
      for(const row of [...(mine?.added??[]),...(mine?.changed??[])]){
        const rule=await sharedRule(raw,record,row,other);
        if(rule){column=typedColumn(record,rule);found=row;isNew=mine?.added?.includes(row)??false;break;}
      }
      if(found){
        question.about=isNew?'added_twice':'name_taken';question.table=name;
        question.title=inWords([kindOf(name),detailsOf(name,found).join(' · ')].filter(Boolean).join(': '));
        question.differences=await differences(raw,name,other,found);
        question.correct=column===null?null:{label:COLUMN_WORDS[column]??'name',value:String(found[column]??'')};
        question.choices=[isNew?'same':'theirs',...(column!==null?['corrected' as const]:isNew&&!NUMBERED[name]?['mine' as const]:[])];
      }
    }
  }else if(packet.reason==='paid_more'){
    question.about='paid_twice';
    question.other??=about[0]?kindOf(about[0][0]):null;
    if(moneyFor(rows,about).length)question.choices=['theirs','in_advance'];
    // No money of this save, but somebody else took some for what is cancelled here, or loses its price.
    else if(!rows.some(each=>each.table==='payment_entries'&&each.added?.length))question.about='still_paid';
  }else if(packet.reason==='needs_another'){
    question.about='needs_another';
    question.other=about[0]?[kindOf(about[0][0]),question.other].filter(Boolean).join(' '):null;
  }
  return question;
}
async function differences(raw:Raw,table:string,server:Row,mine:Row):Promise<SharingQuestion['differences']>{
  const found:SharingQuestion['differences']=[];
  for(const{column,label}of differencesOf(server as RecordRow,mine as RecordRow))found.push({label,server:await say(raw,table,column,server[column]!),mine:await say(raw,table,column,mine[column]!)});
  return found;
}
/** The payments of this save for something that was already paid. */
const TARGETS:Readonly<Record<string,string>>={loads:'load_id',quarry_purchases:'quarry_purchase_id',opening_balances:'opening_balance_id',fuel_movements:'fuel_movement_id'};
const moneyFor=(rows:readonly TableRows[],about:readonly RecordVersion[])=>(rows.find(each=>each.table==='payment_entries')?.added??[]).filter(row=>row['status']==='Active'&&about.some(([table,id])=>TARGETS[table]!==undefined&&row[TARGETS[table]!]===id));

/** Questions nobody has to be asked. True when there was one: then there is something to send again. */
export async function answerByItself(raw:Raw,tables:Tables,newId:()=>string,preferences?:BitumenPreferenceStore):Promise<boolean>{
  for(const packet of await raw.getAllAsync<Packet>(PACKETS)){
    if(packet.state!=='refused')continue;
    const choice=await agree(raw,tables,packet)?'theirs':await hasTransactionTwice(raw,packet)?'another':await isFreeNow(raw,tables,packet)?'mine':await gotItsNumber(raw,tables,packet)?'another':null;
    if(choice===null)continue;
    await answerQuestion(raw,tables,packet.id,{choice},newId,preferences);
    return true;
  }
  return false;
}
/** Two loads with one transaction number are always two loads. */
const isTransactionTaken=(raw:Raw)=>async(number:string,id:string)=>await raw.getFirstAsync('SELECT 1 AS yes FROM loads WHERE transaction_number=? AND id<>?',number,id)!==null;
async function hasTransactionTwice(raw:Raw,packet:Packet):Promise<boolean>{
  if(packet.reason!=='taken')return false;
  for(const row of rowsOf(packet).find(each=>each.table==='loads')?.added??[])if(await isTransactionTaken(raw)(String(row['transaction_number']),String(row['id'])))return true;
  return false;
}
/** Another record stood in the way, and since then it was taken away or changed. */
async function isFreeNow(raw:Raw,tables:Tables,packet:Packet):Promise<boolean>{
  const[about]=JSON.parse(packet.about_json??'[]') as RecordVersion[],table=about&&tables.get(about[0]);
  if(packet.reason!=='taken'||!table||(await versionNow(raw,about[0],about[1])??0)<=about[2])return false;
  const other=await serverRow(raw,table,[about[1]]),own=rowsOf(packet).find(each=>each.table===about[0]);
  if(other)for(const row of [...(own?.added??[]),...(own?.changed??[])])if(await sharedRule(raw,table,row,other))return false;
  return true;
}
/** The question was asked on two devices, and on the other one somebody already said that both records stay. */
async function gotItsNumber(raw:Raw,tables:Tables,packet:Packet):Promise<boolean>{
  const found=await numberTwice(raw,tables,packet);
  return found!==null&&found.isNew&&await serverRow(raw,found.table,keyOf(found.table,found.row))!==null;
}
/**
 * Two people cancelled the same thing, whatever reason each gave, or both typed exactly the same. They agree, and what the
 * server has stays. Only when the save is about nothing else: whatever else is in it would be gone.
 */
async function agree(raw:Raw,tables:Tables,packet:Packet):Promise<boolean>{
  if(packet.reason!=='changed_elsewhere')return false;
  const about=new Set((JSON.parse(packet.about_json??'[]') as RecordVersion[]).map(([table,id])=>`${table} ${id}`)),agreed=new Set<string>();
  for(const {table:name,changed=[],added=[],removed=[]} of rowsOf(packet)){
    if(WORKED_OUT.has(name))continue;
    if(removed.length||added.length)return false;
    const table=tables.get(name)!;
    for(const row of changed){
      const server=await serverRow(raw,table,keyOf(table,row));
      if(!server)return false;
      const different=row['status']==='Cancelled'?differencesOf(server as RecordRow,row as RecordRow).map(({column})=>column).filter(column=>column!=='cancellation_reason'&&column!=='cancelled_at')
        :Object.keys(row).filter(column=>column!=='updated_at'&&row[column]!==server[column]);
      if(different.length)return false;
      agreed.add(`${name} ${keyOf(table,row)[0]}`);
    }
  }
  return agreed.size>0&&agreed.size===about.size&&[...agreed].every(record=>about.has(record));
}

/** These the server never heard of, or could not read, so it does not know the question either. */
const ONLY_HERE:ReadonlySet<string>=new Set(['too_large','mistake']);
/** The person can read this. */
export class NoSuchAnswer extends Error{}

/** What the person decided. The save goes again under a new ID, or nothing of it does, and the server is told which. */
export async function answerQuestion(raw:Raw,tables:Tables,id:string,{choice,text}:SharingAnswer,newId:()=>string,preferences?:BitumenPreferenceStore):Promise<void>{
  const packets=await raw.getAllAsync<Packet>(PACKETS),packet=packets.find(each=>each.id===id&&each.state==='refused');
  if(!packet)throw new NoSuchAnswer('This was already answered.');
  const about=JSON.parse(packet.about_json??'[]') as RecordVersion[];
  let rows=rowsOf(packet),told:'theirs'|'mine'|'same'|'corrected'=choice==='in_advance'||choice==='another'?'corrected':choice;

  const again=choice==='another'&&packet.reason==='taken'?await transactionsAgain(raw,rows,isTransactionTaken(raw),new Date().toISOString()):null;
  const twice=choice==='another'&&!again?await numberTwice(raw,tables,packet):null,everything=await isEverything(raw,packet);
  if(again){rows=again(rows);await changeLater(raw,packet,packets,again,record=>record);}
  else if(choice==='theirs')rows=everything?await whatStays(raw,tables,packet,rows)??[]:[];
  else if(choice==='same')rows=await moveOver(raw,tables,packet,packets,about,rows);
  else if(choice==='in_advance')rows=await keepMoney(raw,rows,about,newId);
  else if(choice==='another')rows=await keepBoth(raw,packet,packets,twice,rows,twice?.isNew?await serverRow(raw,twice.table,keyOf(twice.table,twice.row)):null);
  else if(choice==='corrected')rows=await correct(raw,tables,packet,packets,about,rows,text??'');
  else{
    const own=packet.reason==='taken'&&about[0]?await ownNewRow(raw,tables,rows,about[0]):null;
    rows=own?await takeItsPlace(raw,tables,packet,packets,about[0]!,own,rows):await addWhatIsGone(raw,tables,rows);
  }

  if(!rows.length&&(ONLY_HERE.has(packet.reason??'')||packet.sent_json===null))await raw.runAsync('DELETE FROM sharing_packets WHERE place=?',packet.place);
  else{
    const answers=ONLY_HERE.has(packet.reason??'')?null:JSON.stringify({packet:packet.id,choice:told});
    const records=again?JSON.parse(packet.records_json) as NotedVersion[]
      :twice?await sameVersions(raw,tables,packet,rows,[[twice.table.name,String(keyOf(twice.table,twice.row)[0])]])
      :everything?await sameVersions(raw,tables,packet,rows,about):await versionsFor(raw,tables,rows);
    await raw.runAsync("UPDATE sharing_packets SET id=?,rows_json=?,records_json=?,answers_json=?,sent_json=NULL,state='waiting',reason=NULL,about_json=NULL,is_hidden=0 WHERE place=?",
      newId(),JSON.stringify(rows),JSON.stringify(records),answers,packet.place);
  }
  await putInOrder(raw,tables);
  // From now on the page shows what was decided, also without internet.
  await settle(raw,tables,{incoming:[],marker:null,preferences});
}

/** The person has seen what the server has, so its version is the one this save is made on. */
async function versionsFor(raw:Raw,tables:Tables,rows:readonly TableRows[]):Promise<NotedVersion[]>{
  const records=new Map<string,[string,string]>();
  for(const each of rows){
    const table=tables.get(each.table)!,record=table.record;
    if(!record)continue;
    const add=(id:Value|undefined)=>{if(id!==null&&id!==undefined)records.set(`${record.table} ${id}`,[record.table,String(id)]);};
    for(const row of [...(each.changed??[]),...(each.added??[])])add(row[record.column]);
    for(const key of each.removed??[])add((await serverRow(raw,table,key))?.[record.column]);
  }
  const found:NotedVersion[]=[];
  for(const [table,id] of records.values())found.push([table,id,await versionNow(raw,table,id)]);
  return found;
}

/** The person was only asked about these. Whatever else somebody changed in the meantime is a question of its own. */
async function sameVersions(raw:Raw,tables:Tables,packet:Packet,rows:readonly TableRows[],asked:ReadonlyArray<readonly [table:string,id:string,...unknown[]]>):Promise<NotedVersion[]>{
  const before=new Map((JSON.parse(packet.records_json) as NotedVersion[]).map(record=>[`${record[0]} ${record[1]}`,record]));
  // The record itself can be there already, with the number it got after the same answer on another device.
  for(const [table,id] of asked)before.delete(`${table} ${id}`);
  return(await versionsFor(raw,tables,rows)).map(record=>before.get(`${record[0]} ${record[1]}`)??record);
}

/** Whether this save is everything the device had when it began to share, and not something a person did in one go. */
async function isEverything(raw:Raw,packet:Packet):Promise<boolean>{
  return(await raw.getFirstAsync<{at:string}>('SELECT joined_at AS at FROM sharing_state'))?.at===packet.made_at;
}
const useOf=(row:Row)=>row['load_id']??row['group_id'];
/** Nobody changed the record itself: it is about a figure that was worked out from it here, such as a measurement. */
function isWorkedOut(packet:Packet,[name,id,version]:RecordVersion):boolean{
  const before=(JSON.parse(packet.records_json) as NotedVersion[]).find(([table,record])=>table===name&&record===id);
  return packet.reason==='changed_elsewhere'&&before!==undefined&&(before[2]??0)===version;
}
/** What still goes to the server when the person leaves out what the question is about. Null: the server could not say what it is about. */
async function whatStays(raw:Raw,tables:Tables,packet:Packet,rows:readonly TableRows[]):Promise<TableRows[]|null>{
  const about=JSON.parse(packet.about_json??'[]') as RecordVersion[],gone:RecordName[]=[],uses=new Set<Value|undefined>();
  const all=function*():Generator<[SharedTable,Row]>{for(const each of rows)for(const row of [...(each.changed??[]),...(each.added??[])])yield[tables.get(each.table)!,row];};
  const add=(table:SharedTable,row:Row)=>{if(table.record)gone.push([table.record.table,String(row[table.record.column])]);};
  if(packet.reason==='taken'&&about[0]){
    const[name,id]=about[0],other=isRecordTable(name)?await serverRow(raw,tables.get(name)!,[id]):null;
    if(other)for(const[table,row]of all())if(table.name===name&&String(keyOf(table,row)[0])!==id&&await sharedRule(raw,table,row,other))add(table,row);
  }else if(packet.reason==='paid_more'&&moneyFor(rows,about).length){
    for(const row of moneyFor(rows,about)){
      gone.push(['payment_entries',String(row['id'])]);
      const whole=row['account_payment_id'];
      if(whole!==null&&await serverRow(raw,tables.get('account_payments')!,[whole!])===null)gone.push(['account_payments',String(whole)]);
    }
  }else for(const[name,id,version]of about){
    const own=isWorkedOut(packet,[name,id,version])?[]:[...all()].filter(([table,row])=>table.record?.table===name&&String(row[table.record.column])===id);
    if(own.length)gone.push([name,id]);
    // Something that was worked out from it here, such as a measurement, or that belongs to it and cannot be without it.
    else for(const[table,row]of all())if(mentions(row,id)&&(packet.reason!=='changed_elsewhere'||table.name==='bitumen_adjustments'||WORKED_OUT.has(table.name))){
      if(table.record)add(table,row);else uses.add(useOf(row));
    }
  }
  // Only what it took from which batch, not the load itself.
  const kept=rows.map(each=>WORKED_OUT.has(each.table)?{...each,added:each.added?.filter(row=>!uses.has(useOf(row)))}:each);
  const left=await withoutThese(tables,kept,gone,(table,key)=>serverRow(raw,table,key));
  return JSON.stringify(left)===JSON.stringify(cleaned(rows))?null:left;
}

const cleaned=(rows:readonly TableRows[])=>rows.map(({table,removed,changed,added}):TableRows=>({table,...(removed?.length&&{removed}),...(changed?.length&&{changed}),...(added?.length&&{added})})).filter(each=>each.removed??each.changed??each.added);

/** Saves that came after this one speak of the same records, so what the person decided counts for them too. */
async function changeLater(raw:Raw,packet:Packet,packets:readonly Packet[],change:(rows:readonly TableRows[])=>TableRows[],records:(record:NotedVersion)=>NotedVersion|null):Promise<void>{
  for(const later of packets){
    if(later.place<=packet.place)continue;
    const before=rowsOf(later),after=change(before);
    if(JSON.stringify(after)===JSON.stringify(before))continue;
    if(after.length)await raw.runAsync('UPDATE sharing_packets SET rows_json=?,records_json=?,sent_json=NULL WHERE place=?',JSON.stringify(after),
      JSON.stringify((JSON.parse(later.records_json) as NotedVersion[]).map(records).filter(record=>record!==null)),later.place);
    else await raw.runAsync('DELETE FROM sharing_packets WHERE place=?',later.place);
  }
}

/** Lists the app always saves as a whole: what a save adds stands in the place of everything that was there. */
const WHOLE_LISTS:ReadonlySet<string>=new Set(['daily_attendance_places','wall_layers']);
/** The rows of a list that the server has, whatever this device did with them since. */
async function listOnServer(raw:Raw,table:SharedTable,id:Value):Promise<Value[][]>{
  const column=table.record!.column,keys=new Map<string,Value[]>();
  for(const row of await raw.getAllAsync<Row>(`SELECT * FROM "${table.name}" WHERE "${column}"=?`,id))keys.set(keyText(keyOf(table,row)),keyOf(table,row));
  for(const{row_key}of await raw.getAllAsync<{row_key:string}>('SELECT row_key FROM sharing_base WHERE table_name=?',table.name))keys.set(row_key,JSON.parse(row_key) as Value[]);
  const found:Value[][]=[];
  for(const key of keys.values())if((await serverRow(raw,table,key))?.[column]===id)found.push(key);
  return found;
}
/**
 * After an answer the saves of this device stand on top of what the server has now, one after the other. So each of
 * them takes away the list as it is just before it, and the saved originals of a load are numbered on from the server.
 */
export async function putInOrder(raw:Raw,tables:Tables):Promise<void>{
  const packets=await raw.getAllAsync<Packet>(PACKETS),lists=new Map<string,Value[][]>(),versions=new Map<Value,number>();
  const own=new Set(packets.flatMap(packet=>rowsOf(packet).filter(each=>each.table==='load_versions').flatMap(each=>(each.added??[]).map(row=>row['id']))));
  const nextVersion=async(load:Value)=>{
    const last=versions.get(load)??Math.max(0,...(await raw.getAllAsync<{id:string;version:number}>('SELECT id,version FROM load_versions WHERE load_id=?',load)).filter(row=>!own.has(row.id)).map(row=>row.version));
    versions.set(load,last+1);
    return last+1;
  };
  for(const packet of packets){
    const before=rowsOf(packet),after:TableRows[]=[];
    for(const each of before){
      if(each.table==='load_versions'){
        const added:Row[]=[];
        for(const row of [...(each.added??[])].sort((a,b)=>Number(a['version'])-Number(b['version'])))added.push({...row,version:await nextVersion(row['load_id']!)});
        after.push({...each,added});
      }else if(WHOLE_LISTS.has(each.table)){
        const table=tables.get(each.table)!,{table:whole,column}=table.record!,added=each.added??[],removed:Value[][]=[];
        const records=new Set<Value>([...(JSON.parse(packet.records_json) as NotedVersion[]).filter(([name])=>name===whole).map(([,id])=>id),...added.map(row=>row[column]!)]);
        for(const id of records){
          const name=`${each.table} ${id}`,mine=added.filter(row=>row[column]===id).map(row=>keyOf(table,row)),kept=new Set(mine.map(keyText));
          removed.push(...(lists.get(name)??await listOnServer(raw,table,id)).filter(key=>!kept.has(keyText(key))));
          lists.set(name,mine);
        }
        after.push({...each,removed});
      }else after.push(each);
    }
    const rows=cleaned(after);
    if(JSON.stringify(rows)!==JSON.stringify(cleaned(before)))await raw.runAsync('UPDATE sharing_packets SET rows_json=?,sent_json=NULL WHERE place=?',JSON.stringify(rows),packet.place);
  }
}

/** A record that was taken away on the server is added again. */
async function addWhatIsGone(raw:Raw,tables:Tables,rows:readonly TableRows[]):Promise<TableRows[]>{
  const result:TableRows[]=[];
  for(const each of rows){
    const table=tables.get(each.table)!,changed:Row[]=[],added=[...(each.added??[])],removed:Value[][]=[];
    for(const key of each.removed??[])if(await serverRow(raw,table,key)!==null)removed.push(key);
    for(const row of each.changed??[])if(table.keys.length&&await serverRow(raw,table,keyOf(table,row))===null)added.push(row);else changed.push(row);
    result.push({...each,removed,changed,added});
  }
  return cleaned(result);
}

/** One record in the place of another, also inside notes, and where its number still had to come. */
async function swapOf(raw:Raw,from:string,to:string):Promise<(row:Row)=>Row>{
  const number=await numberOf(raw,to);
  const inText=(text:string)=>(number===null?text:text.split(`${WAITING}${from}`).join(number)).split(from).join(to);
  return row=>Object.fromEntries(Object.entries(row).map(([column,value])=>[column,typeof value==='string'&&value.includes(from)?inText(value):value]));
}

/** The own new row that stands in the way of the record on the server. */
async function ownNewRow(raw:Raw,tables:Tables,rows:readonly TableRows[],[name,id]:RecordVersion):Promise<{table:SharedTable;row:Row}|null>{
  const table=tables.get(name),other=table&&isRecordTable(name)?await serverRow(raw,table,[id]):null;
  if(table&&other)for(const row of rows.find(each=>each.table===name)?.added??[])if(await sharedRule(raw,table,row,other))return{table,row};
  return null;
}
/** The own record that has the same number as another one on the server. */
type NumberTwice={table:SharedTable;row:Row;isNew:boolean;other:Row};
async function numberTwice(raw:Raw,tables:Tables,packet:Packet):Promise<NumberTwice|null>{
  const about=JSON.parse(packet.about_json??'[]') as RecordVersion[],rows=rowsOf(packet);
  let name:string|undefined,id:string|undefined;
  if(packet.reason==='taken')[name,id]=about[0]??[];
  // A load that got its number here, before this device shared, comes with the entry in the list of given numbers.
  else if(packet.reason==='changed_elsewhere')for(const [list,number] of about){
    if(list!=='load_number_issues'||!rows.find(each=>each.table==='loads')?.added?.some(row=>row['load_number']===number))continue;
    const other=await raw.getFirstAsync<{id:string}>('SELECT load_id AS id FROM load_number_issues WHERE load_number=?',number);
    if(other){name='loads';id=other.id;break;}
  }
  const table=name===undefined?undefined:tables.get(name),other=table&&isRecordTable(table.name)?await serverRow(raw,table,[id!]):null,own=rows.find(each=>each.table===name);
  if(table&&other)for(const row of [...(own?.added??[]),...(own?.changed??[])]){
    const rule=await sharedRule(raw,table,row,other);
    if(rule)return isNumberRule(table.name,rule)?{table,row,isNew:own?.added?.includes(row)??false,other}:null;
  }
  return null;
}
const OTHERWISE_NOW='The record on the server was changed in the meantime. Send and get, then look again.';

/** "It is the same truck": what was made here with the own one, in this save and in later ones, belongs to the one that was there. */
async function moveOver(raw:Raw,tables:Tables,packet:Packet,packets:readonly Packet[],about:readonly RecordVersion[],rows:readonly TableRows[]):Promise<TableRows[]>{
  const own=about[0]?await ownNewRow(raw,tables,rows,about[0]):null;
  if(!own)throw new NoSuchAnswer(OTHERWISE_NOW);
  const{table,row}=own,from=String(keyOf(table,row)[0]),to=about[0]![1],swap=await swapOf(raw,from,to);
  const moved=(all:readonly TableRows[])=>cleaned(all.map(each=>{
    const own=tables.get(each.table)!,isPart=PART_OF[each.table]?.table===table.name;
    const keep=(one:Row)=>each.table===table.name?String(keyOf(own,one)[0])!==from:!(isPart&&one[PART_OF[each.table]!.column]===from);
    return{...each,changed:(each.changed??[]).filter(keep).map(swap),added:(each.added??[]).filter(keep).map(swap)};
  }));
  await changeLater(raw,packet,packets,moved,record=>record[0]===table.name&&record[1]===from?null:record);
  await movePhotos(raw,table,from,to);
  return moved(rows);
}
/** Photos stay on this device, with the record that stays. */
async function movePhotos(raw:Raw,table:SharedTable,from:string,to:string):Promise<void>{
  if(!table.photos)return;
  const own=await raw.getFirstAsync<{photos:string}>(`SELECT "${table.photos}" AS photos FROM "${table.name}" WHERE "${table.keys[0]}"=?`,from)??await raw.getFirstAsync<{photos:string}>('SELECT photos_json AS photos FROM sharing_photos WHERE table_name=? AND row_key=?',table.name,keyText([from]));
  if(!own||own.photos==='[]')return;
  const there=await raw.getFirstAsync<{photos:string}>(`SELECT "${table.photos}" AS photos FROM "${table.name}" WHERE "${table.keys[0]}"=?`,to);
  await raw.runAsync(`UPDATE "${table.name}" SET "${table.photos}"=? WHERE "${table.keys[0]}"=?`,JSON.stringify([...JSON.parse(there?.photos??'[]') as unknown[],...JSON.parse(own.photos) as unknown[]]),to);
  await raw.runAsync('DELETE FROM sharing_photos WHERE table_name=? AND row_key=?',table.name,keyText([from]));
}

/** The own record takes the place of the one that was there first, which stays in the history of the server. */
async function takeItsPlace(raw:Raw,tables:Tables,packet:Packet,packets:readonly Packet[],about:RecordVersion,{table,row}:{table:SharedTable;row:Row},rows:readonly TableRows[]):Promise<TableRows[]>{
  const from=String(keyOf(table,row)[0]),to=about[1],swap=await swapOf(raw,from,to);
  const result:TableRows[]=[];
  for(const each of rows){
    const swapped=(each.added??[]).map(swap),isPart=PART_OF[each.table]?.table===table.name&&MAY_BE_REMOVED.has(each.table);
    result.push(each.table===table.name?{...each,added:swapped.filter(one=>String(keyOf(table,one)[0])!==to),changed:[...(each.changed??[]),...swapped.filter(one=>String(keyOf(table,one)[0])===to)]}
      :{...each,added:swapped,changed:(each.changed??[]).map(swap),
        removed:[...(each.removed??[]),...(isPart?(await raw.getAllAsync<Row>(`SELECT * FROM "${each.table}" WHERE "${PART_OF[each.table]!.column}"=?`,to)).map(one=>keyOf(tables.get(each.table)!,one)):[])]});
  }
  await changeLater(raw,packet,packets,all=>cleaned(all.map(each=>({...each,changed:(each.changed??[]).map(swap),added:(each.added??[]).map(swap)}))),record=>record[0]===table.name&&record[1]===from?[table.name,to,record[2]]:record);
  await movePhotos(raw,table,from,to);
  return cleaned(result);
}

/** "It is another load": both stay, and the one from here gets a new number. */
async function keepBoth(raw:Raw,packet:Packet,packets:readonly Packet[],twice:NumberTwice|null,rows:readonly TableRows[],server:Row|null):Promise<TableRows[]>{
  if(!twice)throw new NoSuchAnswer(OTHERWISE_NOW);
  const change=await numberAgain(raw,twice.table,twice.row,server,packets.map(rowsOf),new Date().toISOString());
  await changeLater(raw,packet,packets,change,record=>record);
  return change(rows);
}

/** "It is another truck": the person typed the right plate. */
async function correct(raw:Raw,tables:Tables,packet:Packet,packets:readonly Packet[],about:readonly RecordVersion[],rows:readonly TableRows[],typed:string):Promise<TableRows[]>{
  const [name,id]=about[0]??['',''],table=tables.get(name),other=table&&await serverRow(raw,table,[id]);
  let text=typed.trim().replace(/\s+/g,' ');
  if(!text)throw new NoSuchAnswer('Type it first.');
  if(name==='truck_profiles')text=text.toUpperCase();
  const own=rows.find(each=>each.table===name);
  if(table&&other)for(const row of [...(own?.added??[]),...(own?.changed??[])]){
    const rule=await sharedRule(raw,table,row,other),column=rule&&typedColumn(table,rule);
    if(!column)continue;
    const key=keyText(keyOf(table,row)),before=row[column]!;
    const fixed=(one:Row):Row=>keyText(keyOf(table,one))!==key||one[column]!==before?one:{...one,[column]:text,...(table.columns.includes(`${column}_key`)&&{[`${column}_key`]:text.toLocaleLowerCase('en-US')})};
    const change=(all:readonly TableRows[])=>all.map(each=>each.table!==name?each:{...each,...(each.added&&{added:each.added.map(fixed)}),...(each.changed&&{changed:each.changed.map(fixed)})});
    for(const there of await raw.getAllAsync<Row>(`SELECT * FROM "${name}" WHERE lower("${column}")=lower(?)`,text))
      if(keyText(keyOf(table,there))!==key&&await sharedRule(raw,table,fixed(row),there))throw new NoSuchAnswer(`"${text}" is in the list already.`);
    await changeLater(raw,packet,packets,change,record=>record);
    return change(rows);
  }
  throw new NoSuchAnswer(OTHERWISE_NOW);
}

/** "It is a second payment": the money stays with the customer or supplier, and no record counts as paid with it. */
async function keepMoney(raw:Raw,rows:readonly TableRows[],about:readonly RecordVersion[],newId:()=>string):Promise<TableRows[]>{
  const extra=moneyFor(rows,about);
  if(!extra.length)throw new NoSuchAnswer('There is no payment in this save.');
  const payments:Row[]=[];
  for(const row of extra){
    // A payment of a whole account is there already; only the part for this record goes.
    if(row['account_payment_id']!==null)continue;
    const owner=await raw.getFirstAsync<{type:string;customer:string|null;supplier:string|null;name:string}>(row['load_id']?"SELECT 'customer' AS type,customer_id AS customer,NULL AS supplier,customer_name AS name FROM loads WHERE id=?"
      :row['quarry_purchase_id']?"SELECT 'supplier' AS type,NULL AS customer,supplier_id AS supplier,supplier_name AS name FROM quarry_purchases WHERE id=?"
      :row['fuel_movement_id']?"SELECT 'supplier' AS type,NULL AS customer,supplier_id AS supplier,supplier_name AS name FROM fuel_movements WHERE id=?"
      :'SELECT party_type AS type,customer_id AS customer,supplier_id AS supplier,party_name AS name FROM opening_balances WHERE id=?',(row['load_id']??row['quarry_purchase_id']??row['fuel_movement_id']??row['opening_balance_id'])!);
    if(!owner||(owner.customer??owner.supplier)===null)throw new NoSuchAnswer('It is not known whose money this is. Leave the payment out, and record it again.');
    payments.push({id:`account_payment_${newId()}`,party_type:owner.type,customer_id:owner.customer,supplier_id:owner.supplier,party_name:owner.name,amount_usd_cents:row['amount_usd_cents']!,payment_date:row['payment_date']!,
      method:'other',reference:null,notes:'Already paid on another device, so kept as money paid in advance.',application_mode:'overall',status:'Active',cancellation_reason:null,cancelled_at:null,created_at:row['created_at']!});
  }
  const gone=new Set(extra),targets=new Set(about.map(([table,id])=>`${table} ${id}`));
  const left=rows.map(each=>({...each,
    ...(each.table==='payment_entries'&&{added:(each.added??[]).filter(row=>!gone.has(row))}),
    // Only the word "Paid" was changed on the record itself, and the server works that out.
    ...(TARGETS[each.table]!==undefined&&{changed:(each.changed??[]).filter(row=>!targets.has(`${each.table} ${String(row['id'])}`))}),
  }));
  const whole=left.find(each=>each.table==='account_payments');
  if(whole)whole.added=[...(whole.added??[]),...payments];else left.push({table:'account_payments',added:payments});
  return cleaned(left);
}
