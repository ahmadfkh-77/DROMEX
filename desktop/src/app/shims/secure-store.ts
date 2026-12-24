/** expo-secure-store on the laptop: the program keeps the sign-in, locked to the Windows user (host/secrets.ts). */
import {call} from '../bridge';

export const AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY=0;
/** The switched-off cloud code asks for its own name when the program opens. Nothing is ever kept for it. */
const kept=(key:string)=>key==='dromex.account.v1';
export const getItemAsync=async(key:string)=>kept(key)?call<string|null>('secret.read',key):null;
export async function setItemAsync(key:string,value:string,_options?:unknown):Promise<void>{
  if(!kept(key))throw new Error('Cloud sign-in is not available on the laptop.');
  await call('secret.write',key,value);
}
export const deleteItemAsync=async(_key:string):Promise<void>=>{};
