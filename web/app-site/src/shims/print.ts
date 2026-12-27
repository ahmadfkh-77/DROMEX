/** expo-print. The browser makes the PDF itself, in its own print window, from the same page as on the phone. */
import { keep, newName } from './files';
import { printPage } from './print-window';

export async function printToFileAsync({ html, width, height }: { html: string; width?: number; height?: number }): Promise<{ uri: string }> {
  const uri = newName('pdf');
  keep(uri, { kind: 'page', html, width, height });
  return { uri };
}
export const printAsync = ({ html }: { html: string }) => printPage({ html, name: 'DROMEX' });
