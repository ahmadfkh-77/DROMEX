import { replayWith } from './watched-tests.ts';

/**
 * The app's own tests of its record classes, run once more with the central
 * database next to them (DEC-730): whatever the app's code changes in its
 * database is saved in PostgreSQL the way the website saves it, and compared.
 *
 * Run by GitHub from the root of the repository, with the app's own vitest:
 *   npx vitest run --config web/apps/api/tests/replay/vitest.config.ts
 */
export default replayWith({ watcher: './replay.ts', setup: './setup.ts', afterEach: './after-each.ts' });
