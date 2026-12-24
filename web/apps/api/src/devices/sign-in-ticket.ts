import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * The sealed ticket an app holds between the password and the code (DEC-717).
 *
 * Better Auth answers a right password with a challenge. On the website that
 * challenge plus a code opens a session, so the app is never given it: it is
 * sealed with AES-256-GCM under a key only the server has. The app can hand
 * the ticket back, and can neither read it nor change it. Nothing is stored,
 * so nothing has to be cleaned up when somebody stops half way.
 */

export const SIGN_IN_TICKET_SECONDS = 10 * 60;

export interface SignInTicket {
  /** Better Auth's challenge, for the server's own use only. `null` while an authenticator is still to be connected. */
  challenge: string | null;
  userId: string;
  /** The address the attempts are counted under. */
  address: string;
  startedAtMs: number;
}

const PREFIX = 'dxs1.';
const MAX_LENGTH = 4096;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** `keys`: newest first. Sealed with the newest, opened with any retained one. */
export function sealSignInTicket(ticket: SignInTicket, keys: readonly Buffer[]): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', keys[0]!, iv);
  const sealed = Buffer.concat([cipher.update(JSON.stringify(ticket), 'utf8'), cipher.final()]);
  return `${PREFIX}${Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString('base64url')}`;
}

/** The ticket, or `null` when it is not ours, was changed, or is older than ten minutes. */
export function openSignInTicket(text: unknown, keys: readonly Buffer[], nowMs: number): SignInTicket | null {
  if (typeof text !== 'string' || text.length > MAX_LENGTH || !text.startsWith(PREFIX)) return null;
  const encoded = text.slice(PREFIX.length);
  const bytes = Buffer.from(encoded, 'base64url');
  // Only the canonical spelling is accepted, so one ticket has one form.
  if (bytes.length <= IV_BYTES + TAG_BYTES || bytes.toString('base64url') !== encoded) return null;

  for (const key of keys) {
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES });
    decipher.setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    let ticket: SignInTicket;
    try {
      const opened = Buffer.concat([decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
      ticket = JSON.parse(opened.toString('utf8')) as SignInTicket;
    } catch {
      continue;
    }
    return nowMs - ticket.startedAtMs <= SIGN_IN_TICKET_SECONDS * 1000 ? ticket : null;
  }
  return null;
}
