import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';

import {closedText} from '../src/domain/account';

/** DEC-739. The lock follows output/screen-lock-mockup.html, approved by the Owner on 2026-12-29. */
const read=(path:string)=>readFileSync(path,'utf8').replaceAll('\r\n','\n');
const screen=read('src/ui/screens/LockScreen.tsx'),app=read('src/ui/DromexApp.tsx'),account=read('src/ui/screens/AccountScreen.tsx'),hook=read('src/ui/useScreenLock.ts'),phone=read('src/services/account/deviceLock.ts'),laptop=read('desktop/src/app/shims/device-lock.ts');

describe('the lock page',()=>{
  it('carries the approved wording',()=>{
    for(const text of ['for DROMEX`','Type the same ${name} again','So that we know there is no typing mistake.','Open with your fingerprint too?','It is faster. The PIN always works as well, for example with dirty hands or gloves.','Use my fingerprint','Only the PIN','Type your PIN','DROMEX is locked','Password for this laptop','Forgot the ${name}?'])expect(screen).toContain(text);
    expect(closedText(null,'pin_wrong','phone')).toBe('The PIN was wrong 10 times. Connect to the internet and sign in. Nothing was deleted.');
    expect(closedText(null,'pin_wrong','laptop')).toBe('The password for this laptop was wrong 10 times. Connect to the internet and sign in. Nothing was deleted.');
    expect(closedText(null,'pin_forgotten','phone')).toBe('Sign in with your name, your password and a code. Then you choose a new PIN. Nothing is deleted.');
    expect(closedText(null,'pin_forgotten','laptop')).toBe('Sign in with your name, your password and a code. Then you choose a new password for this laptop. Nothing is deleted.');
  });
  it('says which app it is, as every page does',()=>{expect(screen).toContain('<TestAppLine/>');expect(screen).toContain('accessibilityLabel="DROMEX"');});
  it('never tells the keyboard or a screen reader the PIN',()=>{
    const pad=screen.slice(screen.indexOf('function PinPad'),screen.indexOf('function PasswordForm'));
    expect(pad).not.toContain('TextInput');expect(pad).toContain('numbers typed`');
    expect(screen).toContain('secureTextEntry={!shown}');
  });
  it('says ten wrong tries in red and a forgotten one in blue, as in the picture',()=>{expect(account).toContain("because==='pin_wrong'?'error':");expect(account).toContain("because==='pin_forgotten'?'info':");});
  it('offers a way back to whoever tapped "Forgot" by mistake, not after ten wrong tries',()=>{
    expect(screen).toContain("onBack={lock.because==='pin_forgotten'?");expect(account).toContain('`Back to the ${secretName(deviceWord)}`');
  });
  it('has no side stripes',()=>{expect(screen).not.toMatch(/border(Left|Right|Start|End)Width/);});
});

describe('where the lock stands',()=>{
  it('comes after signing in, and before anything of the app',()=>{
    const door=app.indexOf('if(session&&!door.open)return <SignInFirst'),lock=app.indexOf('if(session&&lock&&!lock.inside)return <LockPage lock={lock} session={session}/>;'),page=app.indexOf('return <SafeAreaView style={styles.safeArea}><SharingContext.Provider');
    expect(door).toBeGreaterThan(0);expect(lock).toBeGreaterThan(door);expect(page).toBeGreaterThan(lock);
  });
  it('stands above the open pages later, as the last window, so that nothing half typed is lost',()=>{
    expect(app).toContain("{session&&lock&&lock.state!=='open'?<LockOver lock={lock} session={session}/>:null}</SafeAreaView>;\n}");
    expect(screen).toContain('<Modal visible');
  });
  it('is not there in a build without a server, nor on the website',()=>{
    expect(hook).toContain('session?new ScreenLock(');
    const website=read('web/app-site/build.mjs');
    expect(website).toContain("[/\\/useScreenLock$/, shim('use-account')]");expect(website).toContain("[/\\/screens\\/LockScreen$/, shim('nothing')]");
    expect(read('web/app-site/src/shims/use-account.ts')).toContain('export const useScreenLock = () => null;');
    for(const name of ['LockPage','LockOver'])expect(read('web/app-site/src/shims/nothing.ts')).toContain(`export const ${name} = () => null;`);
  });
  it('is one minute on the phone and ten on the laptop, which has its own version of the file',()=>{
    expect(phone).toContain('AWAY_MS=60_000');expect(laptop).toContain('UNTOUCHED_MS=10*60_000');
    expect(read('desktop/build.mjs')).toContain("bundle.onResolve({filter:/\\/deviceLock$/},()=>({path:shim('device-lock')}));");
    expect(laptop.indexOf('look();lock.touch();')).toBeGreaterThan(0);
  });
  it('asks the phone for the fingerprint itself, not only for a yes',()=>{expect(phone).toContain('requireAuthentication:true');});
});
