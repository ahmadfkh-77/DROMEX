/**
 * expo-file-system/legacy, as far as DROMEX uses it. A folder the user picks stands in for Android's folder picker,
 * so the app's own backup code saves through it unchanged.
 */
import {call,onBridge} from '../bridge';

export let documentDirectory:string|null=null;
export let cacheDirectory:string|null=null;
onBridge(bridge=>{documentDirectory=bridge.documentDirectory;cacheDirectory=bridge.cacheDirectory;});

export const EncodingType={UTF8:'utf8',Base64:'base64'} as const;
type Options={encoding?:'utf8'|'base64'};

export const makeDirectoryAsync=(uri:string,_options?:{intermediates?:boolean})=>call('fs.makeDirectory',uri);
export const readAsStringAsync=(uri:string,options?:Options)=>call<string>(options?.encoding==='base64'?'fs.readBase64':'fs.readText',uri);
export const writeAsStringAsync=(uri:string,contents:string,options?:Options)=>call(options?.encoding==='base64'?'fs.writeBase64':'fs.writeText',uri,contents);
export const copyAsync=({from,to}:{from:string;to:string})=>call('fs.copy',from,to);
export const moveAsync=({from,to}:{from:string;to:string})=>call('fs.move',from,to);
export const deleteAsync=(uri:string,options?:{idempotent?:boolean})=>call('fs.remove',uri,Boolean(options?.idempotent));
export const getInfoAsync=(uri:string)=>call<{exists:boolean;size:number;isDirectory:boolean}>('fs.info',uri);
// Used only by the cloud code, which is switched off.
export const downloadAsync=async():Promise<never>=>{throw new Error('The laptop program does not connect to the internet.');};
export const uploadAsync=downloadAsync;
export const FileSystemUploadType={BINARY_CONTENT:0} as const;

export const StorageAccessFramework={
  async requestDirectoryPermissionsAsync(){const directoryUri=await call<string|null>('dialog.pickFolder');return directoryUri?{granted:true as const,directoryUri}:{granted:false as const,directoryUri:''};},
  createFileAsync:(directory:string,name:string,_mimeType:string)=>call<string>('fs.createFile',directory,name),
  writeAsStringAsync,
  deleteAsync,
};
