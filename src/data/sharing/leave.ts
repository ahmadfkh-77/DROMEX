import type {SQLiteDatabase} from 'expo-sqlite';

import {WAITING_FROM} from './waitingNumbers';

/** DEC-734. What a device needs that shares no longer: its own counting. */

const TABLES=['sharing_state','sharing_notes','sharing_base','sharing_packets','sharing_versions','sharing_logos','sharing_photos','sharing_photo_notes'];

/**
 * A database that comes out of a backup file shares with nobody, because what happened on the server since then is not
 * in it. Its records stay as they are. A number that still waits comes when the device shares again.
 */
export async function leaveSharing(db:SQLiteDatabase):Promise<void>{
  const shared=await db.getFirstAsync('SELECT 1 AS yes FROM sharing_state');
  await db.withTransactionAsync(async()=>{
    for(const table of TABLES)await db.runAsync(`DELETE FROM ${table}`);
    if(shared)await countAfterServer(db);
  });
}

/** While a device shares, the server counts. From here on the device does it again, after the highest number there is. */
async function countAfterServer(db:SQLiteDatabase):Promise<void>{
  const next=new Map<string,number>();
  const highest=async(sql:string,form:RegExp,use:(...parts:string[])=>[string,number]|null)=>{
    for(const {number} of await db.getAllAsync<{number:string}>(sql)){
      const parts=form.exec(number),found=parts&&use(...parts.slice(1));
      if(found)next.set(found[0],Math.max(next.get(found[0])??0,found[1]+1));
    }
  };

  // ASP-00007. A series that still has loads of the older form ASP-2026-007 goes on after all of them (DEC-504).
  for(const {prefix,loads} of await db.getAllAsync<{prefix:string;loads:number}>('SELECT prefix,COUNT(*) AS loads FROM load_number_issues GROUP BY prefix'))next.set(prefix,Number(loads)+1);
  await highest('SELECT load_number AS number FROM loads WHERE load_number IS NOT NULL',/^([A-Z]+)-(\d{5,12})$/,(prefix,number)=>[prefix!,Number(number)]);
  for(const [prefix,number] of next)await db.runAsync(`INSERT INTO load_number_counters (prefix_key,year,next_number) VALUES (?,0,?)
    ON CONFLICT(prefix_key,year) DO UPDATE SET next_number=MAX(next_number,excluded.next_number)`,prefix,number);

  next.clear();
  const own=await db.getAllAsync<Record<string,string>>('SELECT customer_invoice_prefix,customer_statement_prefix,supplier_bill_prefix,supplier_statement_prefix FROM business_document_settings');
  const prefixes=new Set([...own.flatMap(row=>Object.values(row)),...(await db.getAllAsync<{prefix_key:string}>('SELECT prefix_key FROM business_document_counters')).map(row=>row.prefix_key)]);
  await highest('SELECT document_number AS number FROM business_documents WHERE document_number IS NOT NULL',/^([A-Z]+)-([2-9]\d{3})-(\d{1,12})$/i,(prefix,year,number)=>prefixes.has(prefix!.toUpperCase())?[`${prefix!.toUpperCase()} ${year}`,Number(number)]:null);
  await highest('SELECT draft_number AS number FROM business_documents',/^DRAFT-(\d{1,12})$/,number=>['DRAFT 0',Number(number)]);
  for(const [series,number] of next){
    const[prefix,year]=series.split(' ') as [string,string];
    await db.runAsync(`INSERT INTO business_document_counters (prefix_key,year,next_number) VALUES (?,?,?)
      ON CONFLICT(prefix_key,year) DO UPDATE SET next_number=MAX(next_number,excluded.next_number)`,prefix,Number(year),number);
  }

  for(const [counters,batches] of [['fuel_batch_counters','fuel_batches'],['bitumen_batch_counters','bitumen_batches']])
    await db.runAsync(`INSERT INTO ${counters} (year,next_number) SELECT year,MAX(sequence)+1 FROM ${batches} WHERE sequence<${WAITING_FROM} GROUP BY year
      ON CONFLICT(year) DO UPDATE SET next_number=MAX(next_number,excluded.next_number)`);
  await db.runAsync(`UPDATE stock_items SET next_number=MAX(next_number,COALESCE((SELECT MAX(b.sequence)+1 FROM stock_batches b WHERE b.item_id=stock_items.item_id AND b.sequence<${WAITING_FROM}),1))`);

  next.clear();
  await highest('SELECT purchase_number AS number FROM quarry_purchases',/^SUP-(?:\d{8}-\w+-)?(\d{5,12})$/,number=>['supplier loads',Number(number)]);
  await highest('SELECT document_number AS number FROM quick_text_documents',/^QT-(?:\d{8}-\w+-)?(\d{5,12})$/,number=>['texts',Number(number)]);
  await db.runAsync("UPDATE device_state SET next_quarry_sequence=MAX(next_quarry_sequence,?),next_quick_text_sequence=MAX(next_quick_text_sequence,?) WHERE id='local'",next.get('supplier loads')??1,next.get('texts')??1);
}
