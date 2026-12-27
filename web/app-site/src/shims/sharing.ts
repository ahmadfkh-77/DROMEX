/** expo-sharing. On a computer it means: print or save the page, or save the file with the browser's downloads. */
import { read } from './files';
import { printPage } from './print-window';

export const isAvailableAsync = async () => true;

const readable = (name: string) => {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
};

export async function shareAsync(uri: string, options?: { dialogTitle?: string; mimeType?: string }): Promise<void> {
  const file = read(uri);
  let name = readable(uri.split('/').pop() ?? 'document');
  if (file.kind === 'page') {
    // A page nobody named has only a number. The title says what it is.
    if (/^\d+\.pdf$/.test(name)) name = `${(options?.dialogTitle ?? 'DROMEX').replace(/^Share /, '').replace(/ PDF$/, '')}.pdf`;
    await printPage({ ...file, name: name.replace(/\.pdf$/i, '') });
    return;
  }
  const address = URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: options?.mimeType ?? 'application/octet-stream' }));
  const link = document.createElement('a');
  Object.assign(link, { href: address, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(address), 60_000);
}
