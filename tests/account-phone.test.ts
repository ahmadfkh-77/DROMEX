import {DatabaseSync} from 'node:sqlite';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';

const vault=vi.hoisted(()=>({items:new Map<string,string>(),options:[] as unknown[]}));
vi.mock('expo-secure-store',()=>({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY:1,
  getItemAsync:async(key:string)=>vault.items.get(key)??null,
  setItemAsync:async(key:string,value:string,options:unknown)=>{vault.items.set(key,value);vault.options.push(options);},
}));
vi.mock('react-native',()=>({Platform:{OS:'android',constants:{Brand:'samsung',Model:'SM-S911B'}}}));

import {migrateDatabase} from '../src/data/database/migrations';
import {holdsRecords} from '../src/services/account/deviceRecords';
import {accountStore} from '../src/services/account/deviceStorage';
import {createPost,devicePlatform,deviceWord,suggestedDeviceName} from '../src/services/account/serverDoor';

class TestDatabase{
  readonly raw=new DatabaseSync(':memory:');
  execAsync(sql:string){this.raw.exec(sql);return Promise.resolve();}
  getFirstAsync<T>(sql:string,...params:unknown[]){return Promise.resolve((this.raw.prepare(sql).get(...params as never[])??null)as T|null);}
  getAllAsync<T>(sql:string,...params:unknown[]){return Promise.resolve(this.raw.prepare(sql).all(...params as never[])as T[]);}
  runAsync(sql:string,...params:unknown[]){const result=this.raw.prepare(sql).run(...params as never[]);return Promise.resolve({changes:Number(result.changes),lastInsertRowId:Number(result.lastInsertRowid)});}
  async withTransactionAsync(action:()=>Promise<void>){this.raw.exec('BEGIN');try{await action();this.raw.exec('COMMIT');}catch(cause){this.raw.exec('ROLLBACK');throw cause;}}
}

/** DEC-717. What the phone itself does for signing in. */
describe('asking the server from the phone',()=>{
  const asked:Array<[string,RequestInit]>=[];
  const answering=(answer:()=>Promise<Response>)=>vi.stubGlobal('fetch',(url:string,init:RequestInit)=>{asked.push([url,init]);return answer();});
  beforeEach(()=>{asked.length=0;});afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
  const post=createPost('https://app.example.com');

  it('sends one JSON request to the one address, without cookies and without anything in the address',async()=>{
    answering(async()=>new Response('{"signedOut":true}',{status:200}));
    expect(await post('/api/device/sign-out',{credential:'secret'})).toEqual({kind:'answer',status:200,body:{signedOut:true}});
    const[url,init]=asked[0]!;
    expect(url).toBe('https://app.example.com/api/device/sign-out');
    expect(init).toMatchObject({method:'POST',credentials:'omit',redirect:'error',cache:'no-store',body:'{"credential":"secret"}'});
    expect(init.headers).toEqual({accept:'application/json','content-type':'application/json'});
  });
  it('puts the key of this device in the header, never in the address or the form, and waits longer (DEC-734)',async()=>{
    answering(async()=>new Response('{}',{status:200}));
    await post('/api/device/sharing/changes',{after:'1/s1'},'dxc1.key');
    const[url,init]=asked[0]!;
    expect(url).toBe('https://app.example.com/api/device/sharing/changes');
    expect(init.headers).toEqual({accept:'application/json','content-type':'application/json',authorization:'Device dxc1.key'});
    expect(init.body).toBe('{"after":"1/s1"}');
    vi.useFakeTimers();
    vi.stubGlobal('fetch',(_url:string,request:RequestInit)=>new Promise((_done,fail)=>request.signal!.addEventListener('abort',()=>fail(new Error('aborted')))));
    let silent=false;void post('/api/device/sharing/packets',{},'dxc1.key').then(()=>{silent=true;});
    await vi.advanceTimersByTimeAsync(179_000);expect(silent).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);expect(silent).toBe(true);
  });
  it('hands on an answer that is not JSON as an answer without content',async()=>{
    answering(async()=>new Response('<html>',{status:502}));
    expect(await post('/x',{})).toEqual({kind:'answer',status:502,body:null});
  });
  it('says that the server was not reached instead of failing',async()=>{
    answering(async()=>{throw new TypeError('Network request failed');});
    expect(await post('/x',{})).toEqual({kind:'unreachable'});
  });
  it('ends a request that never gets an answer',async()=>{
    vi.useFakeTimers();
    vi.stubGlobal('fetch',(_url:string,init:RequestInit)=>new Promise((_done,fail)=>init.signal!.addEventListener('abort',()=>fail(new Error('aborted')))));
    const waiting=post('/x',{});await vi.advanceTimersByTimeAsync(60_000);
    expect(await waiting).toEqual({kind:'silent'});
  });
  it('is a phone, and suggests its make and model as a name',()=>{
    expect([devicePlatform,deviceWord]).toEqual(['android','phone']);
    expect(suggestedDeviceName()).toBe('Samsung SM-S911B');
  });
});

describe('the locked storage of the phone',()=>{
  it('keeps one text, for this phone only',async()=>{
    expect(await accountStore.read()).toBeNull();
    await accountStore.write('{"a":1}');
    expect(await accountStore.read()).toBe('{"a":1}');
    expect([...vault.items.keys()]).toEqual(['dromex.account.v1']);
    expect(vault.options).toEqual([{keychainAccessible:1}]);
  });
});

describe('whether this device already holds records',()=>{
  it('is no on a new phone and yes after the first record of any kind',async()=>{
    const db=new TestDatabase();await migrateDatabase(db as never);
    expect(await holdsRecords(db as never)).toBe(false);
    db.raw.prepare("INSERT INTO sync_outbox (entity_type,entity_id,operation,payload_json,created_at) VALUES ('customer','c1','upsert','{}','2026-12-24T00:00:00.000Z')").run();
    expect(await holdsRecords(db as never)).toBe(true);
  });
  it('is yes for restored records that have nothing left to send',async()=>{
    const db=new TestDatabase();await migrateDatabase(db as never);
    db.raw.exec("INSERT INTO customers (id,customer_type,name,is_own_company,is_active,created_at,updated_at) VALUES ('customer','company','Road Co',0,1,'2026-12-24','2026-12-24')");
    expect(await holdsRecords(db as never)).toBe(true);
  });
});
