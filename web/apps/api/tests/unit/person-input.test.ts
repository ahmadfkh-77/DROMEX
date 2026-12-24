import { describe, expect, it } from 'vitest';

import { checkTypedPassword, isPersonAddress, makePersonPassword, personAddress, readNewPerson } from '../../src/accounts/person-input.ts';
import { checkNewPassword } from '../../src/auth/password-policy.ts';

// DEC-716, section 27.4: what the Owner types when adding a person.

const PASSWORD = 'a synthetic passphrase for tests';
const read = (over: Record<string, unknown> = {}) =>
  readNewPerson({ name: 'Synthetic Person', signInName: 'person', password: null, ...over } as never);

describe('a new person', () => {
  it('keeps the name as typed, trims both, and lower-cases the sign-in name', () => {
    expect(read({ name: '  Synthetic Person ', signInName: ' Synthetic.Person ', password: PASSWORD })).toEqual({
      ok: true,
      person: { name: 'Synthetic Person', signInName: 'synthetic.person', password: PASSWORD },
    });
  });

  it('accepts Arabic names', () => {
    expect(read({ name: 'شخص تجريبي' })).toMatchObject({ ok: true, person: { name: 'شخص تجريبي' } });
  });

  it.each(['abc', 'a1b', 'first.last', 'first-last', 'first_last', '123', 'a'.repeat(32)])('accepts the sign-in name %s', (signInName) => {
    expect(read({ signInName })).toMatchObject({ ok: true });
  });

  it.each<[string, unknown]>([
    ['too short', 'ab'],
    ['too long', 'a'.repeat(33)],
    ['a space', 'first last'],
    ['an at sign', 'first@last'],
    ['a leading dot', '.first'],
    ['a trailing dash', 'first-'],
    ['two separators', 'first..last'],
    ['a look-alike letter', 'pеrson'],
    ['Arabic letters', 'شخص'],
    ['a line break', 'per\nson'],
    ['a letter that lower-cases to two characters', 'İstanbul'],
    ['nothing', ''],
    ['a number', 12345],
    ['an object', { toString: () => 'person' }],
    ['null', null],
  ])('refuses a sign-in name with %s', (_label, signInName) => {
    expect(read({ signInName })).toEqual({ ok: false, fields: { signInName: 'invalid' } });
  });

  it.each<[string, unknown]>([
    ['one character', 'A'],
    ['only spaces', '     '],
    ['more than 100 characters', 'a'.repeat(101)],
    ['a line break', 'First\nLast'],
    ['a right-to-left override', 'First\u202ELast'],
    ['an isolate', 'First\u2066Last'],
    ['a lone surrogate', 'First\uD800'],
    ['a missing value', undefined],
    ['an array', ['First Last']],
  ])('refuses a name with %s', (_label, name) => {
    expect(read({ name })).toEqual({ ok: false, fields: { name: 'invalid' } });
  });

  it('reports every wrong field at once, and never the value', () => {
    const result = read({ name: 'X', signInName: 'secret name', password: 'short secret' });
    expect(result).toEqual({ ok: false, fields: { name: 'invalid', signInName: 'invalid', password: 'too_short' } });
    expect(JSON.stringify(result)).not.toMatch(/secret/);
  });
});

describe('passwords', () => {
  it('holds a typed password to the policy, and has nothing to check when the server makes one', () => {
    expect(checkTypedPassword(null)).toBeNull();
    expect(checkTypedPassword(PASSWORD)).toBeNull();
    expect(checkTypedPassword('fourteen chars')).toBe('too_short');
    expect(checkTypedPassword('a'.repeat(129))).toBe('too_long');
    expect(checkTypedPassword('')).toBe('too_short');
  });

  it('makes a different password each time, always acceptable, without look-alike characters', () => {
    const made = Array.from({ length: 500 }, makePersonPassword);
    expect(new Set(made).size).toBe(500);
    for (const password of made) {
      expect(password).toMatch(/^[A-HJKMNP-Za-hjkmnp-z2-9L]{5}(-[A-HJKMNP-Za-hjkmnp-z2-9L]{5}){3}$/);
      expect(password).not.toMatch(/[0OoIil1]/);
      expect(checkNewPassword(password)).toEqual({ ok: true });
    }
  });
});

describe('the address behind a sign-in name', () => {
  it('uses an ending that can never receive mail', () => {
    expect(personAddress('person')).toBe('person@staff.dromex.invalid');
  });

  it('recognises it in any letter case, and no other address', () => {
    for (const address of ['person@staff.dromex.invalid', ' Person@STAFF.Dromex.Invalid ']) expect(isPersonAddress(address)).toBe(true);
    for (const address of ['person@example.test', 'staff.dromex.invalid', 'person@staff.dromex.invalid.example.test', 'person@x.staff.dromex.invalid']) {
      expect(isPersonAddress(address), address).toBe(false);
    }
  });
});
