import type {SQLiteDatabase} from 'expo-sqlite';
import {useEffect,useMemo,useState,useSyncExternalStore} from 'react';
import {AppState} from 'react-native';

import {serverAddress} from '../config/server';
import {AccountSession} from '../services/account/AccountSession';
import {holdsRecords} from '../services/account/deviceRecords';
import {accountStore} from '../services/account/deviceStorage';
import {createPost,devicePlatform} from '../services/account/serverDoor';

const nothing=()=>()=>{};
const LOOK_AGAIN_MS=60_000;

/**
 * DEC-717. This device's sign-in, or no session at all in a build without a server. It checks in when the app opens or
 * comes back to the screen; `checkIn` itself keeps that to once a day. Nothing here is waited for by daily work.
 */
export function useAccount(db:SQLiteDatabase){
  const session=useMemo(()=>serverAddress?new AccountSession({store:accountStore,post:createPost(serverAddress),platform:devicePlatform,holdsRecords:()=>holdsRecords(db)}):null,[db]);
  /** Whether it was read who is signed in here. */
  const[known,setKnown]=useState(false);
  const account=useSyncExternalStore(session?.subscribe??nothing,()=>session?.current??null);
  useEffect(()=>{
    if(!session)return;
    const look=()=>{void session.checkIn().catch(()=>{});};
    void session.load().then(look).finally(()=>setKnown(true));
    const timer=setInterval(look,LOOK_AGAIN_MS),watching=AppState.addEventListener('change',state=>{if(state==='active')look();});
    return()=>{clearInterval(timer);watching.remove();};
  },[session]);
  return{session,account,known};
}
