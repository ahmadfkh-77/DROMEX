/**
 * The laptop's version of src/services/backup/BackupFiles.ts. The phone writes a finished backup at once; the laptop
 * has to ask the program to, and sends the bytes as they are. Going through base64 text would fail for a large backup.
 */
import {call} from '../bridge';

export const readBytes=(uri:string)=>call<Uint8Array>('fs.readBytes',uri);
export const writeBytes=(uri:string,bytes:Uint8Array)=>call('fs.writeBytes',uri,bytes);

export async function saveToSafDirectory(directoryUri:string,filename:string,localUri:string):Promise<string>{
  const uri=await call<string>('fs.createFile',directoryUri,filename);
  try{await writeBytes(uri,await readBytes(localUri));}
  // A part-written file must not stay behind looking like a good backup.
  catch(cause){await call('fs.remove',uri,true).catch(()=>undefined);throw cause;}
  return uri;
}
