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

  // npm decides where a package lies: in the common folder, or in the one of the server.
  it('takes every package along that the server needs, wherever npm puts it', async () => {
    const lock = JSON.parse(await readFile(new URL('../../../../package-lock.json', import.meta.url), 'utf8')) as { packages: Record<string, { dev?: boolean; devOptional?: boolean; optional?: boolean }> };
    const needed = Object.entries(lock.packages).filter(([path, { dev, devOptional, optional }]) => path.includes('node_modules/') && !dev && !devOptional && !optional).map(([path]) => path);
    expect(needed.length).toBeGreaterThan(50);
    const folders = [...recipe.matchAll(/^COPY --from=packages \/app\/(\S*node_modules) \.\/(\S+)$/gm)].map(([, from, to]) => {
      expect(to).toBe(from);
      return `${from}/`;
    });
    expect(needed.filter((path) => !path.startsWith('apps/web/') && !folders.some((folder) => path.startsWith(folder)))).toEqual([]);
  });

  it('takes the tables along, and no test and no setting', () => {
    const copied = [...recipe.matchAll(/^COPY (?!--from)(.+)$/gm)].flatMap((match) => match[1]!.split(/\s+/).slice(0, -1));
    expect(copied).toContain('apps/api/migrations');
    expect(copied.filter((path) => /tests|tools|\.env|^\.$/.test(path))).toEqual([]);
  });
});
