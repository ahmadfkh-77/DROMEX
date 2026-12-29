/**
 * DEC-734. Which tables every device of the business has in common, and what stays on this device. The server has the
 * same list (web/apps/api/src/central/tables.ts); a test there compares the two, so a table added on one side only is
 * noticed.
 */

/** What happened. Only added to, never changed. */
const HISTORY=[
  'bitumen_adjustments','contract_item_adjustments','contract_item_history','contract_item_site_entries','contract_whole_target_history',
  'document_signer_events','fuel_allocation_events','fuel_price_history','load_company_name_updates','load_number_issues','load_versions',
  'stock_rule_versions','stock_use_overrides',
] as const;

/** Records a person makes or changes, and the history of them. */
const RECORDS=[
  'bitumen_grades','bitumen_item_rules','catalog_items','categories','company_sites','consulting_agencies','conversion_options','custom_directories',
  'custom_directory_entries','customers','document_signers','driver_profiles','fuel_stations','load_number_series','machine_profiles','measurement_units',
  'party_billing_contacts','stock_items','stock_rules','supervisors','suppliers','truck_profiles','wall_concrete_purposes','waste_counter_presets',
  'bitumen_settings','business_document_settings','company_settings','fuel_batch_settings','project_company_profile','steel_settings','tax_settings',
  'construction_sections','contract_items','contract_whole_targets','foundations','projects','schedule_tasks','wall_bases','walls',
  'batch_closures','bitumen_batches','bitumen_fills','construction_lifts','daily_attendance','daily_project_reports','foundation_composition_records',
  'fuel_batches','fuel_movements','loads','pavement_calculations','project_issues','quarry_purchases','quick_text_documents','stock_batches',
  'wall_base_composition_records','wall_consumptions','waste_dumps',
  'account_payments','business_documents','opening_balances','payment_entries',
  ...HISTORY,
] as const;

/** Rows that only exist inside another record. A change to one is a change of that record. */
export const PART_OF:Readonly<Record<string,{table:string;column:string}>>={
  bitumen_fill_portions:{table:'bitumen_fills',column:'fill_id'},
  business_document_records:{table:'business_documents',column:'document_id'},
  contract_item_materials:{table:'contract_items',column:'contract_item_id'},
  daily_attendance_places:{table:'daily_attendance',column:'attendance_id'},
  wall_layers:{table:'walls',column:'wall_id'},
};

/** Worked out from the other records. The result of the server counts on every device. */
export const WORKED_OUT:ReadonlySet<string>=new Set(['bitumen_use','fuel_batch_allocations','stock_use']);

/** Every table all devices have in common. */
export const SHARED_TABLES:readonly string[]=[...RECORDS,...Object.keys(PART_OF),...WORKED_OUT].sort();
const recordTables:ReadonlySet<string>=new Set(RECORDS);
/** The records that have a version of their own. */
export const isRecordTable=(table:string)=>recordTables.has(table);

/** A row in one of these never changes once it is there. */
export const ADDED_ONLY:ReadonlySet<string>=new Set([...HISTORY,'bitumen_fill_portions']);
/** The only parts of a record the app really takes away. Everything else is switched off or cancelled. */
export const MAY_BE_REMOVED:ReadonlySet<string>=new Set(['business_document_records','daily_attendance_places','wall_layers']);

/** The records every app makes by itself when it is new, before a person did anything. */
export const MADE_BY_THE_APP:Readonly<Record<string,readonly string[]>>={
  bitumen_grades:['bitumen_grade_60_70','bitumen_grade_80_100','bitumen_grade_emulsion','bitumen_grade_mc_70'],
  business_document_settings:['documents'],
  conversion_options:['conversion_kg_ton'],
  driver_profiles:['system_supplier_delivery_driver'],
  load_number_series:['series_load'],
  measurement_units:['unit_bundle','unit_kg','unit_m3','unit_metre','unit_piece','unit_ton'],
  steel_settings:['steel'],
  truck_profiles:['system_supplier_delivery_truck'],
};
/** The two of them that do not say when they were made; everything else in them is empty. */
const WHEN_NEW:Readonly<Record<string,Readonly<Record<string,string|number>>>>={
  business_document_settings:{customer_invoice_prefix:'INV',supplier_bill_prefix:'BILL',customer_statement_prefix:'CST',supplier_statement_prefix:'SST'},
  steel_settings:{density_kg_m3:7850,diameters_json:'[8,10,12,14,16,18,20,25,32]'},
};
/** Nobody changed this on this device since the app made it by itself. So it says nothing that the server does not know. */
export function isAsTheAppMadeIt(table:string,row:Readonly<Record<string,unknown>>):boolean{
  if(!MADE_BY_THE_APP[table]?.includes(String(row['id'])))return false;
  const asNew=WHEN_NEW[table];
  return asNew?Object.entries(row).every(([column,value])=>column==='id'||column==='updated_at'||value===(asNew[column]??null)):row['updated_at']===row['created_at'];
}

/** The server does not take these from a device at all. */
export const NEVER_SENT:ReadonlySet<string>=new Set(['fuel_batch_allocations','fuel_allocation_events']);

/** Lists of photo files on this device (DEC-719). They are never sent, and nothing that arrives touches them. */
export const PHOTO_COLUMNS:Readonly<Record<string,string>>={daily_project_reports:'photos_json',quarry_purchases:'photos_json'};

/** The path of a logo file on this device. Between devices the logo goes by its fingerprint. */
export const LOGO_COLUMNS:Readonly<Record<string,readonly string[]>>={
  business_documents:['logo_uri'],
  company_settings:['logo_uri','ministry_logo_uri'],
  loads:['company_logo_uri'],
  project_company_profile:['logo_uri'],
  quick_text_documents:['company_logo_uri'],
};

/** What only this device has, and why nothing of it is shared. */
export const DEVICE_TABLES:Readonly<Record<string,string>>={
  project_media:'photos stay on the device where they were added (DEC-719)',
  device_state:'the code and the own running numbers of this device',
  load_drafts:'one unfinished load, on this device only',
  sync_outbox:'the earlier list of changes; its entries are not complete records',
  cloud_sync_records:'the earlier cloud, which is switched off',
  cloud_sync_state:'the earlier cloud, which is switched off',
  bitumen_batch_counters:'counts on a device that does not share',
  business_document_counters:'counts on a device that does not share',
  fuel_batch_counters:'counts on a device that does not share',
  load_number_counters:'counts on a device that does not share',
  sharing_state:'how far this device is with sharing',
  sharing_notes:'the rows the save of this moment touched',
  sharing_base:'how the rows that wait look on the server',
  sharing_packets:'the saves that wait to be sent or answered',
  sharing_versions:'which version of each record this device has',
  sharing_logos:'which logo file belongs to which fingerprint',
  sharing_photos:'the photo lists of records that are put back in place',
  sharing_waited_loads:'loads made here before their number came, and the copies given away until then',
  sharing_photo_notes:'how many photos the other devices have of a record, never the photos',
};
