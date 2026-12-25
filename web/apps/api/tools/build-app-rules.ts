/**
 * Builds the app's rules for the server from the one source, the phone app's
 * `src/` folder (DEC-718 (2)). Nothing in `src/` is changed or copied by hand.
 *
 *   npm run build:rules --workspace @dromex/api
 *
 * The result, `src/central/app-rules.generated.mjs`, is never edited and never
 * committed. It must be built before the server that uses it is started or
 * packed into its image.
 */

import { isBuiltin } from 'node:module';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build, type OnResolveResult, type Plugin } from 'esbuild';

import { APP_RULES_FILE } from '../src/central/app-rules.ts';

const API = fileURLToPath(new URL('../', import.meta.url));
const APP = fileURLToPath(new URL('../../../../', import.meta.url));
const APP_RULES_ENTRY = fileURLToPath(new URL('./app-rules.entry.mjs', import.meta.url));

/** The phone's storage, which the backup code reads its files from. On the server it is memory. */
const FILES_IN_MEMORY = fileURLToPath(new URL('./files-in-memory.mjs', import.meta.url));
const PHONE_STORAGE = ['expo-file-system', 'expo-file-system/legacy'];

/** The only parts of the app the server may use. GitHub tests the server when one of them changes. */
const APP_FOLDERS = ['src/domain', 'src/data', 'src/services/backup'];

/** The only packages those parts may bring along, installed here in the phone app's versions. */
const PACKAGES = ['@noble/ciphers', '@noble/hashes', 'fflate'];

export interface AppCodeBundle {
  /** The app's files that went in, from the root of the repository. */
  files: string[];
  /** The packages that went in. */
  packages: string[];
}

const packageOf = (path: string) => path.split('/').slice(0, path.startsWith('@') ? 2 : 1).join('/');

function onlyAllowed(folders: readonly string[]): Plugin {
  const checked = Symbol('checked');
  const refuse = (what: string): OnResolveResult => ({ errors: [{ text: `The app's rules on the server may not use "${what}".` }] });

  return {
    name: 'only-the-apps-rules',
    setup(bundle) {
      bundle.onResolve({ filter: /.*/ }, async ({ path, kind, importer, resolveDir, pluginData }) => {
        if (pluginData === checked || kind === 'entry-point') return undefined;
        if (isBuiltin(path)) return { path, external: true };
        // A package's own files.
        if (importer.split(sep).includes('node_modules')) return undefined;

        if (PHONE_STORAGE.includes(path) || path === './files-in-memory.mjs') return { path: FILES_IN_MEMORY };

        const ofApp = path.startsWith('@app/');
        if (!ofApp && !path.startsWith('.')) {
          if (!PACKAGES.includes(packageOf(path))) return refuse(path);
          return bundle.resolve(path, { kind, resolveDir: API, pluginData: checked });
        }
        const found = await bundle.resolve(ofApp ? `./${path.slice('@app/'.length)}` : path, { kind, resolveDir: ofApp ? APP : resolveDir, pluginData: checked });
        if (found.errors.length > 0) return found;
        const file = relative(APP, found.path).split(sep).join('/');
        return folders.some((folder) => file.startsWith(`${folder}/`)) ? found : refuse(file);
      });
    },
  };
}

/** Builds one file from `entry`, which may use the app's rules and nothing else of the app. */
export async function bundleAppCode(entry: string, outfile: string, alsoFrom: readonly string[] = []): Promise<AppCodeBundle> {
  const { metafile } = await build({
    absWorkingDir: APP,
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    metafile: true,
    logLevel: 'silent',
    // The app's own tsconfig needs the phone app's packages, which the server does not install.
    tsconfigRaw: {},
    banner: { js: '// Built from the app\'s source by tools/build-app-rules.ts. Do not edit, do not commit.' },
    plugins: [onlyAllowed([...APP_FOLDERS, ...alsoFrom])],
  });

  const inputs = Object.keys(metafile.inputs);
  const packages = inputs.flatMap((input) => (input.includes('node_modules/') ? [packageOf(input.slice(input.lastIndexOf('node_modules/') + 'node_modules/'.length))] : []));
  const own = [entry, FILES_IN_MEMORY].map((path) => relative(APP, path).split(sep).join('/'));
  return {
    files: inputs.filter((input) => !input.includes('node_modules/') && !own.includes(input)).sort(),
    packages: [...new Set(packages)].sort(),
  };
}

export function buildAppRules(outfile: string = fileURLToPath(APP_RULES_FILE)): Promise<AppCodeBundle> {
  return bundleAppCode(APP_RULES_ENTRY, outfile);
}

if (import.meta.main) {
  const { files, packages } = await buildAppRules();
  process.stdout.write(`Built the app's rules from ${files.length} files of the app and ${packages.join(', ')}.\n`);
}
