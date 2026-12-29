import {sha256} from '@noble/hashes/sha256';
import {bytesToHex,hexToBytes,utf8ToBytes} from '@noble/hashes/utils';

import type {DeviceWord,SavedAccount} from '../../domain/account';
import {MOST_WRONG,secretProblem,waitLeft,type SavedLock,type SecretProblem} from '../../domain/screenLock';
import {pbkdf2Sha256} from '../backup/Pbkdf2Sha256';

/** The fingerprint of the phone. `read` gives null when the fingerprints changed, and throws when the person cancelled. */
export type Finger={available():boolean;keep(secret:string):Promise<boolean>;read():Promise<string|null>};
/** `sign_in`: too many wrong tries, or forgotten. Only the whole sign-in helps. */
export type LockState='open'|'choose'|'finger'|'locked'|'sign_in';
type Session={
  readonly current:SavedAccount|null;
  readonly provenAt:string|null;
  subscribe(listener:()=>void):()=>void;
  changeLock(change:(lock:SavedLock|null)=>SavedLock|null):Promise<boolean>;
};
type Moment={date:number;steady:number};

/**
 * DEC-739. DROMEX asks for a PIN (phone) or a password (laptop) each time it is opened. This is about who may look at the
 * screen; whether the device may be used at all is the door of `AccountSession` (DEC-738). It is kept with the sign-in,
 * so that whoever takes it away has signed the device out.
 */
export class ScreenLock{
  /** The PIN, the fingerprint or a whole sign-in was given since it was locked. */
  private opened=false;
  private offering=false;
  private forgot=false;
  /** Signed in after "Forgot": the old one does not count any more, also until it is erased. */
  private replacing=false;
  private entered=false;
  private busy=false;
  /** Wrong tries that could not be written down, and the last of them. */
  private unwritten=0;
  private unwrittenAt:string|null=null;
  /** The whole sign-in that already opened it, so that it does so once. */
  private counted:string|null=null;
  private lastTouch:Moment|null=null;
  private listeners=new Set<()=>void>();

  constructor(private readonly deps:{
    session:Session;word:DeviceWord;rounds:number;finger:Finger|null;randomHex(bytes:number):string;now?:()=>number;steady?:()=>number;
  }){
    if(deps.session.current)this.follow();
    deps.session.subscribe(()=>this.follow());
  }

  readonly subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
  get word():DeviceWord{return this.deps.word;}
  /** `open` also while nobody is signed in: then the door is closed, and shows its own page. */
  get state():LockState{
    const account=this.deps.session.current;
    if(account?.state!=='in')return'open';
    if(!account.lock||this.replacing)return'choose';
    if(this.opened)return this.offering?'finger':'open';
    return this.wrong>=MOST_WRONG||this.forgot?'sign_in':'locked';
  }
  /** Why the whole sign-in is asked for. */
  get because():'pin_wrong'|'pin_forgotten'{return this.wrong>=MOST_WRONG?'pin_wrong':'pin_forgotten';}
  /** The pages of the app were shown since the sign-in, so what is half typed on them has to stay under the lock. */
  get inside():boolean{return this.entered;}
  get wrong():number{return(this.kept?.wrong??0)+this.unwritten;}
  /** Milliseconds until the next try. */
  get wait():number{return this.kept?waitLeft({wrong:this.wrong,wrongAt:this.unwrittenAt??this.kept.wrongAt},new Date(this.now())):0;}
  get finger():boolean{return this.kept?.finger!=null&&this.deps.finger!==null;}

  /** What is wrong with a new one, before it is typed the second time. */
  problem(secret:string):SecretProblem|null{return secretProblem(secret,this.word);}
  async choose(secret:string):Promise<SecretProblem|'not_saved'|null>{
    const problem=this.problem(secret);if(problem)return problem;
    const salt=this.deps.randomHex(16),{rounds}=this.deps,hash=await hashOf(secret,salt,rounds);
    if(this.state!=='choose')return'not_saved';
    this.opened=true;this.offering=this.deps.finger?.available()??false;this.forget();
    const replacing=this.replacing;this.replacing=false;
    if(await this.deps.session.changeLock(()=>({salt,hash,rounds,finger:null,wrong:0,wrongAt:null})))return null;
    this.opened=false;this.offering=false;this.replacing=replacing;return'not_saved';
  }
  /** The answer to the question whether the fingerprint may open it too. False: it did not work, and the question stays. */
  async withFinger(wanted:boolean):Promise<boolean>{
    if(wanted){
      const secret=this.deps.randomHex(32);
      if(!await this.deps.finger?.keep(secret).catch(()=>false))return false;
      if(!await this.change(lock=>({...lock,finger:shaOf(secret)})))return false;
    }
    this.offering=false;this.tell();return true;
  }

  async open(secret:string):Promise<'right'|'wrong'|'wait'>{
    const lock=this.kept;
    if(!lock||this.busy||this.state!=='locked'||this.wait>0)return'wait';
    this.busy=true;
    try{
      const right=same(await hashOf(secret,lock.salt,lock.rounds),lock.hash);
      if(right){await this.letIn();return'right';}
      const wrongAt=new Date(this.now()).toISOString();
      // Written down before the answer, so that closing the app gives no new tries.
      if(!await this.change(now=>({...now,wrong:now.wrong+1,wrongAt}))){this.unwritten+=1;this.unwrittenAt=wrongAt;}else this.unwrittenAt=null;
      this.tell();return'wrong';
    }finally{this.busy=false;}
  }
  /** `no`: cancelled, or not possible now. `changed`: the fingerprints of the phone are other ones, so only the PIN counts. */
  async byFinger():Promise<'right'|'no'|'changed'>{
    if(!this.finger||this.state!=='locked'||this.wait>0)return'no';
    let secret:string|null;try{secret=await this.deps.finger!.read();}catch{return'no';}
    if(this.state!=='locked')return'no';
    if(secret!==null&&same(shaOf(secret),this.kept!.finger!)){await this.letIn();return'right';}
    await this.change(lock=>({...lock,finger:null}));return'changed';
  }
  /** Leads to the whole sign-in, and back for whoever tapped it by mistake. */
  forgotten(yes:boolean):void{this.forgot=yes;this.tell();}

  /** The person is here now. */
  touch():void{this.lastTouch=this.moment();}
  /** Locks when nobody was here for longer than this. */
  look(limit:number):void{
    const last=this.lastTouch;if(!last||!this.opened)return;
    const now=this.moment();
    // Two clocks: the date can be set by hand, and the steady one may stop while the phone sleeps.
    if(now.date>=last.date-SMALL_STEP_MS&&Math.max(now.date-last.date,now.steady-last.steady)<=limit)return;
    this.opened=false;this.offering=false;this.tell();
  }

  private get kept():SavedLock|null{const account=this.deps.session.current;return account?.state==='in'?account.lock:null;}
  private async letIn(){
    if(this.wrong>0){await this.change(lock=>({...lock,wrong:0,wrongAt:null}));this.forget();}
    this.opened=true;this.forgot=false;this.tell();
  }
  private change(next:(lock:SavedLock)=>SavedLock):Promise<boolean>{return this.deps.session.changeLock(lock=>lock&&next(lock));}
  private forget(){this.unwritten=0;this.unwrittenAt=null;}
  private follow(){
    const{current:account,provenAt}=this.deps.session;
    if(account?.state!=='in'){this.opened=false;this.offering=false;this.forgot=false;this.replacing=false;this.entered=false;this.forget();}
    // The sign-in that was there when the app was opened proves nothing; one that is given now does.
    else if(provenAt===account.signedInAt&&provenAt!==this.counted){
      this.counted=provenAt;this.opened=true;
      if(this.forgot){this.forgot=false;this.replacing=true;void this.deps.session.changeLock(()=>null).then(erased=>{if(erased)this.replacing=false;});}
    }
    this.tell();
  }
  private tell(){
    if(this.deps.session.current?.state==='in'&&this.state==='open')this.entered=true;
    for(const listener of [...this.listeners])listener();
  }
  private now(){return(this.deps.now??Date.now)();}
  private moment():Moment{return{date:this.now(),steady:(this.deps.steady??(()=>performance.now()))()};}
}

/** A clock is put right by itself by a second or two. */
const SMALL_STEP_MS=5_000;
const hashOf=async(secret:string,salt:string,rounds:number)=>bytesToHex(await pbkdf2Sha256(utf8ToBytes(secret),hexToBytes(salt),rounds));
const shaOf=(secret:string)=>bytesToHex(sha256(utf8ToBytes(secret)));
function same(one:string,other:string):boolean{
  let different=one.length^other.length;
  for(let index=0;index<one.length;index+=1)different|=one.charCodeAt(index)^other.charCodeAt(index);
  return different===0;
}
