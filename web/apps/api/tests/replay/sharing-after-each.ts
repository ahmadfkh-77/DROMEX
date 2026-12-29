import { afterEach } from 'vitest';

import { finishReplay } from './sharing-replay.ts';

afterEach(finishReplay, 240_000);
