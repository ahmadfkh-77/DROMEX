/**
 * The app's src/services/bluetoothPrinter.ts. A browser cannot reach a Bluetooth
 * printer, so the same receipt goes to the browser's print window, in the width
 * of the paper. A receipt printer that is installed in Windows can be chosen there.
 */
import type { ConfirmedLoad } from '../../../../src/domain/loads';
import type { QuickTextDocument } from '../../../../src/domain/quickText';
import { exportAndShareLoadDocument, exportAndShareQuickText } from '../../../../src/services/documentExport';
import type { LoadDocumentKind, PaperWidth } from '../../../../src/services/documentTemplates';

const WINDOW = { name: 'the print window', plainText: false };

export async function printLoadBluetooth(record: ConfirmedLoad, kind: LoadDocumentKind, paper: PaperWidth = '80', qrPayload: string | null = null, includeConversion = true) {
  await exportAndShareLoadDocument(record, kind, paper, qrPayload, includeConversion);
  return WINDOW;
}

export async function printQuickTextBluetooth(record: QuickTextDocument) {
  await exportAndShareQuickText(record);
  return WINDOW;
}
