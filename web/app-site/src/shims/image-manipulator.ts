/** expo-image-manipulator, as far as the app uses it: another width, and saved again. */
import { fromBase64, keep, newName } from './files';
import { loadImage } from './image-picker';

export const SaveFormat = { JPEG: 'jpeg', PNG: 'png' } as const;

export async function manipulateAsync(uri: string, actions: Array<{ resize?: { width?: number } }>, { format = 'jpeg', compress = 1 }: { format?: 'jpeg' | 'png'; compress?: number; base64?: boolean } = {}) {
  const image = await loadImage(uri);
  const canvas = document.createElement('canvas');
  canvas.width = actions.find((action) => action.resize?.width)?.resize?.width ?? image.width;
  canvas.height = Math.max(1, Math.round((image.height * canvas.width) / image.width));
  const context = canvas.getContext('2d')!;
  if (format === 'jpeg') {
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const text = canvas.toDataURL(`image/${format}`, compress);
  const base64 = text.slice(text.indexOf(',') + 1);
  const saved = newName(format === 'png' ? 'png' : 'jpg');
  keep(saved, { kind: 'bytes', bytes: fromBase64(base64) });
  return { uri: saved, width: canvas.width, height: canvas.height, base64 };
}
