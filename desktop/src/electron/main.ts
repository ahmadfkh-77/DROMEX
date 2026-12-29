/**
 * The Windows program: one window that shows the app, and the laptop work done for it. It opens no server and lets the
 * screen reach only the named requests in host.ts. Its only internet connection is signing in, to the one server it was
 * built for (host/server.ts); a build without a server makes none.
 */
import {appendFileSync} from 'node:fs';
import {hostname} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {app,BrowserWindow,dialog,ipcMain,Menu,net,safeStorage,session,shell,type Session} from 'electron';

import {readServerAddress} from '../../../src/config/server';
import {isTestApp} from '../../../src/config/testApp';
import {isOnThisComputer} from '../host/files';
import {createHost,type HostUi} from '../host/host';
import {programOf} from '../host/program';
import type {Lock} from '../host/secrets';
import {createServerDoor,mayAskServer} from '../host/server';
import {startSafely} from '../host/startup';
import {createWindowsPrinterSystem} from '../host/windowsPrinter';

const page=join(__dirname,'index.html');
const pageUrl=pathToFileURL(page).href;
const program=programOf(isTestApp);
// Before anything is opened: the test app has its own records.
if(program.ownFolder)app.setPath('userData',join(app.getPath('appData'),program.ownFolder));
// Tests and trials point this somewhere else, so they never touch the real records.
if(process.env.DROMEX_DATA_DIR)app.setPath('userData',process.env.DROMEX_DATA_DIR);
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');

let window:BrowserWindow|null=null;

/** Nothing leaves the computer: only the program's own files and pictures held in memory may load. */
function lockDown(target:Session){
  target.webRequest.onBeforeRequest((details,answer)=>answer({cancel:!isOnThisComputer(details.url)}));
  target.setPermissionRequestHandler((_contents,_permission,answer)=>answer(false));
  target.setSpellCheckerEnabled(false);
}

/** Fixed when the program is built (build.mjs); nothing on this computer changes it later. */
const serverAddress=readServerAddress(process.env.EXPO_PUBLIC_DROMEX_SERVER??'');

/** The door has a session of its own that keeps nothing, sends no cookies, and may load only the sign-in addresses. */
function openServerDoor(){
  const own=session.fromPartition('server');
  own.webRequest.onBeforeRequest((details,answer)=>answer({cancel:!mayAskServer(details.url,serverAddress)}));
  own.setPermissionRequestHandler((_contents,_permission,answer)=>answer(false));
  return createServerDoor(serverAddress,{online:()=>net.isOnline(),fetch:(url,init)=>own.fetch(url,init as Parameters<Session['fetch']>[1]) as unknown as Promise<Response>});
}

const windowsLock:Lock={
  available:()=>safeStorage.isAsyncEncryptionAvailable(),
  lock:text=>safeStorage.encryptStringAsync(text),
  unlock:async bytes=>(await safeStorage.decryptStringAsync(bytes)).result,
};

async function hiddenPage<T>(htmlPath:string,work:(page:BrowserWindow)=>Promise<T>):Promise<T>{
  const hidden=new BrowserWindow({show:false,webPreferences:{javascript:false,sandbox:true,contextIsolation:true,nodeIntegration:false,partition:'documents',spellcheck:false}});
  try{await hidden.loadFile(htmlPath);return await work(hidden);}finally{hidden.destroy();}
}

const parent=()=>{if(!window)throw new Error('The window is closed.');return window;};

const ui:HostUi={
  async pickFolder(){const result=await dialog.showOpenDialog(parent(),{title:'Choose a folder',properties:['openDirectory','createDirectory']});return result.canceled?null:result.filePaths[0]??null;},
  async pickFile(images){
    const result=await dialog.showOpenDialog(parent(),{title:images?'Choose a picture':'Choose a file',properties:['openFile'],
      filters:images?[{name:'Pictures',extensions:['jpg','jpeg','png','webp']}]:[{name:'DROMEX backups',extensions:['dromexbackup']},{name:'All files',extensions:['*']}]});
    return result.canceled?null:result.filePaths[0]??null;
  },
  async saveAs(defaultName){const result=await dialog.showSaveDialog(parent(),{defaultPath:join(app.getPath('documents'),defaultName)});return result.canceled?null:result.filePath??null;},
  async alert({title,message,buttons,cancelIndex,destructive}){
    const result=await dialog.showMessageBox(parent(),{type:destructive?'warning':'question',title:program.name,message:title,detail:message,
      // Windows reads "&" in a button as a keyboard shortcut mark.
      buttons:buttons.map(text=>text.replace(/&/g,'&&')),cancelId:cancelIndex,defaultId:destructive?cancelIndex:0,noLink:true});
    return result.response;
  },
  renderPdf:(htmlPath,width,height)=>hiddenPage(htmlPath,async hidden=>hidden.webContents.printToPDF({
    pageSize:{width:width/72,height:height/72},printBackground:true,margins:{top:0,bottom:0,left:0,right:0},
  })),
  print:htmlPath=>hiddenPage(htmlPath,hidden=>new Promise<void>((done,fail)=>hidden.webContents.print({},(printed,reason)=>printed||reason==='cancelled'?done():fail(new Error('The page could not be printed.'))))),
  async openPrinterSettings(){await shell.openExternal('ms-settings:bluetooth');},
};

if(!app.requestSingleInstanceLock())app.quit();
else{
  app.on('second-instance',()=>{window?.restore();window?.focus();});
  app.on('window-all-closed',()=>app.quit());
  void app.whenReady().then(()=>startSafely(async step=>{
    step('opening the records');
    const host=createHost({dataDirectory:app.getPath('userData'),ui,printerSystem:createWindowsPrinterSystem(),lock:windowsLock,...(serverAddress?{server:openServerDoor()}:{})});
    app.on('will-quit',()=>host.close());
    step('preparing the window');
    lockDown(session.defaultSession);lockDown(session.fromPartition('documents'));
    Menu.setApplicationMenu(null);

    const fromApp=(frame:Electron.WebFrameMain|null)=>Boolean(window&&frame&&frame===window.webContents.mainFrame&&frame.url.toLowerCase()===pageUrl.toLowerCase());
    ipcMain.on('dromex:folders',event=>{event.returnValue=fromApp(event.senderFrame)?{documentDirectory:host.documentDirectory,cacheDirectory:host.cacheDirectory,computerName:hostname()}:null;});
    ipcMain.handle('dromex:call',async(event,method:string,args:unknown[])=>{
      if(!fromApp(event.senderFrame))return{ok:false,message:'Not allowed.'};
      // Errors travel as plain words, so the app shows them as it does on the phone.
      try{return{ok:true,value:await host.invoke(method,args)};}catch(cause){return{ok:false,message:cause instanceof Error?cause.message:'The request failed.'};}
    });

    step('creating the window');
    window=new BrowserWindow({width:480,height:920,minWidth:360,minHeight:600,title:program.name,backgroundColor:'#F5F2EC',icon:join(__dirname,'icon.png'),
      webPreferences:{preload:join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,spellcheck:false,devTools:!app.isPackaged}});
    window.on('closed',()=>{window=null;});
    window.webContents.on('will-navigate',event=>event.preventDefault());
    window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    window.webContents.on('did-start-loading',()=>host.screenReloaded());
    step('loading the screen');
    await window.loadFile(page);
  },{
    record:line=>appendFileSync(join(app.getPath('userData'),'startup.log'),`${new Date().toISOString()} ${line}\n`),
    showError:message=>dialog.showErrorBox(`${program.name} could not start`,message),
    quit:()=>app.exit(1),
  }));
}
