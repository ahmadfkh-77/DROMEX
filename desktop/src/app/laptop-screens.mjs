/**
 * The few places where the laptop shows something different from the phone. Each entry replaces one piece of a phone
 * screen while the laptop program is built; the phone's files are not changed. If a piece is no longer there, the
 * build stops, so a change on the phone can never silently undo a laptop one.
 */
const backup='src/ui/screens/BackupRestoreScreen.tsx',printer='src/ui/screens/BluetoothPrinterScreen.tsx';

export const laptopScreens={
  [backup]:[
    ["Create one encrypted file containing everything, then choose Google Drive, Downloads, USB, or another Android document provider.","Create one encrypted file containing everything, then choose any folder, a USB stick, or your Drive folder."],
    ["'Choose Drive Folder & Back Up'","'Choose Folder & Back Up'"],
    ["Select a visible .dromexbackup file from Google Drive, USB storage, Downloads, or another Android document provider.","Select a visible .dromexbackup file from any folder, a USB stick, or your Drive folder."],
    ["You will need it on a replacement phone.","You will need it to restore on this laptop or a phone."],
    ["before replacing this phone.","before replacing this laptop."],
    ["replaces this phone's DROMEX data","replaces this laptop's DROMEX data"],
    ["currently on this phone.","currently on this laptop."],
    ["data on this phone and does not merge.","data on this laptop and does not merge."],
    ["'Replace all data on this phone?'","'Replace all data on this laptop?'"],
    // Before a restore that would erase newer records, a stronger warning with both dates and counts.
    ["const progress=(update:BackupProgressUpdate)=>","const laptopDb=useSQLiteContext();const progress=(update:BackupProgressUpdate)=>"],
    ["const confirmed=await confirmReplacement(preview);if(!confirmed)return;","setBusy('Comparing with your records…');let warning;try{warning=await laptopLoss(laptopDb,selected,restorePassword);}catch(cause){setError(cause instanceof Error?cause.message:'The backup could not be compared with your records.');return;}finally{setBusy(null);}const confirmed=await(warning?laptopConfirmErase(warning):confirmReplacement(preview));if(!confirmed)return;"],
  ],
  [printer]:[
    ['title="Bluetooth printer"','title="Receipt printer"'],
    ["Pair the thermal printer with this Android phone, select it in DROMEX,","Pair the thermal printer with this laptop in Windows, select it in DROMEX,"],
    ["Samsung may request a PIN","Windows may request a PIN"],
    ['"Open Samsung Bluetooth Pairing"','"Open Windows Bluetooth Settings"'],
    ['"Scan Inside DROMEX"','"Find Printer Ports"'],
    ["Refresh after pairing in Samsung Settings,","Refresh after pairing in Windows Settings,"],
    ["Android pairing was not removed.","Windows pairing was not removed."],
    ['confirms Bluetooth transport and basic ESC/POS','confirms the connection and basic ESC/POS'],
    ['<AppCard tone="navy" title="4 · Test before real printing"','<LaptopNetworkPrinter saved={saved} paper={paper} onSaved={setSaved}/>\n    <AppCard tone="navy" title="4 · Test before real printing"'],
  ],
  'src/ui/screens/WorkspaceHubScreen.tsx':[
    ['title="Bluetooth Printer"','title="Receipt Printer"'],
    ["through Google Drive or Apple Files.","in any folder or on a USB stick."],
  ],
  'src/ui/screens/HomeScreen.tsx':[
    ["with an encrypted Google Drive or Apple Files backup.","with an encrypted backup in a folder or on a USB stick."],
    // Wide windows arrange Home in columns; narrow ones keep the phone's own ScrollView (see layout/DesktopHome).
    ["return <ScrollView contentContainerStyle={styles.content}>","return <DesktopHome contentStyle={styles.content} screen={props} appearance={appearance}>"],
    ["</ScrollView>;","</DesktopHome>;"],
  ],
  // Wide windows: a sidebar instead of the bottom bar, and every screen centred beside it.
  'src/ui/DromexApp.tsx':[
    ["const loadRepository=useMemo(","const wide=useLaptopWide();const loadRepository=useMemo("],
    ["return <SafeAreaView style={styles.safeArea}>","return <SafeAreaView style={[styles.safeArea,wide&&laptopFrame]}>{wide?<LaptopSidebar screen={screen} recordsActive={recordsActive} moreActive={moreActive} profileRepository={profileRepository} onCreate={()=>setCreateOpen(true)} onHome={()=>goRoot('home')} onProjects={()=>goRoot('projects')} onRecords={()=>goRoot('recordsHub')} onMore={()=>goRoot('moreHub')}/>:null}"],
    ["<View style={styles.shell}>","<View style={[styles.shell,wide&&laptopContent]}>"],
    ["<View style={styles.nav}>","{wide?null:<View style={styles.nav}>"],
    ["</View><CreateActionSheet","</View>}<CreateActionSheet"],
    ["<HomeScreen ","<HomeScreen listRecentLoads={()=>loadRepository.listLoads()} "],
  ],
  'src/ui/screens/AppearanceScreen.tsx':[["saved on this phone,","saved on this laptop,"]],
  'src/ui/screens/AccountCloudScreen.tsx':[["stored on this phone,","stored on this laptop,"],["saves to this phone first.","saves to this laptop first."]],
  'src/services/bluetoothPrinter.ts':[["Setup → Bluetooth Printer first.","Setup → Receipt Printer first."]],
};

/** Imports added at the top of a screen that uses something of the laptop's own. */
const imports={
  'src/ui/screens/HomeScreen.tsx':"import {DesktopHome} from '@laptop/layout/DesktopHome';\n",
  'src/ui/DromexApp.tsx':"import {LaptopSidebar,laptopContent,laptopFrame,useLaptopWide} from '@laptop/layout/LaptopSidebar';\n",
  [backup]:"import {useSQLiteContext} from 'expo-sqlite';\nimport {laptopConfirmErase,laptopLoss} from '@laptop/restore-check';\n",
  [printer]:"import {LaptopNetworkPrinter} from '@laptop/LaptopNetworkPrinter';\n",
};

export function reword(source,file){
  let text=source;
  for(const[from,to]of laptopScreens[file]??[]){
    if(!text.includes(from))throw new Error(`${file} no longer contains: ${from}`);
    text=text.split(from).join(to);
  }
  return(imports[file]??'')+text;
}
