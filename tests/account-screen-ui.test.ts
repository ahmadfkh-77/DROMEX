import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';

/** DEC-717. The Account page follows output/app-sign-in-mockup.html, approved by the Owner on 2026-12-24. */
const read=(path:string)=>readFileSync(path,'utf8').replaceAll('\r\n','\n');
const screen=read('src/ui/screens/AccountScreen.tsx'),app=read('src/ui/DromexApp.tsx'),hub=read('src/ui/screens/WorkspaceHubScreen.tsx'),home=read('src/ui/screens/HomeScreen.tsx'),hook=read('src/ui/useAccount.ts');

describe('the Account page',()=>{
  it('carries the approved wording',()=>{
    for(const text of ['You can use DROMEX without signing in. Loads, fuel, reports and backups work as always.','Email or sign-in name','The Owner types the email. Everyone else types the short name the Owner gave them.','Forgot your password? The Owner can make a new one for you.','Checking with the server…','Enter your code','They change every 30 seconds. Each code works once.','The Owner sees this name in the list of devices.','FIRST SIGN-IN','Connect your authenticator','Open my authenticator app','Copy key','Keep the authenticator app. You need it each time you sign in on a device. If you lose it, tell the Owner.','You are ready. Your account is now active.','You manage people and devices on the Owner dashboard.','At least 15 characters. Common passwords are refused.','Your other devices must sign in again. This one stays signed in.','This account was deactivated','Nothing was deleted: the records on it are still here.'])expect(screen).toContain(text);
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

describe('where the page is reached',()=>{
  it('replaces the dormant cloud line only in a build that has a server',()=>{
    expect(app).toContain("else if(screen==='cloud')content=session?<AccountScreen session={session} account={account}");
    expect(app).toContain(':<AccountCloudScreen repository={cloudRepository}');
    for(const menu of [hub,home]){expect(menu).toContain('title="Account"');expect(menu).toContain('title="Account & Cloud"');}
    expect(hook).toContain('serverAddress?');
  });
  it('closes the app for a deactivated person, and for no other reason',()=>{
    expect(app).toContain("if(session&&account?.state==='locked')return <LockedAccount session={session}/>;");
    expect(app.match(/account\?\.state/g)).toHaveLength(1);
  });
  it('checks in when the app opens and when it comes back to the screen',()=>{
    expect(hook).toContain("AppState.addEventListener('change'");
    expect(hook).toContain('session.load().then(');
  });
});
