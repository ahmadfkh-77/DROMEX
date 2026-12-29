import type {DeviceWord} from './account';

/** DEC-739: the PIN or password that DROMEX asks for each time it is opened. Only rules and words; no screen or storage. */

/** What the device keeps of it, together with the sign-in. Never the PIN or password itself. */
export type SavedLock={
  salt:string;
  hash:string;
  rounds:number;
  /** The fingerprint opens it too: the hash of a random secret that the phone hands out only for the fingerprint. */
  finger:string|null;
  wrong:number;
  wrongAt:string|null;
};

const PIN_LENGTH=6,PASSWORD_LENGTH=8;
const FREE_TRIES=5;
export const MOST_WRONG=10;
/** Minutes to wait after the fifth wrong try, the sixth, and so on. */
const WAITS=[1,2,5,10,30],MINUTE=60_000;

const isHex=(value:unknown,length:number):value is string=>typeof value==='string'&&value.length===length&&/^[0-9a-f]+$/.test(value);
export function readSavedLock(value:unknown):SavedLock|null{
  if(typeof value!=='object'||value===null)return null;
  const{salt,hash,rounds,finger,wrong,wrongAt}=value as Record<string,unknown>;
  if(!isHex(salt,32)||!isHex(hash,64)||!Number.isInteger(rounds)||(rounds as number)<1||!Number.isInteger(wrong)||(wrong as number)<0)return null;
  if(finger!==null&&!isHex(finger,64))return null;
  if(wrongAt!==null&&(typeof wrongAt!=='string'||!Number.isFinite(Date.parse(wrongAt))))return null;
  return{salt,hash,rounds:rounds as number,finger,wrong:wrong as number,wrongAt};
}

export type SecretProblem='too_short'|'easy';
/** What everybody tries first: one sign or a short group again and again, numbers or keys in a row, the usual words. */
export function secretProblem(secret:string,word:DeviceWord):SecretProblem|null{
  if(word==='phone'?!/^[0-9]{6}$/.test(secret):secret.length<PASSWORD_LENGTH)return'too_short';
  const plain=secret.toLowerCase();
  if(/^(.{1,3})\1+$/.test(plain))return'easy';
  if(['01234567890','qwertyuiop','abcdefghijklmnop'].some(row=>row.includes(plain)||[...row].reverse().join('').includes(plain)))return'easy';
  return/^(passw[o0]rd|dromex|qwerty|letmein|welcome)[0-9!.]*$/.test(plain)?'easy':null;
}

/** Milliseconds that nobody may try after this many wrong ones. */
export const waitAfter=(wrong:number)=>wrong<FREE_TRIES?0:WAITS[Math.min(wrong-FREE_TRIES,WAITS.length-1)]!*MINUTE;
export function waitLeft(lock:Pick<SavedLock,'wrong'|'wrongAt'>,now:Date):number{
  const wait=waitAfter(lock.wrong);
  // Never longer than the wait itself, for a clock that was set back.
  return wait===0||lock.wrongAt===null?0:Math.min(Math.max(Date.parse(lock.wrongAt)+wait-now.getTime(),0),wait);
}

export const secretName=(word:DeviceWord)=>word==='phone'?'PIN':'password';
export const chooseHint=(word:DeviceWord)=>word==='phone'
  ?`${PIN_LENGTH} numbers. You type them each time you open DROMEX.`
  :`At least ${PASSWORD_LENGTH} signs. You type it each time you open DROMEX. Take another one than the password you sign in with.`;
export function problemText(problem:SecretProblem|'not_the_same'|'not_saved',word:DeviceWord):string{
  const name=secretName(word);
  switch(problem){
    case 'too_short':return word==='phone'?`Type ${PIN_LENGTH} numbers.`:`Type at least ${PASSWORD_LENGTH} signs.`;
    case 'easy':return `This ${name} is easy to guess. Choose another one.`;
    case 'not_the_same':return `The two were not the same. Choose a ${name} again.`;
    case 'not_saved':return `This ${word} could not keep the ${name}. Try again.`;
  }
}
/** What the lock says after wrong tries. `wait`: milliseconds that are left. */
export function triesText(wrong:number,wait:number,word:DeviceWord):string|null{
  if(wrong===0)return null;
  const minutes=(count:number)=>`${count} minute${count===1?'':'s'}`;
  const tries=(left:number)=>`${left} more ${left===1?'try':'tries'}`;
  if(wait>0)return `Too many wrong tries. Try again in ${minutes(Math.ceil(wait/MINUTE))}.`;
  if(wrong<FREE_TRIES)return `Wrong ${secretName(word)}. ${tries(FREE_TRIES-wrong)}, then you wait ${minutes(WAITS[0]!)}.`;
  return `${tries(MOST_WRONG-wrong)}. After that you must sign in with your name, your password and a code.`;
}
