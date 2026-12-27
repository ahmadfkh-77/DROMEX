import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

/**
 * The app's own tests of its record classes, run once more with the central
 * database next to them (DEC-730): whatever the app's code changes in its
 * database is saved in PostgreSQL the way the website saves it, and compared.
 *
 * Run by GitHub from the root of the repository, with the app's own vitest:
 *   npx vitest run --config web/apps/api/tests/replay/vitest.config.ts
 */

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));
const REPLAY = fileURLToPath(new URL('./replay.ts', import.meta.url));
const RECORDS = /(?:^|\/)src\/data\/repositories\/Sqlite(\w+Repository)$/;
const WATCHED = '\0watched:';

export default defineConfig({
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
        return `import { watched } from ${JSON.stringify(REPLAY.replaceAll('\\', '/'))};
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
    globalSetup: [fileURLToPath(new URL('./setup.ts', import.meta.url))],
    setupFiles: [fileURLToPath(new URL('./after-each.ts', import.meta.url))],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
