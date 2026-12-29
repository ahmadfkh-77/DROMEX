import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';

/** DEC-717. The Account page follows output/app-sign-in-mockup.html, approved by the Owner on 2026-12-24. */
const read=(path:string)=>readFileSync(path,'utf8').replaceAll('\r\n','\n');
const screen=read('src/ui/screens/AccountScreen.tsx'),app=read('src/ui/DromexApp.tsx'),hub=read('src/ui/screens/WorkspaceHubScreen.tsx'),home=read('src/ui/screens/HomeScreen.tsx'),hook=read('src/ui/useAccount.ts');

describe('the Account page',()=>{
  it('carries the approved wording',()=>{
    for(const text of ['Checking with the server…','Enter your code','They change every 30 seconds. Each code works once.','The Owner sees this name in the list of devices.','FIRST SIGN-IN','Connect your authenticator','Open my authenticator app','Copy key','Keep the authenticator app. You need it each time you sign in on a device. If you lose it, tell the Owner.','You are ready. Your account is now active.','You manage people and devices on the Owner dashboard.','At least 15 characters. Common passwords are refused.','Your other devices must sign in again. This one stays signed in.','This account was deactivated','Nothing was deleted: the records on it are still here.'])expect(screen).toContain(text);
  });
  it('says plainly that signing in alone sends no records',()=>{
    expect(screen).toContain('Only the Owner can share records with the server');
    expect(screen).toContain('Share the records of this ${deviceWord}');
  });
  it('opens the Sharing page from the page of a signed-in Owner',()=>{
    expect(screen.slice(screen.indexOf('<SignedIn '),screen.indexOf('/>',screen.indexOf('<SignedIn ')))).toContain('onOpenSharing={onOpenSharing}');
    expect(app).toContain('onOpenSharing={openSharing}');
  });
  it('hides passwords, and does not let the keyboard learn them',()=>{
    const field=screen.slice(screen.indexOf('function PasswordField'),screen.indexOf('function CodeField'));
    expect(field).toContain('secureTextEntry={!shown}');
    for(const setting of ['autoCapitalize="none"','autoCorrect={false}','autoComplete="off"','importantForAutofill="no"'])expect(field).toContain(setting);
  });
  it('offers a password change to everyone but the Owner',()=>{
    expect(screen).toContain('{owner?null:<View style={styles.action}><AppButton label="Change my password"');
  });
  it('stays a readable column in a wide window',()=>{
    expect(screen).toContain("page:{width:'100%',maxWidth:820,alignSelf:'center'");
    expect(screen).toContain('limit:{width:\'100%\',maxWidth:480}');
    expect(screen.match(/<AppPage/g)).toHaveLength(1);
  });
  it('has no side stripes',()=>{
    expect(screen).not.toMatch(/border(Left|Right|Start|End)Width/);
  });
});

/** DEC-738. The design is output/sign-in-first-mockup.html, approved by the Owner on 2026-12-29. */
describe('signing in first',()=>{
  it('carries the approved wording',()=>{
    for(const text of ['Sign in to DROMEX','Sign-in name','Type the whole name, also the part after the @.','two-words-47@example.com','Sign in now'])expect(screen).toContain(text);
  });
  it('no longer says that DROMEX can be used without signing in',()=>{
    for(const text of ['without signing in','you can keep working'])expect(screen).not.toContain(text);
  });
  it('shows the line of the test app on the start page too',()=>{
    expect(screen.slice(screen.indexOf('export function SignInFirst'))).toContain('<TestAppLine/>');
  });
});

describe('where the page is reached',()=>{
  it('replaces the dormant cloud line only in a build that has a server',()=>{
    expect(app).toContain("else if(screen==='cloud')content=session?<AccountScreen session={session} account={account}");
    expect(app).toContain(':<AccountCloudScreen repository={cloudRepository}');
    for(const menu of [hub,home]){expect(menu).toContain('title="Account"');expect(menu).toContain('title="Account & Cloud"');}
    expect(hook).toContain('serverAddress?');
  });
  it('shows nothing of the app before somebody is signed in (DEC-738)',()=>{
    const unknown=app.indexOf('if(session&&!known)return'),locked=app.indexOf("if(session&&account?.state==='locked')return <LockedAccount session={session}/>;"),closed=app.indexOf('if(session&&!door.open)return <SignInFirst session={session} account={account} because={door.because}/>;'),page=app.indexOf('{content}</DirectoryGroupsProvider>');
    expect(unknown).toBeGreaterThan(0);expect(locked).toBeGreaterThan(unknown);expect(closed).toBeGreaterThan(locked);expect(page).toBeGreaterThan(closed);
  });
  it('looks at the clock when a page is opened, never while somebody types',()=>{
    expect(app).toContain('useEffect(()=>{session?.lookAtClock();},[session,screen,history.length]);');
    expect(hook.match(/lookAtClock/g)).toHaveLength(1);expect(hook).toContain("if(state==='active'){session.lookAtClock();look();}");expect(hook).toContain('session.look()');
  });
  it('opens at Home after signing in, not at the page that was open before',()=>{
    expect(app).toContain("useEffect(()=>{if(session&&known&&!door.open)goRoot('home');},[session,known,door.open]);");
  });
  it('reminds on Home, and leads straight to the form',()=>{
    expect(app).toContain("{session&&screen==='home'?<SignInReminder door={door}");
    expect(app).toContain('renew={renewSignIn}');
  });
  it('checks in when the app opens and when it comes back to the screen',()=>{
    expect(hook).toContain("AppState.addEventListener('change'");
    expect(hook).toContain('session.load().then(');
  });
});
