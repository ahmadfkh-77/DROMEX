/**
 * The app's own src/services/media.ts, except for choosing a picture that is
 * kept. A logo goes to the server. Photos stay on the phone and the laptop
 * (DEC-719), and the server would refuse them.
 */
import * as phone from '../../../../src/services/media';
import { answerOf } from '../server';
import { hold } from '../waiting';
import { readBytes, toBase64 } from './files';
import { manipulateAsync, SaveFormat } from './image-manipulator';
import { launchImageLibraryAsync } from './image-picker';

export const { imageUriToDataUrl, photoDataUrlForPrint, photoDataUrlsForPrint, pickSkylineImage } = phone;

const LOGOS = new Set(['ministry', 'company']);
const LARGEST_WIDTH = 1200;
const LARGEST_BYTES = 1_900_000;
const PHOTOS = 'Photos stay on the phone or the laptop. The website does not keep them.';

export async function pickPersistentImage(folder: string): Promise<string | null> {
  if (!LOGOS.has(folder)) throw new Error(PHOTOS);
  const picked = await launchImageLibraryAsync();
  if (picked.canceled) return null;
  const { uri, width } = picked.assets[0]!;
  const smaller = width > LARGEST_WIDTH ? [{ resize: { width: LARGEST_WIDTH } }] : [];
  // PNG keeps a transparent background. A photograph becomes too large that way.
  let bytes = await readBytes((await manipulateAsync(uri, smaller, { format: SaveFormat.PNG })).uri);
  if (bytes.length > LARGEST_BYTES) bytes = await readBytes((await manipulateAsync(uri, smaller, { format: SaveFormat.JPEG, compress: 0.85 })).uri);
  const { address } = await hold(answerOf('POST', '/api/app/logos', { picture: toBase64(bytes) }));
  return address as string;
}

export const capturePersistentImage = async (_folder: string): Promise<string | null> => {
  throw new Error(PHOTOS);
};
