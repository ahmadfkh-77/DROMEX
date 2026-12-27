import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { readSecretFile } from '../../src/config/secret-file.ts';

// The protection of a file is a matter of Linux, where the server runs. On
// Windows the reader refuses, which the first test proves on every machine.
const LINUX = process.platform !== 'win32';

const SECRET = 'made-up-secret-0123456789-0123456789';

function refusal(path: string, platform?: NodeJS.Platform): string {
  try {
    readSecretFile('EXAMPLE_FILE', path, platform);
  } catch (error) {
    return `${String(error)}\n${(error as Error).stack ?? ''}\n${JSON.stringify(error)}\n${String((error as Error).cause)}`;
  }
  throw new Error('expected the file to be refused');
}

describe('a secret from a file, before any file is opened', () => {
  it('refuses Windows, where these protections do not exist', () => {
    expect(refusal('C:\\secrets\\example', 'win32')).toMatch(/EXAMPLE_FILE.*Linux/);
  });

  it('refuses anything but a full path', () => {
    for (const path of ['example', './example', '../secrets/example', '', SECRET]) {
      const text = refusal(path, 'linux');
      expect(text).toMatch(/EXAMPLE_FILE.*full path/);
      // Somebody may have put the secret itself where the path belongs.
      expect(text).not.toContain(SECRET);
    }
  });
});

describe.runIf(LINUX)('a secret from a file on Linux', () => {
  let folder: string;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'dromex-secret-'));
  });
  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  function file(content: string | Buffer, mode = 0o400, name = 'example'): string {
    const path = join(folder, name);
    writeFileSync(path, content);
    chmodSync(path, mode);
    return path;
  }

  function expectRefused(path: string, why: RegExp): void {
    const text = refusal(path);
    expect(text).toMatch(why);
    expect(text).toContain('EXAMPLE_FILE');
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(folder);
  }

  it('gives the one line, without the end of the line', () => {
    expect(readSecretFile('EXAMPLE_FILE', file(SECRET, 0o400, 'a'))).toBe(SECRET);
    expect(readSecretFile('EXAMPLE_FILE', file(`${SECRET}\n`, 0o400, 'b'))).toBe(SECRET);
  });

  it('accepts that one group may read it too, as the server does', () => {
    for (const mode of [0o400, 0o600, 0o440, 0o640]) {
      expect(readSecretFile('EXAMPLE_FILE', file(SECRET, mode, `mode-${mode}`)), mode.toString(8)).toBe(SECRET);
    }
  });

  it('refuses a file that others can read, or that the group can change', () => {
    for (const mode of [0o404, 0o444, 0o644, 0o402, 0o401, 0o460, 0o620, 0o666]) {
      expectRefused(file(SECRET, mode, `mode-${mode}`), /can be read or changed by others/);
    }
  });

  it('refuses a link, a folder, a pipe and a missing file, without waiting', () => {
    const link = join(folder, 'link');
    symlinkSync(file(SECRET), link);
    const inside = join(folder, 'inside');
    mkdirSync(inside, { mode: 0o700 });
    const pipe = join(folder, 'pipe');
    execFileSync('mkfifo', ['-m', '600', pipe]);

    for (const path of [link, inside, pipe, join(folder, 'missing')]) expectRefused(path, /does not lead to an ordinary file/);
  });

  it('refuses anything that is not exactly one secret', () => {
    const cases = ['', '\n', `${SECRET}\n\n`, `${SECRET}\nanother\n`, ` ${SECRET}`, `${SECRET} `, `made up ${SECRET}`, `${SECRET}\r\n`, 'x'.repeat(4097), Buffer.from([0xff, 0xfe, 0x41])];
    for (const [index, content] of cases.entries()) expectRefused(file(content, 0o400, `case-${index}`), /exactly one secret/);
  });
});
