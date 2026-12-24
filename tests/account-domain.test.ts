import {describe,expect,it} from 'vitest';

import {readServerAddress} from '../src/config/server';
import {accountErrorText,accountMenu,accountTime,checkInDue,checkInText,groupedKey,readSavedAccount,retryDelay,stopReasonText,type SavedAccount} from '../src/domain/account';

/** DEC-717, section 28: signing in on the phone and Windows apps. */
const account=(change:Partial<SavedAccount>={}):SavedAccount=>({
  version:1,state:'in',holder:{id:'person-1',name:'Rami Haddad',isOwner:false},key:'dxc1.7.1.a.b',deviceName:'Samsung S23',
  signedInAt:'2026-12-24T14:05:00.000Z',lastConnectedAt:'2026-12-24T14:05:00.000Z',reason:null,recovery:null,...change,
});
const at=(text:string)=>new Date(text);

describe('the server address a build is made with',()=>{
  it('accepts https and nothing less',()=>{
    expect(readServerAddress('https://app.example.com')).toBe('https://app.example.com');
    expect(readServerAddress(' https://app.example.com:8443/ ')).toBe('https://app.example.com:8443');
    for(const refused of ['','   ','http://app.example.com','ftp://app.example.com','app.example.com','https://','https://user:word@app.example.com','https://app.example.com/path','https://app.example.com?x=1','javascript:alert(1)'])expect(readServerAddress(refused)).toBeNull();
  });
  it('lets a test build use this computer, also as the Android emulator sees it',()=>{
    for(const own of ['http://localhost:3100','http://127.0.0.1:3100','http://10.0.2.2:3100'])expect(readServerAddress(own)).toBe(own);
    for(const refused of ['http://localhost.example.com:3100','http://10.0.2.20:3100','http://192.168.1.4:3100'])expect(readServerAddress(refused)).toBeNull();
  });
});

describe('what the device keeps',()=>{
  it('reads back what it saved',()=>{
    expect(readSavedAccount(JSON.stringify(account()))).toEqual(account());
    const recovery={startedAt:'2026-12-24T07:12:00.000Z',notBefore:'2026-12-25T07:12:00.000Z'};
    expect(readSavedAccount(JSON.stringify(account({recovery})))?.recovery).toEqual(recovery);
  });
  it('treats damaged storage as signed out, never as an error',()=>{
    for(const damaged of [null,'','{','null','[]','{"version":2}',JSON.stringify({...account(),state:'owner'}),JSON.stringify({...account(),holder:null}),JSON.stringify({...account(),holder:{id:'',name:'x',isOwner:false}}),JSON.stringify({...account(),key:5}),JSON.stringify({...account(),key:null}),JSON.stringify({...account(),lastConnectedAt:'yesterday'})])expect(readSavedAccount(damaged)).toBeNull();
  });
  it('forgets a reason or a warning it cannot read, but not the sign-in',()=>{
    expect(readSavedAccount(JSON.stringify({...account(),reason:'nonsense',recovery:{startedAt:5}}))).toEqual(account());
  });
});

describe('checking in',()=>{
  it('is due once a day',()=>{
    expect(checkInDue(account(),at('2026-12-25T14:04:59.000Z'))).toBe(false);
    expect(checkInDue(account(),at('2026-12-25T14:05:00.000Z'))).toBe(true);
  });
  it('goes on while the device must sign in again or is locked, so a deactivation still arrives',()=>{
    for(const state of ['again','locked'] as const)expect(checkInDue(account({state}),at('2026-12-26T00:00:00.000Z'))).toBe(true);
  });
  it('is never due without a sign-in',()=>{
    expect(checkInDue(null,at('2027-12-26T00:00:00.000Z'))).toBe(false);
    expect(checkInDue(account({state:'out',key:null}),at('2027-12-26T00:00:00.000Z'))).toBe(false);
  });
  it('is due when the phone clock was set back, instead of waiting for years',()=>{
    expect(checkInDue(account({lastConnectedAt:'2031-01-01T00:00:00.000Z'}),at('2026-12-25T08:00:00.000Z'))).toBe(true);
  });
  it('tries several times inside the 15 minutes the server allows for a lost reply, then calms down',()=>{
    const minutes=[1,2,3,4,5,6,7,20].map(failures=>retryDelay(failures)/60_000);
    let passed=0;const tries=minutes.map(wait=>passed+=wait).filter(minute=>minute<15);
    expect(tries.length).toBeGreaterThanOrEqual(3);
    expect(Math.max(...minutes)).toBe(30);
    expect(minutes[0]).toBe(1);
  });
});

describe('the words on the screen',()=>{
  it('says why the device must sign in again',()=>{
    const staff=account().holder,owner={...staff,isOwner:true};
    expect(stopReasonText('removed',staff)).toBe('This device was removed on the Owner dashboard.');
    expect(stopReasonText('authenticator_replaced',staff)).toBe('The Owner reset your authenticator.');
    expect(stopReasonText('unused',staff)).toBe('It was not used for 180 days.');
    expect(stopReasonText('reactivated',staff)).toBe('Your account is active again. Use the new password the Owner gave you.');
    expect(stopReasonText('password_changed',staff)).toBe('Your password was changed. Use the new one.');
    expect(stopReasonText('sign_in_again',staff)).toBe('This device is no longer connected.');
    expect(stopReasonText(null,staff)).toBe('This device is no longer connected.');
    // Nobody but the Owner replaces the Owner's own authenticator.
    expect(stopReasonText('authenticator_replaced',owner)).toBe('Your authenticator was replaced.');
  });
  it('calls the device a phone or a laptop',()=>{
    expect(accountErrorText('device_taken','phone')).toContain('This phone already holds another person’s records.');
    expect(accountErrorText('device_taken','laptop')).toContain('This laptop already holds');
  });
  it('has plain words for every refusal, and no code word among them',()=>{
    const errors=['name_and_password','invalid_credentials','password_expired','invalid_code','too_many_requests','sign_in_expired','device_limit','owner_device_limit','device_taken','busy','offline','unreachable','no_answer','not_saved','code_missing','device_name_missing','wrong_present_password','too_short','too_long','common','same_password','not_the_same','password_unknown','password_offline','still_deactivated','stopped'] as const;
    for(const error of errors){const text=accountErrorText(error,'phone');expect(text.length).toBeGreaterThan(15);expect(text).toMatch(/\.$/);expect(text).not.toMatch(/_|undefined|null/);}
  });
  it('says what a check of the connection found, without worrying anybody',()=>{
    expect(checkInText('connected')).toEqual({kind:'ok',text:'Connected. Everything is fine.'});
    for(const nothing of ['offline','unreachable','no_answer','not_saved'] as const){const told=checkInText(nothing);expect(told?.kind).toBe('info');expect(told?.text).toContain('DROMEX keeps working and connects again by itself.');}
    expect(checkInText('stopped')).toBeNull();
  });
  it('writes times as on the dashboard, with Today for today',()=>{
    const time=new Date(2026,11,24,14,5),iso=time.toISOString();
    expect(accountTime(iso,new Date(2026,11,24,20,0))).toBe('Today 14:05');
    expect(accountTime(iso,new Date(2026,11,25,20,0))).toBe('24 Dec 2026 14:05');
  });
  it('writes the authenticator key in groups of four, easy to type by hand',()=>{
    expect(groupedKey('K7QM2XPA9TRW4HNEK2')).toBe('K7QM 2XPA 9TRW 4HNE K2');
  });
  it('shows the sign-in in the More menu',()=>{
    expect(accountMenu(null,'phone')).toEqual({body:'Sign in on this phone.',again:false});
    expect(accountMenu(account({state:'out',key:null}),'laptop')).toEqual({body:'Sign in on this laptop.',again:false});
    expect(accountMenu(account(),'phone')).toEqual({body:'Signed in as Rami Haddad',again:false});
    expect(accountMenu(account({state:'again'}),'phone')).toEqual({body:'Sign in on this phone.',again:true});
  });
});
