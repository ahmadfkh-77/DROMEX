/**
 * DEC-737. Makes a folder with the source of "DROMEX Test", the app for trying, out of what is committed here:
 *
 *   node scripts/make-test-app.mjs <new folder> <address of the server>
 *
 * It prints how both are built there. The files of the real app are not touched, and the address of the server never gets
 * into Git.
 */
import {execFileSync} from 'node:child_process';
import {cpSync,existsSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

export const TEST_VERSION='0.31.0-test.3';
/** Android puts only a higher one over an earlier test app. It has nothing to do with the build numbers of the real app. */
const ANDROID_BUILD=3;
const NAME='DROMEX Test',PHONE='com.dromex.management.test',ORANGE='#F5640F';

export function phoneConfig(app){
  const made=structuredClone(app),{expo}=made;
  Object.assign(expo,{name:NAME,version:TEST_VERSION});
  expo.ios.bundleIdentifier=PHONE;
  Object.assign(expo.android,{package:PHONE,versionCode:ANDROID_BUILD});
  expo.android.adaptiveIcon.backgroundColor=ORANGE;
  return made;
}

/** As the app itself accepts it (src/config/server.ts), and without a way behind it. */
const isServer=address=>/^https:\/\/[a-z0-9][a-z0-9.-]*[a-z0-9](:\d{1,5})?$/i.test(address);
export function eas(settings,server){
  if(!isServer(server))throw new Error(`"${server}" is not a server address. Use https://…`);
  const made=structuredClone(settings);
  made.build.preview.env={EXPO_PUBLIC_DROMEX_TEST_APP:'yes',EXPO_PUBLIC_DROMEX_SERVER:server};
  return made;
}

export function laptopPackage(own){
  const made=structuredClone(own);
  Object.assign(made,{name:`${own.name}-test`,version:TEST_VERSION});
  Object.assign(made.build,{appId:`${own.build.appId}.test`,productName:NAME});
  made.build.win.artifactName='DROMEX-Test-Setup-${version}.${ext}';
  return made;
}

export const versionFile=source=>source.replace(/APP_VERSION='[^']+'/,`APP_VERSION='${TEST_VERSION}'`).replace(/ANDROID_VERSION_CODE=\d+/,`ANDROID_VERSION_CODE=${ANDROID_BUILD}`);

/**
 * What Expo's tool must be told. Without the root it asks Git for one, and Git may name a folder far above this one: on the
 * Owner's laptop the whole user folder, which it would then send. `eas build:inspect` shows what goes out before it does.
 */
export const phoneBuild=folder=>({EAS_NO_VCS:'1',EAS_PROJECT_ROOT:resolve(folder)});

export const PARTS=['App.tsx','app.json','babel.config.js','eas.json','package.json','package-lock.json','tsconfig.json','.easignore','assets','output/imagegen','src','desktop'];

function make(folder,server){
  const root=resolve(dirname(fileURLToPath(import.meta.url)),'..'),target=resolve(folder);
  if(existsSync(target))throw new Error(`${target} is there already. Name a new folder.`);
  const git=(...words)=>execFileSync('git',words,{cwd:root,encoding:'utf8'}).trim();
  const open=git('status','--porcelain','--',...PARTS);
  if(open)throw new Error(`Commit these first, so that it is known what the test app was made of:\n${open}`);
  const settings=eas(JSON.parse(readFileSync(join(root,'eas.json'),'utf8')),server);
  mkdirSync(target,{recursive:true});
  const packed=join(target,'source.tar');
  git('archive','--format=tar','-o',packed,'HEAD','--',...PARTS);
  execFileSync('tar',['-xf','source.tar'],{cwd:target});rmSync(packed);
  const change=(file,work)=>{const path=join(target,file);writeFileSync(path,work(readFileSync(path,'utf8')));};
  const json=work=>text=>`${JSON.stringify(work(JSON.parse(text)),null,2)}\n`;
  change('app.json',json(phoneConfig));change('eas.json',json(()=>settings));
  change('desktop/package.json',json(laptopPackage));change('src/appVersion.ts',versionFile);
  // The same names, so that both builds take them as they take the real ones.
  cpSync(join(target,'assets/test-app'),join(target,'assets'),{recursive:true,force:true});rmSync(join(target,'assets/test-app'),{recursive:true});
  console.log(`DROMEX Test ${TEST_VERSION}, made from ${git('rev-parse','--short','HEAD')} in ${target}`);
  // A second guard: Git names this folder as the root when it is asked.
  execFileSync('git',['init','--quiet'],{cwd:target});
  const say=(title,env,command)=>console.log([`\n${title}`,...Object.entries(env).map(([key,value])=>`  ${key}=${value}`),`  ${command}`].join('\n'));
  say('Phone, in that folder:',phoneBuild(target),'eas build --platform android --profile preview --non-interactive');
  say('Laptop, in its desktop/, after npm ci in both:',settings.build.preview.env,'npm run dist');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const[folder,server]=process.argv.slice(2);
  if(!folder||!server){console.error('Use: node scripts/make-test-app.mjs <new folder> <address of the server>');process.exit(2);}
  make(folder,server);
}
