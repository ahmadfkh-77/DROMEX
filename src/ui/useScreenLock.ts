import {getRandomBytes} from 'expo-crypto';
import {useEffect,useMemo,useSyncExternalStore} from 'react';
import {Keyboard} from 'react-native';

import type {AccountSession} from '../services/account/AccountSession';
import {deviceFinger,LOCK_ROUNDS,watchPerson} from '../services/account/deviceLock';
import {ScreenLock} from '../services/account/ScreenLock';
import {deviceWord} from '../services/account/serverDoor';

const nothing=()=>()=>{};
const randomHex=(bytes:number)=>Array.from(getRandomBytes(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');

/** DEC-739. The lock of this device, or none in a build without a server: nobody signs in there. */
export function useScreenLock(session:AccountSession|null):ScreenLock|null{
  const lock=useMemo(()=>session?new ScreenLock({session,word:deviceWord,rounds:LOCK_ROUNDS,finger:deviceFinger,randomHex}):null,[session]);
  const open=useSyncExternalStore(lock?.subscribe??nothing,()=>lock===null||lock.state==='open');
  useEffect(()=>lock?watchPerson(lock):undefined,[lock]);
  useEffect(()=>{if(!open)Keyboard.dismiss();},[open]);
  return lock;
}
