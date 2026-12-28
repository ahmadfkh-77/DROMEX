import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { APP_CALLS, isAppCall, NOT_ON_THE_WEBSITE } from '../../src/app-site/calls.ts';
import { RECEIPT_KEY } from '../../src/app-site/settings.ts';

// DEC-730: the list of what the website may ask, compared with the app's source.

const APP = fileURLToPath(new URL('../../../../../src/', import.meta.url));

/** The names of the calls in every `export interface XRepository { ... }` of the app. */
async function callsInTheApp(): Promise<Record<string, string[]>> {
  const folder = `${APP}data/repositories/`;
  const files = (await readdir(folder)).filter((file) => /^(?!Sqlite)\w+Repository\.ts$/.test(file));
  const found: Record<string, string[]> = {};
  for (const file of files) {
    const name = file.slice(0, -3);
    const text = await readFile(`${folder}${file}`, 'utf8');
    const start = new RegExp(`export interface ${name}\\s*(extends [^{]+)?\\{`).exec(text);
    expect(start, `${file} has no interface ${name}`).not.toBeNull();
    let depth = 1;
    let end = start!.index + start![0].length;
    for (; depth > 0; end += 1) depth += text[end] === '{' ? 1 : text[end] === '}' ? -1 : 0;
    const body = text.slice(start!.index + start![0].length, end - 1);
    const names: string[] = [];
    // A call stands at depth 0 of the interface: a name, and then a bracket.
    let level = 0;
    for (const token of body.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').matchAll(/([A-Za-z]\w*)\s*(?=\()|[(){}<>[\]]|=>|'[^']*'/g)) {
      if (token[0] === '=>' || token[0].startsWith("'")) continue;
      if (token[1] !== undefined) {
        if (level === 0) names.push(token[1]);
      } else level += '({[<'.includes(token[0]) ? 1 : -1;
    }
    found[name] = names;
  }
  return found;
}

describe('what the website may ask of the records', () => {
  it('is every call of the app, except what is left out on purpose', async () => {
    const app = await callsInTheApp();
    const expected = Object.entries(app).flatMap(([name, methods]) =>
      methods.map((method) => `${name}.${method}`).filter((call) => NOT_ON_THE_WEBSITE[name] === undefined && NOT_ON_THE_WEBSITE[call] === undefined),
    );
    expect(expected.length).toBeGreaterThan(340);
    expect(Object.entries(APP_CALLS).flatMap(([name, methods]) => methods.map((method) => `${name}.${method}`)).sort()).toEqual(expected.sort());
  });

  it('is nothing else', () => {
    expect(isAppCall('LoadRepository', 'confirmLoad')).toBe(true);
    for (const [name, method] of [
      ['LoadRepository', 'constructor'],
      ['LoadRepository', 'db'],
      ['LoadRepository', '__proto__'],
      ['LoadRepository', 'toString'],
      ['BackupRepository', 'restoreBackup'],
      ['CloudRepository', 'synchronize'],
      ['WorkspaceRepository', 'addProjectPhoto'],
      ['toString', 'call'],
      ['__proto__', 'toString'],
      ['', ''],
    ] as const) {
      expect(isAppCall(name, method), `${name}.${method}`).toBe(false);
    }
  });

  it('needs nothing of the server: both lists are also part of the page in the browser', async () => {
    for (const file of ['calls.ts', 'settings.ts']) {
      const text = await readFile(new URL(`../../src/app-site/${file}`, import.meta.url), 'utf8');
      expect(text.match(/^import (?!type ).*$/gm), file).toBeNull();
    }
  });

  it('knows the app\'s own names of the settings it treats in a special way', async () => {
    const names = await Promise.all(['services/receiptQrKey.ts', 'data/repositories/BitumenRepository.ts', 'domain/appearance.ts'].map((file) => readFile(`${APP}${file}`, 'utf8')));
    const settings = await readFile(new URL('../../src/app-site/settings.ts', import.meta.url), 'utf8');
    expect(names[0]).toContain(`'${RECEIPT_KEY}'`);
    for (const name of ['dromex.bitumen.autoPlaceToday', 'dromex.appearance.skyline', 'dromex.appearance.skylineImage']) {
      expect(names.join('\n')).toContain(`'${name}'`);
      expect(settings).toContain(`'${name}'`);
    }
  });
});
