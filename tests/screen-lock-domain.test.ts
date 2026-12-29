import {describe,expect,it} from 'vitest';

import {readSavedAccount} from '../src/domain/account';
import {chooseHint,MOST_WRONG,problemText,readSavedLock,secretProblem,triesText,waitAfter,waitLeft,type SavedLock} from '../src/domain/screenLock';

/** DEC-739: DROMEX asks for a PIN or password each time it is opened. */
const minute=60_000,at=(text:string)=>new Date(text);
const lock=(change:Partial<SavedLock>={}):SavedLock=>({salt:'ab'.repeat(16),hash:'cd'.repeat(32),rounds:2000,finger:null,wrong:0,wrongAt:null,...change});

describe('the secret that is chosen',()=>{
  it('is 6 numbers on the phone',()=>{
    for(const good of ['480297','000731','908172'])expect(secretProblem(good,'phone')).toBeNull();
    for(const short of ['','48029','4802971','48029a','48 297','４８０２９７'])expect(secretProblem(short,'phone')).toBe('too_short');
  });
  it('is at least 8 signs on the laptop',()=>{
    for(const good of ['kaza-wadi 7','Blauer Regen','48029716'])expect(secretProblem(good,'laptop')).toBeNull();
    for(const short of ['','kaza-wa','       x'.slice(1)])expect(secretProblem(short,'laptop')).toBe('too_short');
  });
  it('is none of those that everybody tries first',()=>{
    for(const easy of ['111111','123456','654321','012345','121212','123123','456789'])expect(secretProblem(easy,'phone')).toBe('easy');
    for(const easy of ['12345678','aaaaaaaa','password','Passw0rd','qwertyui','abababab','dromex123','        '])expect(secretProblem(easy,'laptop')).toBe('easy');
  });
  it('is explained in plain words, a PIN on the phone and a password on the laptop',()=>{
    expect(chooseHint('phone')).toBe('6 numbers. You type them each time you open DROMEX.');
    expect(chooseHint('laptop')).toBe('At least 8 signs. You type it each time you open DROMEX. Take another one than the password you sign in with.');
    expect(problemText('easy','phone')).toBe('This PIN is easy to guess. Choose another one.');
    expect(problemText('easy','laptop')).toBe('This password is easy to guess. Choose another one.');
    expect(problemText('too_short','laptop')).toBe('Type at least 8 signs.');
    expect(problemText('not_the_same','phone')).toBe('The two were not the same. Choose a PIN again.');
    expect(problemText('not_saved','phone')).toBe('This phone could not keep the PIN. Try again.');
  });
});

describe('wrong tries',()=>{
  it('wait after five, and longer each time',()=>{
    expect([1,4,5,6,7,8,9].map(wrong=>waitAfter(wrong)/minute)).toEqual([0,0,1,2,5,10,30]);
    expect(MOST_WRONG).toBe(10);
  });
  it('count the wait from the last one, and never longer than it is',()=>{
    const five=lock({wrong:5,wrongAt:'2026-12-29T20:00:00.000Z'});
    expect(waitLeft(five,at('2026-12-29T20:00:20.000Z'))).toBe(40_000);
    expect(waitLeft(five,at('2026-12-29T20:01:00.000Z'))).toBe(0);
    expect(waitLeft(five,at('2026-12-29T19:00:00.000Z'))).toBe(minute);
    expect(waitLeft(lock({wrong:4,wrongAt:'2026-12-29T20:00:00.000Z'}),at('2026-12-29T20:00:00.000Z'))).toBe(0);
  });
  it('say what happens next',()=>{
    expect(triesText(1,0,'phone')).toBe('Wrong PIN. 4 more tries, then you wait 1 minute.');
    expect(triesText(3,0,'phone')).toBe('Wrong PIN. 2 more tries, then you wait 1 minute.');
    expect(triesText(4,0,'laptop')).toBe('Wrong password. 1 more try, then you wait 1 minute.');
    expect(triesText(5,minute,'phone')).toBe('Too many wrong tries. Try again in 1 minute.');
    expect(triesText(7,4.2*minute,'phone')).toBe('Too many wrong tries. Try again in 5 minutes.');
    expect(triesText(5,0,'phone')).toBe('5 more tries. After that you must sign in with your name, your password and a code.');
    expect(triesText(9,0,'phone')).toBe('1 more try. After that you must sign in with your name, your password and a code.');
    expect(triesText(0,0,'phone')).toBeNull();
  });
});

describe('what is kept',()=>{
  const holder={id:'person-1',name:'Rami Haddad',isOwner:true};
  const saved=(change:Record<string,unknown>)=>JSON.stringify({version:1,state:'in',holder,key:'key',deviceName:'Phone',signedInAt:'2026-12-24T14:05:00.000Z',lastConnectedAt:'2026-12-24T14:05:00.000Z',reason:null,recovery:null,...change});
  it('reads back what it saved',()=>{
    const made=lock({finger:'ef'.repeat(32),wrong:3,wrongAt:'2026-12-29T20:00:00.000Z'});
    expect(readSavedLock(JSON.parse(JSON.stringify(made)))).toEqual(made);
    expect(readSavedAccount(saved({lock:made}))?.lock).toEqual(made);
  });
  it('reads a sign-in from before there was a lock, so that the person chooses one',()=>{
    expect(readSavedAccount(saved({}))).toMatchObject({state:'in',lock:null});
    expect(readSavedAccount(saved({lock:null}))).toMatchObject({state:'in',lock:null});
  });
  it('reads as signed out when the lock is damaged: it never opens because of that',()=>{
    for(const broken of ['x',{},[],{...lock(),hash:'short'},{...lock(),salt:''},{...lock(),rounds:0},{...lock(),wrong:-1},{...lock(),wrong:'0'},{...lock(),wrong:1.5}])expect(readSavedAccount(saved({lock:broken}))).toBeNull();
  });
});
