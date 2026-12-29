import {copyFileSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe,expect,it,vi} from 'vitest';

import {setBridge} from '../desktop/src/app/bridge';
import * as SecureStore from '../desktop/src/app/shims/secure-store';
import {createPost,devicePlatform,deviceWord,suggestedDeviceName} from '../desktop/src/app/shims/server-door';
import {createSecretHost,type Lock} from '../desktop/src/host/secrets';
import {createServerDoor,mayAskServer} from '../desktop/src/host/server';

/** DEC-717 step 6. The Windows program: one door to one server, and storage locked to the Windows user. */
const NAME='dromex.account.v1';
const folder=()=>mkdtempSync(join(tmpdir(),'dromex-account-'));
/** Stands in for Windows: what one user locked, only that user can open. */
const windowsUser=(user:string,available=true):Lock=>({
  available:async()=>available,
  lock:async text=>Buffer.from(`${user}|${Buffer.from(text).toString('hex')}`),
  unlock:async bytes=>{const[who,content]=bytes.toString().split('|');if(who!==user)throw new Error('Not this user');return Buffer.from(content!,'hex').toString();},
});

describe('storage locked to the Windows user',()=>{
  it('keeps the sign-in, and never writes it readable',async()=>{
    const data=folder(),secrets=createSecretHost(data,windowsUser('a'));
    expect(await secrets.read(NAME)).toBeNull();
    await secrets.write(NAME,'{"key":"dxc1.7"}');
    expect(await secrets.read(NAME)).toBe('{"key":"dxc1.7"}');
    for(const file of readdirSync(data))expect(readFileSync(join(data,file),'utf8')).not.toContain('dxc1');
    expect(readdirSync(data)).toHaveLength(1);
  });
  it('is signed out when the folder is copied to another computer or user',async()=>{
    const data=folder(),other=folder();await createSecretHost(data,windowsUser('a')).write(NAME,'secret');
    for(const file of readdirSync(data))copyFileSync(join(data,file),join(other,file));
    expect(await createSecretHost(other,windowsUser('b')).read(NAME)).toBeNull();
  });
  it('is signed out, not broken, when the file is damaged',async()=>{
    const data=folder(),secrets=createSecretHost(data,windowsUser('a'));await secrets.write(NAME,'secret');
    writeFileSync(join(data,readdirSync(data)[0]!),'');
    expect(await secrets.read(NAME)).toBeNull();
  });
  it('refuses to keep anything when Windows cannot lock it',async()=>{
    const data=folder(),secrets=createSecretHost(data,windowsUser('a',false));
    await expect(secrets.write(NAME,'secret')).rejects.toThrow('locked storage');
    expect(readdirSync(data)).toEqual([]);expect(await secrets.read(NAME)).toBeNull();
  });
  it('keeps the old sign-in when the new one cannot be saved',async()=>{
    const data=folder(),lock=windowsUser('a'),secrets=createSecretHost(data,lock);await secrets.write(NAME,'old');
    const failing=createSecretHost(data,{...lock,lock:async()=>{throw new Error('full');}});
    await expect(failing.write(NAME,'new')).rejects.toThrow();
    expect(await secrets.read(NAME)).toBe('old');
  });
  it('keeps the old sign-in when the new one is not written to the end',async()=>{
    const data=folder(),secrets=createSecretHost(data,windowsUser('a'));await secrets.write(NAME,'old');
    mkdirSync(join(data,'account.locked.new')); // Nothing can be written here, as on a full disk.
    await expect(secrets.write(NAME,'new')).rejects.toThrow();
    expect(await secrets.read(NAME)).toBe('old');
  });
  it('knows one name only',async()=>{
    const secrets=createSecretHost(folder(),windowsUser('a'));
    for(const name of ['dromex.firebase.owner-session.v1','../x','']){await expect(secrets.write(name,'x')).rejects.toThrow('Unknown');await expect(secrets.read(name)).rejects.toThrow('Unknown');}
  });
});

describe('the one door to the server',()=>{
  const address='https://app.example.com';
  const door=(answer:()=>Promise<Response>,online=true)=>{const asked:Array<[string,RequestInit]>=[];return{asked,post:createServerDoor(address,{online:()=>online,fetch:(url,init)=>{asked.push([url,init]);return answer();}}).post};};
  const paths=['/api/device/sign-in','/api/device/sign-in/code','/api/device/sign-in/setup','/api/device/credential','/api/device/sign-out','/api/device/password'];

  it('opens for the six sign-in addresses',async()=>{
    for(const path of paths){
      const{asked,post}=door(async()=>new Response('{"a":1}',{status:200}));
      expect(await post(path,{credential:'x'})).toEqual({kind:'answer',status:200,body:{a:1}});
      expect(asked[0]![0]).toBe(address+path);
      expect(asked[0]![1]).toMatchObject({method:'POST',credentials:'omit',redirect:'error',cache:'no-store',body:'{"credential":"x"}'});
    }
  });
  it('stays shut for everything else',async()=>{
    for(const path of ['/api/owner/people','/api/device','/api/device/sign-in/','/api/device/sign-in?x=1','//evil.example.com/api/device/sign-in','https://evil.example.com/api/device/sign-in','@evil.example.com/api/device/sign-in','/api/device/../owner/people','',5]){
      const{asked,post}=door(async()=>new Response('{}'));
      await expect(post(path as string,{})).rejects.toThrow('Unknown request');expect(asked).toEqual([]);
    }
  });
  it('sends only a small plain form',async()=>{
    const{asked,post}=door(async()=>new Response('{}'));
    for(const body of [null,'text',[1],{a:'x'.repeat(20_000)}])await expect(post(paths[0]!,body as never)).rejects.toThrow('Unknown request');
    expect(asked).toEqual([]);
  });
  it('opens for the seven addresses of sharing only with the key of this device, which goes in the header (DEC-734)',async()=>{
    const key=`dxc1.7.3.${'a'.repeat(43)}.${'b'.repeat(43)}`;
    for(const name of ['join','records','changes','packets','logos','logo','photos']){
      const path=`/api/device/sharing/${name}`,{asked,post}=door(async()=>new Response('{}'));
      expect(await post(path,{a:1},key)).toEqual({kind:'answer',status:200,body:{}});
      expect(asked[0]![0]).toBe(address+path);
      expect(asked[0]![1]).toMatchObject({body:'{"a":1}',credentials:'omit',headers:{authorization:`Device ${key}`}});
      for(const wrong of [undefined,null,'',`${key}\r\nx: y`,'dxc1',{toString:()=>key}])await expect(post(path,{},wrong as never)).rejects.toThrow('Unknown request');
      expect(mayAskServer(address+path,address)).toBe(true);
    }
    const{asked,post}=door(async()=>new Response('{}'));
    await expect(post(paths[0]!,{},key)).rejects.toThrow('Unknown request');
    await expect(post('/api/device/sharing/other',{},key)).rejects.toThrow('Unknown request');
    expect(asked).toEqual([]);
    // A save can hold a drawing, and a company has a logo. A question is small.
    await post('/api/device/sharing/packets',{a:'x'.repeat(3_900_000)},key);await post('/api/device/sharing/logos',{a:'x'.repeat(2_900_000)},key);
    await expect(post('/api/device/sharing/packets',{a:'x'.repeat(4_000_000)},key)).rejects.toThrow('Unknown request');
    await expect(post('/api/device/sharing/changes',{a:'x'.repeat(20_000)},key)).rejects.toThrow('Unknown request');
  });
  it('does not exist in a build without a server',async()=>{
    const fetch=vi.fn();
    await expect(createServerDoor(null,{online:()=>true,fetch}).post(paths[0]!,{})).rejects.toThrow('Unknown request');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('knows no internet, an unreachable server, and a strange answer apart',async()=>{
    const offline=door(async()=>new Response('{}'),false);expect(await offline.post(paths[0]!,{})).toEqual({kind:'offline'});expect(offline.asked).toEqual([]);
    expect(await door(async()=>{throw new Error('net::ERR_CONNECTION_REFUSED');}).post(paths[0]!,{})).toEqual({kind:'unreachable'});
    expect(await door(async()=>new Response('<html>',{status:502})).post(paths[0]!,{})).toEqual({kind:'answer',status:502,body:null});
  });
  it('does not wait for ever',async()=>{
    vi.useFakeTimers();
    try{
      const post=createServerDoor(address,{online:()=>true,fetch:(_url,init)=>new Promise((_,fail)=>init.signal!.addEventListener('abort',()=>fail(new Error('aborted'))))}).post;
      const reply=post(paths[0]!,{});await vi.advanceTimersByTimeAsync(60_000);
      expect(await Promise.race([reply,Promise.resolve('still waiting')])).toEqual({kind:'silent'});
    }finally{vi.useRealTimers();}
  });
  it('lets its own part of the program ask nothing but these addresses',()=>{
    for(const path of paths)expect(mayAskServer(address+path,address)).toBe(true);
    for(const url of [`${address}/`,`${address}/api/owner/people`,`http://app.example.com${paths[0]}`,`https://app.example.com.evil.com${paths[0]}`,`https://evil.example.com${paths[0]}`,`https://bad.example.com${paths[0]}`,'file:///C:/a'])expect(mayAskServer(url,address)).toBe(false);
    expect(mayAskServer(address+paths[0],null)).toBe(false);
  });
});

describe('what the screens get on the laptop',()=>{
  const calls:Array<[string,unknown[]]>=[];
  const bridge=(computerName:string)=>setBridge({documentDirectory:'file:///x/',cacheDirectory:'file:///y/',computerName,call:async(method,...args)=>{calls.push([method,args]);return method==='secret.read'?'kept':{kind:'offline'};}});
  it('asks through the program, never by itself, and never says where',async()=>{
    bridge('PLANT-PC');calls.length=0;
    expect(await createPost('https://app.example.com')('/api/device/credential',{credential:'x'})).toEqual({kind:'offline'});
    expect(calls).toEqual([['server.post',['/api/device/credential',{credential:'x'},undefined]]]);
    calls.length=0;await createPost('https://app.example.com')('/api/device/sharing/join',{},'key');
    expect(calls).toEqual([['server.post',['/api/device/sharing/join',{},'key']]]);
  });
  it('is a laptop, named after the computer',()=>{
    bridge('PLANT-PC');
    expect([devicePlatform,deviceWord,suggestedDeviceName()]).toEqual(['windows','laptop','PLANT-PC']);
    bridge('');expect(suggestedDeviceName()).toBe('Laptop');
  });
  it('keeps the sign-in in the program’s locked storage',async()=>{
    bridge('PLANT-PC');calls.length=0;
    await SecureStore.setItemAsync(NAME,'text',{});expect(await SecureStore.getItemAsync(NAME)).toBe('kept');
    expect(calls).toEqual([['secret.write',[NAME,'text']],['secret.read',[NAME]]]);
  });
});

describe('the switched-off cloud code on the laptop',()=>{
  it('finds nothing kept, and never asks the program',async()=>{
    const asked=vi.fn(async()=>{throw new Error('Unknown request');});
    setBridge({documentDirectory:'file:///x/',cacheDirectory:'file:///y/',call:asked as never});
    expect(await SecureStore.getItemAsync('dromex.firebase.owner-session.v1')).toBeNull();
    await expect(SecureStore.setItemAsync('dromex.firebase.owner-session.v1','x')).rejects.toThrow('not available on the laptop');
    await SecureStore.deleteItemAsync('dromex.firebase.owner-session.v1');
    expect(asked).not.toHaveBeenCalled();
  });
});

describe('building the Windows program',()=>{
  const build=readFileSync('desktop/build.mjs','utf8'),page=readFileSync('desktop/src/app/index.html','utf8');
  it('fixes the address while building, for the program and the screens, and stops on a wrong one',()=>{
    expect(build).toContain("'process.env.EXPO_PUBLIC_DROMEX_SERVER':JSON.stringify(server)");
    expect(build.match(/define:\{\.\.\.address/g)).toHaveLength(2);
    expect(build).toContain('is not a server address this program accepts');
  });
  it('still lets the screen itself reach nothing',()=>{
    expect(page).toContain("connect-src 'none'");expect(page).toContain("default-src 'none'");
  });
});
