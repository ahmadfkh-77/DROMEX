import {Buffer} from 'buffer';

import type {ConfirmedLoad} from '../domain/loads';
import type {LoadDocumentKind,PaperWidth} from './documentTemplates';
import {buildLoadEscPos} from './escpos';
import {rasterCommands,rawCaptureToRaster} from './receiptRaster';
import {buildReceiptSlip,paperDots,SLIP_SPACE,type SlipBlock} from './receiptSlip';

/**
 * DEC-562. Turns a confirmed load into the bytes to print. The capture host (a React component) registers itself
 * here; this module has no React Native import, so the whole decision, including the fallback, is testable.
 */
export type SlipCapturer=(blocks:SlipBlock[],dots:number)=>{result:Promise<string>;cancel:()=>void};
const CAPTURE_TIMEOUT_MS=8000;

let capturer:SlipCapturer|null=null;
let queue:Promise<unknown>=Promise.resolve();

export function registerSlipCapturer(next:SlipCapturer):()=>void{
  capturer=next;
  return()=>{if(capturer===next)capturer=null;};
}

async function captureNow(blocks:SlipBlock[],dots:number):Promise<string>{
  if(!capturer)throw new Error('The receipt picture cannot be drawn here.');
  const job=capturer(blocks,dots);
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    return await Promise.race([job.result,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('Drawing the receipt took too long.')),CAPTURE_TIMEOUT_MS);})]);
  }finally{clearTimeout(timer);job.cancel();}
}

/** Runs once, however often it is called. view-shot shares one native buffer, so a job must be photographed only once. */
export function onceOnly(run:()=>void):()=>void{
  let ran=false;
  return()=>{if(ran)return;ran=true;run();};
}

/** One picture at a time: there is a single off-screen view. */
function capture(blocks:SlipBlock[],dots:number):Promise<string>{
  const run=queue.then(()=>captureNow(blocks,dots));
  queue=run.catch(()=>undefined);
  return run;
}

async function picturePayload(record:ConfirmedLoad,kind:LoadDocumentKind,paper:PaperWidth,qrPayload:string|null,includeConversion:boolean):Promise<Buffer>{
  const dots=paperDots(paper),parts:Buffer[]=[Buffer.from([0x1b,0x40])];
  for(const segment of buildReceiptSlip(record,kind,paper,qrPayload,includeConversion)){
    if(segment.type==='bitmap'){parts.push(rasterCommands(segment));continue;}
    const raster=rawCaptureToRaster(await capture(segment.blocks,dots),dots);
    // Every text segment has something to read, so a picture with no black dot was not drawn.
    if(raster.pixels.every(byte=>byte===0))throw new Error('The receipt picture is blank.');
    parts.push(rasterCommands(raster));
  }
  parts.push(Buffer.from([0x1b,0x64,SLIP_SPACE.endLines]));
  return Buffer.concat(parts);
}

/**
 * The picture receipt, or the plain text one when the picture cannot be made. Everything is built before a byte
 * is sent, so a fallback can never print a receipt twice. Neither layout is ever wider than the saved printer, which
 * would cut off its right side; a narrower paper stays as chosen.
 */
export async function buildLoadPrintPayload(record:ConfirmedLoad,kind:LoadDocumentKind,chosen:PaperWidth,qrPayload:string|null,includeConversion:boolean,printerWidth:PaperWidth='80'):Promise<{payload:Buffer;plainText:boolean}>{
  const paper:PaperWidth=printerWidth==='58'?'58':chosen;
  try{return {payload:await picturePayload(record,kind,paper,qrPayload,includeConversion),plainText:false};}
  catch{return {payload:buildLoadEscPos(record,kind,paper,qrPayload,includeConversion),plainText:true};}
}
