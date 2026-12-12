/** Used by the backup screen before a restore: opens the chosen backup and asks about anything it would erase. */
import {deserializeDatabaseAsync,type SQLiteDatabase} from 'expo-sqlite';
import Storage from 'expo-sqlite/kv-store';

import {migrateDatabase} from '../../../src/data/database/migrations';
import type {SelectedBackup} from '../../../src/domain/backup';
import {decodeBackupArchive,openableImage} from '../../../src/services/backup/BackupArchive';
import {decryptBackupBytes} from '../../../src/services/backup/BackupCrypto';
import {findLoss,lossWarning,type Loss} from './older-backup';
import {alert} from './shims/alert';
import {readBytes} from './shims/backup-files';

export async function laptopLoss(current:SQLiteDatabase,source:SelectedBackup,password:string):Promise<Loss|null>{
  const decoded=decodeBackupArchive(await decryptBackupBytes(await readBytes(source.uri),password));
  const backup=await deserializeDatabaseAsync(openableImage(decoded.databaseBytes));
  // An older backup is brought up to date first, as the restore itself does.
  try{await migrateDatabase(backup);const saved=(await Storage.multiGet(await Storage.getAllKeys())).filter((pair):pair is [string,string]=>pair[1]!==null);
    return await findLoss(current,backup,{laptop:saved,backup:decoded.preferences});}finally{await backup.closeAsync();}
}

export function laptopConfirmErase(loss:Loss){
  const{title,message}=lossWarning(loss);
  return new Promise<boolean>(resolve=>alert(title,message,[{text:'Cancel',style:'cancel',onPress:()=>resolve(false)},{text:'Erase newer records & restore',style:'destructive',onPress:()=>resolve(true)}],{onDismiss:()=>resolve(false)}));
}
