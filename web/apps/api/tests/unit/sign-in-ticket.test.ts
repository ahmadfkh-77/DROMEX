import { describe, expect, it } from 'vitest';

import { SIGN_IN_TICKET_SECONDS, openSignInTicket, sealSignInTicket, type SignInTicket } from '../../src/devices/sign-in-ticket.ts';

// DEC-717: between the password and the code, the app holds a sealed ticket.
// It works for ten minutes, and nobody but the server can read or change it,
// because what is inside could otherwise be used on the website.

const KEY = Buffer.alloc(32, 7);
const NEWER = Buffer.alloc(32, 8);
const NOW = Date.parse('2026-12-24T12:00:00.000Z');
const TICKET: SignInTicket = {
  challenge: '__Secure-better-auth.two_factor=synthetic-challenge.synthetic-signature',
  userId: 'user_owner',
  address: 'owner@synthetic.invalid',
  startedAtMs: NOW,
};

describe('the sealed sign-in ticket', () => {
  it('gives back exactly what was sealed', () => {
    expect(openSignInTicket(sealSignInTicket(TICKET, [KEY]), [KEY], NOW)).toEqual(TICKET);
  });

  it('shows nothing of its content, and is different every time', () => {
    const first = sealSignInTicket(TICKET, [KEY]);
    expect(first).not.toBe(sealSignInTicket(TICKET, [KEY]));
    const decoded = Buffer.from(first.slice(first.indexOf('.') + 1), 'base64url').toString('latin1');
    for (const text of [first, decoded]) {
      for (const secret of ['synthetic', 'two_factor', 'user_owner', 'owner@']) expect(text).not.toContain(secret);
    }
  });

  it('carries no challenge while an authenticator is still to be connected', () => {
    const setup = { ...TICKET, challenge: null };
    expect(openSignInTicket(sealSignInTicket(setup, [KEY]), [KEY], NOW)).toEqual(setup);
  });

  it('works for ten minutes and not a moment longer', () => {
    const text = sealSignInTicket(TICKET, [KEY]);
    expect(SIGN_IN_TICKET_SECONDS).toBe(600);
    expect(openSignInTicket(text, [KEY], NOW + 600_000)).toEqual(TICKET);
    expect(openSignInTicket(text, [KEY], NOW + 600_001)).toBeNull();
  });

  it('refuses any changed, shortened, foreign, or invented ticket', () => {
    const text = sealSignInTicket(TICKET, [KEY]);
    const body = text.slice(text.indexOf('.') + 1);
    for (let index = 0; index < body.length; index += 7) {
      const changed = `dxs1.${body.slice(0, index)}${body[index] === 'A' ? 'B' : 'A'}${body.slice(index + 1)}`;
      expect(openSignInTicket(changed, [KEY], NOW), `character ${index}`).toBeNull();
    }
    for (const other of [text.slice(0, -4), `${text}AAAA`, body, 'dxs1.', '', 'dxs1.AAAA', 'x'.repeat(5000), 42, null, undefined, {}]) {
      expect(openSignInTicket(other, [KEY], NOW)).toBeNull();
    }
    expect(openSignInTicket(sealSignInTicket(TICKET, [NEWER]), [KEY], NOW)).toBeNull();
  });

  it('still opens after the server secret is replaced, while the old one is kept', () => {
    const text = sealSignInTicket(TICKET, [KEY]);
    expect(openSignInTicket(text, [NEWER, KEY], NOW)).toEqual(TICKET);
    expect(openSignInTicket(sealSignInTicket(TICKET, [NEWER, KEY]), [NEWER], NOW)).toEqual(TICKET);
  });
});
