/** expo-image-picker: the browser's own window for choosing a file. */
import { keep, newName, readBytes } from './files';

export const requestMediaLibraryPermissionsAsync = async () => ({ granted: true });
/** A computer has no camera for this. The app offers it for photos only, and those stay on the phone. */
export const requestCameraPermissionsAsync = async () => ({ granted: false });
export const launchCameraAsync = async (_options?: unknown) => ({ canceled: true as const, assets: null });

const TYPES: Readonly<Record<string, string>> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

function chooseFile(): Promise<File | null> {
  return new Promise((done) => {
    const input = document.createElement('input');
    Object.assign(input, { type: 'file', accept: Object.keys(TYPES).join(',') });
    input.style.display = 'none';
    input.addEventListener('change', () => (input.remove(), done(input.files?.[0] ?? null)), { once: true });
    input.addEventListener('cancel', () => (input.remove(), done(null)), { once: true });
    document.body.append(input);
    input.click();
  });
}

/** The bytes go through a canvas later, so nothing but a picture comes out of it. */
export async function loadImage(uri: string): Promise<ImageBitmap> {
  const bytes = await readBytes(uri);
  return createImageBitmap(new Blob([bytes as BlobPart]), { imageOrientation: 'from-image' }).catch(() => {
    throw new Error('This file is not a picture that can be used. Choose a PNG or JPEG picture.');
  });
}

export async function launchImageLibraryAsync(_options?: unknown) {
  const file = await chooseFile();
  if (file === null) return { canceled: true as const, assets: null };
  const extension = TYPES[file.type];
  if (extension === undefined) throw new Error('Choose a PNG or JPEG picture.');
  const uri = newName(extension);
  keep(uri, { kind: 'bytes', bytes: new Uint8Array(await file.arrayBuffer()) });
  const image = await loadImage(uri);
  const { width, height } = image;
  image.close();
  return { canceled: false as const, assets: [{ uri, width, height }] };
}
