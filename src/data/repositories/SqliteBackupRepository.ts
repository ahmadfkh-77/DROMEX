import * as Crypto from 'expo-crypto';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import {backupDatabaseAsync,deserializeDatabaseAsync,type SQLiteDatabase} from 'expo-sqlite';
import Storage from 'expo-sqlite/kv-store';
import {Platform} from 'react-native';
import type {BackupExportResult,BackupPreview,BackupProgressListener,RestoreResult,SelectedBackup} from '../../domain/backup';
import {isTestApp,NO_BACKUPS_HERE} from '../../config/testApp';
import {DATABASE_VERSION,migrateDatabase} from '../database/migrations';
import type {BackupRepository} from './BackupRepository';
import {leaveSharing} from '../sharing/leave';
import {stopNotes} from '../sharing/notes';
import {createBackupArchive,decodeBackupArchive,materializeArchiveMedia,openableImage,previewFromManifest,type DecodedArchive} from '../../services/backup/BackupArchive';
import {decryptBackupBytes,encryptBackupBytes,pause,validateNewBackupPassword,type BackupProgress} from '../../services/backup/BackupCrypto';
import {readBytes,saveToSafDirectory,writeBytes} from '../../services/backup/BackupFiles';

type BuiltPackage={filename:string;localUri:string;preview:BackupPreview};
type ValidatedPackage={decoded:DecodedArchive;database:SQLiteDatabase;preview:BackupPreview};

/** The backup the owner has just unlocked and previewed, so restoring it does not repeat the password step. Memory only. */
type CheckedBackup={uri:string;password:string;plain:Uint8Array;encryptedBytes:number};

export class SqliteBackupRepository implements BackupRepository{
  private checked:CheckedBackup|null=null;
  constructor(private readonly db:SQLiteDatabase){}

  async exportToSelectedFolder(password:string,onProgress?:BackupProgressListener):Promise<BackupExportResult>{
    validateNewBackupPassword(password);
    this.forgetCheckedBackup();
    const directory=Platform.OS==='android'?await chooseDestination():null;
    const report=reporter(onProgress);
    const built=await this.buildPackage(password,'Backup',report);
    report('save');await pause();
    const destinationUri=directory?await saveToSafDirectory(directory,built.filename,built.localUri):await shareToAppleFiles(built.localUri);
    return{filename:built.filename,localUri:built.localUri,destinationUri,preview:built.preview};
  }

  forgetCheckedBackup(){this.checked=null;}

  async selectBackup():Promise<SelectedBackup|null>{
    onlyInTheRealApp();
    const result=await DocumentPicker.getDocumentAsync({type:['application/octet-stream','application/zip','*/*'],copyToCacheDirectory:true,multiple:false});
    if(result.canceled||!result.assets[0])return null;
    const asset=result.assets[0];return{uri:asset.uri,name:asset.name};
  }

  async inspectBackup(source:SelectedBackup,password:string,onProgress?:BackupProgressListener):Promise<BackupPreview>{onlyInTheRealApp();const validated=await this.loadValidated(source,password,reporter(onProgress));try{return validated.preview;}finally{await validated.database.closeAsync();}}

  async restoreBackup(source:SelectedBackup,password:string,safetyPassword:string,onProgress?:BackupProgressListener):Promise<RestoreResult>{
    onlyInTheRealApp();
    validateNewBackupPassword(safetyPassword);
    const report=reporter(onProgress);
    const safetyDirectory=Platform.OS==='android'?await chooseDestination():null;
    const validated=await this.loadValidated(source,password,report);
    // Not kept while the safety copy is built: both together would double the memory needed.
    this.forgetCheckedBackup();
    let safety:BuiltPackage|null=null;
    // Set only just before the data is replaced: a failure before that has changed nothing, so nothing is put back.
    let rollbackTo:{database:Uint8Array;preferences:Array<[string,string]>}|null=null;
    let noteAgain=async()=>{};
    try{
      safety=await this.buildPackage(safetyPassword,'Safety-Before-Restore',report);
      report('save');await pause();
      const safetyDestinationUri=safetyDirectory?await saveToSafDirectory(safetyDirectory,safety.filename,safety.localUri):await shareToAppleFiles(safety.localUri);
      report('unpack');await pause();
      await materializeArchiveMedia(validated.database,validated.decoded);
      await leaveSharing(validated.database);
      await assertDatabaseValid(validated.database);
      noteAgain=await stopNotes(this.db);
      rollbackTo={database:await this.db.serializeAsync(),preferences:await readPreferences()};
      await backupDatabaseAsync({sourceDatabase:validated.database,destDatabase:this.db});
      await replacePreferences(validated.decoded.preferences);
      // A safeguard: SQLite keeps the live database in WAL mode through the copy; this makes sure of it.
      await this.db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA wal_checkpoint(FULL);');
      return{preview:validated.preview,safetyBackupFilename:safety.filename,safetyBackupLocalUri:safety.localUri,safetyBackupDestinationUri:safetyDestinationUri};
    }catch(cause){
      if(rollbackTo)try{const rollback=await deserializeDatabaseAsync(openableImage(rollbackTo.database));try{await backupDatabaseAsync({sourceDatabase:rollback,destDatabase:this.db});await replacePreferences(rollbackTo.preferences);}finally{await rollback.closeAsync();}}catch{}
      await noteAgain();
      throw cause;
    }finally{await validated.database.closeAsync();}
  }

  private async loadValidated(source:SelectedBackup,password:string,report:BackupProgress):Promise<ValidatedPackage>{
    let checked=this.checked;
    if(!checked||checked.uri!==source.uri||checked.password!==password){
      report('read');await pause();
      const encrypted=await readSelectedBackup(source.uri);
      checked={uri:source.uri,password,plain:await decryptBackupBytes(encrypted,password,{onProgress:report}),encryptedBytes:encrypted.length};
    }
    report('unpack');await pause();
    const decoded=decodeBackupArchive(checked.plain);
    if(decoded.manifest.databaseVersion>DATABASE_VERSION)throw new Error('This backup was created by a newer DROMEX version. Update the app first.');
    const database=await deserializeDatabaseAsync(openableImage(decoded.databaseBytes));
    try{await assertDatabaseValid(database);if(decoded.manifest.databaseVersion<DATABASE_VERSION)await migrateDatabase(database);await assertDatabaseValid(database);this.checked=checked;return{decoded,database,preview:previewFromManifest(decoded.manifest,checked.encryptedBytes)};}catch(cause){await database.closeAsync();throw cause;}
  }

  private async buildPackage(password:string,label:string,report:BackupProgress):Promise<BuiltPackage>{
    const backupId=Crypto.randomUUID(),createdAt=new Date().toISOString(),preferences=await readPreferences();
    report('pack');await pause();
    const archive=await createBackupArchive(this.db,preferences,backupId,createdAt);
    const bytes=await encryptBackupBytes(archive.bytes,password,{randomBytes:size=>Crypto.getRandomBytes(size),onProgress:report});
    if(!FileSystem.documentDirectory)throw new Error('Permanent app storage is unavailable.');
    const directory=`${FileSystem.documentDirectory}backups/`;await FileSystem.makeDirectoryAsync(directory,{intermediates:true});
    const stamp=createdAt.replace(/[:.]/g,'-'),filename=`DROMEX-${isTestApp?'TEST-':''}${label}-${stamp}.dromexbackup`,localUri=`${directory}${filename}`;
    // The finished file is written as raw bytes (no base64 text), then renamed into place.
    await writeBytes(`${localUri}.partial`,bytes);
    await FileSystem.deleteAsync(localUri,{idempotent:true});await FileSystem.moveAsync({from:`${localUri}.partial`,to:localUri});
    return{filename,localUri,preview:previewFromManifest(archive.manifest,bytes.length)};
  }
}

/** DEC-737. Here and not only on the page, so that no other way leads around it. */
function onlyInTheRealApp(){if(isTestApp)throw new Error(NO_BACKUPS_HERE);}

const reporter=(listener?:BackupProgressListener):BackupProgress=>(step,fraction)=>listener?.({step,fraction});

async function assertDatabaseValid(db:SQLiteDatabase){
  const integrity=await db.getFirstAsync<Record<string,string>>('PRAGMA integrity_check');if(!integrity||!Object.values(integrity).includes('ok'))throw new Error('The backup database failed its integrity check.');
  const foreignKeys=await db.getAllAsync<Record<string,unknown>>('PRAGMA foreign_key_check');if(foreignKeys.length)throw new Error('The backup contains broken record relationships.');
}

async function readPreferences():Promise<Array<[string,string]>>{const keys=(await Storage.getAllKeys()).filter(key=>key.startsWith('dromex.')).sort();const pairs=await Storage.multiGet(keys);return pairs.filter((value):value is [string,string]=>value[1]!==null).map(([key,value]):[string,string]=>[key,value]);}
async function replacePreferences(values:Array<[string,string]>){const current=(await Storage.getAllKeys()).filter(key=>key.startsWith('dromex.'));if(current.length)await Storage.multiRemove(current);if(values.length)await Storage.multiSet(values);}

async function chooseDestination(){if(!FileSystem.StorageAccessFramework)throw new Error('Folder selection is unavailable on this device.');const permission=await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();if(!permission.granted)throw new Error('No backup folder was selected. Nothing was changed.');return permission.directoryUri;}
/** Reads the chosen backup file as bytes; a read problem is reported in plain words. */
async function readSelectedBackup(uri:string){try{return await readBytes(uri);}catch(cause){if(cause instanceof Error&&cause.message.includes('backup'))throw cause;throw new Error('DROMEX could not read the selected backup file.');}}
async function shareToAppleFiles(localUri:string){if(Platform.OS!=='ios')throw new Error('This backup destination is unavailable on this device.');if(!await Sharing.isAvailableAsync())throw new Error('Apple Files sharing is unavailable on this device.');await Sharing.shareAsync(localUri,{UTI:'public.data'});return localUri;}
