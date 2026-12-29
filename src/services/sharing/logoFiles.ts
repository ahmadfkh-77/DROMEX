import {sha256} from '@noble/hashes/sha256';
import {bytesToHex} from '@noble/hashes/utils';
import * as FileSystem from 'expo-file-system/legacy';
import {manipulateAsync,SaveFormat} from 'expo-image-manipulator';

import {base64ToBytes,bytesToBase64} from '../backup/BackupCrypto';
import {readBytes,writeBytes} from '../backup/BackupFiles';
import type {LogoFiles} from './SharingEngine';

/** What the server takes: a PNG or JPEG of at most two megabytes. */
const LARGEST=2_000_000;
/** Wide enough for any page that is printed. */
const WIDTH=1200;
const isKnownKind=(bytes:Uint8Array)=>(bytes[0]===0x89&&bytes[1]===0x50&&bytes[2]===0x4e&&bytes[3]===0x47)||(bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff);
const there=async(uri:string)=>(await FileSystem.getInfoAsync(uri)).exists;

/** DEC-734. The company logos as files of this device. */
export const logoFiles:LogoFiles={
  async fingerprint(uri){return await there(uri)?bytesToHex(sha256(await readBytes(uri))):null;},
  async read(uri){
    if(!await there(uri))return null;
    const bytes=await readBytes(uri);
    if(isKnownKind(bytes)&&bytes.length<=LARGEST)return bytesToBase64(bytes);
    try{
      for(const options of [{format:SaveFormat.PNG},{format:SaveFormat.JPEG,compress:0.8}]){
        const {base64}=await manipulateAsync(uri,[{resize:{width:WIDTH}}],{...options,base64:true});
        if(base64&&base64.length*3/4<=LARGEST)return base64;
      }
    }catch{/* Not a picture this device can open, so it cannot show it either. */}
    return null;
  },
  async write(fingerprint,extension,picture){
    const bytes=base64ToBytes(picture);
    if(bytesToHex(sha256(bytes))!==fingerprint)throw new Error('A logo arrived damaged.');
    const directory=`${FileSystem.documentDirectory}shared-logos/`,uri=`${directory}${fingerprint}.${extension}`;
    await FileSystem.makeDirectoryAsync(directory,{intermediates:true});
    await writeBytes(`${uri}.partial`,bytes);
    await FileSystem.deleteAsync(uri,{idempotent:true});await FileSystem.moveAsync({from:`${uri}.partial`,to:uri});
    return uri;
  },
};
