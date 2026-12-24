import {readFileSync} from 'node:fs';
import {afterEach,describe,expect,it,vi} from 'vitest';

import {buildLoadEscPos} from '../src/services/escpos';
import {buildLoadPrintPayload,onceOnly,registerSlipCapturer,type SlipCapturer} from '../src/services/receiptPrint';
import {printLoad} from './support/printLoad';

const black=(dots:number,height=2)=>`${dots}:${height}|${Buffer.from(Array.from({length:dots*height*4},(_,index)=>index%4===3?255:0)).toString('base64')}`;
const unregister:(()=>void)[]=[];
const use=(capturer:SlipCapturer)=>{unregister.push(registerSlipCapturer(capturer));};
afterEach(()=>{unregister.splice(0).forEach(done=>done());vi.useRealTimers();});
const plain=(include:boolean)=>buildLoadEscPos(printLoad,'receipt','58',null,include);

describe('picture receipt payload',()=>{
  it('draws every text segment and sends it as bitmaps, with no text commands',async()=>{
    const cancel=vi.fn(),seen:number[]=[];
    use((_blocks,dots)=>{seen.push(dots);return {result:Promise.resolve(black(dots)),cancel};});
    const {payload,plainText}=await buildLoadPrintPayload(printLoad,'authorization','58',null,true);
    expect(plainText).toBe(false);
    expect(seen).toEqual([384,384,384]);
    expect(cancel).toHaveBeenCalledTimes(3);
    expect([...payload.subarray(0,2)]).toEqual([0x1b,0x40]);
    expect([...payload.subarray(2,6)]).toEqual([0x1d,0x76,0x30,0x00]);
    // DEC-587. Seven lines of blank paper after the picture, about 2.6 cm.
    expect([...payload.subarray(-3)]).toEqual([0x1b,0x64,7]);
    expect(payload.toString('latin1')).not.toContain('DROMEX Asphalt');
  });

  it('falls back to the text receipt when no capture host is mounted',async()=>{
    const result=await buildLoadPrintPayload(printLoad,'receipt','58',null,false);
    expect(result.plainText).toBe(true);
    expect(result.payload.equals(plain(false))).toBe(true);
  });

  it('falls back when the capture fails or returns something unusable',async()=>{
    for(const result of [()=>Promise.reject(new Error('not linked')),()=>Promise.resolve('nonsense')]){
      use(()=>({result:result(),cancel:()=>undefined}));
      const built=await buildLoadPrintPayload(printLoad,'receipt','58',null,true);
      expect(built.plainText).toBe(true);
      expect(built.payload.equals(plain(true))).toBe(true);
    }
  });

  it('gives up on a capture that never answers, and removes it',async()=>{
    vi.useFakeTimers();
    const cancel=vi.fn();
    use(()=>({result:new Promise<string>(()=>undefined),cancel}));
    const pending=buildLoadPrintPayload(printLoad,'receipt','58',null,true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await pending).plainText).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('draws one picture at a time when two prints are asked for together',async()=>{
    let active=0,most=0;
    use((_blocks,dots)=>{active+=1;most=Math.max(most,active);return {result:new Promise<string>(resolve=>setTimeout(()=>resolve(black(dots)),1)),cancel:()=>{active-=1;}};});
    const both=await Promise.all([buildLoadPrintPayload(printLoad,'receipt','58',null,true),buildLoadPrintPayload(printLoad,'receipt','80',null,true)]);
    expect(both.map(value=>value.plainText)).toEqual([false,false]);
    expect(most).toBe(1);
  });
});

describe('never wider than the saved printer',()=>{
  const widths=async(chosen:'58'|'80',printer:'58'|'80')=>{
    const seen:number[]=[];
    use((_blocks,dots)=>{seen.push(dots);return {result:Promise.resolve(black(dots)),cancel:()=>undefined};});
    await buildLoadPrintPayload(printLoad,'receipt',chosen,null,true,printer);
    return seen;
  };
  it('draws at the printer width when a wider paper is chosen, and keeps a narrower choice',async()=>{
    expect(await widths('80','58')).toEqual([384]);
    expect(await widths('58','80')).toEqual([384]);
    expect(await widths('80','80')).toEqual([576]);
  });
  it('clamps the plain text fallback too',async()=>{
    const result=await buildLoadPrintPayload(printLoad,'receipt','80',null,true,'58');
    expect(result.payload.equals(plain(true))).toBe(true);
  });
  it('is given the saved printer width by the Bluetooth service',()=>{
    expect(readFileSync('src/services/bluetoothPrinter.ts','utf8')).toContain('paper??printer.paperWidth,qrPayload,includeConversion,printer.paperWidth)');
  });
});

describe('a blank capture',()=>{
  it('never prints: the text receipt is used instead',async()=>{
    use((_blocks,dots)=>({result:Promise.resolve(`${dots}:2|${Buffer.alloc(dots*8,255).toString('base64')}`),cancel:()=>undefined}));
    const result=await buildLoadPrintPayload(printLoad,'receipt','58',null,true);
    expect(result.plainText).toBe(true);
    expect(result.payload.equals(plain(true))).toBe(true);
  });
});

describe('one native capture per job',()=>{
  it('runs only for the first layout',()=>{
    const run=vi.fn(),photograph=onceOnly(run);
    photograph();photograph();photograph();
    expect(run).toHaveBeenCalledTimes(1);
  });
  it('is what the capture host gives each job',()=>{
    expect(readFileSync('src/ui/components/ReceiptCaptureHost.tsx','utf8')).toContain('onceOnly(');
  });
});
