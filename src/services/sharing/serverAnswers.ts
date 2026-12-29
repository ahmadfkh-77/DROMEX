import type {RecordVersion,Row,RowKey,TableRows,Value} from '../../data/sharing/rows';
import type {Reply} from '../account/AccountSession';

/** What the server says about sharing, read with care: anything unexpected is no answer (DEC-734). */

export type Question='join'|'records'|'changes'|'packets'|'logos'|'logo'|'photos';
/** Asks the server as this device. Null: this device is not signed in any more. */
export type Ask=(question:Question,body:unknown)=>Promise<Reply|null>;

export type Joined={code:string;receiptKey:string;databaseVersion:number};
/** The place of each row among the others of its table, because the app lists what was saved at the same moment in that order. */
export type PlacedRows={table:string;added:Row[];places:number[]};
export type Page={rows:PlacedRows[];records:RecordVersion[];marker:string;next:unknown};
export type Change={own:boolean;rows:TableRows[];records:RecordVersion[]};
export type Changes={startAgain:true}|{startAgain:false;databaseVersion:number;changes:Change[];marker:string;more:boolean};
export type Answer={result:'saved';revision:number|null;records:RecordVersion[]}|{result:'refused';reason:string;records:RecordVersion[]};

type Fields=Record<string,unknown>;
const isFields=(value:unknown):value is Fields=>typeof value==='object'&&value!==null&&!Array.isArray(value);
const isValue=(value:unknown):value is Value=>value===null||typeof value==='string'||(typeof value==='number'&&Number.isFinite(value));
const isKey=(value:unknown):value is RowKey=>Array.isArray(value)&&value.length>0&&value.every(isValue);
const isRow=(value:unknown):value is Row=>isFields(value)&&Object.values(value).every(isValue);
const listOf=<T>(value:unknown,each:(one:unknown)=>one is T):value is T[]=>Array.isArray(value)&&value.every(each);
const isTableRows=(value:unknown):value is TableRows=>isFields(value)&&typeof value['table']==='string'
  &&(value['removed']===undefined||listOf(value['removed'],isKey))&&(value['changed']===undefined||listOf(value['changed'],isRow))&&(value['added']===undefined||listOf(value['added'],isRow));
const isVersion=(value:unknown):value is RecordVersion=>Array.isArray(value)&&value.length===3&&typeof value[0]==='string'&&typeof value[1]==='string'&&Number.isSafeInteger(value[2]);
const isMarker=(value:unknown):value is string=>typeof value==='string'&&/^\d{1,15}\/[si]\d{1,20}$/.test(value);

export function readJoined(value:unknown):Joined|null{
  if(!isFields(value))return null;
  const{code,receiptKey,databaseVersion}=value;
  return typeof code==='string'&&/^[A-Z0-9]{4}$/.test(code)&&typeof receiptKey==='string'&&/^[0-9a-f]{64}$/.test(receiptKey)&&Number.isSafeInteger(databaseVersion)?{code,receiptKey,databaseVersion:databaseVersion as number}:null;
}
const isPlaced=(value:unknown):value is PlacedRows=>isFields(value)&&typeof value['table']==='string'&&listOf(value['added'],isRow)
  &&Array.isArray(value['places'])&&value['places'].length===value['added'].length&&value['places'].every(Number.isSafeInteger);
export function readPage(value:unknown):Page|null{
  if(!isFields(value))return null;
  const{rows,records,marker,next}=value;
  return listOf(rows,isPlaced)&&listOf(records,isVersion)&&isMarker(marker)&&next!==undefined?{rows,records,marker,next}:null;
}
export function readChanges(value:unknown):Changes|null{
  if(!isFields(value))return null;
  if(value['startAgain']===true)return{startAgain:true};
  const{changes,marker,more,databaseVersion}=value;
  const isChange=(each:unknown):each is Change=>isFields(each)&&typeof each['own']==='boolean'&&listOf(each['rows'],isTableRows)&&listOf(each['records'],isVersion);
  return listOf(changes,isChange)&&isMarker(marker)&&typeof more==='boolean'&&Number.isSafeInteger(databaseVersion)?{startAgain:false,databaseVersion:databaseVersion as number,changes,marker,more}:null;
}
export function readAnswer(value:unknown):Answer|null{
  if(!isFields(value)||!listOf(value['records'],isVersion))return null;
  const{result,revision,reason,records}=value;
  if(result==='saved'&&(revision===null||Number.isSafeInteger(revision)))return{result,revision:revision as number|null,records};
  return result==='refused'&&typeof reason==='string'?{result,reason,records}:null;
}
/** Table, record, how many photos, and the name of the device they are on. */
export type PhotoNote=[table:string,id:string,count:number,place:string|null];
const isPhotoNote=(value:unknown):value is PhotoNote=>Array.isArray(value)&&value.length===4&&typeof value[0]==='string'&&typeof value[1]==='string'&&Number.isSafeInteger(value[2])&&(value[3]===null||typeof value[3]==='string');
export const readPhotoNotes=(value:unknown):PhotoNote[]|null=>isFields(value)&&listOf(value['photos'],isPhotoNote)?value['photos']:null;
export const errorOf=(value:unknown):string|null=>isFields(value)&&typeof value['error']==='string'?value['error']:null;
export const versionOf=(value:unknown):number|null=>isFields(value)&&typeof value['databaseVersion']==='number'?value['databaseVersion']:null;
export const fingerprintOf=(value:unknown):string|null=>isFields(value)&&typeof value['fingerprint']==='string'&&/^[0-9a-f]{64}$/.test(value['fingerprint'])?value['fingerprint']:null;
/** `undefined`: no answer of this server. Null: it does not have that picture. */
export function readLogo(value:unknown):{extension:string;picture:string}|null|undefined{
  if(!isFields(value)||!('logo'in value))return undefined;
  const logo=value['logo'];if(logo===null)return null;
  return isFields(logo)&&typeof logo['extension']==='string'&&/^[a-z0-9]{1,8}$/.test(logo['extension'])&&typeof logo['picture']==='string'?{extension:logo['extension'],picture:logo['picture']}:undefined;
}
