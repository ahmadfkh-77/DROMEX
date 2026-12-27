import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { SERVER_GROUP } from '../../src/setup/secrets.ts';

/**
 * What must agree between the recipe of the server's package and the code. The
 * package itself is built and tried at GitHub (`server package` in
 * web-tests.yml).
 */
const recipe = (await readFile(new URL('../../Dockerfile', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');

describe('the recipe of the server package', () => {
  it('runs the server as the one user that may read its secrets', () => {
    expect(recipe).toContain(`USER ${SERVER_GROUP}:${SERVER_GROUP}\n`);
    expect(recipe).toContain(`groupadd --gid ${SERVER_GROUP} `);
    expect(recipe).toContain(`useradd --uid ${SERVER_GROUP} --gid ${SERVER_GROUP} `);
    // Not a number that a person on the computer has: those start at 1000.
    expect(SERVER_GROUP).toBeGreaterThan(9999);
  });

  it('takes the tables along, and no test and no setting', () => {
    const copied = [...recipe.matchAll(/^COPY (?!--from)(.+)$/gm)].flatMap((match) => match[1]!.split(/\s+/).slice(0, -1));
    expect(copied).toContain('apps/api/migrations');
    expect(copied.filter((path) => /tests|tools|\.env|^\.$/.test(path))).toEqual([]);
  });
});
