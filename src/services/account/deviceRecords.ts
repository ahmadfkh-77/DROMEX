import type {SQLiteDatabase} from 'expo-sqlite';

/** Every record the app saves is also noted in `sync_outbox`; the others are for a restored file whose notes are gone. */
const TABLES=['sync_outbox','loads','customers','projects','quarry_purchases','fuel_movements','waste_dumps','daily_project_reports'];

export async function holdsRecords(db:SQLiteDatabase):Promise<boolean>{
  const row=await db.getFirstAsync<{held:number}>(`SELECT ${TABLES.map(table=>`EXISTS(SELECT 1 FROM ${table})`).join(' OR ')} AS held`);
  return row?.held!==0;
}
