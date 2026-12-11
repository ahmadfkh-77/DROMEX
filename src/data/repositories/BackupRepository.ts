import type {BackupExportResult,BackupPreview,BackupProgressListener,RestoreResult,SelectedBackup} from '../../domain/backup';

export interface BackupRepository {
  exportToSelectedFolder(password:string,onProgress?:BackupProgressListener):Promise<BackupExportResult>;
  selectBackup():Promise<SelectedBackup|null>;
  inspectBackup(source:SelectedBackup,password:string,onProgress?:BackupProgressListener):Promise<BackupPreview>;
  restoreBackup(source:SelectedBackup,password:string,safetyPassword:string,onProgress?:BackupProgressListener):Promise<RestoreResult>;
  /** Drops the unlocked backup kept in memory between Unlock & Preview and Restore. */
  forgetCheckedBackup():void;
}
