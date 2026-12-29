/** The laptop's version of src/services/account/serverDoor.ts. The program itself asks the server (host/server.ts). */
import type {DeviceWord} from '../../../../src/domain/account';
import type {Post,Reply} from '../../../../src/services/account/AccountSession';
import {call,onBridge} from '../bridge';

export const devicePlatform:'android'|'windows'='windows';
export const deviceWord:DeviceWord='laptop';

/** The address is fixed inside the program, so it is not handed over. */
export const createPost=(_address:string):Post=>(path,body,credential)=>call<Reply>('server.post',path,body,credential);

let computerName='';
onBridge(next=>{computerName=next.computerName??'';});
export const suggestedDeviceName=()=>computerName.trim().slice(0,60)||'Laptop';
