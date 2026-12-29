/**
 * Builds the laptop program from the phone app's source. Phone-only modules are swapped for the laptop ones in
 * src/app/shims; nothing in ../src is changed or copied.
 */
import {cpSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join,relative,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {laptopScreens,reword} from './src/app/laptop-screens.mjs';

const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,'..'),out=join(here,'dist');
const shim=name=>join(here,'src','app','shims',`${name}.ts`);
const swaps={
  'expo-sqlite':'expo-sqlite','expo-sqlite/kv-store':'kv-store','expo-file-system/legacy':'file-system-legacy',
  'expo-crypto':'crypto','expo-document-picker':'document-picker','expo-sharing':'sharing','expo-print':'print','expo-image-picker':'image-picker',
  'expo-image-manipulator':'image-manipulator','expo-secure-store':'secure-store','react-native-view-shot':'view-shot','react-native-bluetooth-classic':'bluetooth',
};
/**
 * DEC-717. The one server this program signs in to, for example EXPO_PUBLIC_DROMEX_SERVER=https://… node build.mjs.
 * Without it there is no Account page and the program makes no internet connection.
 */
const server=(process.env.EXPO_PUBLIC_DROMEX_SERVER??'').trim();
const rules=await build({entryPoints:[join(root,'src/config/server.ts')],bundle:true,write:false,format:'esm',define:{'process.env.EXPO_PUBLIC_DROMEX_SERVER':'""'}});
const{readServerAddress}=await import(`data:text/javascript;base64,${Buffer.from(rules.outputFiles[0].contents).toString('base64')}`);
if(server&&!readServerAddress(server))throw new Error(`"${server}" is not a server address this program accepts. Use https://…`);
/** DEC-737. Set only while "DROMEX Test" is built, in the folder of scripts/make-test-app.mjs. */
const testApp=process.env.EXPO_PUBLIC_DROMEX_TEST_APP??'';
const address={'process.env.EXPO_PUBLIC_DROMEX_SERVER':JSON.stringify(server),'process.env.EXPO_PUBLIC_DROMEX_TEST_APP':JSON.stringify(testApp)};
const appFiles=[join(root,'src')+sep,join(root,'App.tsx')];

const phoneModules={
  name:'laptop-modules',
  setup(bundle){
    // The places where a screen differs on the laptop (see laptop-screens.mjs), and the laptop's own parts they use.
    const nameOf=path=>relative(root,path).split(sep).join('/');
    bundle.onLoad({filter:/\.tsx?$/},args=>laptopScreens[nameOf(args.path)]?{contents:reword(readFileSync(args.path,'utf8'),nameOf(args.path)),loader:args.path.endsWith('x')?'tsx':'ts',resolveDir:dirname(args.path)}:undefined);
    bundle.onResolve({filter:/^@laptop\//},args=>({path:join(here,'src','app',args.path.slice('@laptop/'.length)+(/(Printer|\/[A-Z]\w*)$/.test(args.path)?'.tsx':'.ts'))}));
    // The files of the app's own that are replaced: how a finished backup is written to disk, who asks the server, and the lock.
    bundle.onResolve({filter:/\/BackupFiles$/},()=>({path:shim('backup-files')}));
    bundle.onResolve({filter:/\/serverDoor$/},()=>({path:shim('server-door')}));
    bundle.onResolve({filter:/\/deviceLock$/},()=>({path:shim('device-lock')}));
    bundle.onResolve({filter:/^[^./]/},async args=>{
      if(swaps[args.path])return{path:shim(swaps[args.path])};
      if(args.path!=='react-native')return undefined;
      // The app's own screens get the laptop's version; drawing libraries get the plain web one.
      if(appFiles.some(file=>args.importer.startsWith(file)))return{path:shim('react-native')};
      return bundle.resolve('react-native-web',{kind:args.kind,resolveDir:here});
    });
  },
};

rmSync(out,{recursive:true,force:true});
mkdirSync(out,{recursive:true});
const common={bundle:true,logLevel:'warning',legalComments:'none'};

await build({...common,entryPoints:[join(here,'src/electron/main.ts')],outfile:join(out,'main.cjs'),platform:'node',format:'cjs',target:'node24',external:['electron'],define:{...address}});
await build({...common,entryPoints:[join(here,'src/electron/preload.ts')],outfile:join(out,'preload.cjs'),platform:'node',format:'cjs',target:'node24',external:['electron']});
await build({
  ...common,entryPoints:[join(here,'src/app/index.tsx')],outfile:join(out,'app.js'),platform:'browser',format:'iife',target:'chrome146',jsx:'automatic',minify:true,
  resolveExtensions:['.web.tsx','.web.ts','.web.jsx','.web.js','.tsx','.ts','.jsx','.js','.json'],
  nodePaths:[join(here,'node_modules'),join(root,'node_modules')],
  // One React for everything: react-dom (installed here) and the phone's screens (installed at the root) must share it.
  alias:{react:join(root,'node_modules','react')},
  loader:{'.js':'jsx','.png':'dataurl','.jpg':'dataurl','.ttf':'dataurl'},
  define:{...address,__DEV__:'false','process.env.NODE_ENV':'"production"','process.env.EXPO_OS':'"web"',global:'window'},
  // The cloud settings are read from the environment; the laptop has none, so the cloud stays off.
  banner:{js:'var process=globalThis.process||{env:{}};'},
  plugins:[phoneModules],
});
const page=readFileSync(join(here,'src/app/index.html'),'utf8');
writeFileSync(join(out,'index.html'),testApp==='yes'?page.replace('<title>DROMEX</title>','<title>DROMEX Test</title>'):page);
cpSync(join(root,'assets','dromex-icon.png'),join(out,'icon.png'),{force:true});
console.log('Built desktop/dist');
