/**
 * Files, as far as the app makes them: in the memory of this page. A file is
 * made, gets its name, and is then handed to the person. After that it is gone
 * with the page, and nothing stays on the computer that nobody asked for.
 */
export type Kept = { kind: 'bytes'; bytes: Uint8Array } | { kind: 'page'; html: string; width?: number; height?: number };

const files = new Map<string, Kept>();
let next = 0;

export const FOLDER = 'memory:///documents/';
export const newName = (extension: string) => `memory:///new/${(next += 1)}.${extension}`;
export const keep = (uri: string, file: Kept) => void files.set(uri, file);
export const remove = (uri: string) => files.delete(uri);
export const has = (uri: string) => files.has(uri);

export function read(uri: string): Kept {
  const file = files.get(uri);
  if (file === undefined) throw new Error('This file is no longer there. Make it again.');
  return file;
}

/** A logo comes from the server, a picture that was just chosen from the memory. */
export async function readBytes(uri: string): Promise<Uint8Array> {
  if (uri.startsWith('memory:')) {
    const file = read(uri);
    if (file.kind !== 'bytes') throw new Error('This is a page and not a picture.');
    return file.bytes;
  }
  if (!uri.startsWith('/api/app/logos/')) throw new Error('This picture is not on the server. Photos stay on the phone or the laptop.');
  const response = await fetch(uri, { credentials: 'same-origin' });
  if (!response.ok) throw new Error('The logo could not be read.');
  return new Uint8Array(await response.arrayBuffer());
}

export function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}
export const fromBase64 = (text: string) => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));
