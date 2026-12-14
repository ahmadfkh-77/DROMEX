/**
 * Receipt printers as Windows sees them: a Bluetooth printer paired in Windows is a serial port (COMn); a network
 * printer takes raw ESC/POS over TCP. The only network connection made is to the local address the user gave.
 */
import {execFile} from 'node:child_process';
import {open as openFile} from 'node:fs/promises';
import {createConnection} from 'node:net';

import {parsePrinterAddress,type PrinterDevice,type PrinterSession,type SessionPrinterSystem} from './printer.ts';

export type SerialDevice={write(data:Uint8Array,offset:number,length:number):Promise<{bytesWritten:number}>;close():Promise<void>};
export type WindowsPrinterOptions={
  /** For tests only: lets a stand-in printer on this computer be used. */
  allowLoopback?:boolean;connectTimeoutMs?:number;writeTimeoutMs?:number;
  openDevice?:(path:string)=>Promise<SerialDevice>;pause?:(ms:number)=>Promise<void>;
  run?:(file:string,args:readonly string[])=>Promise<string>;
};

// The same pacing as the phone (src/services/bluetoothPrinter.ts): small printers lose bytes sent faster than this.
const chunkSize=768,chunkPauseMs=18;

function within<T>(work:Promise<T>,ms:number,message:string):Promise<T>{
  return new Promise<T>((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error(message)),ms);
    work.then(value=>{clearTimeout(timer);resolve(value);},error=>{clearTimeout(timer);reject(error);});
  });
}

function networkError(host:string,error:NodeJS.ErrnoException):Error{
  if(error.code==='ECONNREFUSED')return new Error(`The printer at ${host} refused the connection. Check the address and port.`);
  if(error.code==='ECONNRESET'||error.code==='EPIPE'||error.code==='ECONNABORTED')return new Error(`The connection to the printer at ${host} was lost. Check what was printed before printing again.`);
  return new Error(`The printer at ${host} cannot be reached. Check that it is on and on the same network.`);
}

function openNetwork(host:string,port:number,connectTimeoutMs:number,writeTimeoutMs:number):Promise<PrinterSession>{
  return new Promise((resolve,reject)=>{
    const socket=createConnection({host,port});
    let failure:Error|undefined;
    const timer=setTimeout(()=>{socket.destroy();reject(new Error(`The printer at ${host} did not answer. Check that it is on and on the same network.`));},connectTimeoutMs);
    socket.on('error',error=>{clearTimeout(timer);failure=networkError(host,error);reject(failure);});
    socket.once('connect',()=>{
      clearTimeout(timer);
      socket.resume(); // Status bytes the printer sends are not used.
      const lost=()=>failure??new Error(`The connection to the printer at ${host} was lost. Check what was printed before printing again.`);
      const piece=(bytes:Uint8Array)=>new Promise<void>((sent,failed)=>{
        if(!socket.writable)return failed(lost());
        socket.write(bytes,error=>error||socket.destroyed?failed(lost()):sent());
      });
      // In pieces, because Windows accepts one large send whole even when the printer is reading nothing.
      async function send(bytes:Uint8Array){for(let start=0;start<bytes.length;start+=16_384)await piece(bytes.subarray(start,start+16_384));}
      resolve({
        write:bytes=>within(send(bytes),writeTimeoutMs,`The printer at ${host} stopped accepting data. Check its paper and power, and what was printed.`)
          .catch(error=>{socket.destroy();throw error;}),
        close:()=>new Promise<void>(ended=>{
          if(socket.closed)return ended();
          const force=setTimeout(()=>socket.destroy(),2000);
          socket.once('close',()=>{clearTimeout(force);ended();});
          socket.end();
        }),
      });
    });
  });
}

function serialError(port:string,error:NodeJS.ErrnoException):Error{
  if(error.code==='ENOENT')return new Error(`${port} was not found. Check that the printer is paired in Windows.`);
  if(error.code==='EBUSY'||error.code==='EACCES'||error.code==='EPERM')return new Error(`${port} is in use by another program, or Windows would not allow it.`);
  return new Error(`Could not open ${port}. Check that the printer is on and in range.`);
}

async function openSerial(port:string,options:Required<Pick<WindowsPrinterOptions,'openDevice'|'pause'|'connectTimeoutMs'|'writeTimeoutMs'>>):Promise<PrinterSession>{
  const opening=options.openDevice(`\\\\.\\${port}`).catch(error=>{throw serialError(port,error);});
  const device=await within(opening,options.connectTimeoutMs,`${port} did not answer. Check that the printer is on and in range.`)
    .catch(error=>{opening.then(late=>late.close(),()=>{}).catch(()=>{});throw error;});
  const stalled=`${port} stopped accepting data. Check the printer's paper and power, and what was printed.`;
  let started=false,abandoned=false;
  async function send(bytes:Uint8Array){
    for(let start=0;start<bytes.length;start+=chunkSize){
      if(started)await options.pause(chunkPauseMs);
      started=true;
      const end=Math.min(start+chunkSize,bytes.length);
      for(let offset=start;offset<end;){
        if(abandoned)return;
        const {bytesWritten}=await device.write(bytes,offset,end-offset);
        if(bytesWritten<=0)throw new Error(stalled);
        offset+=bytesWritten;
      }
    }
  }
  return{
    write:bytes=>within(send(bytes),options.writeTimeoutMs,stalled).catch(error=>{
      abandoned=true;
      throw error instanceof Error&&'code' in error?new Error(`Printing to ${port} failed. Check the printer, and what was printed before printing again.`):error;
    }),
    // A write that never returns also holds up closing, so after a failure the port is released without waiting.
    close:async()=>{const closing=device.close().catch(()=>{});if(!abandoned)await closing;},
  };
}

export function parseSerialPortNames(output:string):PrinterDevice[]{
  const found=new Map<number,PrinterDevice>();
  for(const line of output.split(/\r?\n/)){
    const name=line.trim(),number=/\(COM([1-9]\d{0,2})\)/.exec(name)?.[1];
    if(number)found.set(Number(number),{name,address:`COM${number}`});
  }
  return[...found].sort(([a],[b])=>a-b).map(([,device])=>device);
}

const powershell=`${process.env.SystemRoot??'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
const listScript="[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_PnPEntity | Where-Object {$_.Name -like '*(COM*'} | ForEach-Object {$_.Name}";
const runFile=(file:string,args:readonly string[])=>new Promise<string>((resolve,reject)=>{
  execFile(file,[...args],{encoding:'utf8',timeout:15_000,windowsHide:true},(error,stdout)=>error?reject(error):resolve(stdout));
});

export function createWindowsPrinterSystem({
  allowLoopback=false,connectTimeoutMs=8000,writeTimeoutMs=30_000,
  openDevice=path=>openFile(path,'r+'),pause=ms=>new Promise<void>(resolve=>setTimeout(resolve,ms)),run=runFile,
}:WindowsPrinterOptions={}):Required<SessionPrinterSystem>{
  async function open(address:string):Promise<PrinterSession>{
    const target=parsePrinterAddress(address,{allowLoopback});
    return target.kind==='lan'?openNetwork(target.host,target.port,connectTimeoutMs,writeTimeoutMs):openSerial(target.port,{openDevice,pause,connectTimeoutMs,writeTimeoutMs});
  }
  return{
    open,
    async list(){try{return parseSerialPortNames(await run(powershell,['-NoProfile','-NonInteractive','-Command',listScript]));}catch{return[];}},
    async write(address,bytes){const session=await open(address);try{await session.write(bytes);}finally{await session.close();}},
  };
}
