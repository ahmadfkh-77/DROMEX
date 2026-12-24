/**
 * Everything the screens may ask the laptop to do, behind one call. Only the names listed here exist. The Windows
 * windows (choose a file, confirm, make a PDF) are handed in, so the whole of it runs in tests without them.
 */
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {mkdirSync} from 'node:fs';

import {createDatabaseHost} from './database';
import {createFileHost} from './files';
import {createPreferenceHost} from './preferences';
import {createPrinterHost,type PrinterSystem} from './printer';
import {createSecretHost,type Lock} from './secrets';
import type {ServerDoor} from './server';

export type AlertRequest={title:string;message:string;buttons:string[];cancelIndex:number;destructive:boolean};
export type HostUi={
  pickFolder():Promise<string|null>;
  pickFile(images:boolean):Promise<string|null>;
  saveAs(defaultName:string):Promise<string|null>;
  /** Returns the number of the button pressed. */
  alert(request:AlertRequest):Promise<number>;
  renderPdf(htmlPath:string,widthPoints:number,heightPoints:number):Promise<Uint8Array>;
  print(htmlPath:string):Promise<void>;
  openPrinterSettings():Promise<void>;
};

/** A drawn page may use only what is written into it, as the main window may not reach outside. */
const pagePolicy=`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: file:; font-src data:">`;
const lockPage=(html:string)=>{const head=/<head[^>]*>/i.exec(html)??/<!doctype[^>]*>/i.exec(html),at=head?head.index+head[0].length:0;return html.slice(0,at)+pagePolicy+html.slice(at);};
/** Chromium keeps to a paper size written in the page, which the phone does not, so the size asked for is written last. */
const paperSize=(html:string,width:number,height:number)=>html.replace(/<\/head>|$/i,end=>`<style>@page{size:${width}pt ${height}pt}</style>${end}`);
/** Receipts are printed on a roll: pages up to 80 mm wide. */
const rollWidth=244;
const pageCount=(pdf:Uint8Array)=>Buffer.from(pdf).toString('latin1').match(/\/Type\s*\/Page(?![a-zA-Z])/g)?.length??1;

/** Without Windows' lock nothing is kept, and without a door no server is asked. */
const noLock:Lock={available:async()=>false,lock:async()=>{throw new Error('No locked storage.');},unlock:async()=>{throw new Error('No locked storage.');}};

export function createHost({dataDirectory,ui,printerSystem,lock=noLock,server}:{dataDirectory:string;ui:HostUi;printerSystem?:PrinterSystem;lock?:Lock;server?:ServerDoor}){
  mkdirSync(join(dataDirectory,'database'),{recursive:true});
  const database=createDatabaseHost(join(dataDirectory,'database'));
  const preferences=createPreferenceHost(join(dataDirectory,'database'));
  const files=createFileHost(dataDirectory);
  const printer=createPrinterHost(printerSystem);
  const secrets=createSecretHost(join(dataDirectory,'sign-in'),lock);
  let documents=0;

  /** Writes the page to a private file, because a page with photos is too large to hand over as an address. */
  async function withPage<T>(html:string,work:(path:string)=>Promise<T>):Promise<T>{
    documents+=1;
    const uri=`${files.cacheDirectory}page-${process.pid}-${documents}.html`;
    writeFileSync(files.pathOf(uri),lockPage(html),'utf8');
    try{return await work(files.pathOf(uri));}finally{files.remove(uri,true);}
  }

  const methods:Record<string,(...args:never[])=>unknown>={
    'db.open':database.open,'db.close':database.close,'db.exec':database.exec,'db.run':database.run,'db.first':database.first,'db.all':database.all,
    'db.serialize':database.serialize,'db.deserialize':database.deserialize,'db.backup':database.backup,
    'kv.getItem':preferences.getItem,'kv.setItem':preferences.setItem,'kv.removeItem':preferences.removeItem,'kv.getAllKeys':preferences.getAllKeys,
    'kv.multiGet':preferences.multiGet,'kv.multiSet':preferences.multiSet,'kv.multiRemove':preferences.multiRemove,
    'fs.makeDirectory':files.makeDirectory,'fs.readBytes':files.readBytes,'fs.readBase64':files.readBase64,'fs.writeBase64':files.writeBase64,'fs.writeBytes':files.writeBytes,
    'fs.writeText':files.writeText,'fs.readText':files.readText,'fs.copy':files.copy,'fs.move':files.move,'fs.remove':files.remove,'fs.info':files.info,'fs.createFile':files.createFile,
    'dialog.pickFolder':async()=>{const path=await ui.pickFolder();return path?files.grantFolder(path):null;},
    'dialog.pickFile':async(images:boolean)=>{const path=await ui.pickFile(images);return path?files.importFile(path):null;},
    'dialog.saveCopy':async(uri:string,name:string)=>{files.pathOf(uri);const destination=await ui.saveAs(name);if(destination)files.exportFile(uri,destination);return Boolean(destination);},
    'dialog.alert':(request:AlertRequest)=>ui.alert(request),
    'dialog.printerSettings':()=>ui.openPrinterSettings(),
    'pdf.create':(html:string,width:number,height:number)=>withPage(html,async path=>{
      const draw=(tall:number)=>{if(width<=rollWidth)writeFileSync(path,paperSize(lockPage(html),width,tall),'utf8');return ui.renderPdf(path,width,tall);};
      let bytes=await draw(height);
      // The laptop's letters are a little wider than the phone's. A receipt that runs over gets a longer page, not a second one.
      for(let tall=height,tries=0;width<=rollWidth&&tries<10&&pageCount(bytes)>1;tries+=1){tall=Math.ceil(tall*1.06);bytes=await draw(tall);}
      documents+=1;
      const uri=`${files.cacheDirectory}print-${Date.now()}-${documents}.pdf`;
      writeFileSync(files.pathOf(uri),bytes);
      return{uri};
    }),
    'pdf.print':(html:string)=>withPage(html,path=>ui.print(path)),
    'printer.list':printer.list,'printer.write':printer.write,
    'secret.read':secrets.read,'secret.write':secrets.write,
    ...(server?{'server.post':server.post}:{}),
  };

  return{
    documentDirectory:files.documentDirectory,
    cacheDirectory:files.cacheDirectory,
    async invoke(method:string,args:unknown[]):Promise<unknown>{
      if(!Object.hasOwn(methods,method))throw new Error(`Unknown request: ${method}`);
      return methods[method]!(...args as never[]);
    },
    /** The screen reloaded: drop half-finished saving. */
    screenReloaded(){database.rollbackOpenTransactions();},
    close(){printer.close();database.closeAll();preferences.close();},
  };
}
