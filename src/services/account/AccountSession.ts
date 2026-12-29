import {checkInDue,doorOf,HOUR,MINUTE,readHolder,readRecovery,readSavedAccount,readStopReason,retryDelay,type AccountError,type Door,type SavedAccount} from '../../domain/account';
import {MOST_WRONG,type SavedLock} from '../../domain/screenLock';

/** What came back: an answer, a device that knows it has no internet, a server that could not be reached, or silence. */
export type Reply={kind:'answer';status:number;body:unknown}|{kind:'offline'|'unreachable'|'silent'};
/** With a credential the server is asked as this device. It goes in a header, so that it can be checked before the rest is read. */
export type Post=(path:string,body:Record<string,unknown>,credential?:string)=>Promise<Reply>;
/** The device's locked storage. It holds one text. */
export type AccountStore={read():Promise<string|null>;write(text:string):Promise<void>};
export type AuthenticatorSetup={uri:string;key:string};
export type Outcome={ok:true}|{ok:false;error:AccountError};
export type CheckInResult='connected'|'stopped'|'not_due'|'nobody'|'offline'|'unreachable'|'no_answer'|'not_saved';

const TICKET_MS=10*60_000;
const PATIENCE_MS=20_000;
/** Records are more than a sign-in, and a connection on a site can be slow. */
const PATIENCE_WITH_RECORDS_MS=180_000;
const DEVICE_KEY=/^dxc1\.\d+\.\d+\.[\w-]{43}\.[\w-]{43}$/;
const SIX_NUMBERS=/^\d{6}$/;
const START_REFUSALS=['invalid_credentials','password_expired','busy','too_many_requests'] as const;
const FINISH_REFUSALS=['invalid_code','sign_in_expired','device_limit','device_taken','busy','too_many_requests'] as const;
const PASSWORD_RULES=['too_short','too_long','common','same_password'] as const;

const field=(body:unknown,name:string):unknown=>typeof body==='object'&&body!==null&&Object.hasOwn(body,name)?(body as Record<string,unknown>)[name]:undefined;
const oneOf=<T extends string>(known:readonly T[],value:unknown):T|null=>known.find(item=>item===value)??null;
const deviceKey=(value:unknown):string|null=>typeof value==='string'&&DEVICE_KEY.test(value)?value:null;
const unanswered=(reply:Reply):'offline'|'unreachable'|'no_answer'=>reply.kind==='offline'||reply.kind==='unreachable'?reply.kind:'no_answer';

/**
 * DEC-717, section 28.4. Signs this device in, keeps it signed in, and learns of a removal or a deactivation. It touches
 * no record. The password and the code stay in memory only until the sign-in is finished or left.
 */
export class AccountSession{
  private account:SavedAccount|null=null;
  private proven:string|null=null;
  private readonly listeners=new Set<()=>void>();
  /** A sign-in between the password and the code. */
  private pending:{signIn:string;password:string|null;startedAt:number;byEmail:boolean}|null=null;
  /** Changes when a sign-in is left, so that a late answer is recognised. */
  private attempt=0;
  private failures=0;
  private nextTry=0;
  /** When the server last answered this device. */
  private heardAt=0;
  private doorNow:Door={open:false,because:'nobody'};
  private turn:Promise<unknown>=Promise.resolve();
  private writing:Promise<unknown>=Promise.resolve();

  constructor(private readonly deps:{
    store:AccountStore;post:Post;platform:'android'|'windows';
    /** Whether this device already holds records of the business. */
    holdsRecords():Promise<boolean>;
    now?:()=>number;
    /** How long an answer is waited for. */
    patience?:number;
  }){}

  get current():SavedAccount|null{return this.account;}
  /** `signedInAt` of the sign-in that was given since the app was opened, with name, password and code (DEC-739). */
  get provenAt():string|null{return this.proven;}
  /** DEC-738. Whether the app may be opened on this device. */
  get door():Door{return this.doorNow;}
  /**
   * The days pass without anything happening here, so this is asked when the app or a page is opened, and not while a
   * person types: the page would be gone with what stands on it.
   */
  lookAtClock():void{
    if(this.judge())this.tell();
    const late=()=>this.account?.state==='in'&&this.now()-Date.parse(this.account.seenAt)>=HOUR;
    if(late())void this.inTurn(async()=>{if(late())await this.save({...this.account!,seenAt:new Date(this.now()).toISOString()});});
  }
  readonly subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};

  async load():Promise<void>{
    const text=await this.deps.store.read().catch(()=>null);
    if(!this.account)this.show(readSavedAccount(text));
  }

  async begin(name:string,password:string):Promise<{ok:true;setup:AuthenticatorSetup|null}|{ok:false;error:AccountError}>{
    this.cancel();
    if(!name.trim()||!password)return{ok:false,error:'name_and_password'};
    const attempt=this.attempt,startedAt=this.now();
    const reply=await this.ask('/api/device/sign-in',{name:name.trim(),password});
    if(attempt!==this.attempt)return{ok:false,error:'cancelled'};
    if(reply.kind!=='answer')return{ok:false,error:unanswered(reply)};
    const signIn=field(reply.body,'signIn'),setup=readSetup(field(reply.body,'setup'));
    if(reply.status!==200||typeof signIn!=='string'||setup===undefined)return{ok:false,error:reply.status===200?'no_answer':this.refusedStart(reply.body,name)};
    this.pending={signIn,password:setup?password:null,startedAt,byEmail:name.includes('@')};
    return{ok:true,setup};
  }

  async finish(code:string,deviceName:string):Promise<Outcome>{
    const name=deviceName.trim(),pending=this.pending,attempt=this.attempt;
    if(!SIX_NUMBERS.test(code))return{ok:false,error:'code_missing'};
    if(!name)return{ok:false,error:'device_name_missing'};
    if(!pending||this.now()-pending.startedAt>=TICKET_MS)return this.endWith('sign_in_expired');
    // Not knowing counts as holding records: then only the Owner may sign in, and nobody sees another person's by mistake.
    const hasRecords=await this.deps.holdsRecords().catch(()=>true);
    const body={signIn:pending.signIn,code,device:{name,platform:this.deps.platform,heldBy:this.account?.holder.id??null,hasRecords}};
    const asked=pending.password===null?this.deps.post('/api/device/sign-in/code',body):this.deps.post('/api/device/sign-in/setup',{...body,password:pending.password});
    const reply=await this.within(asked);
    const left=attempt!==this.attempt;
    if(left||reply.kind==='silent'){
      // Whoever stopped waiting is not signed in, so a sign-in that still arrives is given back.
      void asked.then(late=>{const key=signedIn(late)?.key;if(key)return this.deps.post('/api/device/sign-out',{credential:key});return undefined;}).catch(()=>{});
      return{ok:false,error:left?'cancelled':'no_answer'};
    }
    if(reply.kind!=='answer')return{ok:false,error:unanswered(reply)};
    const made=signedIn(reply);
    if(!made){
      const error=reply.status===201?'no_answer':oneOf(FINISH_REFUSALS,field(reply.body,'error'))??'no_answer';
      // Only the Owner signs in with an email, and may use more devices than the others.
      if(error==='device_limit'&&pending.byEmail)return{ok:false,error:'owner_device_limit'};
      return error==='sign_in_expired'?this.endWith(error):{ok:false,error};
    }
    const now=new Date(this.now()).toISOString();
    let earlier:string|null=null;this.proven=now;
    const saved=await this.inTurn(()=>{
      const before=this.account;if(before?.state==='in')earlier=before.key;
      return this.save({version:1,state:'in',holder:made.holder,key:made.key,deviceName:name,signedInAt:now,lastConnectedAt:now,seenAt:now,reason:null,recovery:null},
        // Signed in again on a device that was open: the same PIN goes on. After too many wrong ones, or for somebody else, a new one.
        before?.state==='in'&&before.holder.id===made.holder.id&&(before.lock?.wrong??0)<MOST_WRONG?undefined:null);
    });
    if(!saved){void this.deps.post('/api/device/sign-out',{credential:made.key}).catch(()=>{});return this.endWith('not_saved');}
    // Signed in again before it was over: otherwise the same device would stand in the Owner's list once for each month.
    if(earlier)void this.deps.post('/api/device/sign-out',{credential:earlier}).catch(()=>{});
    this.cancel();this.failures=0;
    return{ok:true};
  }

  /** Leaves an unfinished sign-in and forgets what was typed for it. */
  cancel():void{this.attempt+=1;this.pending=null;}

  /**
   * Exchanges the device key for the next one, at most once a day unless asked. The old key is kept until the new one is
   * saved, and a lost reply is asked for again with the old one: the server then gives the same new key.
   */
  checkIn(asked=false):Promise<CheckInResult>{return this.inTurn(()=>this.exchange(asked));}

  /**
   * DEC-738. When the app opens, comes back to the screen, and each minute: a device that was removed closes the next time
   * it has internet. Between the exchanges it asks with the key it has, because an exchange whose answer is lost can end
   * the sign-in of a person who did nothing wrong. No logo has this fingerprint; what counts is whether the server
   * still knows this device.
   */
  async look():Promise<void>{
    if(await this.checkIn()==='connected'||Math.abs(this.now()-this.heardAt)<MINUTE/2)return;
    await this.askAsDevice('/api/device/sharing/logo',{fingerprint:'0'.repeat(64)});
  }

  /** DEC-734. The server's number of this device while its Owner is signed in; until there are permissions nobody else shares (DEC-707). */
  get sharingDevice():string|null{
    const account=this.account;
    return this.doorNow.open&&account?.state==='in'&&account.holder.isOwner?account.key!.split('.')[1]??null:null;
  }

  /** Asks the server as this device. Null: nobody who may share is signed in here, or not any more. */
  async askAsDevice(path:string,body:Record<string,unknown>):Promise<Reply|null>{
    for(let again=false;;again=true){
      const key=this.sharingDevice===null?null:this.account!.key!;
      if(key===null)return null;
      const reply=await this.within(this.deps.post(path,body,key),PATIENCE_WITH_RECORDS_MS);
      if(reply.kind==='answer'&&reply.status!==401)this.heardAt=this.now();
      if(again||reply.kind!=='answer'||reply.status!==401)return reply;
      // Exchanged for the next key while this was under way, or this device was ended. The exchange tells which.
      if(this.account?.key!==key)continue;
      const found=await this.checkIn(true);
      if(found!=='connected'&&found!=='stopped')return{kind:found==='offline'?'offline':'unreachable'};
    }
  }

  async signOut():Promise<{told:boolean}>{
    return this.inTurn(async()=>{
      const account=this.account;if(!account?.key)return{told:false};
      const reply=await this.ask('/api/device/sign-out',{credential:account.key});
      const out:SavedAccount={...account,state:'out',key:null,reason:null,recovery:null,lock:null};
      if(!await this.save(out,null))this.show(out);
      return{told:reply.kind==='answer'&&reply.status===200};
    });
  }

  async changePassword(present:string,next:string,again:string,code:string):Promise<Outcome>{
    if(!present)return{ok:false,error:'present_password_missing'};
    if(next.length<15)return{ok:false,error:'too_short'};
    if(next!==again)return{ok:false,error:'not_the_same'};
    if(!SIX_NUMBERS.test(code))return{ok:false,error:'code_missing'};
    return this.inTurn<Outcome>(async()=>{
      const credential=this.account?.key;if(!credential)return{ok:false,error:'stopped'};
      const reply=await this.ask('/api/device/password',{credential,password:present,newPassword:next,code});
      if(reply.kind==='offline')return{ok:false,error:'password_offline'};
      if(reply.kind!=='answer')return{ok:false,error:'password_unknown'};
      if(reply.status===200&&field(reply.body,'changed')===true)return{ok:true};
      const error=field(reply.body,'error');
      if(error==='new_password_refused')return{ok:false,error:oneOf(PASSWORD_RULES,field(reply.body,'reason'))??'common'};
      if(error==='invalid_credentials')return{ok:false,error:'wrong_present_password'};
      if(error==='unauthorized'||error==='owner_not_here'){await this.exchange(true);return{ok:false,error:'stopped'};}
      return{ok:false,error:oneOf(['invalid_code','busy','too_many_requests'] as const,error)??'password_unknown'};
    });
  }

  private async exchange(asked:boolean):Promise<CheckInResult>{
    const account=this.account;
    if(!account?.key)return'nobody';
    if(!asked&&(!checkInDue(account,new Date(this.now()))||(this.failures>0&&this.now()<this.nextTry)))return'not_due';
    let result:CheckInResult='no_answer';
    for(let attempt=0;attempt<2;attempt+=1){
      const reply=await this.ask('/api/device/credential',{credential:account.key});
      if(reply.kind==='offline'){result='offline';break;}
      const next=reply.kind==='answer'?answered(account,reply,new Date(this.now()).toISOString()):null;
      if(!next){result=unanswered(reply);continue;}
      if(!await this.save(next)){result='not_saved';break;}
      this.failures=0;
      return next.state==='in'?'connected':'stopped';
    }
    this.failures+=1;this.nextTry=this.now()+retryDelay(this.failures);
    return result;
  }

  private now(){return(this.deps.now??Date.now)();}
  private endWith(error:AccountError):Outcome{this.cancel();return{ok:false,error};}
  /** One thing at a time, so that two exchanges never use the same key. */
  private inTurn<T>(work:()=>Promise<T>):Promise<T>{const mine=this.turn.then(work);this.turn=mine.catch(()=>{});return mine;}
  private ask(path:string,body:Record<string,unknown>){return this.within(this.deps.post(path,body));}
  private within(asked:Promise<Reply>,patience=PATIENCE_MS):Promise<Reply>{
    return new Promise(done=>{
      const timer=setTimeout(()=>done({kind:'silent'}),this.deps.patience??patience);
      asked.catch(():Reply=>({kind:'unreachable'})).then(reply=>{clearTimeout(timer);done(reply);});
    });
  }
  /** DEC-739. Does not wait for the server, as everything that is in turn may: the person stands before the lock. */
  changeLock(change:(lock:SavedLock|null)=>SavedLock|null):Promise<boolean>{
    return this.write(now=>now?.state==='in'?{...now,lock:change(now.lock)}:null);
  }
  /** Keeps the lock as it is by then, unless there is to be none. */
  private save(next:Omit<SavedAccount,'lock'>,lock?:null):Promise<boolean>{return this.write(now=>({...next,lock:lock===undefined?now?.lock??null:lock}));}
  /** One after the other, and each works out what it writes when it is its turn, so none loses what another has written. */
  private write(make:(now:SavedAccount|null)=>SavedAccount|null):Promise<boolean>{
    const mine=this.writing.then(async()=>{
      const next=make(this.account);if(!next)return false;
      try{await this.deps.store.write(JSON.stringify(next));}catch{return false;}
      this.show(next);return true;
    });
    this.writing=mine.catch(()=>false);return mine;
  }
  private show(next:SavedAccount|null){
    const before=this.account;this.account=next;
    // A mere contact with the server says nothing new about the door.
    if(next?.state!=='in'||before?.state!=='in'||next.signedInAt!==before.signedInAt)this.judge();
    this.tell();
  }
  private tell(){for(const listener of [...this.listeners])listener();}
  /** Whether the answer is another one now. */
  private judge():boolean{
    const next=doorOf(this.account,new Date(this.now()));
    if(JSON.stringify(next)===JSON.stringify(this.doorNow))return false;
    this.doorNow=next;return true;
  }
  /** Only the Owner can sign in today (DEC-709), with a name that has an @. */
  private refusedStart(body:unknown,name:string):AccountError{
    const error=oneOf(START_REFUSALS,field(body,'error'))??'no_answer';
    return error==='invalid_credentials'&&!name.includes('@')?'whole_name':error;
  }
}

/** `undefined`: not something this server sends. */
function readSetup(value:unknown):AuthenticatorSetup|null|undefined{
  if(value===null)return null;
  const uri=field(value,'uri'),key=field(value,'key');
  return typeof uri==='string'&&uri.startsWith('otpauth://totp/')&&typeof key==='string'&&/^[A-Z2-7]+=*$/i.test(key)?{uri,key}:undefined;
}

function signedIn(reply:Reply){
  if(reply.kind!=='answer'||reply.status!==201)return null;
  const key=deviceKey(field(reply.body,'credential')),holder=readHolder(field(reply.body,'account'));
  return key&&holder?{key,holder}:null;
}

/** What an answer to an exchange means for this device; `null` when it is no answer of this server. */
function answered(account:SavedAccount,reply:Extract<Reply,{kind:'answer'}>,now:string):SavedAccount|null{
  if(reply.status===200){
    const key=deviceKey(field(reply.body,'credential'));
    return key?{...account,state:'in',key,lastConnectedAt:now,seenAt:now>account.seenAt?now:account.seenAt,reason:null,recovery:readRecovery(field(reply.body,'ownerRecovery'))}:null;
  }
  if(reply.status!==401||field(reply.body,'error')!=='unauthorized')return null;
  const reason=readStopReason(field(reply.body,'reason'));
  const stopped={...account,lastConnectedAt:now,recovery:null};
  // Only a deactivated person locks the app (DEC-573 (5)), and only a named other reason opens it again.
  if(reason==='deactivated'||(account.state==='locked'&&reason===null))return{...stopped,state:'locked',reason:'deactivated'};
  return{...stopped,state:'again',reason:account.state==='locked'||account.reason==='reactivated'?'reactivated':reason??'sign_in_again'};
}
