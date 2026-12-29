import { replayWith } from './watched-tests.ts';

/**
 * The app's own tests of its record classes, run once more with a made-up
 * phone, server and laptop next to them (DEC-734, step 5): whatever the app's
 * code changes in its database goes through sharing, and is compared.
 *
 * Needs no database, from the root of the repository:
 *   npx vitest run --config web/apps/api/tests/replay/sharing.config.ts
 */
export default replayWith({ watcher: './sharing-replay.ts', setup: './sharing-setup.ts', afterEach: './sharing-after-each.ts' });
