import {File} from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import {base64ToBytes,bytesToBase64} from './BackupCrypto';

/**
 * File access for backups as raw bytes. The expo-file-system File API reads and writes bytes directly; the older base64-text route is
 * kept only as a fallback. Going through base64 text made a big backup need several times its size in memory and a lot of time, which
 * is what ran the app out of memory.
 */
export async function readBytes(uri: string): Promise<Uint8Array> {
  try { return await new File(uri).bytes(); } catch { /* fall back to the base64 route below */ }
  return base64ToBytes(await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 }));
}

export async function writeBytes(uri: string, bytes: Uint8Array): Promise<void> {
  try {
    const file = new File(uri);
    file.create({ intermediates: true, overwrite: true });
    file.write(bytes);
    // This write can stop early without an error when storage runs out, so the length is checked.
    if (file.size === bytes.length) return;
  } catch { /* fall back to the base64 route below */ }
  await FileSystem.writeAsStringAsync(uri, bytesToBase64(bytes), { encoding: FileSystem.EncodingType.Base64 });
}

/**
 * Puts the finished backup file into the folder the owner chose (Drive, Downloads, USB). The bytes are written straight into the new
 * file. Android cannot copy a file into such a folder, and the old fallback turned the whole backup into one very large text first.
 */
export async function saveToSafDirectory(directoryUri: string, filename: string, localUri: string): Promise<string> {
  const uri = await FileSystem.StorageAccessFramework.createFileAsync(directoryUri, filename, 'application/octet-stream');
  const bytes = await readBytes(localUri);
  try {
    // No create() here: it is refused for a picked-folder file, which already exists.
    try { new File(uri).write(bytes); }
    catch { await FileSystem.StorageAccessFramework.writeAsStringAsync(uri, bytesToBase64(bytes), { encoding: FileSystem.EncodingType.Base64 }); }
    // Some providers, such as Drive, report no length until later; a length that is reported must match.
    const written = sizeOf(uri);
    if (written && written !== bytes.length) throw new Error('The backup file was not saved completely. Free some space and try again.');
  } catch (cause) {
    // A part-written file must not stay behind looking like a good backup.
    await FileSystem.StorageAccessFramework.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
    throw cause;
  }
  return uri;
}

function sizeOf(uri: string): number | null {
  try { return new File(uri).size; } catch { return null; }
}
