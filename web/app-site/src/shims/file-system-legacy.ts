/** expo-file-system/legacy, as far as the app's exports use it. */
import * as files from './files';

export const documentDirectory: string | null = files.FOLDER;
export const cacheDirectory: string | null = files.FOLDER;
export const EncodingType = { UTF8: 'utf8', Base64: 'base64' } as const;
type Options = { encoding?: 'utf8' | 'base64' };

export const makeDirectoryAsync = async (_uri: string, _options?: { intermediates?: boolean }) => undefined;
export async function readAsStringAsync(uri: string, options?: Options): Promise<string> {
  const bytes = await files.readBytes(uri);
  return options?.encoding === 'base64' ? files.toBase64(bytes) : new TextDecoder().decode(bytes);
}
export async function writeAsStringAsync(uri: string, contents: string, options?: Options): Promise<void> {
  files.keep(uri, { kind: 'bytes', bytes: options?.encoding === 'base64' ? files.fromBase64(contents) : new TextEncoder().encode(contents) });
}
export async function copyAsync({ from, to }: { from: string; to: string }): Promise<void> {
  files.keep(to, files.read(from));
}
export async function moveAsync({ from, to }: { from: string; to: string }): Promise<void> {
  files.keep(to, files.read(from));
  files.remove(from);
}
export async function deleteAsync(uri: string, options?: { idempotent?: boolean }): Promise<void> {
  if (!files.remove(uri) && options?.idempotent !== true) throw new Error('This file is no longer there.');
}
export const getInfoAsync = async (uri: string) => ({ exists: files.has(uri), isDirectory: false });
