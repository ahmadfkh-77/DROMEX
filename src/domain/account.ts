/** DEC-717, section 28: the rules and words of signing in on the phone and Windows apps. No screen, storage, or network here. */

import {MOST_WRONG,readSavedLock,secretName,type SavedLock} from './screenLock';

export type DeviceWord='phone'|'laptop';
/** Why the server stopped this device. */
export type StopReason='removed'|'unused'|'password_changed'|'authenticator_replaced'|'deactivated'|'sign_in_again';
export type AccountHolder={id:string;name:string;isOwner:boolean};
/** A recovery of the Owner account that was started on the server (DEC-583). Shown on the Owner's own devices only. */
export type OwnerRecovery={startedAt:string;notBefore:string};

/** All that this device keeps. Never a password, a code, or an authenticator key. */
export type SavedAccount={
  version:1;
  /** `out` keeps whose device this is, because a second person may not sign in on it. */
  state:'in'|'again'|'locked'|'out';
  holder:AccountHolder;
  /** The device key. Only `out` has none. */
  key:string|null;
  deviceName:string;
  signedInAt:string;
  lastConnectedAt:string;
  /** The latest time the clock of this device showed while somebody was signed in (DEC-738). */
  seenAt:string;
  /** Why it is `again`. `reactivated`: it was locked, and the person is active again. */
  reason:StopReason|'reactivated'|null;
  recovery:OwnerRecovery|null;
  /** What opens the app on this device (DEC-739). None: the person has to choose it. */
  lock:SavedLock|null;
};

const REASONS:readonly string[]=['removed','unused','password_changed','authenticator_replaced','deactivated','sign_in_again','reactivated'];
const isObject=(value:unknown):value is Record<string,unknown>=>typeof value==='object'&&value!==null&&!Array.isArray(value);
const isText=(value:unknown):value is string=>typeof value==='string'&&value.length>0;
const isTime=(value:unknown):value is string=>isText(value)&&Number.isFinite(Date.parse(value));

export const readStopReason=(value:unknown):StopReason|null=>typeof value==='string'&&value!=='reactivated'&&REASONS.includes(value)?value as StopReason:null;
export const readHolder=(value:unknown):AccountHolder|null=>isObject(value)&&isText(value.id)&&isText(value.name)&&typeof value.isOwner==='boolean'?{id:value.id,name:value.name,isOwner:value.isOwner}:null;
export const readRecovery=(value:unknown):OwnerRecovery|null=>isObject(value)&&isTime(value.startedAt)&&isTime(value.notBefore)?{startedAt:value.startedAt,notBefore:value.notBefore}:null;

/** Damaged or unknown content reads as signed out (section 28.4). */
export function readSavedAccount(text:string|null):SavedAccount|null{
  let value:unknown;try{value=JSON.parse(text??'');}catch{return null;}
  if(!isObject(value)||value.version!==1)return null;
  const holder=readHolder(value.holder),{state,key,deviceName,signedInAt,lastConnectedAt,reason}=value;
  if(!holder||!isText(deviceName)||!isTime(signedInAt)||!isTime(lastConnectedAt))return null;
  if(state!=='in'&&state!=='again'&&state!=='locked'&&state!=='out')return null;
  if(state==='out'?key!==null:!isText(key))return null;
  // A damaged lock must not open the app.
  const lock=value.lock==null?null:readSavedLock(value.lock);if(value.lock!=null&&!lock)return null;
  return{version:1,state,holder,key:key as string|null,deviceName,signedInAt,lastConnectedAt,seenAt:isTime(value.seenAt)?value.seenAt:lastConnectedAt,reason:typeof reason==='string'&&REASONS.includes(reason)?reason as SavedAccount['reason']:null,recovery:readRecovery(value.recovery),lock};
}

const DAY=24*60*60*1000;
export const MINUTE=60_000;
export const HOUR=60*MINUTE;

/** DEC-738. Signing in opens the app for this long, with or without internet. */
export const SIGN_IN_DAYS=30;
const REMINDED_DAYS=5;
export type Closed='nobody'|'month'|'clock'|'stopped';
export type Door={open:true;daysLeft:number}|{open:false;because:Closed};
/** Whether the app may be opened here. A contact with the server is not a new sign-in, so it adds no days. */
export function doorOf(account:SavedAccount|null,now:Date):Door{
  if(!account||account.state==='out')return{open:false,because:'nobody'};
  if(account.state!=='in')return{open:false,because:'stopped'};
  // Setting the clock back would otherwise keep a stolen device open.
  if(now.getTime()<Date.parse(account.seenAt)-HOUR)return{open:false,because:'clock'};
  const left=Date.parse(account.signedInAt)+SIGN_IN_DAYS*DAY-now.getTime();
  return left>0?{open:true,daysLeft:Math.min(Math.ceil(left/DAY),SIGN_IN_DAYS)}:{open:false,because:'month'};
}
/** What the start page says above the form. Nothing the first time. The last two: the sign-in is good, but not the PIN (DEC-739). */
export type AskedBecause=Closed|'pin_wrong'|'pin_forgotten';
export function closedText(account:SavedAccount|null,because:AskedBecause,word:DeviceWord):string|null{
  switch(because){
    case 'nobody':return account?`You signed out. Your records are still on this ${word}.`:null;
    case 'month':return `You signed in ${SIGN_IN_DAYS} days ago. Connect to the internet and sign in again. Your records are still here, also those that wait to be sent.`;
    case 'pin_wrong':return `The ${ownSecret(word)} was wrong ${MOST_WRONG} times. Connect to the internet and sign in. Nothing was deleted.`;
    case 'pin_forgotten':return `Sign in with your name, your password and a code. Then you choose a new ${ownSecret(word)}. Nothing is deleted.`;
    case 'clock':return `The date or the time of this ${word} was changed. Check that it is right, connect to the internet and sign in again. Nothing was deleted.`;
    case 'stopped':{
      if(account?.reason==='removed')return `This ${word} was removed by the Owner. DROMEX is closed on it. Nothing was deleted.`;
      const why=stopReasonText(account?.reason??null,account?.holder??{isOwner:false});
      return `${why}${/\bUse the new\b/.test(why)?'':' Sign in again.'} Nothing was deleted.`;
    }
  }
}
/** On the laptop there are two passwords, so it says which one. */
const ownSecret=(word:DeviceWord)=>word==='phone'?secretName(word):`${secretName(word)} for this ${word}`;
export function reminderText(daysLeft:number):string|null{
  if(daysLeft>REMINDED_DAYS)return null;
  return `Sign in again ${daysLeft>1?`in the next ${daysLeft} days`:'today'}. Do it while you have internet.`;
}
/** At most once a day. A device that must sign in again keeps asking, so that it still learns of a deactivation. */
export function checkInDue(account:SavedAccount|null,now:Date):boolean{
  if(!account?.key)return false;
  const passed=now.getTime()-Date.parse(account.lastConnectedAt);
  return passed>=DAY||passed<-5*MINUTE;
}
/** The server repeats a lost reply for 15 minutes, so the first tries come close together. */
export const retryDelay=(failures:number)=>Math.min(2**(Math.max(failures,1)-1),30)*MINUTE;

export function stopReasonText(reason:SavedAccount['reason'],holder:Pick<AccountHolder,'isOwner'>):string{
  switch(reason){
    case 'removed':return 'This device was removed on the Owner dashboard.';
    case 'unused':return 'It was not used for 180 days.';
    case 'password_changed':return 'Your password was changed. Use the new one.';
    case 'authenticator_replaced':return holder.isOwner?'Your authenticator was replaced.':'The Owner reset your authenticator.';
    case 'reactivated':return 'Your account is active again. Use the new password the Owner gave you.';
    default:return 'This device is no longer connected.';
  }
}

export type AccountError=
  |'name_and_password'|'whole_name'|'invalid_credentials'|'password_expired'|'code_missing'|'invalid_code'|'device_name_missing'|'too_many_requests'
  |'sign_in_expired'|'device_limit'|'owner_device_limit'|'device_taken'|'busy'|'offline'|'unreachable'|'no_answer'|'not_saved'|'cancelled'|'stopped'|'still_deactivated'
  |'present_password_missing'|'wrong_present_password'|'too_short'|'too_long'|'common'|'same_password'|'not_the_same'|'password_unknown'|'password_offline';

export function accountErrorText(error:AccountError,word:DeviceWord):string{
  switch(error){
    case 'name_and_password':return 'Type the name and the password.';
    case 'whole_name':return 'The name or the password is wrong. Type the whole sign-in name, also the @ and the part after it.';
    case 'invalid_credentials':return 'The name or the password is wrong. Tap Show to see the password, check both and try again.';
    case 'password_expired':return 'This password was not used within 72 hours, so it no longer works. Ask the Owner for a new one.';
    case 'code_missing':return 'Type the 6 numbers your authenticator app shows.';
    case 'invalid_code':return 'That code is wrong or was already used. Wait for the next 6 numbers and try again.';
    case 'device_name_missing':return `Give this ${word} a name.`;
    case 'too_many_requests':return 'Too many wrong tries. Wait 15 minutes, then try again.';
    case 'sign_in_expired':return 'That took longer than 10 minutes. Start again.';
    case 'device_limit':return 'You already use 3 devices. Ask the Owner to remove one, then sign in again.';
    case 'owner_device_limit':return 'You already use 10 devices. Remove one on the Owner dashboard, then sign in again.';
    case 'device_taken':return `This ${word} already holds another person’s records. Use your own device, or speak to the Owner.`;
    case 'busy':return 'Somebody is changing this account right now. Try again in a moment.';
    case 'offline':return 'No internet. Signing in needs internet. After that, DROMEX also works without it.';
    case 'unreachable':return 'The server could not be reached. Check your internet and try again. After signing in, DROMEX also works without it.';
    case 'no_answer':return 'The server did not answer, so you are not signed in. Try again in a moment.';
    case 'not_saved':return `This ${word} could not keep the sign-in safely, so nothing was changed. Restart the ${word} and try again.`;
    case 'cancelled':return 'Cancelled. Nothing was changed.';
    case 'stopped':return `This ${word} must sign in again first.`;
    case 'still_deactivated':return 'This account is still deactivated. Speak to the Owner.';
    case 'present_password_missing':return 'Type the password you use now.';
    case 'wrong_present_password':return 'The password you use now is wrong. Check it and try again.';
    case 'too_short':return 'The new password is too short. Use at least 15 characters.';
    case 'too_long':return 'The new password is too long. Use at most 128 characters.';
    case 'common':return 'Many people use that password, so it is easy to guess. Choose another one.';
    case 'same_password':return 'That is the password you use now. Choose a new one.';
    case 'not_the_same':return 'The two new passwords are not the same.';
    case 'password_unknown':return 'The answer did not arrive, so it is not certain which password works now. Try the new one first when you sign in next.';
    case 'password_offline':return 'No internet. Changing the password needs internet. Nothing was changed.';
  }
}

export type Told={kind:'ok'|'info';text:string};
/** After "Check connection now". `null`: the page itself says why this device stopped. */
export function checkInText(result:'connected'|'stopped'|'offline'|'unreachable'|'no_answer'|'not_saved'|'not_due'|'nobody'):Told|null{
  const calm='Nothing to do: DROMEX keeps working and connects again by itself.';
  switch(result){
    case 'connected':return{kind:'ok',text:'Connected. Everything is fine.'};
    case 'offline':return{kind:'info',text:`No internet. ${calm}`};
    case 'unreachable':return{kind:'info',text:`The server could not be reached. ${calm}`};
    case 'no_answer':case 'not_saved':return{kind:'info',text:`The connection could not be checked. ${calm}`};
    default:return null;
  }
}

const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
export function accountTime(iso:string,now:Date):string{
  const time=new Date(iso),clock=`${String(time.getHours()).padStart(2,'0')}:${String(time.getMinutes()).padStart(2,'0')}`;
  return time.toDateString()===now.toDateString()?`Today ${clock}`:`${time.getDate()} ${MONTHS[time.getMonth()]} ${time.getFullYear()} ${clock}`;
}

export const groupedKey=(key:string)=>key.replace(/(.{4})(?=.)/g,'$1 ');

/** The Account line in the More menu. */
export function accountMenu(account:SavedAccount|null,word:DeviceWord):{body:string;again:boolean}{
  return account?.state==='in'?{body:`Signed in as ${account.holder.name}`,again:false}:{body:`Sign in on this ${word}.`,again:account?.state==='again'};
}
