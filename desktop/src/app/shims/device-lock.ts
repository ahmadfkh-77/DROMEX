/** The laptop's version of src/services/account/deviceLock.ts (DEC-739): a password, no fingerprint, and it locks when nobody touches it. */
import type {Finger,ScreenLock} from '../../../../src/services/account/ScreenLock';

export const LOCK_ROUNDS=200_000;
export const deviceFinger:Finger|null=null;

const UNTOUCHED_MS=10*60_000,LOOK_MS=5_000;
const TOUCHES=['pointerdown','pointermove','keydown','wheel'] as const;
export function watchPerson(lock:ScreenLock):()=>void{
  // First whether it was too long, so that the touch that wakes the laptop does not open it.
  const look=()=>lock.look(UNTOUCHED_MS),touched=()=>{look();lock.touch();};
  lock.touch();
  for(const touch of TOUCHES)window.addEventListener(touch,touched,{capture:true,passive:true});
  const timer=setInterval(look,LOOK_MS);
  return()=>{clearInterval(timer);for(const touch of TOUCHES)window.removeEventListener(touch,touched,{capture:true});};
}
