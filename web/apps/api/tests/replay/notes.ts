import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { TestProject } from 'vitest/node';

import { APP_CALLS } from '../../src/app-site/calls.ts';

declare module 'vitest' {
  interface ProvidedContext {
    /** Where every process writes down what it did. */
    replayNotes: string;
  }
}

export function startNotes(project: TestProject, name: string): string {
  const notes = join(tmpdir(), name);
  rmSync(notes, { recursive: true, force: true });
  mkdirSync(notes, { recursive: true });
  project.provide('replayNotes', notes);
  return notes;
}

/** A replay that quietly stopped watching would prove nothing. */
export function sayWhatWasDone(notes: string, atLeast: number): void {
  const lines = readdirSync(notes).flatMap((file) => readFileSync(join(notes, file), 'utf8').split('\n').filter((line) => line !== ''));
  const saved = new Map<string, number>();
  const left = new Map<string, number>();
  for (const line of lines) {
    const [kind, what] = line.split('\t') as [string, string];
    const list = kind === 'saved' ? saved : left;
    list.set(what, (list.get(what) ?? 0) + 1);
  }
  const asked = Object.entries(APP_CALLS).flatMap(([name, methods]) => methods.map((method) => `${name}.${method}`));
  process.stdout.write(`\nReplay: ${[...saved.values()].reduce((sum, n) => sum + n, 0)} saves of ${saved.size} different calls.\n`);
  process.stdout.write(`Left out: ${[...left].map(([what, n]) => `${what} (${n})`).join('; ') || 'nothing'}.\n`);
  process.stdout.write(`Calls that never saved here: ${asked.filter((call) => !saved.has(call) && !/\.(get|list|preview|search|resolve)/.test(call)).join(', ')}\n`);
  if (saved.size < atLeast) {
    process.stdout.write(`::error title=Replay::Fewer than ${atLeast} different calls were replayed.\n`);
    process.exitCode = 1;
  }
}
