import {beforeEach,describe,expect,it} from 'vitest';

import {readSavedAccount} from '../src/domain/account';
import {AccountSession,type Reply} from '../src/services/account/AccountSession';

/** DEC-717, section 28.4: what the device keeps, checking in, a lost reply, and what each answer does. */
type Sent={path:string;body:Record<string,unknown>;credential?:string};
const day=24*60*60*1000,minute=60_000;
const start=Date.parse('2026-12-24T14:05:00.000Z');
const holder={id:'person-1',name:'Rami Haddad',isOwner:false};
const key=(generation:number)=>`dxc1.7.${generation}.${'a'.repeat(43)}.${'b'.repeat(43)}`;

let clock:number,sent:Sent[],replies:Array<Reply|(()=>Reply|Promise<Reply>)>,saved:string|null,writes:string[],failWrites:boolean,records:boolean;
const reply=(status:number,body:unknown):Reply=>({kind:'answer',status,body});
const swapped=(generation:number,ownerRecovery:unknown=null)=>reply(200,{credential:key(generation),expiresInSeconds:180*86400,ownerRecovery});
const signedIn=(who=holder)=>reply(201,{credential:key(1),expiresInSeconds:180*86400,account:who});
const stopped=(reason?:string)=>reply(401,reason?{error:'unauthorized',reason}:{error:'unauthorized'});

function open(patience=1000){
  return new AccountSession({
    store:{read:async()=>saved,write:async text=>{if(failWrites)throw new Error('storage');writes.push(text);saved=text;}},
    post:async(path,body,credential)=>{sent.push({path,body,...(credential!==undefined&&{credential})});const next=replies.shift();if(!next)throw new Error(`Nothing prepared for ${path}`);return typeof next==='function'?next():next;},
    platform:'android',holdsRecords:async()=>records,now:()=>clock,patience,
  });
}
/** A device where Rami has signed in. */
async function device(change:Record<string,unknown>={}){
  saved=JSON.stringify({version:1,state:'in',holder,key:key(1),deviceName:'Rami phone',signedInAt:new Date(start).toISOString(),lastConnectedAt:new Date(start).toISOString(),reason:null,recovery:null,...change});
  const session=open();await session.load();return session;
}
beforeEach(()=>{clock=start;sent=[];replies=[];saved=null;writes=[];failWrites=false;records=false;});

describe('signing in',()=>{
  it('takes the name and password, then one code, and keeps only the device key and whose it is',async()=>{
    const session=open();await session.load();
    replies.push(reply(200,{signIn:'sealed',expiresInSeconds:600,setup:null}),signedIn());
    expect(await session.begin(' rami ','a long password here')).toEqual({ok:true,setup:null});
    expect(await session.finish('123456',' Rami phone ')).toEqual({ok:true});
    expect(sent).toEqual([
      {path:'/api/device/sign-in',body:{name:'rami',password:'a long password here'}},
      {path:'/api/device/sign-in/code',body:{signIn:'sealed',code:'123456',device:{name:'Rami phone',platform:'android',heldBy:null,hasRecords:false}}},
    ]);
    expect(readSavedAccount(saved)).toEqual({version:1,state:'in',holder,key:key(1),deviceName:'Rami phone',signedInAt:new Date(start).toISOString(),lastConnectedAt:new Date(start).toISOString(),seenAt:new Date(start).toISOString(),reason:null,recovery:null,lock:null});
    expect(writes.join()).not.toMatch(/a long password|123456|sealed/);
    expect(session.current?.state).toBe('in');
  });
  it('connects an authenticator the first time, with the password again',async()=>{
    const session=open();await session.load();
    const setup={uri:'otpauth://totp/DROMEX:rami?secret=ABCDEFGH&issuer=DROMEX',key:'ABCDEFGH'};
    replies.push(reply(200,{signIn:'sealed',expiresInSeconds:600,setup}),signedIn());
    expect(await session.begin('rami','a long password here')).toEqual({ok:true,setup});
    expect(await session.finish('123456','Rami phone')).toEqual({ok:true});
    expect(sent[1]).toMatchObject({path:'/api/device/sign-in/setup',body:{signIn:'sealed',password:'a long password here',code:'123456'}});
    expect(writes.join()).not.toMatch(/ABCDEFGH|a long password/);
  });
  it('tells the server whose device it was and whether it holds records',async()=>{
    records=true;
    const session=await device({state:'out',key:null});
    replies.push(reply(200,{signIn:'sealed',expiresInSeconds:600,setup:null}),reply(409,{error:'device_taken'}));
    await session.begin('sara','a long password here');
    expect(await session.finish('123456','Phone')).toEqual({ok:false,error:'device_taken'});
    expect(sent[1]!.body.device).toEqual({name:'Phone',platform:'android',heldBy:'person-1',hasRecords:true});
    expect(session.current).toMatchObject({state:'out',holder});
  });
  it('says that it holds records when it cannot look, so nobody sees another person’s by mistake',async()=>{
    const session=new AccountSession({store:{read:async()=>null,write:async()=>{}},post:async(path,body)=>{sent.push({path,body});return replies.shift() as Reply;},platform:'windows',holdsRecords:async()=>{throw new Error('closed');},now:()=>clock,patience:1000});
    replies.push(reply(200,{signIn:'sealed',expiresInSeconds:600,setup:null}),signedIn());
    await session.begin('rami','a long password here');await session.finish('123456','Laptop');
    expect(sent[1]!.body.device).toMatchObject({platform:'windows',hasRecords:true});
  });
  it('checks what was typed before asking the server',async()=>{
    const session=open();await session.load();
    expect(await session.begin('  ','x')).toEqual({ok:false,error:'name_and_password'});
    expect(await session.begin('rami','')).toEqual({ok:false,error:'name_and_password'});
    replies.push(reply(200,{signIn:'sealed',expiresInSeconds:600,setup:null}));
    await session.begin('rami','a long password here');
    expect(await session.finish('12345','Phone')).toEqual({ok:false,error:'code_missing'});
    expect(await session.finish('123456','  ')).toEqual({ok:false,error:'device_name_missing'});
    expect(sent).toHaveLength(1);
  });
  it('says so when only a part of the name was typed: today only the Owner signs in, and with an @',async()=>{
    const session=open();await session.load();
    replies.push(reply(401,{error:'invalid_credentials'}));
    expect(await session.begin('two-words-47','a long password here')).toEqual({ok:false,error:'whole_name'});
  });
  it('passes on each refusal, and lets the person try the code again',async()=>{
    const session=open();await session.load();
    for(const[status,error]of [[401,'invalid_credentials'],[401,'password_expired'],[409,'busy'],[429,'too_many_requests']] as const){
      replies.push(reply(status,{error}));expect(await session.begin('rami@example.com','a long password here')).toEqual({ok:false,error});
    }
    replies.push(reply(200,{signIn:'sealed',expiresInSeconds:600,setup:null}),reply(401,{error:'invalid_code'}),signedIn());
    await session.begin('rami','a long password here');
    expect(await session.finish('111111','Phone')).toEqual({ok:false,error:'invalid_code'});
    expect(await session.finish('222222','Phone')).toEqual({ok:true});
  });
  it('tells the Owner, who may use more devices, something else about too many of them',async()=>{
    const session=open();await session.load();
    for(const[name,error]of [['owner@example.com','owner_device_limit'],['rami','device_limit']] as const){
      replies.push(reply(200,{signIn:'sealed',expiresInSeconds:600,setup:null}),reply(409,{error:'device_limit'}));
      await session.begin(name,'a long password here');expect(await session.finish('123456','Phone')).toEqual({ok:false,error});
    }
  });
  it('starts again after ten minutes, also when the server was not asked',async()=>{
    const session=open();await session.load();
    replies.push(reply(200,{signIn:'sealed',expiresInSeconds:600,setup:null}));
    await session.begin('rami','a long password here');clock+=10*minute;
    expect(await session.finish('123456','Phone')).toEqual({ok:false,error:'sign_in_expired'});
    expect(sent).toHaveLength(1);
  });
  it('says so when nothing answers, and takes no strange answer for a sign-in',async()=>{
    const session=open();await session.load();
    for(const[answer,error]of [[{kind:'offline'},'offline'],[{kind:'unreachable'},'unreachable'],[{kind:'silent'},'no_answer'],[reply(502,'<html>'),'no_answer'],[reply(200,{hello:1}),'no_answer'],[reply(500,{error:'internal_error'}),'no_answer'],[reply(401,{error:'constructor'}),'no_answer']] as Array<[Reply,string]>){
      replies.push(answer);expect(await session.begin('rami','a long password here')).toEqual({ok:false,error});
    }
    replies.push(reply(200,{signIn:'sealed',expiresInSeconds:600,setup:null}),reply(201,{credential:'something else',account:holder}));
    await session.begin('rami','a long password here');
    expect(await session.finish('123456','Phone')).toEqual({ok:false,error:'no_answer'});
    expect(saved).toBeNull();
  });
  it('gives up on a slow server, and takes back a sign-in that arrives too late',async()=>{
    const session=open(20);await session.load();
    let answer:(value:Reply)=>void=()=>{};
    replies.push(reply(200,{signIn:'sealed',expiresInSeconds:600,setup:null}),()=>new Promise<Reply>(done=>{answer=done;}),reply(200,{signedOut:true}));
    await session.begin('rami','a long password here');
    expect(await session.finish('123456','Phone')).toEqual({ok:false,error:'no_answer'});
    answer(signedIn());await new Promise(done=>setTimeout(done,5));
    expect(sent[2]).toEqual({path:'/api/device/sign-out',body:{credential:key(1)}});
    expect(saved).toBeNull();
  });
  it('takes back a sign-in that was cancelled while waiting',async()=>{
    const session=open();await session.load();
    let answer:(value:Reply)=>void=()=>{};
    replies.push(reply(200,{signIn:'sealed',expiresInSeconds:600,setup:null}),()=>new Promise<Reply>(done=>{answer=done;}),reply(200,{signedOut:true}));
    await session.begin('rami','a long password here');
    const finishing=session.finish('123456','Phone');await new Promise(done=>setTimeout(done,1));session.cancel();
    answer(signedIn());
    expect(await finishing).toEqual({ok:false,error:'cancelled'});
    await new Promise(done=>setTimeout(done,5));
    expect(sent.at(-1)).toEqual({path:'/api/device/sign-out',body:{credential:key(1)}});
    expect(session.current).toBeNull();expect(saved).toBeNull();
  });
  it('is not signed in when the device cannot keep the key, and tells the server',async()=>{
    const session=open();await session.load();failWrites=true;
    replies.push(reply(200,{signIn:'sealed',expiresInSeconds:600,setup:null}),signedIn(),reply(200,{signedOut:true}));
    await session.begin('rami','a long password here');
    expect(await session.finish('123456','Phone')).toEqual({ok:false,error:'not_saved'});
    expect(sent.at(-1)!.path).toBe('/api/device/sign-out');
    expect(session.current).toBeNull();
  });
});

/** DEC-738: signing in comes first, and again after a month. */
describe('the door of the app',()=>{
  const owner={...holder,isOwner:true};
  const enter=async(session:AccountSession,...more:Reply[])=>{
    replies.push(reply(200,{signIn:'sealed',expiresInSeconds:600,setup:null}),signedIn(owner),...more);
    await session.begin('owner@example.com','a long password here');return session.finish('123456','Phone');
  };
  it('is closed before anybody signed in, and open right after',async()=>{
    const session=open();expect(session.door).toEqual({open:false,because:'nobody'});
    await session.load();expect(session.door).toEqual({open:false,because:'nobody'});
    expect(await enter(session)).toEqual({ok:true});
    expect(session.door).toEqual({open:true,daysLeft:30});
    const reopened=open();await reopened.load();expect(reopened.door).toEqual({open:true,daysLeft:30});
  });
  it('closes after 30 days without internet, tells the screens, and sends nothing from then on',async()=>{
    const session=await device({holder:owner});let told=0;session.subscribe(()=>{told+=1;});
    clock+=29*day;session.lookAtClock();expect(session.door).toEqual({open:true,daysLeft:1});expect(session.sharingDevice).toBe('7');
    clock+=day;const before=told;session.lookAtClock();
    expect(session.door).toEqual({open:false,because:'month'});expect(told).toBeGreaterThan(before);
    expect(session.sharingDevice).toBeNull();expect(await session.askAsDevice('/api/device/sharing/join',{})).toBeNull();expect(sent).toEqual([]);
  });
  it('is not opened again by a contact with the server, only by signing in',async()=>{
    const session=await device({holder:owner});clock+=31*day;session.lookAtClock();
    replies.push(swapped(2));expect(await session.checkIn()).toBe('connected');
    expect(session.door).toEqual({open:false,because:'month'});
    expect(await enter(session,reply(200,{signedOut:true}))).toEqual({ok:true});
    expect(session.door).toEqual({open:true,daysLeft:30});
  });
  it('remembers the latest time it saw, so that a clock that is set back does not help',async()=>{
    const session=await device({holder:owner});clock+=20*day;session.lookAtClock();await new Promise(done=>setTimeout(done,5));
    expect(readSavedAccount(saved)?.seenAt).toBe(new Date(clock).toISOString());
    clock-=15*day;const reopened=open();await reopened.load();
    expect(reopened.door).toEqual({open:false,because:'clock'});
  });
  it('stays closed when the clock is set back and the server is reached: only signing in opens it',async()=>{
    const session=await device({holder:owner});clock+=20*day;session.lookAtClock();await new Promise(done=>setTimeout(done,5));
    clock-=15*day;session.lookAtClock();expect(session.door).toEqual({open:false,because:'clock'});
    replies.push(swapped(2));expect(await session.checkIn(true)).toBe('connected');session.lookAtClock();
    expect(session.door).toEqual({open:false,because:'clock'});
    expect(await enter(session,reply(200,{signedOut:true}))).toEqual({ok:true});
    expect(session.door).toEqual({open:true,daysLeft:30});
  });
  it('opens again by itself when the clock is put right',async()=>{
    const session=await device({holder:owner});clock-=2*day;session.lookAtClock();expect(session.door).toEqual({open:false,because:'clock'});
    clock+=2*day;session.lookAtClock();expect(session.door).toEqual({open:true,daysLeft:30});
  });
  it('writes that time down at most once an hour',async()=>{
    const session=await device();writes=[];
    clock+=59*minute;session.lookAtClock();clock+=minute;session.lookAtClock();clock+=minute;session.lookAtClock();await new Promise(done=>setTimeout(done,5));
    expect(writes).toHaveLength(1);
  });
  it('closes at once when the server says that this device was removed',async()=>{
    const session=await device({holder:owner});
    replies.push(stopped(),stopped('removed'));await session.askAsDevice('/api/device/sharing/changes',{});
    expect(session.door).toEqual({open:false,because:'stopped'});
  });
  it('notices that it was removed when the app is opened, also when it does not share yet',async()=>{
    const session=await device({holder:owner});clock+=minute;
    replies.push(stopped(),stopped('removed'));await session.look();
    expect(session.door).toEqual({open:false,because:'stopped'});
  });
  it('asks that without exchanging its key, because a lost answer to an exchange can end a sign-in',async()=>{
    const session=await device({holder:owner});clock+=minute;
    replies.push(reply(409,{error:'not_joined'}));await session.look();
    expect(sent).toEqual([{path:'/api/device/sharing/logo',body:{fingerprint:'0'.repeat(64)},credential:key(1)}]);
    expect(session.door).toMatchObject({open:true});
    // The sharing asked just now, or it was exchanged just now: nothing new to learn.
    await session.look();expect(sent).toHaveLength(1);
    clock+=day;replies.push(swapped(2));await session.look();expect(sent.slice(1).map(each=>each.path)).toEqual(['/api/device/credential']);
    clock+=minute;replies.push({kind:'offline'});await session.look();expect(session.door).toMatchObject({open:true});
  });
  it('closes when the person signs out, also without internet',async()=>{
    const session=await device();replies.push({kind:'offline'});await session.signOut();
    expect(session.door).toEqual({open:false,because:'nobody'});
  });
  it('signing in early takes the place of the earlier sign-in, which is given back to the server',async()=>{
    const session=await device({holder:owner});clock+=26*day;
    replies.push(reply(200,{signIn:'sealed',expiresInSeconds:600,setup:null}),reply(201,{credential:key(1).replace('dxc1.7.','dxc1.8.'),account:owner}),reply(200,{signedOut:true}));
    await session.begin('owner@example.com','a long password here');expect(await session.finish('123456','Phone')).toEqual({ok:true});
    expect(session.door).toEqual({open:true,daysLeft:30});expect(session.sharingDevice).toBe('8');
    expect(sent.at(-1)).toEqual({path:'/api/device/sign-out',body:{credential:key(1)}});
  });
  it('a sign-in that fails leaves the earlier one as it is',async()=>{
    const session=await device({holder:owner});clock+=26*day;session.lookAtClock();
    replies.push(reply(401,{error:'invalid_credentials'}));await session.begin('owner@example.com','wrong');
    expect(session.door).toMatchObject({open:true,daysLeft:4});expect(session.current?.key).toBe(key(1));
  });
});

describe('checking in',()=>{
  it('swaps the key once a day, in the background',async()=>{
    const session=await device();
    expect(await session.checkIn()).toBe('not_due');
    clock+=day;replies.push(swapped(2));
    expect(await session.checkIn()).toBe('connected');
    expect(sent).toEqual([{path:'/api/device/credential',body:{credential:key(1)}}]);
    expect(readSavedAccount(saved)).toMatchObject({key:key(2),lastConnectedAt:new Date(clock).toISOString(),state:'in'});
    expect(await session.checkIn()).toBe('not_due');
  });
  it('checks at once when the person asks',async()=>{
    const session=await device();replies.push(swapped(2));
    expect(await session.checkIn(true)).toBe('connected');
  });
  it('does nothing when nobody is signed in',async()=>{
    const session=open();await session.load();
    expect(await session.checkIn(true)).toBe('nobody');expect(sent).toEqual([]);
  });
  it('never drops the old key before the new one is saved',async()=>{
    const session=await device();clock+=day;failWrites=true;replies.push(swapped(2));
    expect(await session.checkIn()).toBe('not_saved');
    expect(readSavedAccount(saved)?.key).toBe(key(1));expect(session.current?.key).toBe(key(1));
    failWrites=false;clock+=minute;replies.push(swapped(2));
    expect(await session.checkIn()).toBe('connected');
    expect(sent.map(value=>value.body.credential)).toEqual([key(1),key(1)]);
    expect(readSavedAccount(saved)?.key).toBe(key(2));
  });
  it('tries a lost reply again at once, then a little later, with the same key',async()=>{
    const session=await device();clock+=day;
    replies.push({kind:'silent'},{kind:'silent'});
    expect(await session.checkIn()).toBe('no_answer');expect(sent).toHaveLength(2);
    clock+=minute/2;expect(await session.checkIn()).toBe('not_due');
    clock+=minute/2;replies.push(swapped(2));
    expect(await session.checkIn()).toBe('connected');
    expect(sent.every(value=>value.body.credential===key(1))).toBe(true);
  });
  it('without internet nothing happens, and nothing changes',async()=>{
    const session=await device();clock+=day;const before=saved;
    replies.push({kind:'offline'});
    expect(await session.checkIn()).toBe('offline');
    expect(sent).toHaveLength(1);expect(saved).toBe(before);expect(session.current?.state).toBe('in');
  });
  it('takes no strange answer for a refusal',async()=>{
    const session=await device();
    for(const strange of [reply(401,'<html>login</html>'),reply(401,{error:'other'}),reply(403,{error:'forbidden'}),reply(404,{error:'not_found'}),reply(500,{error:'internal_error'}),reply(200,{credential:'short'}),reply(200,null)]){
      replies.push(strange,strange);expect(await session.checkIn(true)).toBe('no_answer');
      expect(session.current).toMatchObject({state:'in',key:key(1)});
    }
  });
  it('does one swap at a time',async()=>{
    const session=await device();clock+=day;
    let busy=0,most=0;const slow=(generation:number)=>async()=>{busy+=1;most=Math.max(most,busy);await new Promise(done=>setTimeout(done,5));busy-=1;return swapped(generation);};
    replies.push(slow(2),slow(3));
    expect(await Promise.all([session.checkIn(),session.checkIn(),session.checkIn(true)])).toEqual(['connected','not_due','connected']);
    expect(most).toBe(1);
    expect(sent.map(value=>value.body.credential)).toEqual([key(1),key(2)]);
  });
  it('continues after the app was closed in the middle of a swap',async()=>{
    await device();clock+=day;
    // The server swapped to 2, the app was closed before it saved: it still has 1, and the server repeats 2.
    const session=open();await session.load();replies.push(swapped(2));
    expect(await session.checkIn()).toBe('connected');
    expect(sent[0]!.body.credential).toBe(key(1));expect(readSavedAccount(saved)?.key).toBe(key(2));
  });
  it('shows the Owner a recovery that was started, and drops it when it is over',async()=>{
    const session=await device({holder:{...holder,isOwner:true}});
    const notice={state:'pending',startedAt:'2026-12-24T07:12:00.000Z',notBefore:'2026-12-25T07:12:00.000Z',waitSkipped:false};
    replies.push(swapped(2,notice));await session.checkIn(true);
    expect(session.current?.recovery).toEqual({startedAt:notice.startedAt,notBefore:notice.notBefore});
    replies.push(swapped(3));await session.checkIn(true);
    expect(session.current?.recovery).toBeNull();
  });
});

describe('when the server says no',()=>{
  it('asks to sign in again and says why; work continues',async()=>{
    for(const reason of ['removed','unused','password_changed','authenticator_replaced','sign_in_again']){
      const session=await device();replies.push(stopped(reason));
      expect(await session.checkIn(true)).toBe('stopped');
      expect(session.current).toMatchObject({state:'again',reason,holder});
      expect(readSavedAccount(saved)).toMatchObject({state:'again',reason});
    }
    const session=await device();replies.push(stopped());await session.checkIn(true);
    expect(session.current).toMatchObject({state:'again',reason:'sign_in_again'});
  });
  it('locks only for a deactivated person, and stays locked after a restart',async()=>{
    const session=await device();replies.push(stopped('deactivated'));
    expect(await session.checkIn(true)).toBe('stopped');
    expect(session.current?.state).toBe('locked');
    const reopened=open();await reopened.load();expect(reopened.current?.state).toBe('locked');
  });
  it('still learns of a deactivation on a device that was removed first',async()=>{
    const session=await device({state:'again',reason:'removed'});clock+=day;replies.push(stopped('deactivated'));
    await session.checkIn();expect(session.current?.state).toBe('locked');
  });
  it('unlocks only when the server says that the person is active again',async()=>{
    const session=await device({state:'locked',reason:'deactivated'});
    replies.push(stopped('deactivated'));await session.checkIn(true);expect(session.current?.state).toBe('locked');
    replies.push({kind:'offline'});await session.checkIn(true);expect(session.current?.state).toBe('locked');
    replies.push(stopped());await session.checkIn(true);expect(session.current?.state).toBe('locked');
    replies.push(stopped('authenticator_replaced'));await session.checkIn(true);
    expect(session.current).toMatchObject({state:'again',reason:'reactivated'});
  });
  it('a reactivated person signs in again and continues',async()=>{
    const session=await device({state:'again',reason:'reactivated'});
    replies.push(reply(200,{signIn:'sealed',expiresInSeconds:600,setup:null}),signedIn());
    await session.begin('rami','a long password here');await session.finish('123456','Phone');
    expect(session.current).toMatchObject({state:'in',reason:null});
  });
});

describe('signing out',()=>{
  it('tells the server, forgets the key, and remembers whose device it is',async()=>{
    const session=await device();replies.push(reply(200,{signedOut:true}));
    expect(await session.signOut()).toEqual({told:true});
    expect(sent).toEqual([{path:'/api/device/sign-out',body:{credential:key(1)}}]);
    expect(readSavedAccount(saved)).toMatchObject({state:'out',key:null,holder});
    expect(saved).not.toContain('dxc1');
  });
  it('works without internet: only the device forgets',async()=>{
    const session=await device();replies.push({kind:'offline'});
    expect(await session.signOut()).toEqual({told:false});
    expect(session.current).toMatchObject({state:'out',key:null});
  });
  it('is signed out even when the storage does not answer',async()=>{
    const session=await device();failWrites=true;replies.push(reply(200,{signedOut:true}));
    await session.signOut();expect(session.current).toMatchObject({state:'out',key:null});
  });
});

describe('changing the own password',()=>{
  const present='the present password',next='another long password';
  it('sends both passwords and a new code, and stays signed in',async()=>{
    const session=await device();replies.push(reply(200,{changed:true}));
    expect(await session.changePassword(present,next,next,'123456')).toEqual({ok:true});
    expect(sent).toEqual([{path:'/api/device/password',body:{credential:key(1),password:present,newPassword:next,code:'123456'}}]);
    expect(session.current?.state).toBe('in');expect(writes.join()).not.toContain('password');
  });
  it('checks what was typed first',async()=>{
    const session=await device();
    expect(await session.changePassword('',next,next,'123456')).toEqual({ok:false,error:'present_password_missing'});
    expect(await session.changePassword(present,'short','short','123456')).toEqual({ok:false,error:'too_short'});
    expect(await session.changePassword(present,next,`${next}!`,'123456')).toEqual({ok:false,error:'not_the_same'});
    expect(await session.changePassword(present,next,next,'12')).toEqual({ok:false,error:'code_missing'});
    expect(sent).toEqual([]);
  });
  it('passes on each refusal in its own words',async()=>{
    const session=await device();
    for(const[answer,error]of [[reply(400,{error:'new_password_refused',reason:'common'}),'common'],[reply(400,{error:'new_password_refused',reason:'same_password'}),'same_password'],[reply(401,{error:'invalid_credentials'}),'wrong_present_password'],[reply(401,{error:'invalid_code'}),'invalid_code'],[reply(409,{error:'busy'}),'busy'],[reply(429,{error:'too_many_requests'}),'too_many_requests'],[{kind:'offline'},'password_offline']] as Array<[Reply,string]>){
      replies.push(answer);expect(await session.changePassword(present,next,next,'123456')).toEqual({ok:false,error});
    }
  });
  it('says that it is not known which password works when the answer is lost',async()=>{
    const session=await device();
    for(const lost of [{kind:'silent'},{kind:'unreachable'},reply(500,{error:'internal_error'})] as Reply[]){replies.push(lost);expect(await session.changePassword(present,next,next,'123456')).toEqual({ok:false,error:'password_unknown'});}
  });
  it('asks why when the device may no longer be used',async()=>{
    const session=await device();replies.push(stopped(),stopped('removed'));
    expect(await session.changePassword(present,next,next,'123456')).toEqual({ok:false,error:'stopped'});
    expect(session.current).toMatchObject({state:'again',reason:'removed'});
  });
});

describe('starting the app',()=>{
  it('opens signed out when the secure storage is damaged or refuses',async()=>{
    saved='{damaged';const damaged=open();await damaged.load();expect(damaged.current).toBeNull();
    const refusing=new AccountSession({store:{read:async()=>{throw new Error('keystore');},write:async()=>{}},post:async()=>({kind:'offline'}),platform:'android',holdsRecords:async()=>false});
    await refusing.load();expect(refusing.current).toBeNull();
  });
  it('tells the screens about every change',async()=>{
    const session=await device();let told=0;const stop=session.subscribe(()=>{told+=1;});
    replies.push(stopped('removed'),swapped(2));
    await session.checkIn(true);expect(told).toBe(1);stop();
    await session.checkIn(true);expect(told).toBe(1);
  });
});

describe('asking as this device (DEC-734)',()=>{
  const owner={...holder,isOwner:true},path='/api/device/sharing/join';
  it('sends the key of this device in the header, for its Owner only',async()=>{
    const session=await device({holder:owner});
    expect(session.sharingDevice).toBe('7');
    replies.push(reply(200,{code:'K7M2'}));
    expect(await session.askAsDevice(path,{})).toEqual(reply(200,{code:'K7M2'}));
    expect(sent).toEqual([{path,body:{},credential:key(1)}]);
  });
  it('asks nothing for anybody else, and nothing when signed out, stopped or locked',async()=>{
    for(const change of [{},{holder:owner,state:'out',key:null},{holder:owner,state:'again'},{holder:owner,state:'locked'}]){
      const session=await device(change);
      expect(session.sharingDevice).toBeNull();
      expect(await session.askAsDevice(path,{})).toBeNull();
    }
    expect(sent).toEqual([]);
  });
  it('exchanges its key and asks once more when the server does not know it',async()=>{
    const session=await device({holder:owner});
    replies.push(stopped(),swapped(2),reply(200,{}));
    expect(await session.askAsDevice(path,{})).toEqual(reply(200,{}));
    expect(sent.map(each=>[each.path,each.credential??each.body.credential])).toEqual([[path,key(1)],['/api/device/credential',key(1)],[path,key(2)]]);
  });
  it('takes the new key when it was exchanged while the question was under way',async()=>{
    const session=await device({holder:owner});
    replies.push(async()=>{replies.unshift(swapped(2));await session.checkIn(true);return stopped();},reply(200,{}));
    expect(await session.askAsDevice(path,{})).toEqual(reply(200,{}));
    expect(sent.map(each=>each.path)).toEqual([path,'/api/device/credential',path]);
  });
  it('stops when this device was removed, and does not ask for ever',async()=>{
    const session=await device({holder:owner});
    replies.push(stopped(),stopped('removed'));
    expect(await session.askAsDevice(path,{})).toBeNull();
    expect(session.current).toMatchObject({state:'again',reason:'removed'});
    const other=await device({holder:owner});sent=[];
    replies.push(stopped(),swapped(2),stopped());
    expect(await other.askAsDevice(path,{})).toEqual(stopped());
    expect(sent).toHaveLength(3);
  });
  it('says that there is no connection when only the exchange fails',async()=>{
    const session=await device({holder:owner});
    replies.push(stopped(),{kind:'offline'});
    expect(await session.askAsDevice(path,{})).toEqual({kind:'offline'});
    replies.push(stopped(),{kind:'silent'},{kind:'silent'});
    expect(await session.askAsDevice(path,{})).toEqual({kind:'unreachable'});
    expect(session.current?.state).toBe('in');
  });
});
