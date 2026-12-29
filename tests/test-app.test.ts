import {globSync,readFileSync} from 'node:fs';
import {dirname,join,relative,resolve,win32} from 'node:path';
import {afterEach,describe,expect,it,vi} from 'vitest';

import {programOf} from '../desktop/src/host/program';
import {laptopScreens,reword} from '../desktop/src/app/laptop-screens.mjs';
import {eas,laptopPackage,PARTS,phoneBuild,phoneConfig,TEST_VERSION,versionFile} from '../scripts/make-test-app.mjs';

/**
 * DEC-737. The app for trying stands beside the real one, on the phone and on the laptop. It must never open, replace or
 * send the real records, and the real app must stay exactly as it is.
 */
const read=(path:string)=>readFileSync(join(__dirname,'..',path),'utf8');
const app=JSON.parse(read('app.json')),laptop=JSON.parse(read('desktop/package.json'));
const flag=async(value:string|undefined)=>{vi.resetModules();vi.stubEnv('EXPO_PUBLIC_DROMEX_TEST_APP',value);return import('../src/config/testApp');};
afterEach(()=>{vi.unstubAllEnvs();});

describe('the real app',()=>{
  it('is no test app unless it was built as one',async()=>{
    expect((await flag(undefined)).isTestApp).toBe(false);
    expect((await flag('')).isTestApp).toBe(false);
    expect((await flag('yes')).isTestApp).toBe(true);
  });
  it('keeps its name, its place on the phone and its place on the laptop',()=>{
    expect(app.expo.name).toBe('DROMEX');
    expect(app.expo.android.package).toBe('com.dromex.management');
    expect(JSON.stringify(JSON.parse(read('eas.json')))).not.toContain('DROMEX_TEST');
    expect(laptop.name).toBe('dromex-desktop');
    expect(laptop.build).toMatchObject({appId:'com.dromex.desktop',productName:'DROMEX'});
    expect(programOf(false)).toEqual({name:'DROMEX',ownFolder:null});
  });
});

describe('the test app on the phone',()=>{
  it('is another app to Android, so it has records of its own and never goes over the real one',()=>{
    const made=phoneConfig(app).expo;
    expect(made.android.package).toBe('com.dromex.management.test');
    expect(made.ios.bundleIdentifier).toBe('com.dromex.management.test');
    expect(made.name).toBe('DROMEX Test');
    expect(made.android.adaptiveIcon.backgroundColor).toBe('#F5640F');
    expect(made.version).toBe(TEST_VERSION);
  });
  it('is the real app in everything else',()=>{
    const made=phoneConfig(app).expo,back=structuredClone(made);
    Object.assign(back,{name:app.expo.name,version:app.expo.version});
    Object.assign(back.android,{package:app.expo.android.package,versionCode:app.expo.android.versionCode});
    back.android.adaptiveIcon.backgroundColor=app.expo.android.adaptiveIcon.backgroundColor;
    back.ios.bundleIdentifier=app.expo.ios.bundleIdentifier;
    expect(back).toEqual(app.expo);
  });
  it('knows its server and that it is the test app only from the folder it is built in',()=>{
    const made=eas(JSON.parse(read('eas.json')),'https://app.example.com');
    expect(made.build.preview.env).toEqual({EXPO_PUBLIC_DROMEX_TEST_APP:'yes',EXPO_PUBLIC_DROMEX_SERVER:'https://app.example.com'});
    expect(made.build.preview.android).toEqual({buildType:'apk'});
    for(const wrong of ['http://app.example.com','app.example.com','https://app.example.com/way',''])expect(()=>eas(JSON.parse(read('eas.json')),wrong),wrong).toThrow('server address');
  });
  it('gets every file the app asks for',()=>{
    const root=join(__dirname,'..'),taken=(file:string)=>PARTS.some(part=>file===part||file.startsWith(`${part}/`)),missing:string[]=[];
    for(const file of ['App.tsx',...globSync('{src,desktop/src}/**/*.{ts,tsx}',{cwd:root})]){
      for(const[,wanted]of readFileSync(join(root,file),'utf8').matchAll(/(?:require\(|from |import )'(\.{1,2}\/[^']+)'/g)){
        const place=relative(root,resolve(root,dirname(file),wanted!)).split('\\').join('/');
        if(!taken(place)&&!taken(`${place}.tsx`))missing.push(place);
      }
    }
    expect([...new Set(missing)]).toEqual([]);
  });
  it('sends Expo its own folder and nothing above it',()=>{
    expect(phoneBuild('made/here')).toEqual({EAS_NO_VCS:'1',EAS_PROJECT_ROOT:resolve('made/here')});
    expect(read('scripts/make-test-app.mjs')).toContain("execFileSync('git',['init','--quiet'],{cwd:target})");
  });
  it('shows its own version',()=>{
    const made=versionFile(read('src/appVersion.ts'));
    expect(made).toContain(`export const APP_VERSION='${TEST_VERSION}';`);
    expect(made).toMatch(/export const ANDROID_VERSION_CODE=\d+;/);
    expect(TEST_VERSION).toMatch(/^\d+\.\d+\.\d+-test\.\d+$/);
  });
});

describe('the test app on the laptop',()=>{
  it('is another program to Windows: own name, own place, own way out',()=>{
    const made=laptopPackage(laptop);
    expect(made.name).toBe('dromex-desktop-test');
    expect(made.build.appId).toBe('com.dromex.desktop.test');
    expect(made.build.productName).toBe('DROMEX Test');
    expect(made.build.win.artifactName).toBe('DROMEX-Test-Setup-${version}.${ext}');
    expect(made.dependencies).toEqual(laptop.dependencies);
    expect({...made.build,appId:0,productName:0,win:0}).toEqual({...laptop.build,appId:0,productName:0,win:0});
  });
  it('opens its own folder before anything else, never the one of the real program',()=>{
    const program=programOf(true),main=read('desktop/src/electron/main.ts');
    expect(program).toEqual({name:'DROMEX Test',ownFolder:'DROMEX Test'});
    // The real program has no line of its own for this: Electron gives it the folder with the name of its package.
    expect(win32.join('C:\\Data',program.ownFolder!)).not.toBe(win32.join('C:\\Data',laptop.name));
    const own=main.indexOf("if(program.ownFolder)app.setPath('userData',join(app.getPath('appData'),program.ownFolder));");
    expect(own).toBeGreaterThan(0);
    expect(own).toBeLessThan(main.indexOf('requestSingleInstanceLock'));
    expect(own).toBeLessThan(main.indexOf('if(process.env.DROMEX_DATA_DIR)'));
    expect(main.match(/title:'DROMEX'|'DROMEX could not start'/g)).toBeNull();
  });
  it('is told while it is built, like the server',()=>{
    const build=read('desktop/build.mjs');
    expect(build).toContain("'process.env.EXPO_PUBLIC_DROMEX_TEST_APP':JSON.stringify(testApp)");
    expect(build).toContain('<title>DROMEX Test</title>');
    expect(read('desktop/src/app/index.html')).toContain('<title>DROMEX</title>');
    // In a browser there is no process.env: the website has to say it is no test app.
    expect(read('web/app-site/build.mjs')).toContain("'process.env.EXPO_PUBLIC_DROMEX_TEST_APP': '\"\"'");
  });
});

describe('what a person sees in the test app',()=>{
  it('has the orange line above every page, also when the account is locked',()=>{
    const shell=read('src/ui/DromexApp.tsx'),line=read('src/ui/components/TestAppLine.tsx');
    expect(shell).toContain('<TestAppLine/><SharingBar');
    expect(reword(shell,'src/ui/DromexApp.tsx')).toContain('<TestAppLine/><SharingBar');
    expect(read('src/ui/screens/AccountScreen.tsx')).toMatch(/style=\{styles\.locked\}><StatusBar[^>]*\/><TestAppLine\/>/);
    expect(line).toContain('isTestApp?');
    expect(line).toContain('TEST APP: made-up records only');
  });
  it('says on the backup page why a backup is not opened',()=>{
    const page='src/ui/screens/BackupRestoreScreen.tsx';
    expect(Object.keys(laptopScreens)).toContain(page);
    for(const text of [read(page),reword(read(page),page)]){
      expect(text).toContain('{isTestApp?<AppCard title="02 · Select a backup to restore"><Feedback kind="warning">{NO_BACKUPS_HERE}</Feedback>');
    }
  });
});
