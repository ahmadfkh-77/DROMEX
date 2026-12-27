import { createHash } from 'node:crypto';

/**
 * A secret as a person copies it on paper: groups of four signs, and one group
 * more that is worked out from the others. So a mistake is found when it is
 * typed in, and not when nobody can sign in after a disaster.
 */

/** 32 signs without i, l, o and u, so that a copy on paper can be read again. */
export const SIGNS = '0123456789abcdefghjkmnpqrstvwxyz';

const GROUP = 4;

function checkGroup(secret: string): string {
  const digest = createHash('sha256').update(secret).digest();
  return Array.from(digest.subarray(0, GROUP), (byte) => SIGNS[byte & 31]).join('');
}

export const toPaper = (secret: string) => `${secret}${checkGroup(secret)}`.replace(/(.{4})(?=.)/g, '$1 ');

/** Null when it is not a secret of this length, or when a sign is wrong. */
export function fromPaper(typed: string, length: number): string | null {
  const signs = typed.toLowerCase().replace(/[\s-]/g, '').replaceAll('o', '0').replace(/[il]/g, '1');
  const secret = signs.slice(0, length);
  if (signs.length !== length + GROUP || ![...signs].every((sign) => SIGNS.includes(sign))) return null;
  return signs.slice(length) === checkGroup(secret) ? secret : null;
}
