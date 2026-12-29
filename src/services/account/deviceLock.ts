import {AppState} from 'react-native';
import * as SecureStore from 'expo-secure-store';

import type {Finger,ScreenLock} from './ScreenLock';

/** What the lock of DEC-739 needs from this device. The Windows program has its own version of this file. */

/** A phone runs JavaScript slowly, and a PIN of 6 numbers is not made safe by more rounds: the locked storage of the phone keeps it. */
export const LOCK_ROUNDS=2_000;

const NAME='dromex.finger.v1';
/** A place of its own, because the phone opens it only for the fingerprint, and never again once the fingerprints change. */
const place=(authenticationPrompt:string):SecureStore.SecureStoreOptions=>({requireAuthentication:true,authenticationPrompt,keychainService:'dromex.finger'});
export const deviceFinger:Finger|null={
  available(){try{return SecureStore.canUseBiometricAuthentication();}catch{return false;}},
  keep:async secret=>{await SecureStore.setItemAsync(NAME,secret,place('Use your fingerprint for DROMEX'));return true;},
  read:()=>SecureStore.getItemAsync(NAME,place('Open DROMEX')),
};

/** Taking a photo, sharing or printing takes the person out of the app for a moment, and must not lock it. */
const AWAY_MS=60_000;
/** Locks when the app comes back after a while. */
export function watchPerson(lock:ScreenLock):()=>void{
  const watching=AppState.addEventListener('change',state=>{if(state==='active')lock.look(AWAY_MS);else lock.touch();});
  return()=>watching.remove();
}
