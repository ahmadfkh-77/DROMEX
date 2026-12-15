export type BackupRecordCounts = Record<string, number>;

export type BackupPreview = {
  backupId: string;
  createdAt: string;
  appVersion: string;
  databaseVersion: number;
  recordCounts: BackupRecordCounts;
  mediaCount: number;
  preferenceCount: number;
  encryptedBytes: number;
};

export type SelectedBackup = {
  uri: string;
  name: string;
};

export type BackupExportResult = {
  filename: string;
  localUri: string;
  destinationUri: string;
  preview: BackupPreview;
};

export type RestoreResult = {
  preview: BackupPreview;
  safetyBackupFilename: string;
  safetyBackupLocalUri: string;
  safetyBackupDestinationUri: string;
};

/** Tables whose record counts a backup manifest and its restore preview show. Every name must exist in the current schema. */
export const BACKUP_COUNT_TABLES: readonly string[] = ['loads','projects','customers','daily_project_reports','quarry_purchases','waste_dumps','fuel_movements','opening_balances','account_payments','payment_entries','schedule_tasks','pavement_calculations','walls','wall_consumptions','project_issues','project_media','quick_text_documents','suppliers','driver_profiles','truck_profiles','machine_profiles','catalog_items','custom_directories','custom_directory_entries','supervisors','business_documents','business_document_records','document_signers','load_number_series','fuel_batches','fuel_stations','project_company_profile','load_versions','stock_items','stock_batches','stock_use','stock_rules','contract_items','contract_item_materials','contract_item_adjustments','contract_item_history','contract_item_site_entries','contract_whole_targets','contract_whole_target_history','contract_general_moves'];

/** What a long backup or restore is doing right now; `fraction` (0 to 1) is only known for the password step. */
export type BackupProgressUpdate = {
  step: 'read' | 'unlock' | 'password' | 'unpack' | 'pack' | 'encrypt' | 'decrypt' | 'save';
  fraction?: number;
};
export type BackupProgressListener = (progress: BackupProgressUpdate) => void;

export function backupProgressText({step,fraction}:BackupProgressUpdate):string{
  switch(step){
    case 'read':return 'Reading the backup file…';
    case 'unlock':return `Checking your password… ${Math.floor((fraction??0)*100)}%`;
    case 'password':return `Protecting with your password… ${Math.floor((fraction??0)*100)}%`;
    case 'unpack':return 'Opening records and photos…';
    case 'pack':return 'Collecting records and photos…';
    case 'encrypt':return 'Encrypting…';
    case 'decrypt':return 'Decrypting…';
    case 'save':return 'Saving the file…';
  }
}
