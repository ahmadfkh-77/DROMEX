import { fileURLToPath } from 'node:url';

import { defineConfig, type ViteUserConfig } from 'vitest/config';

/** The app's own tests, with somebody who watches its record classes. */

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));
const RECORDS = /(?:^|\/)src\/data\/repositories\/Sqlite(\w+Repository)$/;
const WATCHED = '\0watched:';

const here = (file: string) => fileURLToPath(new URL(file, import.meta.url));

export const replayWith = (files: { watcher: string; setup: string; afterEach: string }): ViteUserConfig => defineConfig({
  root: ROOT,
  plugins: [
    {
      name: 'watched-records',
      enforce: 'pre',
      async resolveId(source, importer) {
        // The app's own vitest runs this, so its part here must be that one too.
        if (source === 'vitest' && importer !== undefined && !importer.replaceAll('\\', '/').includes('/node_modules/')) return this.resolve(source, `${ROOT}tests/one.test.ts`, { skipSelf: true });
        const name = RECORDS.exec(source)?.[1];
        // Only what a test itself uses. Record classes that use each other stay as they are.
        if (name === undefined || importer === undefined || !/\/tests\//.test(importer.replaceAll('\\', '/')) || importer.startsWith(WATCHED)) return null;
        return `${WATCHED}${name}`;
      },
      load(id) {
        if (!id.startsWith(WATCHED)) return null;
        const name = id.slice(WATCHED.length);
        const file = JSON.stringify(`${ROOT.replaceAll('\\', '/')}src/data/repositories/Sqlite${name}.ts`);
        return `import { watched } from ${JSON.stringify(here(files.watcher).replaceAll('\\', '/'))};
          import { Sqlite${name} as Original } from ${file};
          export * from ${file};
          const Sqlite${name} = watched('${name}', Original);
          export { Sqlite${name} };`;
      },
    },
  ],
  test: {
    include: ['tests/**/*.test.ts'],
    // Speed is not what is looked at here, and these measure it.
    exclude: ['tests/**/*speed*.test.ts', 'tests/desktop-*.test.ts'],
    globalSetup: [here(files.setup)],
    setupFiles: [here(files.afterEach)],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
