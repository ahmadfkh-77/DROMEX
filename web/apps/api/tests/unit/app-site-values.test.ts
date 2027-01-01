import { describe, expect, it } from 'vitest';

import { packed, unpacked } from '../../src/app-site/values.ts';

/** From the browser to the server: as text, and back. */
const sent = (args: unknown[]): unknown[] => unpacked(JSON.parse(JSON.stringify(packed(args))) as unknown[]);

describe('what a screen gives to a call', () => {
  it('arrives as it was given', () => {
    const args = ['lift_1', 6.5, 0, '', null, true, { notes: null, sizes: [1, 2.5], more: { name: 'A' } }, []];
    expect(sent(args)).toEqual(args);
  });

  it('something left out stays left out, and does not become empty', () => {
    expect(sent(['a', undefined, 3])).toStrictEqual(['a', undefined, 3]);
  });

  // JSON writes null for these. A wrong number was then saved as "nothing entered" (DEC-602).
  it.each([Number.NaN, Infinity, -Infinity])('%s stays a wrong number, so the rules of the app can refuse it', (wrong) => {
    expect(sent([wrong, { stone: { quantity: wrong }, sizes: [1, wrong] }])).toStrictEqual([wrong, { stone: { quantity: wrong }, sizes: [1, wrong] }]);
  });

  it('does not change what the screen gave', () => {
    const given = { quantity: Number.NaN };
    packed([given]);
    expect(given).toStrictEqual({ quantity: Number.NaN });
  });

  it.each([
    ['another word', { dromexNumber: 'seven' }],
    ['a number', { dromexNumber: 7 }],
    ['a name every object has', { dromexNumber: 'toString' }],
    ['something more', { dromexNumber: 'NaN', more: 1 }],
    ['left out, inside something', { notes: { dromexLeftOut: true } }],
    ['left out, but not quite', { dromexLeftOut: 1 }],
  ])('a mark with %s is no mark', (_what, value) => {
    expect(unpacked([structuredClone(value)])).toStrictEqual([value]);
  });

  it('can be nested very deep', () => {
    const deep = `${'['.repeat(50_000)}{"dromexNumber":"NaN"}${']'.repeat(50_000)}`;
    let inner = unpacked([JSON.parse(deep)])[0];
    while (Array.isArray(inner)) [inner] = inner as unknown[];
    expect(inner).toBeNaN();
  });
});
