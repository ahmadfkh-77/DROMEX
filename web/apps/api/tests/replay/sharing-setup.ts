import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { TestProject } from 'vitest/node';

import { bundleAppCode } from '../../tools/build-app-rules.ts';
import { sayWhatWasDone, startNotes } from './notes.ts';

declare module 'vitest' {
  interface ProvidedContext {
    /** What runs on a phone or laptop, made once for all tests. */
    deviceCode: string;
  }
}

export default async function setup(project: TestProject): Promise<() => void> {
  const notes = startNotes(project, 'dromex-sharing-replay-notes');
  const folder = mkdtempSync(join(tmpdir(), 'dromex-device-'));
  const file = join(folder, 'device-code.mjs');
  await bundleAppCode(fileURLToPath(new URL('../helpers/device-code.entry.mjs', import.meta.url)), file, ['src/services/account', 'src/services/sharing', 'web/apps/api/tools']);
  project.provide('deviceCode', file);
  return () => {
    rmSync(folder, { recursive: true, force: true });
    sayWhatWasDone(notes, 170);
  };
}
