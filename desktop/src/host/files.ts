/**
 * The laptop's files. The app sees file:/// addresses, as it does on the phone. It can reach only its own folder and
 * folders the user picked in a Windows window during this run.
 */
import {chmodSync,copyFileSync,existsSync,mkdirSync,readdirSync,readFileSync,renameSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {basename,extname,join,resolve,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

/** Whether an address stays on this computer: its own files and pictures held in memory, never another machine. */
export function isOnThisComputer(url:string):boolean{
  try{const{protocol,host}=new URL(url);return protocol==='data:'||protocol==='blob:'||protocol==='devtools:'||protocol==='chrome-extension:'||(protocol==='file:'&&host==='');}
  catch{return false;}
}

export type FileInfo={exists:boolean;size:number;isDirectory:boolean};

/** Windows marks some copied files read-only, and the program engine will not delete those until the mark is cleared. */
function removeTree(path:string){
  const unmark=(at:string)=>{const found=statSync(at);chmodSync(at,found.isDirectory()?0o700:0o600);if(found.isDirectory())for(const name of readdirSync(at))unmark(join(at,name));};
  if(existsSync(path))unmark(path);
  rmSync(path,{recursive:true,force:true});
}

export function createFileHost(dataDirectory:string){
  const root=resolve(dataDirectory);
  mkdirSync(join(root,'documents'),{recursive:true});
  // Working copies (pages, PDFs, picked files) are private data; a crash must not leave them lying there.
  // Not named "cache": Windows would treat that as the program engine's own Cache folder.
  // Tidying must never stop the program: a file Windows still holds is left for the next start.
  try{removeTree(join(root,'working'));}catch{/* left in place */}
  mkdirSync(join(root,'working'),{recursive:true});
  const granted=new Set<string>();
  const asDirectory=(path:string)=>`${pathToFileURL(path).href.replace(/\/$/,'')}/`;
  const inside=(path:string,folder:string)=>{const lower=path.toLowerCase(),base=folder.toLowerCase().replace(/[\\/]+$/,'');return lower===base||lower.startsWith(base+sep);};

  function pathOf(uri:string):string{
    if(!/^file:\/\/\//i.test(uri))throw new Error('This file location is not allowed.');
    const path=resolve(fileURLToPath(uri));
    if(![join(root,'documents'),join(root,'working'),...granted].some(folder=>inside(path,folder)))throw new Error('This file location is not allowed.');
    return path;
  }
  const requireName=(name:string)=>{if(!name||basename(name)!==name||name==='.'||name==='..'||/[<>:"/\\|?*]/.test(name))throw new Error(`Invalid file name: ${name}`);};
  function freeName(folder:string,name:string){
    const extension=extname(name),stem=name.slice(0,name.length-extension.length);
    let path=join(folder,name);
    for(let copy=2;existsSync(path);copy+=1)path=join(folder,`${stem} (${copy})${extension}`);
    return path;
  }

  return{
    documentDirectory:asDirectory(join(root,'documents')),
    cacheDirectory:asDirectory(join(root,'working')),
    pathOf,
    grantFolder(path:string):string{const folder=resolve(path);if(folder.startsWith('\\\\'))throw new Error('A network folder cannot be used. Choose a folder on this computer or a USB stick.');granted.add(folder);return asDirectory(folder);},
    makeDirectory(uri:string){mkdirSync(pathOf(uri),{recursive:true});},
    readBytes(uri:string):Uint8Array{return new Uint8Array(readFileSync(pathOf(uri)));},
    readBase64(uri:string):string{return readFileSync(pathOf(uri)).toString('base64');},
    writeBytes(uri:string,bytes:Uint8Array){writeFileSync(pathOf(uri),bytes);},
    writeBase64(uri:string,base64:string){writeFileSync(pathOf(uri),Buffer.from(base64,'base64'));},
    writeText(uri:string,text:string){writeFileSync(pathOf(uri),text,'utf8');},
    readText(uri:string):string{return readFileSync(pathOf(uri),'utf8');},
    copy(from:string,to:string){copyFileSync(pathOf(from),pathOf(to));},
    move(from:string,to:string){renameSync(pathOf(from),pathOf(to));},
    remove(uri:string,idempotent:boolean){const path=pathOf(uri);if(!existsSync(path)){if(idempotent)return;throw new Error('The file does not exist.');}removeTree(path);},
    info(uri:string):FileInfo{const path=pathOf(uri);if(!existsSync(path))return{exists:false,size:0,isDirectory:false};const found=statSync(path);return{exists:true,size:found.size,isDirectory:found.isDirectory()};},
    /** A new file in a folder, named like the one asked for; an existing file is never written over. */
    createFile(directory:string,name:string):string{requireName(name);const path=freeName(pathOf(directory),name);writeFileSync(path,'',{flag:'wx'});return pathToFileURL(path).href;},
    /** A copy of a file the user chose, kept in the app's cache, as the phone's file picker does. */
    importFile(source:string):{uri:string;name:string}{
      const folder=join(root,'working','picked');mkdirSync(folder,{recursive:true});
      const name=basename(source),target=freeName(folder,name);
      copyFileSync(source,target);
      chmodSync(target,0o600); // the original may be read-only; this working copy must be removable
      return{uri:pathToFileURL(target).href,name};
    },
    /** Copies one of the app's files to where the user chose to save it. */
    exportFile(uri:string,destination:string){copyFileSync(pathOf(uri),destination);},
  };
}

export type FileHost=ReturnType<typeof createFileHost>;
