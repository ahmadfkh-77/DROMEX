import {createHash} from 'node:crypto';
import {beforeEach,describe,expect,it,vi} from 'vitest';

const disk=vi.hoisted(()=>({files:new Map<string,Uint8Array>(),shrunk:[] as unknown[],unreadable:new Set<string>()}));
const kept=vi.hoisted(()=>new Map<string,string>());
vi.mock('expo-file-system/legacy',()=>({
  documentDirectory:'file:///docs/',EncodingType:{Base64:'base64'},
  getInfoAsync:async(uri:string)=>({exists:disk.files.has(uri)}),
  makeDirectoryAsync:async()=>{},
  moveAsync:async({from,to}:{from:string;to:string})=>{disk.files.set(to,disk.files.get(from)!);disk.files.delete(from);},
  deleteAsync:async(uri:string)=>{disk.files.delete(uri);},
}));
vi.mock('../src/services/backup/BackupFiles',()=>({
  readBytes:async(uri:string)=>{const found=disk.files.get(uri);if(!found)throw new Error('gone');return found;},
  writeBytes:async(uri:string,bytes:Uint8Array)=>{disk.files.set(uri,bytes);},
}));
vi.mock('expo-image-manipulator',()=>({SaveFormat:{PNG:'png',JPEG:'jpeg'},manipulateAsync:async(uri:string,actions:unknown,options:{format:string})=>{
  if(disk.unreadable.has(uri))throw new Error('not a picture');
  disk.shrunk.push([actions,options.format]);
  const large=uri.includes('large-drawing')&&options.format==='png';
  return{base64:Buffer.from([...(options.format==='png'?PNG:JPEG),...(large?new Uint8Array(2_100_000):[])]).toString('base64')};
}}));
vi.mock('expo-sqlite/kv-store',()=>({default:{getItem:async(name:string)=>kept.get(name)??null,setItem:async(name:string,value:string)=>{kept.set(name,value);}}}));
vi.mock('expo-crypto',()=>({getRandomBytes:(size:number)=>new Uint8Array(size).fill(7)}));

import {buildReceiptQrPayload} from '../src/domain/receiptQr';
import {keepReceiptQrKey,RECEIPT_QR_KEY_PREFERENCE,verifyScannedReceipt} from '../src/services/receiptQrKey';
import {logoFiles} from '../src/services/sharing/logoFiles';

const PNG=[0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a],JPEG=[0xff,0xd8,0xff,0xe0];
const bytes=(...start:number[])=>new Uint8Array([...start,1,2,3]);
const print=(content:Uint8Array)=>createHash('sha256').update(content).digest('hex');
const text=(content:Uint8Array)=>Buffer.from(content).toString('base64');

/** DEC-734. A logo goes from device to device as a small picture that is known by its fingerprint. */
describe('the logo files of this device',()=>{
  beforeEach(()=>{disk.files.clear();disk.shrunk.length=0;disk.unreadable.clear();});
  it('knows a file by its content',async()=>{
    disk.files.set('file:///a.png',bytes(...PNG));
    expect(await logoFiles.fingerprint('file:///a.png')).toBe(print(bytes(...PNG)));
    expect(await logoFiles.fingerprint('file:///gone.png')).toBeNull();
  });
  it('hands a small PNG or JPEG over as it is',async()=>{
    for(const start of [PNG,JPEG]){disk.files.set('file:///a',bytes(...start));expect(await logoFiles.read('file:///a')).toBe(text(bytes(...start)));}
    expect(disk.shrunk).toEqual([]);
  });
  it('makes a small picture of a large one, and a PNG of any other kind',async()=>{
    disk.files.set('file:///photo.heic',bytes(0,0,0,24));
    disk.files.set('file:///large.png',new Uint8Array([...PNG,...new Uint8Array(2_100_000)]));
    disk.files.set('file:///large-drawing.png',new Uint8Array([...PNG,...new Uint8Array(2_100_000)]));
    expect(await logoFiles.read('file:///photo.heic')).toBe(text(new Uint8Array(PNG)));
    expect(await logoFiles.read('file:///large.png')).toBe(text(new Uint8Array(PNG)));
    expect(await logoFiles.read('file:///large-drawing.png')).toBe(text(new Uint8Array(JPEG)));
    expect(disk.shrunk.map(each=>(each as unknown[])[1])).toEqual(['png','png','png','jpeg']);
  });
  it('has nothing to hand over for a file that is gone or is no picture',async()=>{
    expect(await logoFiles.read('file:///gone.png')).toBeNull();
    disk.files.set('file:///text.txt',bytes(65));disk.unreadable.add('file:///text.txt');
    expect(await logoFiles.read('file:///text.txt')).toBeNull();
  });
  it('writes what arrived under its fingerprint, and refuses a damaged one',async()=>{
    const content=bytes(...PNG),uri=await logoFiles.write(print(content),'png',text(content));
    expect(uri).toBe(`file:///docs/shared-logos/${print(content)}.png`);
    expect([...disk.files]).toEqual([[uri,content]]);
    await expect(logoFiles.write(print(bytes(...JPEG)),'png',text(content))).rejects.toThrow('damaged');
    expect(disk.files.size).toBe(1);
  });
});

describe('the secret that marks the receipts',()=>{
  const facts={load:'LOAD-00001',receipt:'20261016-A-00001',date:'2026-10-16',item:'Concrete',quantity:'10.000 m³',project:'Road'};
  it('becomes the one of the company, and receipts printed before are still genuine',async()=>{
    const[own,company,next]=['aa','bb','cc'].map(part=>part.repeat(32)) as [string,string,string];
    kept.set(RECEIPT_QR_KEY_PREFERENCE,own);
    await keepReceiptQrKey(company);await keepReceiptQrKey(company);
    expect(kept.get(RECEIPT_QR_KEY_PREFERENCE)).toBe(company);
    for(const key of [own,company])expect((await verifyScannedReceipt(buildReceiptQrPayload(facts,key))).status).toBe('genuine');
    expect((await verifyScannedReceipt(buildReceiptQrPayload(facts,next))).status).toBe('invalid');
    await keepReceiptQrKey(next);await keepReceiptQrKey(company);
    for(const key of [own,company,next])expect((await verifyScannedReceipt(buildReceiptQrPayload(facts,key))).status).toBe('genuine');
    expect((await verifyScannedReceipt('hello')).status).toBe('unreadable');
  });
});
