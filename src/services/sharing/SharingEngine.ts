import type {SQLiteDatabase} from 'expo-sqlite';

import {DATABASE_VERSION} from '../../data/database/migrations';
import {compare,startSharing,useCode,type Comparison,type DifferentRecord,type OnServer,type SamePicture} from '../../data/sharing/compare';
import {notesOf,openNotes,versionNow,type NotedVersion,type Notes} from '../../data/sharing/notes';
import {answerQuestion,answerByItself,describeRecords,hasEverything,heldBack,readQuestions,readWaiting} from '../../data/sharing/questions';
import {parts,type Raw,type RecordVersion,type Row,type TableRows,type Value} from '../../data/sharing/rows';
import {NotInStep,numberOf,OtherVersion,revisionOf,settle,writeAnswer} from '../../data/sharing/settle';
import {LOGO_COLUMNS} from '../../data/sharing/sharedTables';
import type {BitumenPreferenceStore} from '../../data/repositories/BitumenRepository';
import type {SharingAnswer,SharingQuestion,SharingState,WaitingSave} from '../../domain/sharing';
import type {Reply} from '../account/AccountSession';
import {readPhotos,savePhotoNotes,photosElsewhere} from '../../data/sharing/photoNotes';
import {errorOf,fingerprintOf,readAnswer,readChanges,readJoined,readLogo,readPage,readPhotoNotes,versionOf,type Ask,type Joined,type PlacedRows,type Question} from './serverAnswers';

/**
 * DEC-734. Sends what was saved on this device and brings in what was saved elsewhere: after each save, when the app
 * opens, and each minute while it is open. Daily work never waits for it. Every step can be cut off at any moment and is
 * done again: a packet keeps its ID, and the marker moves only together with the records.
 */

/** The pictures of the companies. Between devices they go by their fingerprint. */
export type LogoFiles={
  /** The fingerprint of the file as it is. Null: there is no such file. */
  fingerprint(uri:string):Promise<string|null>;
  /** As the server takes it: PNG or JPEG, and not too large. Null: there is no such file. */
  read(uri:string):Promise<string|null>;
  write(fingerprint:string,extension:string,picture:string):Promise<string>;
};

export type SharingTrouble=
  /** No internet, or the server cannot be reached. It is tried again by itself. */
  |'offline'
  |'signed_out'
  /** The app on this device is older than the server, or the other way round. */
  |'update_app'|'update_server'
  /** The server has another past than this device knows, so a person has to compare again. */
  |'compare'
  /** The server or this app made a mistake. It is tried again by itself. */
  |'mistake';
export type SharingView=SharingState&{trouble:SharingTrouble|null;
  /** Counts up whenever records of somebody else were put in place, so that an open page reads them again. */
  news:number};

export type EngineOptions={
  db:SQLiteDatabase;ask:Ask;files:LogoFiles;newId():string;
  /** The number under which the server knows this device. Null: nobody is signed in, or not the Owner. */
  deviceId():string|null;
  /** Keeps the secret with which receipts are marked. The whole company has one. */
  keepReceiptKey(key:string):Promise<void>;
  preferences?:BitumenPreferenceStore;
  now?():Date;timeZone?():string;quiet?:number;
};

/** The server takes at most this much in one packet. */
const LARGEST_PACKET=3_900_000;
const MOST_ROWS=20_000;
/** A photo that was added to an old record is no change of the record, so the others ask for it now and then. */
const PHOTOS_AGAIN_MS=15*60_000;

/** Why this round ends here. */
class Stop extends Error{constructor(readonly trouble:SharingTrouble){super(trouble);}}
/** The person can read this. */
export class SharingProblem extends Error{}

type StateRow={device:string;code:string;marker:string;must_compare:number;last_shared_at:string|null};
type PacketRow={place:number;id:string;made_at:string;time_zone:string;rows_json:string;records_json:string;answers_json:string|null;sent_json:string|null;state:string};

export class SharingEngine{
  /** The one that was heard last. */
  private heard:Notes|null=null;
  private view:SharingView={shares:false,working:false,waiting:0,refused:0,trouble:null,lastSharedAt:null,waitingSince:null,news:0};
  private readonly listeners=new Set<()=>void>();
  private readonly savers=new Set<()=>void>();
  private round:Promise<void>|null=null;
  private again=false;
  private downloaded:{joined:Joined;device:string;marker:string;server:OnServer}|null=null;

  constructor(private readonly deps:EngineOptions){}

  get current():SharingView{return this.view;}
  readonly subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};

  /** When the app opens. On a device that does not share, nothing happens and nothing changes. */
  async start():Promise<void>{
    const shares=await this.deps.db.getFirstAsync('SELECT 1 AS yes FROM sharing_state');
    if(shares)await this.open();
    if(shares||this.view.shares)await this.look();
  }

  /** Sends and receives until nothing is left. Asked for while it runs, it goes round once more. */
  share():Promise<void>{
    if(this.round){this.again=true;return this.round;}
    this.round=(async()=>{
      try{do{this.again=false;await this.once();}while(this.again&&!this.view.trouble);}
      finally{this.round=null;}
    })();
    return this.round;
  }

  private async open():Promise<Notes>{
    const{db,newId,now,timeZone,quiet}=this.deps;
    const notes=await openNotes(db,{newId,...(now&&{now}),...(timeZone&&{timeZone}),...(quiet!==undefined&&{quiet})});
    if(notes!==this.heard){this.heard=notes;notes.onSaved(()=>{for(const listener of [...this.savers])listener();});}
    return notes;
  }
  /** Null: this device does not share, or a backup file was opened in the meantime. */
  private get notes():Notes|null{return notesOf(this.deps.db);}
  /** Called after each save of the app on a device that shares. */
  readonly onSaved=(listener:()=>void)=>{this.savers.add(listener);return()=>{this.savers.delete(listener);};};
  /** The person opened another page, which shows the records as they are now. */
  looked():void{this.notes?.looked();}
  private show(change:Partial<SharingView>){this.view={...this.view,...change};for(const listener of [...this.listeners])listener();}

  private async look():Promise<void>{
    const found=await this.deps.db.getFirstAsync<{waiting:number;refused:number;last:string|null;compare:number;since:string|null}>(`SELECT last_shared_at AS last,must_compare AS compare,
      (SELECT count(*) FROM sharing_packets WHERE state='waiting') AS waiting,(SELECT count(*) FROM sharing_packets WHERE state='refused') AS refused,
      (SELECT min(made_at) FROM sharing_packets WHERE state='waiting') AS since FROM sharing_state`);
    if(!found){this.show({shares:false,waiting:0,refused:0,trouble:null,lastSharedAt:null,waitingSince:null});return;}
    this.show({shares:true,waiting:found.waiting,refused:found.refused,lastSharedAt:found.last,waitingSince:found.since,...(found.compare===1&&{trouble:'compare' as const})});
  }

  private async once():Promise<void>{
    // A backup file that was opened in the meantime ended it, and a first look may not have been possible.
    if(this.notes!==this.heard||!this.heard)await this.start();
    if(!this.notes)return;
    this.show({working:true});
    let trouble:SharingTrouble|null=null;
    try{
      if(await this.ready()){
        // First what others did, so that a question comes up before more is built on top of it.
        await this.receive();
        do{
          while(await this.sendNext());
          await this.receive();
          await this.alone(hasEverything);
        }while(await this.alone(raw=>answerByItself(raw,this.notes!.tables,this.deps.newId,this.deps.preferences)));
        const at=this.now().toISOString();
        await this.alone(raw=>raw.runAsync('UPDATE sharing_state SET last_shared_at=?',at));
        // Only a note for the person. The records are safe without it.
        await this.tellPhotos().catch(()=>{});
      }
    }catch(cause){trouble=cause instanceof Stop?cause.trouble:'mistake';}
    this.show({trouble});
    try{await this.look();}catch{/* The last figures stay. */}
    this.show({working:false});
  }

  private now(){return(this.deps.now??(()=>new Date()))();}
  private zone(){return(this.deps.timeZone??(()=>Intl.DateTimeFormat().resolvedOptions().timeZone||'Asia/Beirut'))();}
  private alone<T>(work:(raw:Raw)=>Promise<T>):Promise<T>{return this.notes!.alone(work);}

  /** Whether this device may share now. One that signed in again only needs a new code; its records are the same. */
  private async ready():Promise<boolean>{
    const state=await this.alone(raw=>raw.getFirstAsync<StateRow>('SELECT * FROM sharing_state'));
    if(!state)return false;
    if(state.must_compare===1)throw new Stop('compare');
    const device=this.deps.deviceId();
    if(device===null)throw new Stop('signed_out');
    if(device!==state.device){
      const joined=await this.join();
      await this.alone(async raw=>{await raw.runAsync('UPDATE sharing_state SET device=?,code=?',device,joined.code);await useCode(raw,joined.code);});
      await this.deps.keepReceiptKey(joined.receiptKey);
    }
    return true;
  }

  /** The content of a good answer. Everything else ends the round, or is handed to `other` first. */
  private async ask<T>(question:Question,body:unknown,read:(value:unknown)=>T|null|undefined,other?:(reply:{status:number;body:unknown})=>T|undefined):Promise<T>{
    const reply:Reply|null=await this.deps.ask(question,body);
    if(reply===null)throw new Stop('signed_out');
    if(reply.kind!=='answer')throw new Stop('offline');
    const known=other?.(reply);
    if(known!==undefined)return known;
    if(reply.status===200){const found=read(reply.body);if(found!==null&&found!==undefined)return found;throw new Stop('mistake');}
    const error=errorOf(reply.body);
    if(reply.status===401||reply.status===403)throw new Stop('signed_out');
    if(error==='update_needed')throw new Stop((versionOf(reply.body)??0)>DATABASE_VERSION?'update_app':'update_server');
    if(error==='not_joined'||error==='no_records'){await this.mustCompare();throw new Stop('compare');}
    // A server in the middle of an update answers with 502, a full one with 503.
    throw new Stop(reply.status>=500||reply.status===429||reply.status===408?'offline':'mistake');
  }
  private async mustCompare(){if(this.view.shares)await this.alone(raw=>raw.runAsync('UPDATE sharing_state SET must_compare=1'));}

  private async join():Promise<Joined>{
    const joined=await this.ask('join',{},readJoined);
    if(joined.databaseVersion!==DATABASE_VERSION)throw new Stop(joined.databaseVersion>DATABASE_VERSION?'update_app':'update_server');
    return joined;
  }

  // What the person sees and decides

  waitingSaves():Promise<WaitingSave[]>{return this.notes?this.alone(raw=>readWaiting(raw)):Promise.resolve([]);}
  questions():Promise<SharingQuestion[]>{return this.notes?this.alone(raw=>readQuestions(raw,this.notes!.tables)):Promise.resolve([]);}
  /** What a person calls these records of this device. */
  describe(records:readonly DifferentRecord[]):Promise<string[]>{return this.alone(raw=>describeRecords(raw,this.notes!.tables,records));}
  /** The number a record has by now, or null while it waits for one. */
  numberNow(recordId:string):Promise<string|null>{return this.alone(raw=>numberOf(raw,recordId));}
  /** Counts at once on this device, and goes to the server like every other save. */
  async answer(id:string,answer:SharingAnswer):Promise<void>{
    // Not while something is on its way: the answer can also change saves that come after it.
    while(this.round)await this.round;
    const work=this.alone(raw=>answerQuestion(raw,this.notes!.tables,id,answer,this.deps.newId,this.deps.preferences));
    const turn=work.then(()=>{},()=>{}).finally(()=>{if(this.round===turn)this.round=null;});
    this.round=turn;
    await work;await turn;
    this.show({news:this.view.news+1});
    await this.look();
  }

  /** What a page says of photos that are on other devices: how many, and where. */
  photosElsewhere(records:readonly{table:string;id:string}[]):Promise<{count:number;place:string|null}[]>{return this.notes?this.alone(raw=>photosElsewhere(raw,records)):Promise.resolve([]);}
  private told:{own:string;news:number;at:number}|null=null;
  private async tellPhotos():Promise<void>{
    const photos=await this.alone(readPhotos),own=JSON.stringify(photos),{news}=this.view,at=this.now().getTime();
    if(this.told&&this.told.own===own&&this.told.news===news&&Math.abs(at-this.told.at)<PHOTOS_AGAIN_MS)return;
    const notes=await this.ask('photos',{photos},readPhotoNotes);
    const changed=await this.alone(raw=>savePhotoNotes(raw,notes));
    // Not news of its own for the next round.
    this.told={own,news:news+(changed?1:0),at};
    if(changed)this.show({news:this.view.news+1});
  }

  // Sending

  private async sendNext():Promise<boolean>{
    const next=await this.alone(async raw=>{
      const packet=await nextToSend(raw);
      return packet&&{packet,logos:packet.sent_json===null?await unsentLogos(raw,JSON.parse(packet.rows_json) as TableRows[]):[]};
    });
    if(!next)return false;
    for(const uri of next.logos)await this.sendLogo(uri);
    const body=await this.alone(raw=>freeze(raw,next.packet));
    const tooLarge=body.length>LARGEST_PACKET||(JSON.parse(body) as{rows:TableRows[]}).rows.reduce((sum,each)=>sum+(each.added?.length??0)+(each.changed?.length??0)+(each.removed?.length??0),0)>MOST_ROWS;
    const answer=tooLarge?{result:'refused' as const,reason:'too_large',records:[]}:await this.ask('packets',JSON.parse(body),readAnswer,({status,body:said})=>
      // It will never fit, however often it is sent. A person has to look at it, and the others go on.
      status===400||status===413||status===422||errorOf(said)==='packet_changed'?{result:'refused' as const,reason:'mistake',records:[]}:undefined);
    await this.alone(raw=>writeAnswer(raw,next.packet.id,answer));
    return true;
  }

  private async sendLogo(uri:string):Promise<void>{
    const picture=await this.deps.files.read(uri);
    // A picture that is gone cannot be shown here either.
    const fingerprint=picture===null?'':await this.ask('logos',{picture},fingerprintOf,({status})=>status===422||status===400||status===413?'':undefined);
    await this.alone(raw=>raw.runAsync('INSERT OR REPLACE INTO sharing_logos (uri,fingerprint) VALUES (?,?)',uri,fingerprint));
  }

  // Receiving

  private async receive():Promise<void>{
    for(;;){
      const{marker,done}=await this.alone(async raw=>({
        marker:(await raw.getFirstAsync<{marker:string}>('SELECT marker FROM sharing_state'))!.marker,
        // An answered save that changed nothing on the server is not handed out, and still has to be put back.
        done:await raw.getFirstAsync("SELECT 1 AS yes FROM sharing_packets WHERE state='saved' AND revision IS NULL")!==null,
      }));
      const page=await this.ask('changes',{after:marker},readChanges);
      if(page.startAgain){await this.mustCompare();throw new Stop('compare');}
      if(page.databaseVersion!==DATABASE_VERSION)throw new Stop(page.databaseVersion>DATABASE_VERSION?'update_app':'update_server');
      if(page.changes.length||done){
        const incoming=await this.withFiles(page.changes);
        const before:NotedVersion[]=[];
        try{
          await this.alone(async raw=>{
            // A record that is new here cannot stand on an open page.
            for(const change of page.changes)if(!change.own)for(const [table,id] of change.records){const version=await versionNow(raw,table,id);if(version!==null)before.push([table,id,version]);}
            await settle(raw,this.notes!.tables,{incoming,marker:page.marker,preferences:this.deps.preferences});
          });
        }catch(cause){
          if(cause instanceof OtherVersion)throw new Stop('update_app');
          if(cause instanceof NotInStep){await this.mustCompare();throw new Stop('compare');}
          throw cause;
        }
        this.notes!.arrived(before);
        this.show({news:this.view.news+1});
      }
      if(!page.more||revisionOf(page.marker)<=revisionOf(marker))return;
    }
  }

  /** The pictures these rows speak of come first, and then the rows speak of the files. */
  private async withFiles<T extends{rows:TableRows[]}>(changes:readonly T[]):Promise<T[]>{
    const wanted=new Set<string>();
    forEachLogo(changes.flatMap(change=>change.rows),value=>{wanted.add(value);return value;});
    const files=await this.alone(raw=>filesOf(raw,[...wanted]));
    for(const fingerprint of wanted){
      if(files.has(fingerprint))continue;
      const logo=await this.ask('logo',{fingerprint},value=>{const found=readLogo(value);return found===undefined?undefined:{found};});
      if(!logo.found)continue;
      const uri=await this.deps.files.write(fingerprint,logo.found.extension,logo.found.picture);
      await this.alone(raw=>raw.runAsync('INSERT OR REPLACE INTO sharing_logos (uri,fingerprint) VALUES (?,?)',uri,fingerprint));
      files.set(fingerprint,uri);
    }
    return changes.map(change=>({...change,rows:forEachLogo(change.rows,value=>files.get(value)??null)}));
  }

  // Joining

  /** Asks the server for everything and lays this device's records next to it. Nothing is changed yet. */
  async compare(onProgress?:(records:number)=>void):Promise<Comparison>{
    const device=this.deps.deviceId();
    if(device===null)throw new SharingProblem('Sign in first. Then this device can share.');
    await this.open();
    return this.explained(async()=>{
      const joined=await this.join(),pages:PlacedRows[]=[],records:RecordVersion[]=[];
      let from:unknown=null,marker='';
      do{
        const page=await this.ask('records',{from},readPage);
        pages.push(...page.rows);records.push(...page.records);marker=page.marker;from=page.next;
        onProgress?.(records.length);
      }while(from!==null);
      const [server]=await this.withFiles([{rows:inOrder(pages),records}]);
      this.downloaded={joined,device,marker,server:server!};
      const samePicture=await this.samePicture(server!.rows);
      return this.alone(raw=>compare(raw,this.notes!.tables,server!,samePicture));
    });
  }

  /** Begins to share. `send`: what this device has besides goes to the server. `take`: this device becomes like the server. */
  async begin(how:'send'|'take'):Promise<void>{
    const found=this.downloaded;
    if(!found)throw new SharingProblem('Compare first.');
    await this.explained(async()=>{
      const samePicture=await this.samePicture(found.server.rows);
      await this.alone(raw=>startSharing(raw,this.notes!.tables,{how,server:found.server,samePicture,device:found.device,code:found.joined.code,marker:found.marker,
        packet:{id:this.deps.newId(),madeAt:this.now().toISOString(),timeZone:this.zone()},preferences:this.deps.preferences}));
      await this.deps.keepReceiptKey(found.joined.receiptKey);
    });
    this.downloaded=null;
    this.show({news:this.view.news+1,trouble:null});
    await this.look();
    await this.share();
  }

  /** Whether two files on this device are the same picture. Files that came from the server are known by their fingerprint. */
  private async samePicture(rows:readonly TableRows[]):Promise<SamePicture>{
    const uris=new Set<string>();
    forEachLogo(rows,value=>{uris.add(value);return value;});
    const known=await this.alone(async raw=>{
      for(const table of this.notes!.tables.values())for(const column of LOGO_COLUMNS[table.name]??[])
        for(const row of await raw.getAllAsync<{uri:string}>(`SELECT DISTINCT "${column}" AS uri FROM "${table.name}" WHERE "${column}" IS NOT NULL`))uris.add(row.uri);
      return new Map((await raw.getAllAsync<{uri:string;fingerprint:string}>("SELECT uri,fingerprint FROM sharing_logos WHERE fingerprint<>''")).map(row=>[row.uri,row.fingerprint]));
    });
    for(const uri of uris)if(!known.has(uri)){const own=await this.deps.files.fingerprint(uri);if(own)known.set(uri,own);}
    const printOf=(value:Value)=>value===null?null:known.get(String(value))??null;
    return(one,other)=>printOf(one)===printOf(other);
  }

  private async explained<T>(work:()=>Promise<T>):Promise<T>{
    this.show({working:true});
    try{return await work();}
    catch(cause){
      if(cause instanceof Stop)throw new SharingProblem(WORDS[cause.trouble]);
      if(cause instanceof OtherVersion)throw new SharingProblem(WORDS.update_app);
      throw cause;
    }finally{this.show({working:false});}
  }
}

const WORDS:Record<SharingTrouble,string>={
  offline:'The server cannot be reached. Check the internet and try again. Nothing was changed.',
  signed_out:'Sign in first. Then this device can share.',
  update_app:'This app is older than the server. Update the app first. Nothing was changed.',
  update_server:'The server is older than this app. The server must be updated first. Nothing was changed.',
  compare:'The server has no records yet. Bring your backup file in on the server first.',
  mistake:'The server gave an answer this app does not understand. Nothing was changed. Try again later.',
};

/** Goes over every picture in these rows, and puts in its place what `change` says. */
function forEachLogo(rows:readonly TableRows[],change:(value:string)=>string|null):TableRows[]{
  return rows.map(each=>{
    const columns=LOGO_COLUMNS[each.table];
    if(!columns)return each;
    const one=(row:Row):Row=>({...row,...Object.fromEntries(columns.filter(column=>typeof row[column]==='string').map(column=>[column,change(String(row[column]))]))});
    return{...each,...(each.changed&&{changed:each.changed.map(one)}),...(each.added&&{added:each.added.map(one)})};
  });
}

function inOrder(pages:readonly PlacedRows[]):TableRows[]{
  const byTable=new Map<string,Array<{place:number;row:Row}>>();
  for(const{table,added,places} of pages){const own=byTable.get(table)??[];byTable.set(table,own);added.forEach((row,at)=>own.push({place:places[at]!,row}));}
  return[...byTable].map(([table,own])=>({table,added:own.sort((a,b)=>a.place-b.place).map(({row})=>row)}));
}

async function filesOf(raw:Raw,fingerprints:readonly string[]):Promise<Map<string,string>>{
  const files=new Map<string,string>();
  for(const some of parts(fingerprints))for(const row of await raw.getAllAsync<{uri:string;fingerprint:string}>(`SELECT uri,fingerprint FROM sharing_logos WHERE fingerprint IN (${some.map(()=>'?').join(',')}) ORDER BY rowid DESC`,...some))files.set(row.fingerprint,row.uri);
  return files;
}

async function unsentLogos(raw:Raw,rows:readonly TableRows[]):Promise<string[]>{
  const uris=new Set<string>();
  forEachLogo(rows,value=>{uris.add(value);return value;});
  for(const uri of [...uris])if(await raw.getFirstAsync('SELECT 1 AS yes FROM sharing_logos WHERE uri=?',uri))uris.delete(uri);
  return[...uris];
}

/** The oldest save that can go. */
async function nextToSend(raw:Raw):Promise<PacketRow|null>{
  const packets=await raw.getAllAsync<PacketRow>("SELECT place,id,made_at,time_zone,rows_json,records_json,answers_json,sent_json,state FROM sharing_packets WHERE state<>'saved' ORDER BY place");
  const held=heldBack(packets,packet=>packet.state==='refused');
  return packets.find(packet=>packet.state==='waiting'&&!held.has(packet))??null;
}

/** From now on this packet is always sent in exactly this form, so that the server knows it again. */
async function freeze(raw:Raw,packet:PacketRow):Promise<string>{
  if(packet.sent_json!==null)return packet.sent_json;
  const uris=new Map((await raw.getAllAsync<{uri:string;fingerprint:string}>('SELECT uri,fingerprint FROM sharing_logos')).map(row=>[row.uri,row.fingerprint]));
  const{rows_json,records_json}=(await raw.getFirstAsync<{rows_json:string;records_json:string}>('SELECT rows_json,records_json FROM sharing_packets WHERE place=?',packet.place))!;
  const body=JSON.stringify({
    id:packet.id,databaseVersion:DATABASE_VERSION,madeAt:packet.made_at,timeZone:packet.time_zone,
    rows:forEachLogo(JSON.parse(rows_json) as TableRows[],uri=>uris.get(uri)||null),
    records:(JSON.parse(records_json) as NotedVersion[]).filter(([,,version])=>version!==null),
    answers:packet.answers_json===null?null:JSON.parse(packet.answers_json),
  });
  await raw.runAsync('UPDATE sharing_packets SET sent_json=? WHERE place=?',body,packet.place);
  return body;
}
