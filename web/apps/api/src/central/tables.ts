/**
 * Which of the phone's tables the server has, and what may happen to a record
 * in each (DEC-718, DEC-719).
 *
 * The server's business tables live in the schema `business` with the phone's
 * own table names, column names, links and rules. Whatever differs on purpose is
 * listed here, so `tests/integration/business-tables.test.ts` can compare the
 * two databases and refuse every other difference. A table or column that is
 * added on the phone and forgotten here fails that test.
 */

/**
 * - `list`, `settings`, `project`: edited. Something in use is switched off, not deleted.
 * - `work`: added once, then corrected or cancelled with a reason.
 * - `money`: added once, then only cancelled. An issued document never changes.
 * - `history`: only added to.
 * - `calculated`: worked out from the other records, and replaced when they change.
 */
export type RecordGroup = 'list' | 'settings' | 'project' | 'work' | 'money' | 'history' | 'calculated';

const GROUPS: Record<RecordGroup, readonly string[]> = {
  list: [
    'bitumen_grades', 'bitumen_item_rules', 'catalog_items', 'categories', 'company_sites', 'consulting_agencies',
    'conversion_options', 'custom_directories', 'custom_directory_entries', 'customers', 'document_signers',
    'driver_profiles', 'fuel_stations', 'load_number_series', 'machine_profiles', 'measurement_units',
    'party_billing_contacts', 'stock_items', 'stock_rules', 'supervisors', 'suppliers', 'truck_profiles',
    'wall_concrete_purposes', 'waste_counter_presets',
  ],
  settings: [
    'bitumen_settings', 'business_document_settings', 'company_settings', 'fuel_batch_settings',
    'project_company_profile', 'steel_settings', 'tax_settings',
  ],
  project: [
    'construction_sections', 'contract_item_materials', 'contract_items', 'contract_whole_targets', 'foundations',
    'projects', 'schedule_tasks', 'wall_bases', 'wall_layers', 'walls',
  ],
  work: [
    'batch_closures', 'bitumen_batches', 'bitumen_fill_portions', 'bitumen_fills', 'construction_lifts',
    'daily_attendance', 'daily_attendance_places', 'daily_project_reports', 'foundation_composition_records',
    'fuel_batches', 'fuel_movements', 'loads', 'pavement_calculations', 'project_issues', 'quarry_purchases',
    'quick_text_documents', 'stock_batches', 'wall_base_composition_records', 'wall_consumptions', 'waste_dumps',
  ],
  money: ['account_payments', 'business_document_records', 'business_documents', 'opening_balances', 'payment_entries'],
  history: [
    'bitumen_adjustments', 'contract_item_adjustments', 'contract_item_history', 'contract_item_site_entries',
    'contract_whole_target_history', 'document_signer_events', 'fuel_allocation_events', 'fuel_price_history',
    'load_company_name_updates', 'load_number_issues', 'load_versions', 'stock_rule_versions', 'stock_use_overrides',
  ],
  calculated: ['bitumen_use', 'fuel_batch_allocations', 'stock_use'],
};

/** Every business table on the server, and its group. */
export const BUSINESS_TABLES: Readonly<Record<string, RecordGroup>> = Object.fromEntries(
  Object.entries(GROUPS).flatMap(([group, tables]) => tables.map((table) => [table, group as RecordGroup])),
);

/** The phone's tables the server does not have, and why. */
export const STAYS_ON_THE_DEVICE: Readonly<Record<string, string>> = {
  project_media: 'photos stay on the device where they were added (DEC-719)',

  device_state: 'the device\'s own code and its own running numbers',
  load_drafts: 'one unfinished load, on this device only',
  sync_outbox: 'the device\'s own list of what still has to be sent',
  cloud_sync_records: 'the earlier cloud, which is switched off',
  cloud_sync_state: 'the earlier cloud, which is switched off',

  sharing_state: 'where this device is in the changes of the server (DEC-734)',
  sharing_notes: 'the rows of the save that is under way',
  sharing_base: 'what the server has, of rows a waiting save changed',
  sharing_packets: 'the saves that are not on the server yet',
  sharing_versions: 'which version of each record this device has',
  sharing_logos: 'which file on this device is which logo',
  sharing_photos: 'photos of a project that is not there for the moment',
  sharing_waited_loads: 'loads made here before their number came, and the copies given away until then',
  sharing_photo_notes: 'how many photos the other devices have of a record, never the photos',

  bitumen_batch_counters: 'the server counts in dromex_number_series',
  business_document_counters: 'the server counts in dromex_number_series',
  fuel_batch_counters: 'the server counts in dromex_number_series',
  load_number_counters: 'the server counts in dromex_number_series',
};

/** Columns of a business table the server does not have: lists of photo files on one device (DEC-719). */
export const PHOTO_COLUMNS: Readonly<Record<string, string>> = {
  daily_project_reports: 'photos_json',
  quarry_purchases: 'photos_json',
};

/**
 * Columns that hold the path of a logo file on the phone. On the server they
 * hold the fingerprint of the picture and link to `dromex_media`, so a path can
 * never get in.
 */
export const LOGO_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  business_documents: ['logo_uri'],
  company_settings: ['logo_uri', 'ministry_logo_uri'],
  loads: ['company_logo_uri'],
  project_company_profile: ['logo_uri'],
  quick_text_documents: ['company_logo_uri'],
};

/**
 * Declared as whole numbers on the phone, but they can hold a fraction: 143.551
 * cents a litre, 12.5 cubic metres. SQLite keeps the fraction; a whole-number
 * column on the server would not.
 */
export const HOLDS_FRACTIONS: ReadonlySet<string> = new Set([
  'fuel_batches.price_per_litre_usd_cents',
  'fuel_movements.price_per_litre_usd_cents',
  'fuel_price_history.price_per_litre_usd_cents',
  'quarry_purchases.quantity_cubic_metres',
]);

/** Rows that only exist inside another record. A change to one is a change of that record. */
export const PART_OF: Readonly<Record<string, { table: string; column: string }>> = {
  bitumen_fill_portions: { table: 'bitumen_fills', column: 'fill_id' },
  business_document_records: { table: 'business_documents', column: 'document_id' },
  contract_item_materials: { table: 'contract_items', column: 'contract_item_id' },
  daily_attendance_places: { table: 'daily_attendance', column: 'attendance_id' },
  wall_layers: { table: 'walls', column: 'wall_id' },
};

/** Where the app really deletes a row. Everywhere else it is switched off or cancelled. */
export const APP_DELETES: ReadonlySet<string> = new Set([
  'business_document_records', 'conversion_options', 'daily_attendance', 'daily_attendance_places',
  'measurement_units', 'project_company_profile', 'wall_layers', 'waste_counter_presets',
]);

/** Never changed after it is saved, although it is not in the history group. */
const NEVER_CHANGES: ReadonlySet<string> = new Set(['bitumen_fill_portions']);

export type BusinessRight = 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE';

/** What the running server may do with the rows of a business table. */
export function rightsFor(table: string): BusinessRight[] {
  const group = BUSINESS_TABLES[table];
  if (group === undefined) throw new Error(`"${table}" is not a business table.`);
  const rights: BusinessRight[] = ['SELECT', 'INSERT'];
  if (group !== 'history' && !NEVER_CHANGES.has(table)) rights.push('UPDATE');
  if (group === 'calculated' || APP_DELETES.has(table)) rights.push('DELETE');
  return rights;
}

/** The records that have a version of their own: not the parts of another record, and not what is worked out. */
export function isRecord(table: string): boolean {
  return BUSINESS_TABLES[table] !== undefined && BUSINESS_TABLES[table] !== 'calculated' && PART_OF[table] === undefined;
}
