/**
 * Builds the website for the daily work (DEC-730) from the phone app's own
 * source, the way the Windows program is built (desktop/build.mjs). Nothing in
 * ../../src is changed or copied. The parts of a phone are exchanged for the
 * ones in src/shims, and the record classes for calls to the server.
 *
 * It uses the packages of the app and of the Windows program, so both must be
 * installed: npm ci in the root of the repository and in desktop/. Another
 * place for them can be named with DROMEX_PACKAGES=<a checkout of DROMEX>.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

import { reword, screens } from './src/website-screens.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const packages = process.env.DROMEX_PACKAGES ? resolve(process.env.DROMEX_PACKAGES) : root;
const out = join(here, 'built');
const phonePackages = join(packages, 'node_modules');
const windowsPackages = join(packages, 'desktop', 'node_modules');
for (const needed of [join(phonePackages, 'react'), join(windowsPackages, 'react-dom'), join(windowsPackages, 'react-native-web')]) {
  if (!existsSync(needed)) throw new Error(`${needed} is not installed. Run npm ci in the root of the repository and in desktop/.`);
}

const shim = (name) => join(here, 'src', 'shims', `${name}.ts`);
/** Phone packages, and what the website uses for them. */
const phoneParts = {
  'expo-sqlite': 'expo-sqlite',
  'expo-sqlite/kv-store': 'kv-store',
  'expo-file-system/legacy': 'file-system-legacy',
  'expo-crypto': 'crypto',
  'expo-print': 'print',
  'expo-sharing': 'sharing',
  'expo-image-picker': 'image-picker',
  'expo-image-manipulator': 'image-manipulator',
};
/** Files of the app itself that are different here: pictures, printers, and signing in. */
const ownParts = [
  [/\/services\/media$/, shim('media')],
  [/\/services\/bluetoothPrinter$/, shim('receipt-printer')],
  [/\/useAccount$/, shim('use-account')],
  [/\/useScreenLock$/, shim('use-account')],
  [/\/services\/account\/serverDoor$/, shim('use-account')],
  [/\/screens\/AccountCloudScreen$/, join(here, 'src/pages/AccountPage.tsx')],
  [/\/screens\/AccountScreen$/, shim('nothing')],
  [/\/screens\/LockScreen$/, shim('nothing')],
  [/\/screens\/SharingScreen$/, shim('nothing')],
  [/\/data\/sharing\/spoken$/, shim('no-sharing')],
  [/\/screens\/BackupRestoreScreen$/, join(here, 'src/pages/BackupPage.tsx')],
  [/\/screens\/BluetoothPrinterScreen$/, join(here, 'src/pages/PrinterPage.tsx')],
  [/^\.\/(media)$/, shim('media')],
];
/** More than one file of the app has this name, so the place counts. */
const SHARING = join(root, 'src/ui/sharing');
/** What must never be part of the website: SQL, the phone's own database, backups, the switched-off cloud. */
const NEVER = [/^src\/data\/database\//, /^src\/data\/sharing\//, /^src\/data\/repositories\/Sqlite/, /^src\/services\/(backup|cloud|account|sharing)\//, /^src\/services\/(escpos|receiptPrint)/, /node_modules\/(expo|firebase)/];

const RECORDS = /\/data\/repositories\/Sqlite(\w+Repository)$/;
const nameOf = (path) => relative(root, path).split(sep).join('/');
const appFiles = join(root, 'src') + sep;

const website = {
  name: 'website',
  setup(bundle) {
    bundle.onLoad({ filter: /\.tsx?$/ }, (args) =>
      screens[nameOf(args.path)] === undefined ? undefined : { contents: reword(readFileSync(args.path, 'utf8'), nameOf(args.path)), loader: args.path.endsWith('x') ? 'tsx' : 'ts', resolveDir: dirname(args.path) },
    );
    bundle.onResolve({ filter: /^@website\// }, (args) => ({ path: join(here, 'src', args.path.slice('@website/'.length)) }));
    // The layout for a wide window is the one of the Windows program.
    bundle.onResolve({ filter: /^@laptop\/layout\// }, (args) => ({ path: join(root, 'desktop/src/app', `${args.path.slice('@laptop/'.length)}.tsx`) }));
    bundle.onResolve({ filter: RECORDS }, (args) => ({ path: RECORDS.exec(args.path)[1], namespace: 'records' }));
    bundle.onLoad({ filter: /.*/, namespace: 'records' }, (args) => ({
      contents: `import { recordsOf } from ${JSON.stringify(join(here, 'src/records.ts'))};\nexport const Sqlite${args.path} = recordsOf(${JSON.stringify(args.path)});`,
      loader: 'js',
      resolveDir: here,
    }));
    bundle.onResolve({ filter: /^\.{1,2}\// }, (args) => {
      // Also the layout for a wide window asks for it.
      if (resolve(args.resolveDir, args.path) === SHARING) return { path: shim('no-sharing') };
      if (!args.importer.startsWith(appFiles)) return undefined;
      const found = ownParts.find(([name]) => name.test(args.path));
      return found ? { path: found[1] } : undefined;
    });
    bundle.onResolve({ filter: /^[^./]/ }, (args) => {
      if (phoneParts[args.path]) return { path: shim(phoneParts[args.path]) };
      if (args.path !== 'react-native') return undefined;
      // The app's own screens get the website's version. The drawing library gets the plain one.
      if (args.importer.startsWith(appFiles) || args.importer.startsWith(here) || args.importer.startsWith(join(root, 'desktop') + sep)) return { path: shim('react-native') };
      return bundle.resolve('react-native-web', { kind: args.kind, resolveDir: here });
    });
  },
};

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'assets'), { recursive: true });

const result = await build({
  entryPoints: [join(here, 'src/index.tsx')],
  bundle: true,
  write: false,
  outfile: join(out, 'assets/app.js'),
  platform: 'browser',
  format: 'iife',
  target: ['chrome120', 'edge120', 'firefox121', 'safari17'],
  jsx: 'automatic',
  minify: true,
  metafile: true,
  legalComments: 'none',
  logLevel: 'warning',
  resolveExtensions: ['.web.tsx', '.web.ts', '.web.jsx', '.web.js', '.tsx', '.ts', '.jsx', '.js', '.json'],
  nodePaths: [windowsPackages, phonePackages],
  // One React for everything, and not the one of the dashboard next door.
  alias: { react: join(phonePackages, 'react'), 'react-dom': join(windowsPackages, 'react-dom'), 'react-native-web': join(windowsPackages, 'react-native-web') },
  loader: { '.js': 'jsx', '.png': 'dataurl', '.jpg': 'dataurl', '.ttf': 'dataurl' },
  define: { __DEV__: 'false', 'process.env.NODE_ENV': '"production"', 'process.env.EXPO_OS': '"web"', 'process.env.EXPO_PUBLIC_DROMEX_SERVER': '""', 'process.env.EXPO_PUBLIC_DROMEX_TEST_APP': '""', global: 'window' },
  banner: { js: 'var process=globalThis.process||{env:{}};' },
  plugins: [website],
});

const dashboardPackages = join(here, '../node_modules') + sep;
const parts = Object.keys(result.metafile.inputs).map((file) => resolve(file));
const files = parts.map((file) => (file.startsWith(packages + sep) && !file.startsWith(root + sep) ? relative(packages, file).split(sep).join('/') : nameOf(file)));
const strange = parts.filter((file) => file.startsWith(dashboardPackages));
if (strange.length > 0) throw new Error(`These belong to the dashboard:\n${strange.join('\n')}`);
const wrong = files.filter((file) => NEVER.some((rule) => rule.test(file)));
if (wrong.length > 0) throw new Error(`These must not be part of the website:\n${wrong.join('\n')}`);
for (const file of Object.keys(screens)) if (!files.includes(file)) throw new Error(`${file} is reworded, but it is not part of the website.`);

// The name says what is in the file, so that a browser can keep it, and never uses an old one with a new page.
const names = {};
for (const file of result.outputFiles) {
  const [, name, extension] = /([\w-]+)\.(\w+)$/.exec(file.path);
  names[extension] = `/assets/${name}-${createHash('sha256').update(file.contents).digest('hex').slice(0, 16)}.${extension}`;
  writeFileSync(join(out, names[extension]), file.contents);
}
writeFileSync(join(out, 'icon.png'), readFileSync(join(root, 'assets/dromex-icon.png')));
writeFileSync(join(out, 'index.html'), readFileSync(join(here, 'src/index.html'), 'utf8').replace('/app.js', names.js));
const size = result.outputFiles.reduce((sum, file) => sum + file.contents.length, 0);
console.log(`Built web/app-site/built: ${files.length} files of source, ${(size / 1_000_000).toFixed(1)} MB.`);
