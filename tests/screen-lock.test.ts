import {beforeEach,describe,expect,it} from 'vitest';

import {readSavedAccount} from '../src/domain/account';
import {AccountSession,type Reply} from '../src/services/account/AccountSession';
import {ScreenLock,type Finger} from '../src/services/account/ScreenLock';

/** DEC-739: when DROMEX is locked, what opens it, and what is never lost. */
const minute=60_000,day=24*60*minute,start=Date.parse('2026-12-29T20:00:00.000Z');
const holder={id:'person-1',name:'Made-up Owner',isOwner:true},PIN='480297';
const key=(device:number)=>`dxc1.${device}.1.${'a'.repeat(43)}.${'b'.repeat(43)}`;
let clock:number,steady:number,saved:string|null,failWrites:boolean,replies:Array<Reply|(()=>Promise<Reply>)>,made:number,fingers:{available:boolean;kept:string|null;answer:'right'|'cancelled'|'changed'};
const reply=(status:number,body:unknown):Reply=>({kind:'answer',status,body});
const pass=(ms:number)=>{clock+=ms;steady+=ms;};

const finger:Finger={
  available:()=>fingers.available,
  keep:async secret=>{if(fingers.answer!=='right')return false;fingers.kept=secret;return true;},
  read:async()=>{if(fingers.answer==='cancelled')throw new Error('cancelled');return fingers.answer==='changed'?null:fingers.kept;},
};
/** What happens when the app is opened: everything in memory is new, only the storage is the same. */
async function open(word:'phone'|'laptop'='phone'){
  const session=new AccountSession({store:{read:async()=>saved,write:async text=>{if(failWrites)throw new Error('storage');saved=text;}},post:async()=>{const next=replies.shift();if(!next)throw new Error('Nothing prepared');return typeof next==='function'?next():next;},platform:word==='phone'?'android':'windows',holdsRecords:async()=>false,now:()=>clock,patience:1000});
  const lock=new ScreenLock({session,word,rounds:50,finger:word==='phone'?finger:null,randomHex:bytes=>(made+=1).toString(16).padStart(bytes*2,'0'),now:()=>clock,steady:()=>steady});
  await session.load();
  return{session,lock};
}
async function signIn(session:AccountSession){
  made+=1;replies.push(reply(200,{signIn:'sealed',expiresInSeconds:600,setup:null}),reply(201,{credential:key(made),account:holder}),reply(200,{signedOut:true}));
  await session.begin('owner@example.com','a long password here');expect(await session.finish('123456','Phone')).toEqual({ok:true});replies=[];pass(1);
}
/** A device where the Owner signed in and chose the PIN, and that was opened again. */
async function locked(word:'phone'|'laptop'='phone',secret=PIN){
  const first=await open(word);await signIn(first.session);await first.lock.choose(secret);if(first.lock.state==='finger')await first.lock.withFinger(false);
  expect(first.lock.state).toBe('open');return open(word);
}
beforeEach(()=>{clock=start;steady=1000;saved=null;failWrites=false;replies=[];made=0;fingers={available:false,kept:null,answer:'right'};});

describe('choosing the PIN',()=>{
  it('comes right after signing in, and nothing opens before',async()=>{
    const{session,lock}=await open();
    await signIn(session);expect(lock.state).toBe('choose');expect(lock.inside).toBe(false);
    expect(await lock.choose(PIN)).toBeNull();expect(lock.state).toBe('open');expect(lock.inside).toBe(true);
  });
  it('is asked again when the app was closed before one was chosen',async()=>{
    const{session}=await open();await signIn(session);
    const{lock}=await open();expect(lock.state).toBe('choose');
  });
  it('takes no easy one, and says so when the device cannot keep it',async()=>{
    const{session,lock}=await open();await signIn(session);
    expect(await lock.choose('123456')).toBe('easy');expect(await lock.choose('48')).toBe('too_short');
    failWrites=true;expect(await lock.choose(PIN)).toBe('not_saved');expect(lock.state).toBe('choose');
  });
  it('never keeps the PIN itself, and two people with the same PIN keep something else',async()=>{
    await locked();const one=readSavedAccount(saved)!.lock!;saved=null;await locked();const two=readSavedAccount(saved)!.lock!;
    expect(saved).not.toContain(PIN);expect(one.hash).not.toBe(two.hash);expect(one.salt).not.toBe(two.salt);
  });
});

describe('opening',()=>{
  it('is locked each time the app is opened, and the PIN opens it without internet',async()=>{
    const{lock}=await locked();expect(lock.state).toBe('locked');expect(lock.inside).toBe(false);
    expect(await lock.open('480298')).toBe('wrong');expect(lock.state).toBe('locked');
    expect(await lock.open(PIN)).toBe('right');expect(lock.state).toBe('open');
    expect((await open()).lock.state).toBe('locked');
  });
  it('works the same with a password on the laptop',async()=>{
    const{lock}=await locked('laptop','kaza-wadi 7');
    expect(await lock.open('Kaza-wadi 7')).toBe('wrong');expect(await lock.open('kaza-wadi 7')).toBe('right');
  });
  it('opens straight after signing in again: the person just proved who they are',async()=>{
    const{session,lock}=await locked();await lock.open(PIN);
    pass(26*day);await signIn(session);expect(lock.state).toBe('open');
    const later=await open();expect(later.lock.state).toBe('locked');expect(await later.lock.open(PIN)).toBe('right');
  });
  it('is not opened by a mere contact with the server',async()=>{
    const{session,lock}=await locked();pass(day);
    replies.push(reply(200,{credential:key(1).replace('.1.','.1.'),expiresInSeconds:1,ownerRecovery:null}));await session.checkIn();
    expect(lock.state).toBe('locked');expect(readSavedAccount(saved)!.lock).not.toBeNull();
  });
});

describe('wrong tries',()=>{
  it('are counted, also when the app is closed in between',async()=>{
    let{lock}=await locked();
    for(let wrong=1;wrong<=3;wrong+=1){expect(await lock.open('111222')).toBe('wrong');({lock}=await open());expect(lock.wrong).toBe(wrong);}
    await lock.open('111222');expect(await lock.open('111222')).toBe('wrong');
    ({lock}=await open());expect(lock.wait).toBe(minute);
    expect(await lock.open(PIN)).toBe('wait');expect(lock.wrong).toBe(5);
    pass(minute);expect(await lock.open(PIN)).toBe('right');expect(lock.wrong).toBe(0);expect(readSavedAccount(saved)!.lock!.wrong).toBe(0);
  });
  it('ask for the whole sign-in after ten, also after a restart, and then for a new PIN',async()=>{
    const first=await locked();let{lock}=first;
    for(let wrong=0;wrong<10;wrong+=1){expect(await lock.open('111222')).toBe('wrong');pass(31*minute);}
    expect(lock.state).toBe('sign_in');expect(lock.because).toBe('pin_wrong');expect(await lock.open(PIN)).toBe('wait');
    const again=await open();lock=again.lock;expect(lock.state).toBe('sign_in');
    await signIn(again.session);expect(lock.state).toBe('choose');
    expect(await lock.choose('908172')).toBeNull();expect(lock.state).toBe('open');
  });
  it('are counted when the device cannot write them down',async()=>{
    const{lock}=await locked();failWrites=true;
    for(let wrong=1;wrong<=5;wrong+=1)await lock.open('111222');
    expect(lock.wrong).toBe(5);expect(lock.wait).toBe(minute);
  });
  it('do not wait for a slow server',async()=>{
    const{session,lock}=await locked();pass(day);let answer:(value:Reply)=>void=()=>{};
    replies.push(()=>new Promise(done=>{answer=done;}));const checking=session.checkIn();
    expect(await lock.open('111222')).toBe('wrong');expect(readSavedAccount(saved)!.lock!.wrong).toBe(1);
    answer(reply(200,{credential:key(1),expiresInSeconds:1,ownerRecovery:null}));expect(await checking).toBe('connected');
    // The new key and the count are both kept.
    expect(readSavedAccount(saved)!.lock!.wrong).toBe(1);expect(lock.wrong).toBe(1);
  });
  it('takes one try at a time',async()=>{
    const{lock}=await locked();
    expect(await Promise.all([lock.open('111222'),lock.open('111333')])).toEqual(['wrong','wait']);expect(lock.wrong).toBe(1);
  });
});

describe('a forgotten PIN',()=>{
  it('needs the whole sign-in, then a new one is chosen',async()=>{
    const{session,lock}=await locked();lock.forgotten(true);expect(lock.state).toBe('sign_in');expect(lock.because).toBe('pin_forgotten');
    const seen:string[]=[];lock.subscribe(()=>{seen.push(lock.state);});
    await signIn(session);await new Promise(done=>setTimeout(done,5));
    // Not even for a moment open in between.
    expect(seen).toContain('choose');expect(seen).not.toContain('open');expect(lock.inside).toBe(false);expect(readSavedAccount(saved)!.lock).toBeNull();
    await lock.choose('908172');const later=await open();expect(await later.lock.open(PIN)).toBe('wrong');expect(await later.lock.open('908172')).toBe('right');
  });
  it('asks for a new one also when the device cannot forget the old one',async()=>{
    const{session,lock}=await locked();lock.forgotten(true);let written=0;
    lock.subscribe(()=>{written+=1;failWrites=written>=1;});
    await signIn(session).catch(()=>{});await new Promise(done=>setTimeout(done,5));expect(lock.state).toBe('choose');
    expect(await lock.choose('908172')).toBe('not_saved');expect(lock.state).toBe('choose');
    failWrites=false;const save=lock.choose('908172');failWrites=false;expect(await save).toBeNull();expect(lock.state).toBe('open');
  });
  it('can be taken back by whoever tapped it by mistake',async()=>{
    const{lock}=await locked();lock.forgotten(true);lock.forgotten(false);expect(lock.state).toBe('locked');expect(await lock.open(PIN)).toBe('right');
  });
});

describe('being away',()=>{
  it('locks after more than a minute, not for a photo in between',async()=>{
    const{lock}=await locked();await lock.open(PIN);
    lock.touch();pass(50_000);lock.look(minute);expect(lock.state).toBe('open');
    lock.touch();pass(minute+1);lock.look(minute);expect(lock.state).toBe('locked');
    // What was half typed is still there: the pages stay, under the lock.
    expect(lock.inside).toBe(true);
  });
  it('is not fooled by a clock that was set back',async()=>{
    const{lock}=await locked();await lock.open(PIN);
    lock.touch();steady+=5*minute;clock-=30_000;lock.look(minute);expect(lock.state).toBe('locked');
    await lock.open(PIN);lock.touch();steady+=5*minute;clock+=1000;lock.look(minute);expect(lock.state).toBe('locked');
    // A phone that sleeps may stop the steady clock.
    await lock.open(PIN);lock.touch();clock+=5*minute;lock.look(minute);expect(lock.state).toBe('locked');
  });
  it('counts each touch on the laptop, and a touch after a long time does not open it',async()=>{
    const{lock}=await locked('laptop','kaza-wadi 7');await lock.open('kaza-wadi 7');
    for(let round=0;round<5;round+=1){pass(9*minute);lock.look(10*minute);lock.touch();}expect(lock.state).toBe('open');
    pass(11*minute);lock.look(10*minute);lock.touch();expect(lock.state).toBe('locked');
  });
  it('also locks while the question about the fingerprint is open',async()=>{
    fingers.available=true;const{session,lock}=await open();await signIn(session);await lock.choose(PIN);expect(lock.state).toBe('finger');
    lock.touch();pass(2*minute);lock.look(minute);expect(lock.state).toBe('locked');
  });
});

describe('the fingerprint',()=>{
  const withFinger=async()=>{fingers.available=true;const{session,lock}=await open();await signIn(session);await lock.choose(PIN);expect(lock.state).toBe('finger');expect(await lock.withFinger(true)).toBe(true);expect(lock.state).toBe('open');return open();};
  it('is offered once, only where the phone has one, and opens it from then on',async()=>{
    const{lock}=await withFinger();expect(lock.finger).toBe(true);
    expect(await lock.byFinger()).toBe('right');expect(lock.state).toBe('open');
    expect(saved).not.toContain(fingers.kept);
  });
  it('can be left out, and the PIN always works as well',async()=>{
    fingers.available=true;const none=await locked();expect(none.lock.finger).toBe(false);expect(await none.lock.byFinger()).toBe('no');
    saved=null;const{lock}=await withFinger();expect(await lock.open(PIN)).toBe('right');
  });
  it('stays with the question when it did not work',async()=>{
    fingers.available=true;const{session,lock}=await open();await signIn(session);await lock.choose(PIN);
    fingers.answer='cancelled';expect(await lock.withFinger(true)).toBe(false);expect(lock.state).toBe('finger');
    await lock.withFinger(false);expect(lock.state).toBe('open');
  });
  it('opens nothing when it was cancelled, is another one, or the fingerprints of the phone changed',async()=>{
    const{lock}=await withFinger();
    fingers.answer='cancelled';expect(await lock.byFinger()).toBe('no');expect(lock.finger).toBe(true);
    fingers.answer='right';fingers.kept='another secret';expect(await lock.byFinger()).toBe('changed');
    expect(lock.state).toBe('locked');expect(lock.finger).toBe(false);
    saved=null;const other=await withFinger();fingers.answer='changed';expect(await other.lock.byFinger()).toBe('changed');
    expect(other.lock.state).toBe('locked');expect((await open()).lock.finger).toBe(false);
  });
  it('does not go around the wait after wrong tries',async()=>{
    const{lock}=await withFinger();for(let wrong=0;wrong<5;wrong+=1)await lock.open('111222');
    expect(await lock.byFinger()).toBe('no');expect(lock.state).toBe('locked');
  });
});

describe('together with the sign-in',()=>{
  it('is gone when somebody signs out or the device was removed: whoever signs in chooses a new PIN',async()=>{
    const out=await locked();await out.lock.open(PIN);replies.push(reply(200,{signedOut:true}));await out.session.signOut();
    expect(readSavedAccount(saved)).toMatchObject({state:'out',lock:null});expect(out.lock.inside).toBe(false);
    await signIn(out.session);expect(out.lock.state).toBe('choose');
    saved=null;const gone=await locked();await gone.lock.open(PIN);
    replies.push(reply(401,{error:'unauthorized',reason:'removed'}));await gone.session.checkIn(true);
    expect(gone.lock.inside).toBe(false);await signIn(gone.session);expect(gone.lock.state).toBe('choose');
  });
  it('a device that is allowed again without a new sign-in stays locked',async()=>{
    const{session,lock}=await locked();await lock.open(PIN);
    replies.push(reply(401,{error:'unauthorized',reason:'sign_in_again'}));await session.checkIn(true);
    replies.push(reply(200,{credential:key(1),expiresInSeconds:1,ownerRecovery:null}));await session.checkIn(true);
    expect(session.current?.state).toBe('in');expect(lock.state).toBe('locked');
  });
  it('only a sign-in that was given now opens it, whatever is told before the saved one was read',async()=>{
    await locked();const session=new AccountSession({store:{read:async()=>saved,write:async()=>{}},post:async()=>({kind:'offline'}),platform:'android',holdsRecords:async()=>false,now:()=>clock});
    let listener=()=>{};const lock=new ScreenLock({session:{get current(){return session.current;},get provenAt(){return session.provenAt;},subscribe:next=>{listener=next;return session.subscribe(next);},changeLock:change=>session.changeLock(change)},word:'phone',rounds:50,finger:null,randomHex:bytes=>'0'.repeat(bytes*2),now:()=>clock,steady:()=>steady});
    listener();await session.load();expect(lock.state).toBe('locked');
  });
  it('tells the screens about every change',async()=>{
    const{lock}=await locked();let told=0;const stop=lock.subscribe(()=>{told+=1;});
    await lock.open(PIN);expect(told).toBeGreaterThan(0);const before=told;lock.touch();pass(2*minute);lock.look(minute);expect(told).toBe(before+1);
    stop();lock.forgotten(true);expect(told).toBe(before+1);
  });
});
