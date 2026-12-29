import type {SQLiteDatabase} from 'expo-sqlite';
import {useEffect,useMemo,useState,useSyncExternalStore} from 'react';
import {AppState} from 'react-native';

import {serverAddress} from '../config/server';
import {SIGN_IN_DAYS,type Door} from '../domain/account';
import {AccountSession} from '../services/account/AccountSession';
import {holdsRecords} from '../services/account/deviceRecords';
import {accountStore} from '../services/account/deviceStorage';
import {createPost,devicePlatform} from '../services/account/serverDoor';

const nothing=()=>()=>{};
const ALWAYS_OPEN:Door={open:true,daysLeft:SIGN_IN_DAYS};
const LOOK_AGAIN_MS=60_000;

/**
 * DEC-717. This device's sign-in, or no session at all in a build without a server. It asks the server when the app opens or
 * comes back to the screen, and each minute, whether this device may still be used. `door` says whether the app may be opened (DEC-738);
 * without a server it always may.
 */
export function useAccount(db:SQLiteDatabase){
  const session=useMemo(()=>serverAddress?new AccountSession({store:accountStore,post:createPost(serverAddress),platform:devicePlatform,holdsRecords:()=>holdsRecords(db)}):null,[db]);
  /** Whether it was read who is signed in here. */
  const[known,setKnown]=useState(false);
  const account=useSyncExternalStore(session?.subscribe??nothing,()=>session?.current??null);
  const door=useSyncExternalStore(session?.subscribe??nothing,()=>session?.door??ALWAYS_OPEN);
  useEffect(()=>{
    if(!session)return;
    const look=()=>{void session.look().catch(()=>{});};
    void session.load().then(look).finally(()=>setKnown(true));
    const timer=setInterval(look,LOOK_AGAIN_MS),watching=AppState.addEventListener('change',state=>{if(state==='active'){session.lookAtClock();look();}});
    return()=>{clearInterval(timer);watching.remove();};
  },[session]);
  return{session,account,door,known};
}
