/**
 * The few places where the website shows something different from the phone.
 * Each entry replaces one piece of a screen while the website is built; the
 * files of the phone are not changed. If a piece is no longer there, the build
 * stops, so a change on the phone can never silently undo one of these.
 */
import { laptopScreens } from '../../../desktop/src/app/laptop-screens.mjs';

const shell = 'src/ui/DromexApp.tsx';
const home = 'src/ui/screens/HomeScreen.tsx';
const menus = 'src/ui/screens/WorkspaceHubScreen.tsx';
const history = 'src/ui/screens/LoadHistoryScreen.tsx';
const receipt = 'src/ui/screens/MakeReceiptScreen.tsx';
const quickText = 'src/ui/screens/QuickTextScreen.tsx';

export const screens = {
  // The menu at the side of a wide window, as in the Windows program.
  [shell]: [
    ...laptopScreens[shell],
    // The Back button of the browser goes back inside the app.
    ['const openDayRecord=(', "useBrowserBack(screen==='home',()=>goBack());const openDayRecord=("],
    // Who is signed in, in the menus.
    ['const accountLine=session?accountMenu(account,deviceWord):null;', 'const accountLine=websiteAccount();'],
  ],
  [home]: [
    ...laptopScreens[home].filter(([from]) => !from.includes('backup')),
    ['title="Backup & Restore" body="Protect everything with an encrypted Google Drive or Apple Files backup."', 'title="Backups" body="The server makes them. See how your records are kept safe."'],
  ],
  [menus]: [
    ['title="Bluetooth Printer" body="Pair, select, and test a 58 mm or 80 mm thermal printer."', 'title="Printing" body="How receipts and reports are printed or saved as PDF."'],
    ['title="Backup & Restore" body="Save or restore one encrypted complete backup through Google Drive or Apple Files."', 'title="Backups" body="The server makes them. See how your records are kept safe."'],
  ],
  [history]: [
    ['Bluetooth Print Receipt', 'Print Receipt'],
    ['Bluetooth Print Delivery Authorization', 'Print Delivery Authorization'],
  ],
  [receipt]: [
    ['`Bluetooth Print ${label}`', '`Print ${label}`'],
    ['CONFIRMED OFFLINE', 'CONFIRMED'],
  ],
  [quickText]: [['`Bluetooth Print · ${selected.paperWidth} mm`', '`Print · ${selected.paperWidth} mm`']],
  'src/ui/screens/ReportsScreen.tsx': [
    ['XLSX · Offline · Shareable', 'XLSX · Excel file'],
    ['draft autosaves locally', 'draft autosaves'],
  ],
  'src/ui/screens/AttentionScreen.tsx': [
    ['Unfinished outgoing-load entries saved locally.', 'Unfinished outgoing-load entries.'],
  ],
  'src/ui/screens/DraftCenterScreen.tsx': [['movement saved locally', 'movement saved']],
  'src/ui/screens/FinancialsScreen.tsx': [['The records on this device could not be read.', 'The records could not be read.']],
  'src/ui/screens/ProjectsScreen.tsx': [['The project list could not be read from this device.', 'The project list could not be read.']],
  'src/ui/screens/SupervisorsScreen.tsx': [['It stays on this device and in your encrypted backups.', 'It stays on the server and in its encrypted backups.']],
  'src/ui/screens/documents/SignersScreen.tsx': [['The signature stays on this device and in your encrypted backups.', 'The signature stays on the server and in its encrypted backups.']],
  'src/ui/screens/AppearanceScreen.tsx': [['saved on this phone, and included in your backups.', 'saved for everybody, and included in the backups of the server.']],
};

/** Imports added at the top of a screen that uses something of the website's own. */
const imports = {
  [shell]: "import {LaptopSidebar,laptopContent,laptopFrame,useLaptopWide} from '@laptop/layout/LaptopSidebar';\nimport {useBrowserBack} from '@website/browser-back.ts';\nimport {accountLine as websiteAccount} from '@website/person.ts';\n",
  [home]: "import {DesktopHome} from '@laptop/layout/DesktopHome';\n",
};

export function reword(source, file) {
  let text = source;
  for (const [from, to] of screens[file] ?? []) {
    if (!text.includes(from)) throw new Error(`${file} no longer contains: ${from}`);
    text = text.split(from).join(to);
  }
  return (imports[file] ?? '') + text;
}
