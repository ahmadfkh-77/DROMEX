import { PART_OF } from '../central/tables.ts';

/**
 * What a save did, in plain words (DEC-582, DEC-741). A save can hold many
 * rows; the page shows one line for it, about the record that matters most.
 *
 * Pure: it is given what `dromex_change` keeps and asks nobody. Never a whole
 * record: for a new one a few facts, for a changed one only what is different.
 * Drawings, lists and the numbers of other records are never shown.
 */

export type Json = Readonly<Record<string, unknown>>;
export interface ChangedRecord {
  table: string;
  id: string;
  kind: 'added' | 'changed' | 'removed';
  before: Json | null;
  after: Json | null;
}

/** Text, or a moment or day, which the page writes in the reader's own time. `dayOf`: the day of that moment. */
export type Shown = string | { at: string } | { dayOf: string } | { day: string };
export type Tone = 'good' | 'edit' | 'stop' | 'calm';
export interface Words {
  tag: string;
  tone: Tone;
  title: string;
  sub: Shown[];
  facts: Array<[label: string, value: Shown]>;
  changes: Array<[label: string, before: Shown, now: Shown]>;
}
export interface SaveWords extends Words {
  /** The date the new record itself carries, which can be another day than the one it was typed on. Also one of the facts, as `dayOf`. */
  ownDay: string | null;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '');
const from = (row: Json, ...columns: string[]): string => columns.map((column) => text(row[column])).find((value) => value !== '') ?? '';
/** On one line, and not longer than a line. */
const short = (value: string, most: number) => {
  const line = value.replaceAll(/\s+/g, ' ').trim();
  return line.length > most ? `${line.slice(0, most)}…` : line;
};
const LONGEST = 200;
const LONGEST_NAME = 80;
const capital = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

// -- What each table is called -------------------------------------------------

interface Kind {
  word: string;
  /** What it is about, under the title. */
  about?: readonly string[];
}

/** In the order in which they matter: the first of these in a save gives the line its name. */
const KINDS: ReadonlyArray<readonly [table: string, kind: Kind]> = [
  ['account_payments', { word: 'Payment', about: ['method', 'reference'] }],
  ['payment_entries', { word: 'Payment' }],
  ['business_documents', { word: 'Document', about: ['party_name'] }],
  ['opening_balances', { word: 'Opening balance', about: ['party_type'] }],

  ['loads', { word: 'Load', about: ['customer_name', 'item_name'] }],
  ['quarry_purchases', { word: 'Supplier load', about: ['supplier_name', 'item_name'] }],
  ['fuel_movements', { word: 'Fuel', about: ['project_name', 'company_site_name'] }],
  ['bitumen_fills', { word: 'Bitumen fill', about: ['project_name', 'company_site_name'] }],
  ['bitumen_batches', { word: 'Bitumen batch', about: ['supplier_name', 'grade_name'] }],
  ['stock_batches', { word: 'Stock batch', about: ['supplier_name'] }],
  ['fuel_batches', { word: 'Diesel batch', about: ['supplier_name'] }],
  ['batch_closures', { word: 'Finished batch', about: ['batch_kind'] }],
  ['waste_dumps', { word: 'Waste dump', about: ['truck_plate', 'dump_location'] }],
  ['daily_project_reports', { word: 'Daily report', about: ['work_date'] }],
  ['daily_attendance', { word: 'Attendance', about: ['work_date'] }],
  ['wall_consumptions', { word: 'Wall material', about: ['material_type', 'used_on'] }],
  ['construction_lifts', { word: 'Lift' }],
  ['foundation_composition_records', { word: 'Foundation material', about: ['recorded_on'] }],
  ['wall_base_composition_records', { word: 'Wall base material', about: ['recorded_on'] }],
  ['pavement_calculations', { word: 'Pavement calculation' }],
  ['project_issues', { word: 'Issue', about: ['priority'] }],
  ['quick_text_documents', { word: 'Quick text', about: ['customer_name'] }],

  ['projects', { word: 'Project', about: ['location'] }],
  ['contract_items', { word: 'Quantity target' }],
  ['contract_whole_targets', { word: 'Target of the whole project' }],
  ['contract_item_site_entries', { word: 'Quantity on site', about: ['entry_date'] }],
  ['contract_item_adjustments', { word: 'Quantity target adjusted' }],
  ['schedule_tasks', { word: 'Scheduled work', about: ['start_date'] }],
  ['construction_sections', { word: 'Section' }],
  ['walls', { word: 'Wall' }],
  ['wall_bases', { word: 'Wall base' }],
  ['foundations', { word: 'Foundation' }],

  ['customers', { word: 'Customer' }],
  ['suppliers', { word: 'Supplier' }],
  ['driver_profiles', { word: 'Person', about: ['person_role', 'job_title'] }],
  ['truck_profiles', { word: 'Truck', about: ['make_model'] }],
  ['machine_profiles', { word: 'Machine', about: ['machine_type'] }],
  ['catalog_items', { word: 'Item' }],
  ['categories', { word: 'Category' }],
  ['measurement_units', { word: 'Unit' }],
  ['conversion_options', { word: 'Conversion' }],
  ['company_sites', { word: 'Company site' }],
  ['consulting_agencies', { word: 'Consulting agency' }],
  ['supervisors', { word: 'Supervisor', about: ['job_title'] }],
  ['document_signers', { word: 'Signer', about: ['job_title'] }],
  ['custom_directory_entries', { word: 'Directory entry' }],
  ['custom_directories', { word: 'Directory' }],
  ['fuel_stations', { word: 'Fuel station', about: ['location'] }],
  ['stock_items', { word: 'Stock item' }],
  ['stock_rules', { word: 'Stock rule' }],
  ['bitumen_grades', { word: 'Bitumen grade' }],
  ['bitumen_item_rules', { word: 'Bitumen rule' }],
  ['load_number_series', { word: 'Load number series' }],
  ['party_billing_contacts', { word: 'Billing contact' }],
  ['wall_concrete_purposes', { word: 'Concrete purpose' }],
  ['waste_counter_presets', { word: 'Waste counter', about: ['material_type'] }],

  ['company_settings', { word: 'Company details' }],
  ['project_company_profile', { word: 'Company header' }],
  ['business_document_settings', { word: 'Settings of the documents' }],
  ['tax_settings', { word: 'VAT setting' }],
  ['fuel_batch_settings', { word: 'Setting of the diesel batches' }],
  ['bitumen_settings', { word: 'Setting of the bitumen batches' }],
  ['steel_settings', { word: 'Setting of the steel' }],

  ['fuel_price_history', { word: 'Fuel price', about: ['fuel_type'] }],
  ['load_company_name_updates', { word: 'Company name on old loads' }],
  ['bitumen_adjustments', { word: 'Bitumen measured' }],
  ['stock_use_overrides', { word: 'Use of stock corrected' }],
  ['stock_rule_versions', { word: 'Amounts of a stock rule' }],
  // What the app writes down next to another record. They give a line its name only when nothing else is in it.
  ['fuel_allocation_events', { word: 'Diesel moved between batches' }],
  ['contract_item_history', { word: 'Quantity target' }],
  ['contract_whole_target_history', { word: 'Target of the whole project' }],
  ['document_signer_events', { word: 'Signer' }],
  ['load_versions', { word: 'Earlier version of a load' }],
  ['load_number_issues', { word: 'Load number' }],
];
const KIND = new Map(KINDS);
/** The lowest first. */
export const RANKS: Readonly<Record<string, number>> = Object.fromEntries(KINDS.map(([table], at) => [table, at]));
/** From here on a row only stands next to another record, and is not counted. */
export const SIDE_RANK = RANKS['fuel_allocation_events']!;
/** A line about one of these is about money, and not about a record of the work. */
export const MONEY_TABLES: readonly string[] = ['account_payments', 'payment_entries', 'business_documents', 'opening_balances', 'fuel_price_history'];
/** A line where one of these is different is about money too. */
export const PRICE_COLUMNS: readonly string[] = ['unit_price_usd_cents', 'price_usd_cents', 'price_per_litre_usd_cents', 'default_receipt_price_usd_cents'];

/** The tables somebody means who types this word. */
export function tablesCalled(typed: string): string[] {
  const word = typed.trim().toLowerCase();
  return word === '' ? [] : KINDS.filter(([, { word: name }]) => name.toLowerCase().includes(word)).map(([table]) => table);
}

const NAMES = [
  'load_number', 'purchase_number', 'batch_number', 'document_number', 'draft_number', 'plate', 'name', 'name_en', 'display_name', 'billing_name', 'legal_name',
  'title', 'label', 'reference', 'party_name', 'subject_name', 'company_name', 'load_item_name', 'item_name', 'truck_name', 'material_type',
];
const FUEL: Record<string, string> = { gauge: 'Tank reading', delivery: 'Fuel delivery', fill: 'Fuel fill' };

/** A load that waits for its number, or an old one, has none to show. */
const ownName = (row: Json) => {
  const column = NAMES.find((each) => text(row[each]) !== '');
  const name = column === undefined ? '' : String(shown(column, row[column]));
  return /^waiting/i.test(name) ? '' : short(name, LONGEST_NAME);
};
function titleOf(table: string, row: Json, names: ReadonlyMap<string, string>): string {
  if (table === 'fuel_movements') {
    const what = FUEL[text(row['movement_type'])] ?? 'Fuel';
    return [what, short(from(row, 'equipment_name', 'supplier_name', 'fuel_station_name'), LONGEST_NAME)].filter(Boolean).join(' ');
  }
  const word = KIND.get(table)?.word ?? 'Record';
  if (table === 'account_payments' || table === 'payment_entries') {
    const amount = money(row['amount_usd_cents']);
    const party = short(from(row, 'party_name'), LONGEST_NAME);
    if (amount === '') return word;
    return party === '' ? `${word} of ${amount}` : `${amount} ${row['party_type'] === 'supplier' ? 'to' : 'from'} ${party}`;
  }
  if (table === 'opening_balances') return `${word} of ${short(from(row, 'party_name'), LONGEST_NAME) || 'an account'}`;
  if (table === 'daily_project_reports') return [word, names.get(`projects/${text(row['project_id'])}`)].filter(Boolean).join(' ');
  return [word, ownName(row)].filter(Boolean).join(' ');
}
/** What another record is called where one points to it. */
export const nameOfRow = (table: string, row: Json): string => (table === 'loads' ? '' : ownName(row)) || titleOf(table, row, new Map());

// -- Other records ------------------------------------------------------------

/** Columns that hold the number of another record, and the columns that already say its name. */
const POINTS: Readonly<Record<string, readonly [table: string, ...known: string[]]>> = {
  category_id: ['categories'], default_unit_id: ['measurement_units'], input_unit_id: ['measurement_units'], output_unit_id: ['measurement_units'],
  unit_id: ['measurement_units', 'unit_symbol', 'unit_name'], direct_unit_id: ['measurement_units', 'direct_unit_symbol'], conversion_id: ['conversion_options', 'conversion_name'],
  customer_id: ['customers', 'customer_name', 'party_name'], supplier_id: ['suppliers', 'supplier_name', 'party_name'], merged_into_id: ['customers'],
  project_id: ['projects', 'project_name'], parent_project_id: ['projects'], company_site_id: ['company_sites', 'company_site_name'], consulting_agency_id: ['consulting_agencies'],
  driver_profile_id: ['driver_profiles', 'driver_name'], truck_profile_id: ['truck_profiles', 'truck_plate', 'equipment_name'], truck_id: ['truck_profiles', 'truck_name'],
  equipment_id: ['machine_profiles', 'equipment_name'], group_id: ['custom_directories'], directory_id: ['custom_directories'], fuel_station_id: ['fuel_stations', 'fuel_station_name'],
  grade_id: ['bitumen_grades', 'grade_name'], item_id: ['catalog_items', 'item_name'], load_item_id: ['catalog_items', 'load_item_name'], stock_item_id: ['stock_items'],
  contract_item_id: ['contract_items'], whole_target_id: ['contract_whole_targets'], construction_section_id: ['construction_sections'], wall_id: ['walls'], foundation_id: ['foundations'],
  custom_purpose_id: ['wall_concrete_purposes', 'custom_purpose_label'], load_number_series_id: ['load_number_series', 'load_number_series_name'], load_id: ['loads', 'load_number'],
  base_id: ['wall_bases'], legacy_wall_id: ['walls'], series_id: ['load_number_series'], rule_id: ['stock_rules'], source_purchase_id: ['quarry_purchases'], quarry_purchase_id: ['quarry_purchases'],
  account_payment_id: ['account_payments'], opening_balance_id: ['opening_balances'], fuel_movement_id: ['fuel_movements'], delivery_movement_id: ['fuel_movements'], opening_gauge_movement_id: ['fuel_movements'],
  delivery_signer_id: ['document_signers'], header_signer_id: ['document_signers'], signer_id: ['document_signers'],
};
/** The column with the number of a record, where it is not `id`. */
export const KEY_OF: Readonly<Record<string, string>> = { stock_items: 'item_id' };
/** The same column name, for another kind of record. */
const POINTS_OF_ONE: Readonly<Record<string, string>> = { 'stock_batches.item_id': 'stock_items', 'bitumen_adjustments.batch_id': 'bitumen_batches', 'fuel_movements.batch_id': 'fuel_batches' };
function pointsTo(table: string, column: string, row: Json): string | null {
  const only = POINTS_OF_ONE[`${table}.${column}`];
  if (only !== undefined) return only;
  const [other, ...known] = POINTS[column] ?? [];
  return other === undefined || known.some((name) => name in row) ? null : other;
}

/** The other records whose names the words need. */
export function referencesOf(records: readonly ChangedRecord[]): Array<{ table: string; id: string }> {
  const found = new Map<string, { table: string; id: string }>();
  for (const { table, before, after } of records) {
    for (const row of [before, after]) {
      if (row === null) continue;
      for (const column of Object.keys(row)) {
        const other = pointsTo(table, column, row);
        const id = text(row[column]);
        if (other !== null && id !== '') found.set(`${other}/${id}`, { table: other, id });
      }
    }
  }
  return [...found.values()];
}

// -- Values -------------------------------------------------------------------

function money(cents: unknown): string {
  return typeof cents === 'number' ? `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 5 })}` : '';
}
const amount = (value: number, least = 0) => value.toLocaleString('en-US', { minimumFractionDigits: least, maximumFractionDigits: 3 });

const YES_NO = /^(is_|show_|show$|has_)|_enabled$|^(base_required|manual_override|vat_inclusive|details_included|show_signature_line)$/;
/** Their values are fixed words of the app, such as `per_unit`. */
const FIXED_WORDS = /^(status|kind|method|party_type|price_basis|vat_mode|destination_type|delivery_method|fuel_type|fuel_source|quantity_method|person_role|driver_role|priority|payment_status|signature_status|batch_kind|customer_type|system|foundation_mode|application_mode|selection_method|tracking_mode|total_mode|count_from|weight_source|material_type|concrete_purpose|material_key|belongs_to|movement_type|purpose|reason)$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/;

function shown(column: string, value: unknown): Shown {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number') {
    if (YES_NO.test(column)) return value === 0 ? 'No' : 'Yes';
    if (column.endsWith('_usd_cents')) return money(value);
    if (column.endsWith('_usd')) return money(value * 100);
    if (column.endsWith('_basis_points')) return `${amount(value / 100)}%`;
    return amount(value);
  }
  if (typeof value !== 'string') return '';
  if (DAY.test(value)) return { day: value };
  // The app keeps the day of a load as a moment of that day.
  if (MOMENT.test(value) && !Number.isNaN(Date.parse(value))) return /^(confirmed|arrived)_at$/.test(column) ? { dayOf: value } : { at: value };
  return short(FIXED_WORDS.test(column) && /^[a-z]+(_[a-z]+)*$/.test(value) ? capital(value.replaceAll('_', ' ')) : value, LONGEST);
}

const LABELS: Readonly<Record<string, string>> = {
  confirmed_at: 'Date', arrived_at: 'Date', is_enabled: 'In use', is_default: 'The usual one', is_own_company: 'Your own company', custom_purpose_label: 'Purpose of your own', make_model: 'Make and model',
  problems_delays_incidents: 'Problems, delays, incidents', weather_site_conditions: 'Weather and site', company_tax_vat_number: 'Company VAT number', project_media: 'Photos', unit_price_usd_cents: 'Unit price', price_usd_cents: 'Price', price_per_litre_usd_cents: 'Price for one litre', default_receipt_price_usd_cents: 'Usual price',
  final_total_usd_cents: 'Total', total_usd_cents: 'Total', subtotal_usd_cents: 'Before VAT', vat_amount_usd_cents: 'VAT', vat_rate_basis_points: 'VAT rate', vat_basis_points: 'VAT rate',
  vat_mode: 'VAT', price_basis: 'Price is', amount_usd_cents: 'Amount', original_amount_usd_cents: 'Amount', billed_quantity: 'Quantity', quantity_cubic_metres: 'Quantity', direct_quantity: 'Quantity typed',
  converted_quantity: 'Quantity after conversion', truck_plate: 'Truck', plate: 'Plate', driver_name: 'Driver', equipment_name: 'Filled into', status: 'State', is_active: 'In use', litres: 'Litres',
  output_unit_symbol: 'Unit', unit_symbol: 'Unit', direct_unit_symbol: 'Unit typed', driver_profile_id: 'Driver', truck_profile_id: 'Truck', truck_id: 'Truck', group_id: 'Group', merged_into_id: 'Joined with',
  parent_project_id: 'Main project', default_unit_id: 'Usual unit', load_number_series_id: 'Load number series', load_number_series_name: 'Load number series', contract_item_id: 'Quantity target',
  whole_target_id: 'Target of the whole project', tax_vat_number: 'VAT number', email: 'Email address', loads_enabled: 'For loads', quarry_enabled: 'For supplier loads', daily_reports_enabled: 'For daily reports',
  fuel_movement_id: 'Fuel', delivery_movement_id: 'Fuel delivery', opening_gauge_movement_id: 'Tank reading at the start', base_id: 'Wall base', legacy_wall_id: 'Wall', source_purchase_id: 'Supplier load', quarry_purchase_id: 'Supplier load',
  account_payment_id: 'Payment', series_id: 'Load number series', rule_id: 'Stock rule', batch_id: 'Batch', company_site_id: 'Company site', supplier_ticket_number: 'Ticket', ticket_number: 'Ticket', person_role: 'Role', driver_role: 'Role', signature_json: 'Signature',
  supplier_signature_json: 'Signature of the supplier', workers_json: 'Workers', drivers_json: 'Drivers', truck_plates_json: 'Trucks', machines_json: 'Machines', materials_json: 'Materials', safety_json: 'Safety',
  operators_json: 'Operators', supervisor_signoffs_json: 'Signatures of the supervisors', consultant_signature_json: 'Signature of the consultant', area_sections_json: 'Sections', diameters_json: 'Diameters',
  lines_json: 'Amounts', custom_resources_json: 'More resources', logo_uri: 'Logo', company_logo_uri: 'Logo', ministry_logo_uri: 'Logo of the ministry',
  business_document_records: 'Records on the document', contract_item_materials: 'Materials', daily_attendance_places: 'Places', wall_layers: 'Layers', bitumen_fill_portions: 'Batches it came from',
};
const UNITS: ReadonlyArray<readonly [end: string, unit: string]> = [
  ['_usd_cents', ''], ['_usd', ''], ['_basis_points', ''], ['_json', ''], ['_id', ''], ['_kg_m2', 'kg/m²'], ['_t_m3', 't/m³'], ['_kg_m3', 'kg/m³'], ['_m3', 'm³'], ['_m2', 'm²'], ['_mm', 'mm'],
  ['_kg', 'kg'], ['_m', 'm'], ['_litres', 'litres'], ['_percent', '%'], ['_en', 'English'], ['_ar', 'Arabic'],
];
export function labelOf(column: string): string {
  const known = LABELS[column];
  if (known !== undefined) return known;
  const [end, unit] = UNITS.find(([ending]) => column.endsWith(ending)) ?? ['', ''];
  const words = capital(column.slice(0, column.length - end.length).replaceAll('_', ' '));
  return unit === '' ? words : `${words} (${unit})`;
}

/** Said in another way, worked out by the app, or of no use to a person. */
const LEFT_OUT = /^(id|created_at|updated_at|entered_at|cancelled_at|cancellation_reason|cancelled_reason|issued_at|closed_at|signature_updated_at|position|display_order|sequence|year|prefix_key|label_key|name_key|name_en_key|record_key|next_number|is_archived|load_number|transaction_number)$|_history_json$|^(snapshot|changes|before|after|details|issuer|recipient|terms|signer|totals)_json$|_offsets_json$|_calc_/;
/** The parts of a record, and long lists and drawings: only that they changed. */
const onlyThat = (column: string) => column.endsWith('_json') || column.endsWith('logo_uri') || PART_OF[column] !== undefined;

function changesOf({ table, before, after }: ChangedRecord, names: ReadonlyMap<string, string>): Words['changes'] {
  if (before === null || after === null) return [];
  const found: Words['changes'] = [];
  for (const column of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const [was, is] = [before[column] ?? null, after[column] ?? null];
    if (LEFT_OUT.test(column) || JSON.stringify(was) === JSON.stringify(is)) continue;
    if (onlyThat(column)) {
      found.push([labelOf(column), '', 'Changed']);
      continue;
    }
    if (column.endsWith('_id')) {
      const other = pointsTo(table, column, { ...before, ...after });
      if (other === null) continue;
      const name = (id: unknown) => (text(id) === '' ? '' : (names.get(`${other}/${text(id)}`) ?? 'A record that is not there any more'));
      found.push([labelOf(column), name(was), name(is)]);
    } else found.push([labelOf(column), shown(column, was), shown(column, is)]);
  }
  return found.slice(0, 25);
}

// -- The line -----------------------------------------------------------------

/** For a new record, or one that is gone. The date the record itself carries stands first. */
const FACTS = [
  'work_date', 'arrived_at', 'payment_date', 'issue_date', 'due_date', 'as_of_date', 'entry_date', 'start_date', 'end_date', 'litres', 'quantity', 'driver_name', 'truck_plate', 'plate',
  'unit_price_usd_cents', 'price_usd_cents', 'price_per_litre_usd_cents', 'final_total_usd_cents', 'total_usd_cents', 'original_amount_usd_cents', 'method', 'reference', 'invoice_number', 'supplier_ticket_number', 'ticket_number', 'notes',
];

function reasonOf(main: ChangedRecord, records: readonly ChangedRecord[]): string {
  const { before, after } = main;
  if (after === null) return '';
  if (isSet(after, 'cancelled_at') && !isSet(before ?? {}, 'cancelled_at')) return from(after, 'cancellation_reason', 'cancelled_reason');
  const written = after['correction_history_json'];
  if (before !== null && typeof written === 'string' && written !== before['correction_history_json']) {
    try {
      const last: unknown = (JSON.parse(written) as unknown[]).at(-1);
      const reason = text((last as Json | undefined)?.['reason']);
      if (reason !== '') return reason;
    } catch {
      // An unreadable history says nothing.
    }
  }
  const beside = records.find((record) => record !== main && record.kind === 'added' && (RANKS[record.table] ?? 0) >= SIDE_RANK && from(record.after ?? {}, 'reason') !== '');
  return from(beside?.after ?? {}, 'reason') || (main.kind === 'added' ? from(after, 'reason', 'price_override_reason') : '');
}

const isSet = (row: Json, column: string) => row[column] !== null && row[column] !== undefined;
const isCancelled = (row: Json) => isSet(row, 'cancelled_at') || /^cancell?ed$/i.test(text(row['status']));

function tagOf({ table, kind, before, after }: ChangedRecord): [string, Tone] {
  if (kind === 'added') return [table === 'account_payments' || table === 'payment_entries' ? 'Payment' : 'Added', 'good'];
  if (kind === 'removed') return ['Removed', 'stop'];
  const [was, is] = [before ?? {}, after ?? {}];
  if (isCancelled(is) !== isCancelled(was)) return isCancelled(is) ? ['Cancelled', 'stop'] : ['Active again', 'good'];
  const inUse = ['is_active', 'is_enabled'].find((column) => column in is && (is[column] === 0) !== (was[column] === 0));
  if (inUse !== undefined) return is[inUse] === 0 ? ['Switched off', 'stop'] : ['Switched on', 'good'];
  return ['Changed', 'edit'];
}

/** Not what the app only writes down next to another record. */
export const NOT_COUNTED: readonly string[] = ['payment_entries', ...Object.keys(RANKS).filter((table) => RANKS[table]! >= SIDE_RANK)];
const counts = (table: string) => !NOT_COUNTED.includes(table);
const byWeight = (one: ChangedRecord, other: ChangedRecord) => (RANKS[one.table] ?? 999) - (RANKS[other.table] ?? 999) || Number(one.kind !== 'added') - Number(other.kind !== 'added');

/** `count`: how many records the save had, without {@link NOT_COUNTED}; the given ones are the first of them. `names`: "table/id" of {@link referencesOf}. */
export function wordsForSave(records: readonly ChangedRecord[], count: number, names: ReadonlyMap<string, string>): SaveWords {
  const inOrder = [...records].sort(byWeight);
  const main = inOrder[0];
  if (main === undefined) return { tag: 'Changed', tone: 'edit', title: 'Something was saved', sub: [], facts: [], changes: [], ownDay: null };
  const row = main.after ?? main.before ?? {};
  const [tag, tone] = tagOf(main);
  // With a cancelled record the app sets more columns to nothing. Only the state says something.
  const all = changesOf(main, names);
  const changes = tag === 'Cancelled' || tag === 'Active again' ? all.filter(([label]) => label === labelOf('status')) : all;
  const priced = tag === 'Changed' && PRICE_COLUMNS.some((column) => (main.before?.[column] ?? null) !== (main.after?.[column] ?? null));
  const title = titleOf(main.table, row, names);

  const sub: Shown[] = (KIND.get(main.table)?.about ?? []).map((column) => shown(column, row[column])).filter((value) => value !== '' && value !== ownName(row));
  const quantity = row['billed_quantity'] ?? row['quantity_cubic_metres'];
  if (typeof quantity === 'number') sub.push([amount(quantity, 3), from(row, 'output_unit_symbol', 'unit_symbol')].filter(Boolean).join(' '));

  const facts: Words['facts'] = [];
  const own = main.kind === 'added' ? from(row, 'confirmed_at') : '';
  if (main.kind !== 'changed') {
    if (MOMENT.test(from(row, 'confirmed_at'))) facts.push([['loads', 'quarry_purchases'].includes(main.table) ? 'Date of the load' : 'Date', { dayOf: from(row, 'confirmed_at') }]);
    for (const column of FACTS) {
      const value = shown(column, row[column]);
      if (value !== '' && !(KIND.get(main.table)?.about ?? []).includes(column) && value !== ownName(row)) facts.push([labelOf(column), value]);
    }
  }
  const reason = reasonOf(main, inOrder);
  if (reason !== '') facts.push(['Reason that was typed', short(reason, LONGEST)]);
  const others = inOrder.slice(1).filter(({ table }) => counts(table));
  if (others.length > 0) {
    const named = [...new Set(others.map((record) => titleOf(record.table, record.after ?? record.before ?? {}, names)))].slice(0, 5);
    const left = count - (counts(main.table) ? 1 : 0) - named.length;
    facts.push(['Saved with it', named.join(', ') + (left > 0 ? ` and ${left} more` : '')]);
  }
  return { tag, tone, title: priced ? `Price of ${title.charAt(0).toLowerCase()}${title.slice(1)}` : title, sub, facts, changes, ownDay: MOMENT.test(own) ? own : null };
}
