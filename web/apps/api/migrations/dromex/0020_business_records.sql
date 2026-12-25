-- DROMEX-owned migration 0020: the business records (DEC-718 (1), DEC-719).
--
-- The phone's own tables (its database version 74), with the same table names,
-- column names, IDs, links, "only once" rules and value rules, in a schema of
-- their own. Written from the phone's definition, and compared with it by
-- tests/integration/business-tables.test.ts, so a difference that is not named in
-- src/central/tables.ts fails there. Do not correct a rule here alone.
--
-- What is different on purpose:
-- - ten tables stay on the device: photos, and what belongs to one device only;
-- - the two lists of photo files in daily_project_reports and quarry_purchases
--   are left out;
-- - a logo column holds the fingerprint of the picture, not a path on a phone;
-- - four columns the phone calls whole numbers can hold a fraction, and do so
--   here as well;
-- - a wrong date, wrong JSON and a number that is no number are refused;
-- - dromex_position keeps the order in which the records came in, because the
--   app breaks a tie between equal times with it;
-- - links are checked at the end of a transaction, so records may arrive in any
--   order inside it.
--
-- Earlier migrations are unchanged and no existing row is rewritten.

CREATE SCHEMA business;

-- ---------------------------------------------------------------------------
-- 1. Values. The phone keeps dates, times and lists as text, and the app
--    compares and prints that text, so it stays text here. The order of "C" is
--    the phone's own order, letter by letter.
-- ---------------------------------------------------------------------------

CREATE DOMAIN business.day AS text COLLATE "C"
  CHECK (VALUE ~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$');

-- 2026-01-05T08:00:00.000Z, and the shorter ways the app has written a time.
CREATE DOMAIN business.moment AS text COLLATE "C"
  CHECK (VALUE ~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,9})?)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)?)?$');

CREATE DOMAIN business.clock AS text COLLATE "C"
  CHECK (VALUE ~ '^([01]\d|2[0-3]):[0-5]\d$');

-- Never jsonb: that would write a list or a signature differently from the phone.
CREATE DOMAIN business.json AS text
  CHECK (VALUE IS JSON);

-- The phone's own number format, so a value comes back bit for bit.
CREATE DOMAIN business.quantity AS double precision
  CHECK (VALUE > '-Infinity' AND VALUE < 'Infinity');

-- ---------------------------------------------------------------------------
-- 2. Lists: edited, and switched off instead of deleted once they are used.
-- ---------------------------------------------------------------------------

CREATE TABLE business.bitumen_grades (
  id text PRIMARY KEY,
  name text NOT NULL,
  name_key text NOT NULL UNIQUE,
  is_active integer NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.bitumen_item_rules (
  item_id text PRIMARY KEY,
  is_enabled integer NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
  aggregate_kg business.quantity NOT NULL CHECK (aggregate_kg > 0),
  bitumen_kg business.quantity NOT NULL CHECK (bitumen_kg > 0),
  count_from business.day NOT NULL,
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.catalog_items (
  id text PRIMARY KEY,
  category_id text NOT NULL,
  name text NOT NULL,
  internal_code text,
  description text,
  default_unit_id text,
  default_receipt_price_usd_cents bigint CHECK (default_receipt_price_usd_cents IS NULL OR default_receipt_price_usd_cents >= 0),
  loads_enabled integer NOT NULL DEFAULT 0 CHECK (loads_enabled IN (0, 1)),
  quarry_enabled integer NOT NULL DEFAULT 0 CHECK (quarry_enabled IN (0, 1)),
  daily_reports_enabled integer NOT NULL DEFAULT 0 CHECK (daily_reports_enabled IN (0, 1)),
  is_active integer NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  load_number_series_id text,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  CHECK (loads_enabled + quarry_enabled + daily_reports_enabled >= 1)
);

CREATE TABLE business.categories (
  id text PRIMARY KEY,
  name text NOT NULL,
  is_active integer NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.company_sites (
  id text PRIMARY KEY,
  name text NOT NULL,
  name_key text NOT NULL,
  is_active integer NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.consulting_agencies (
  id text PRIMARY KEY,
  name_en text NOT NULL,
  name_ar text,
  name_en_key text NOT NULL,
  is_active integer NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.conversion_options (
  id text PRIMARY KEY,
  name text NOT NULL,
  input_unit_id text NOT NULL,
  output_unit_id text NOT NULL,
  input_quantity business.quantity NOT NULL CHECK (input_quantity > 0),
  output_quantity business.quantity NOT NULL CHECK (output_quantity > 0),
  decimal_places integer NOT NULL CHECK (decimal_places BETWEEN 0 AND 6),
  is_active integer NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.custom_directories (
  id text PRIMARY KEY,
  name text NOT NULL,
  name_key text NOT NULL,
  description text,
  display_order integer NOT NULL DEFAULT 0,
  is_active integer NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  belongs_to text NOT NULL DEFAULT 'own' CHECK (belongs_to IN ('own', 'title', 'driver', 'operator', 'worker', 'truck', 'machine')),
  title text,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.custom_directory_entries (
  id text PRIMARY KEY,
  directory_id text NOT NULL,
  name text NOT NULL,
  name_key text NOT NULL,
  identifier text,
  notes text,
  display_order integer NOT NULL DEFAULT 0,
  is_active integer NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.customers (
  id text PRIMARY KEY,
  customer_type text NOT NULL CHECK (customer_type IN ('individual', 'company')),
  name text NOT NULL,
  phone text,
  email text,
  address text,
  tax_vat_number text,
  notes text,
  is_own_company integer NOT NULL DEFAULT 0 CHECK (is_own_company IN (0, 1)),
  is_active integer NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  merged_into_id text,
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  vat_mode text NOT NULL DEFAULT 'none' CHECK (vat_mode IN ('none', 'universal', 'custom')),
  vat_rate_basis_points integer CHECK (vat_rate_basis_points IS NULL OR vat_rate_basis_points BETWEEN 0 AND 10000),
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.document_signers (
  id text PRIMARY KEY,
  name text NOT NULL,
  name_key text NOT NULL UNIQUE,
  job_title text,
  department text,
  signature_json business.json NOT NULL DEFAULT '[]',
  signature_updated_at business.moment,
  is_active integer NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.driver_profiles (
  id text PRIMARY KEY,
  name text NOT NULL,
  phone text,
  license_number text,
  notes text,
  is_active integer NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  person_role text NOT NULL DEFAULT 'driver' CHECK (person_role IN ('worker', 'driver', 'operator')),
  job_title text,
  legacy_worker_id text,
  role_history_json business.json NOT NULL DEFAULT '[]',
  group_id text,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.fuel_stations (
  id text PRIMARY KEY,
  name text NOT NULL,
  name_key text NOT NULL,
  location text,
  notes text,
  is_active integer NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.load_number_series (
  id text PRIMARY KEY,
  prefix text NOT NULL CHECK (length(prefix) BETWEEN 2 AND 5 AND prefix ~ '^[A-Z]*$'),
  prefix_key text NOT NULL UNIQUE,
  display_name text NOT NULL,
  is_default integer NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  is_active integer NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  CHECK (is_default = 0 OR is_active = 1)
);

CREATE TABLE business.machine_profiles (
  id text PRIMARY KEY,
  name text NOT NULL,
  machine_type text,
  identifier text,
  notes text,
  is_active integer NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  group_id text,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.measurement_units (
  id text PRIMARY KEY,
  name text NOT NULL,
  symbol text NOT NULL,
  is_active integer NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.party_billing_contacts (
  id text PRIMARY KEY,
  party_type text NOT NULL CHECK (party_type IN ('customer', 'supplier')),
  customer_id text UNIQUE,
  supplier_id text UNIQUE,
  billing_name text,
  contact_person text,
  address text,
  phone text,
  email text,
  tax_registration_number text,
  company_registration_number text,
  notes text,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  CHECK ((party_type = 'customer' AND customer_id IS NOT NULL AND supplier_id IS NULL)
      OR (party_type = 'supplier' AND supplier_id IS NOT NULL AND customer_id IS NULL))
);

CREATE TABLE business.stock_items (
  item_id text PRIMARY KEY,
  item_name text NOT NULL,
  unit_symbol text NOT NULL,
  unit_name text NOT NULL,
  prefix text NOT NULL UNIQUE,
  next_number integer NOT NULL DEFAULT 1 CHECK (next_number > 0),
  is_active integer NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.stock_rules (
  id text PRIMARY KEY,
  load_item_id text NOT NULL UNIQUE,
  load_item_name text NOT NULL,
  unit_symbol text NOT NULL,
  is_enabled integer NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.supervisors (
  id text PRIMARY KEY,
  name text NOT NULL,
  name_key text NOT NULL,
  job_title text,
  signature_json business.json NOT NULL DEFAULT '[]',
  signature_updated_at business.moment,
  display_order integer NOT NULL DEFAULT 0,
  is_active integer NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.suppliers (
  id text PRIMARY KEY,
  name text NOT NULL,
  phone text,
  email text,
  address text,
  tax_vat_number text,
  notes text,
  is_active integer NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  vat_mode text NOT NULL DEFAULT 'none' CHECK (vat_mode IN ('none', 'universal', 'custom')),
  vat_rate_basis_points integer CHECK (vat_rate_basis_points IS NULL OR vat_rate_basis_points BETWEEN 0 AND 10000),
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.truck_profiles (
  id text PRIMARY KEY,
  plate text NOT NULL,
  make_model text,
  capacity_kg bigint CHECK (capacity_kg IS NULL OR capacity_kg > 0),
  owner_name text,
  notes text,
  is_active integer NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  group_id text,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.wall_concrete_purposes (
  id text PRIMARY KEY,
  label text NOT NULL CHECK (length(trim(label)) > 0),
  label_key text NOT NULL,
  created_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.waste_counter_presets (
  id text PRIMARY KEY,
  project_id text,
  company_site_id text,
  driver_profile_id text NOT NULL,
  truck_profile_id text NOT NULL,
  material_type text,
  dump_location text,
  notes text,
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  CHECK ((project_id IS NOT NULL AND company_site_id IS NULL) OR (project_id IS NULL AND company_site_id IS NOT NULL))
);

-- ---------------------------------------------------------------------------
-- 3. Settings: one row each.
-- ---------------------------------------------------------------------------

CREATE TABLE business.bitumen_settings (
  id text PRIMARY KEY CHECK (id = 'bitumen'),
  using_batch_id text,
  created_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.business_document_settings (
  id text PRIMARY KEY CHECK (id = 'documents'),
  legal_name text,
  trading_name text,
  address text,
  phone text,
  email text,
  website text,
  tax_registration_number text,
  company_registration_number text,
  currency_code text,
  bank_details text,
  payment_terms text,
  footer_note text,
  customer_invoice_prefix text NOT NULL DEFAULT 'INV',
  supplier_bill_prefix text NOT NULL DEFAULT 'BILL',
  customer_statement_prefix text NOT NULL DEFAULT 'CST',
  supplier_statement_prefix text NOT NULL DEFAULT 'SST',
  updated_at business.moment NOT NULL,
  delivery_signer_id text,
  delivery_signer_display text CHECK (delivery_signer_display IS NULL OR delivery_signer_display IN ('name_only', 'name_with_signature')),
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.company_settings (
  id text PRIMARY KEY CHECK (id = 'company'),
  company_name text NOT NULL,
  logo_uri text,
  address text,
  phone text,
  email text,
  tax_vat_number text,
  receipt_footer text,
  updated_at business.moment NOT NULL,
  ministry_name text,
  ministry_logo_uri text,
  consulting_agency_name text,
  ministry_name_ar text,
  consulting_agency_name_ar text,
  custom_header_en text,
  custom_header_ar text,
  registration_number text,
  header_signer_id text,
  header_signer_display text CHECK (header_signer_display IS NULL OR header_signer_display IN ('name_only', 'name_with_signature')),
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.fuel_batch_settings (
  id text PRIMARY KEY CHECK (id = 'batches'),
  started_at business.moment NOT NULL,
  created_at business.moment NOT NULL,
  using_batch_id text,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.project_company_profile (
  id text PRIMARY KEY CHECK (id = 'project'),
  customer_id text NOT NULL,
  logo_uri text,
  address text,
  phone text,
  email text,
  tax_vat_number text,
  registration_number text,
  receipt_footer text,
  signer_id text,
  signer_display text CHECK (signer_display IS NULL OR signer_display IN ('name_only', 'name_with_signature')),
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.steel_settings (
  id text PRIMARY KEY CHECK (id = 'steel'),
  density_kg_m3 business.quantity NOT NULL CHECK (density_kg_m3 > 0),
  diameters_json business.json NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.tax_settings (
  id text PRIMARY KEY CHECK (id = 'tax'),
  vat_rate_basis_points integer NOT NULL DEFAULT 0 CHECK (vat_rate_basis_points BETWEEN 0 AND 10000),
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

-- ---------------------------------------------------------------------------
-- 4. Projects and plans.
-- ---------------------------------------------------------------------------

CREATE TABLE business.construction_sections (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  name text NOT NULL CHECK (length(trim(name)) > 0),
  name_key text NOT NULL,
  location text,
  description text,
  created_at business.moment NOT NULL,
  updated_at business.moment,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.contract_item_materials (
  contract_item_id text NOT NULL,
  item_id text NOT NULL,
  item_name text NOT NULL,
  added_at business.moment NOT NULL,
  removed_at business.moment,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY (contract_item_id, item_id)
);

CREATE TABLE business.contract_items (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  name text NOT NULL,
  unit_id text NOT NULL,
  unit_symbol text NOT NULL,
  quantity business.quantity NOT NULL CHECK (quantity > 0),
  unit_price_usd_cents bigint CHECK (unit_price_usd_cents IS NULL OR unit_price_usd_cents >= 0),
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'complete')),
  completed_on business.day,
  cancelled_at business.moment,
  cancellation_reason text,
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  tracking_mode text NOT NULL DEFAULT 'automatic' CHECK (tracking_mode IN ('automatic', 'linked_manual', 'manual')),
  entries_segment integer NOT NULL DEFAULT 1,
  whole_target_id text,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  CHECK ((status = 'complete') = (completed_on IS NOT NULL))
);

CREATE TABLE business.contract_whole_targets (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  name text NOT NULL CHECK (length(trim(name)) > 0),
  unit_id text NOT NULL,
  unit_symbol text NOT NULL,
  total_mode text NOT NULL CHECK (total_mode IN ('sum', 'set')),
  set_quantity business.quantity CHECK (set_quantity IS NULL OR set_quantity > 0),
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'complete')),
  completed_on business.day,
  cancelled_at business.moment,
  cancellation_reason text,
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  CHECK ((total_mode = 'set') = (set_quantity IS NOT NULL)),
  CHECK ((status = 'complete') = (completed_on IS NOT NULL))
);

CREATE TABLE business.foundations (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  construction_section_id text NOT NULL,
  legacy_wall_id text,
  reference text NOT NULL CHECK (length(trim(reference)) > 0),
  location text,
  length_m business.quantity NOT NULL CHECK (length_m > 0),
  height_m business.quantity NOT NULL CHECK (height_m > 0),
  bottom_thickness_m business.quantity NOT NULL CHECK (bottom_thickness_m > 0),
  top_thickness_m business.quantity NOT NULL CHECK (top_thickness_m > 0),
  deduction_m3 business.quantity NOT NULL DEFAULT 0 CHECK (deduction_m3 >= 0),
  gross_volume_m3 business.quantity NOT NULL CHECK (gross_volume_m3 > 0),
  net_volume_m3 business.quantity NOT NULL CHECK (net_volume_m3 > 0 AND net_volume_m3 <= gross_volume_m3),
  material_type text CHECK (material_type IS NULL OR material_type IN ('ready_mix', 'site_mix', 'stone')),
  concrete_purpose text CHECK (concrete_purpose IS NULL OR concrete_purpose IN ('structural', 'filling', 'cyclopean_matrix', 'mortar', 'footing', 'coping')),
  custom_purpose_id text,
  custom_purpose_label text,
  quantity business.quantity CHECK (quantity IS NULL OR quantity > 0),
  quantity_unit text CHECK (quantity_unit IS NULL OR quantity_unit IN ('m3', 'tonnes')),
  manual_override integer NOT NULL DEFAULT 0 CHECK (manual_override IN (0, 1)),
  consumption_date business.day,
  status text NOT NULL CHECK (status IN ('planned', 'constructed', 'curing', 'cured')),
  constructed_on business.day,
  curing_started_on business.day,
  cured_on business.day,
  curing_note text,
  notes text,
  correction_history_json business.json NOT NULL DEFAULT '[]',
  foundation_mode text NOT NULL DEFAULT 'single' CHECK (foundation_mode IN ('single', 'composite')),
  stone_core_mode text CHECK (stone_core_mode IN ('simple', 'detailed')),
  stone_core_position_x business.quantity CHECK (stone_core_position_x IS NULL OR (stone_core_position_x >= 0 AND stone_core_position_x <= 1)),
  stone_core_position_y business.quantity CHECK (stone_core_position_y IS NULL OR (stone_core_position_y >= 0 AND stone_core_position_y <= 1)),
  stone_core_offsets_json business.json,
  created_at business.moment NOT NULL,
  updated_at business.moment,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  CHECK (constructed_on IS NULL OR curing_started_on IS NULL OR curing_started_on >= constructed_on),
  CHECK (curing_started_on IS NULL OR cured_on IS NULL OR cured_on >= curing_started_on),
  CHECK (status = 'planned' OR constructed_on IS NOT NULL),
  CHECK (status <> 'curing' OR curing_started_on IS NOT NULL),
  CHECK (status <> 'cured' OR cured_on IS NOT NULL),
  CHECK ((material_type IS NULL AND quantity IS NULL AND quantity_unit IS NULL)
      OR (material_type IS NOT NULL AND quantity IS NOT NULL AND quantity_unit IS NOT NULL))
);

CREATE TABLE business.projects (
  id text PRIMARY KEY,
  customer_id text NOT NULL,
  name text NOT NULL,
  location text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed')),
  start_date business.day,
  end_date business.day,
  notes text,
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  is_archived integer NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
  consulting_agency_id text,
  header_company text CHECK (header_company IS NULL OR header_company IN ('plant', 'project')),
  parent_project_id text,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.schedule_tasks (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  title text NOT NULL,
  start_date business.day NOT NULL,
  end_date business.day NOT NULL,
  priority text NOT NULL DEFAULT 'Normal' CHECK (priority IN ('Low', 'Normal', 'High', 'Urgent')),
  status text NOT NULL DEFAULT 'Planned' CHECK (status IN ('Planned', 'In Progress', 'Blocked', 'Completed')),
  responsible_person text,
  location text,
  notes text,
  completed_at business.moment,
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  CHECK (end_date >= start_date)
);

CREATE TABLE business.wall_bases (
  id text PRIMARY KEY,
  wall_id text NOT NULL,
  reference text NOT NULL CHECK (length(trim(reference)) > 0),
  location text,
  length_m business.quantity NOT NULL CHECK (length_m > 0),
  height_m business.quantity NOT NULL CHECK (height_m > 0),
  bottom_thickness_m business.quantity NOT NULL CHECK (bottom_thickness_m > 0),
  top_thickness_m business.quantity NOT NULL CHECK (top_thickness_m > 0),
  deduction_m3 business.quantity NOT NULL DEFAULT 0 CHECK (deduction_m3 >= 0),
  gross_volume_m3 business.quantity NOT NULL CHECK (gross_volume_m3 > 0),
  net_volume_m3 business.quantity NOT NULL CHECK (net_volume_m3 > 0 AND net_volume_m3 <= gross_volume_m3),
  material_type text NOT NULL CHECK (material_type IN ('ready_mix', 'site_mix', 'stone')),
  concrete_purpose text CHECK (concrete_purpose IN ('structural', 'filling', 'cyclopean_matrix', 'mortar', 'footing', 'coping')),
  custom_purpose_id text,
  custom_purpose_label text,
  quantity business.quantity NOT NULL CHECK (quantity > 0),
  quantity_unit text NOT NULL CHECK (quantity_unit IN ('m3', 'tonnes')),
  manual_override integer NOT NULL DEFAULT 0 CHECK (manual_override IN (0, 1)),
  consumption_date business.day,
  status text NOT NULL CHECK (status IN ('planned', 'constructed', 'curing', 'cured')),
  constructed_on business.day,
  curing_started_on business.day,
  cured_on business.day,
  curing_note text,
  notes text,
  correction_history_json business.json NOT NULL DEFAULT '[]',
  created_at business.moment NOT NULL,
  updated_at business.moment,
  foundation_mode text NOT NULL DEFAULT 'single' CHECK (foundation_mode IN ('single', 'composite')),
  stone_core_mode text CHECK (stone_core_mode IN ('simple', 'detailed')),
  stone_core_position_x business.quantity CHECK (stone_core_position_x IS NULL OR (stone_core_position_x >= 0 AND stone_core_position_x <= 1)),
  stone_core_position_y business.quantity CHECK (stone_core_position_y IS NULL OR (stone_core_position_y >= 0 AND stone_core_position_y <= 1)),
  stone_core_offsets_json business.json,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  CHECK (constructed_on IS NULL OR curing_started_on IS NULL OR curing_started_on >= constructed_on),
  CHECK (curing_started_on IS NULL OR cured_on IS NULL OR cured_on >= curing_started_on),
  CHECK (status = 'planned' OR constructed_on IS NOT NULL),
  CHECK (status <> 'curing' OR curing_started_on IS NOT NULL),
  CHECK (status <> 'cured' OR cured_on IS NOT NULL)
);

CREATE TABLE business.wall_layers (
  id text PRIMARY KEY,
  wall_id text NOT NULL,
  phase_order integer NOT NULL CHECK (phase_order >= 1),
  name text NOT NULL CHECK (length(trim(name)) > 0),
  material_key text,
  bottom_thickness_m business.quantity NOT NULL CHECK (bottom_thickness_m > 0),
  top_thickness_m business.quantity NOT NULL CHECK (top_thickness_m > 0),
  note text,
  created_at business.moment NOT NULL,
  updated_at business.moment,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.walls (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  name text NOT NULL,
  system text NOT NULL CHECK (system IN ('reinforced_concrete', 'rubble_masonry', 'cyclopean_concrete')),
  purpose text NOT NULL CHECK (purpose IN ('retaining', 'boundary', 'other')),
  length_m business.quantity NOT NULL CHECK (length_m > 0),
  height_m business.quantity NOT NULL CHECK (height_m > 0),
  bottom_thickness_m business.quantity NOT NULL CHECK (bottom_thickness_m > 0),
  top_thickness_m business.quantity NOT NULL CHECK (top_thickness_m > 0),
  deduction_m3 business.quantity NOT NULL DEFAULT 0 CHECK (deduction_m3 >= 0),
  allowance_percent business.quantity NOT NULL DEFAULT 0 CHECK (allowance_percent >= 0),
  net_volume_m3 business.quantity NOT NULL CHECK (net_volume_m3 > 0),
  planned_volume_m3 business.quantity NOT NULL CHECK (planned_volume_m3 > 0),
  notes text,
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  base_required integer NOT NULL DEFAULT 0 CHECK (base_required IN (0, 1)),
  foundation_id text,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

-- ---------------------------------------------------------------------------
-- 5. Daily work: added once, then corrected or cancelled with a reason.
-- ---------------------------------------------------------------------------

CREATE TABLE business.batch_closures (
  id text PRIMARY KEY,
  batch_kind text NOT NULL CHECK (batch_kind IN ('bitumen', 'diesel', 'stock')),
  batch_id text NOT NULL,
  closed_on business.day NOT NULL,
  closed_at business.moment NOT NULL,
  leftover business.quantity NOT NULL CHECK (leftover >= 0),
  reason text NOT NULL,
  created_at business.moment NOT NULL,
  reopened_at business.moment,
  reopen_reason text,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.bitumen_batches (
  id text PRIMARY KEY,
  batch_number text NOT NULL UNIQUE,
  year integer NOT NULL,
  sequence integer NOT NULL,
  arrived_at business.moment NOT NULL,
  delivered_kg business.quantity NOT NULL CHECK (delivered_kg > 0),
  grade_id text,
  grade_name text NOT NULL,
  supplier_id text,
  supplier_name text,
  invoice_number text,
  ticket_number text,
  price_basis text CHECK (price_basis IN ('per_ton', 'per_kg', 'whole')),
  price_usd_cents bigint,
  vat_basis_points integer,
  subtotal_usd_cents bigint,
  total_usd_cents bigint,
  notes text,
  status text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Cancelled')),
  cancellation_reason text,
  cancelled_at business.moment,
  correction_history_json business.json,
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  UNIQUE (year, sequence)
);

CREATE TABLE business.bitumen_fill_portions (
  id text PRIMARY KEY,
  fill_id text NOT NULL,
  batch_id text NOT NULL,
  kg business.quantity NOT NULL CHECK (kg > 0),
  price_per_kg_usd business.quantity,
  position integer NOT NULL DEFAULT 0,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.bitumen_fills (
  id text PRIMARY KEY,
  fill_date business.day NOT NULL,
  confirmed_at business.moment NOT NULL,
  truck_id text,
  truck_name text NOT NULL CHECK (length(trim(truck_name)) > 0),
  destination_type text NOT NULL CHECK (destination_type IN ('project', 'company_site', 'unassigned')),
  project_id text,
  project_name text,
  company_site_id text,
  company_site_name text,
  layer_note text,
  ticket_number text,
  notes text,
  total_kg business.quantity NOT NULL CHECK (total_kg > 0),
  status text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Cancelled')),
  cancellation_reason text,
  cancelled_at business.moment,
  created_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.construction_lifts (
  id text PRIMARY KEY,
  parent_type text NOT NULL CHECK (parent_type IN ('foundation', 'wall')),
  foundation_id text,
  wall_id text,
  sequence integer NOT NULL CHECK (sequence > 0),
  reference text NOT NULL CHECK (length(trim(reference)) > 0),
  start_elevation_m business.quantity NOT NULL,
  length_m business.quantity NOT NULL CHECK (length_m > 0),
  height_m business.quantity NOT NULL CHECK (height_m > 0),
  bottom_thickness_m business.quantity NOT NULL CHECK (bottom_thickness_m > 0),
  top_thickness_m business.quantity NOT NULL CHECK (top_thickness_m > 0),
  deduction_m3 business.quantity NOT NULL DEFAULT 0 CHECK (deduction_m3 >= 0),
  net_lift_volume_m3 business.quantity NOT NULL CHECK (net_lift_volume_m3 > 0),
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'stone_placed', 'completed')),
  stone_calc_length_m business.quantity,
  stone_calc_height_m business.quantity,
  stone_calc_bottom_thickness_m business.quantity,
  stone_calc_top_thickness_m business.quantity,
  stone_calc_deduction_m3 business.quantity,
  stone_calc_gross_volume_m3 business.quantity,
  stone_calc_net_volume_m3 business.quantity,
  stone_calculated_volume_m3 business.quantity NOT NULL DEFAULT 0 CHECK (stone_calculated_volume_m3 >= 0),
  stone_actual_quantity_m3 business.quantity CHECK (stone_actual_quantity_m3 IS NULL OR stone_actual_quantity_m3 >= 0),
  stone_manual_override integer NOT NULL DEFAULT 0 CHECK (stone_manual_override IN (0, 1)),
  stone_work_date business.day,
  stone_position_x business.quantity CHECK (stone_position_x IS NULL OR (stone_position_x >= 0 AND stone_position_x <= 1)),
  stone_position_y business.quantity CHECK (stone_position_y IS NULL OR (stone_position_y >= 0 AND stone_position_y <= 1)),
  stone_offsets_json business.json,
  stone_notes text,
  concrete_calculation_method text CHECK (concrete_calculation_method IS NULL OR concrete_calculation_method IN ('estimated_matrix', 'independent')),
  concrete_estimated_matrix_volume_m3 business.quantity CHECK (concrete_estimated_matrix_volume_m3 IS NULL OR concrete_estimated_matrix_volume_m3 >= 0),
  concrete_calc_length_m business.quantity,
  concrete_calc_height_m business.quantity,
  concrete_calc_bottom_thickness_m business.quantity,
  concrete_calc_top_thickness_m business.quantity,
  concrete_calc_deduction_m3 business.quantity,
  concrete_calc_gross_volume_m3 business.quantity,
  concrete_calc_net_volume_m3 business.quantity,
  concrete_actual_ready_mix_m3 business.quantity CHECK (concrete_actual_ready_mix_m3 IS NULL OR concrete_actual_ready_mix_m3 >= 0),
  concrete_manual_override integer NOT NULL DEFAULT 0 CHECK (concrete_manual_override IN (0, 1)),
  concrete_purpose text,
  concrete_work_date business.day,
  concrete_notes text,
  notes text,
  correction_history_json business.json NOT NULL DEFAULT '[]',
  created_at business.moment NOT NULL,
  updated_at business.moment,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  CHECK ((parent_type = 'foundation' AND foundation_id IS NOT NULL AND wall_id IS NULL)
      OR (parent_type = 'wall' AND wall_id IS NOT NULL AND foundation_id IS NULL)),
  CHECK ((stone_actual_quantity_m3 IS NOT NULL OR stone_work_date IS NOT NULL) = (status <> 'planned')),
  CHECK ((concrete_actual_ready_mix_m3 IS NOT NULL OR concrete_work_date IS NOT NULL) = (status = 'completed'))
);

CREATE TABLE business.daily_attendance (
  id text PRIMARY KEY,
  work_date business.day NOT NULL,
  subject_type text NOT NULL CHECK (subject_type IN ('person', 'truck', 'machine')),
  subject_id text NOT NULL,
  subject_name text NOT NULL CHECK (length(trim(subject_name)) > 0),
  subject_detail text,
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  UNIQUE (work_date, subject_type, subject_id)
);

CREATE TABLE business.daily_attendance_places (
  id text PRIMARY KEY,
  attendance_id text NOT NULL,
  place_type text NOT NULL CHECK (place_type IN ('project', 'company_site', 'typed')),
  place_id text,
  place_name text NOT NULL CHECK (length(trim(place_name)) > 0),
  position integer NOT NULL DEFAULT 0,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.daily_project_reports (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  work_date business.day NOT NULL,
  work_description text NOT NULL,
  workers_json business.json NOT NULL DEFAULT '[]',
  drivers_json business.json NOT NULL DEFAULT '[]',
  truck_plates_json business.json NOT NULL DEFAULT '[]',
  machines_json business.json NOT NULL DEFAULT '[]',
  materials_json business.json NOT NULL DEFAULT '[]',
  notes text,
  problems_delays_incidents text,
  weather_site_conditions text,
  work_start_time business.clock,
  work_end_time business.clock,
  break_minutes integer CHECK (break_minutes IS NULL OR break_minutes >= 0),
  next_work_planned text,
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  safety_json business.json NOT NULL DEFAULT '[]',
  consultant_signoff_enabled integer NOT NULL DEFAULT 0 CHECK (consultant_signoff_enabled IN (0, 1)),
  consultant_name text,
  consultant_signature_json business.json NOT NULL DEFAULT '[]',
  show_ministry_header integer NOT NULL DEFAULT 0 CHECK (show_ministry_header IN (0, 1)),
  show_consulting_agency integer NOT NULL DEFAULT 0 CHECK (show_consulting_agency IN (0, 1)),
  show_custom_header integer NOT NULL DEFAULT 0 CHECK (show_custom_header IN (0, 1)),
  consulting_agency_id text,
  consulting_agency_name_en text,
  consulting_agency_name_ar text,
  operators_json business.json NOT NULL DEFAULT '[]',
  custom_resources_json business.json NOT NULL DEFAULT '[]',
  supervisor_signoffs_json business.json NOT NULL DEFAULT '[]',
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  UNIQUE (project_id, work_date)
);

CREATE TABLE business.foundation_composition_records (
  id text PRIMARY KEY,
  foundation_id text NOT NULL,
  material_type text NOT NULL CHECK (material_type IN ('stone', 'ready_mix')),
  quantity_m3 business.quantity NOT NULL CHECK (quantity_m3 > 0),
  recorded_on business.day NOT NULL,
  notes text,
  cancelled_at business.moment,
  cancelled_reason text,
  correction_history_json business.json NOT NULL DEFAULT '[]',
  created_at business.moment NOT NULL,
  updated_at business.moment,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  CHECK (cancelled_at IS NULL OR cancelled_reason IS NOT NULL)
);

CREATE TABLE business.fuel_batches (
  id text PRIMARY KEY,
  batch_number text NOT NULL UNIQUE,
  year integer NOT NULL,
  sequence integer NOT NULL CHECK (sequence > 0),
  kind text NOT NULL CHECK (kind IN ('delivery', 'opening')),
  delivery_movement_id text UNIQUE,
  opening_basis text CHECK (opening_basis IS NULL OR opening_basis IN ('dip', 'calculated')),
  opening_gauge_movement_id text,
  arrived_at business.moment NOT NULL,
  delivered_litres business.quantity NOT NULL CHECK (delivered_litres > 0),
  price_per_litre_usd_cents business.quantity CHECK (price_per_litre_usd_cents IS NULL OR price_per_litre_usd_cents >= 0),
  invoice_number text,
  supplier_id text,
  supplier_name text,
  status text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Cancelled')),
  cancellation_reason text,
  cancelled_at business.moment,
  created_at business.moment NOT NULL,
  correction_history_json business.json NOT NULL DEFAULT '[]',
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  UNIQUE (year, sequence),
  CHECK ((kind = 'delivery' AND delivery_movement_id IS NOT NULL AND opening_basis IS NULL)
      OR (kind = 'opening' AND delivery_movement_id IS NULL AND opening_basis IS NOT NULL))
);

CREATE TABLE business.fuel_movements (
  id text PRIMARY KEY,
  movement_type text NOT NULL CHECK (movement_type IN ('gauge', 'delivery', 'fill')),
  confirmed_at business.moment NOT NULL,
  litres business.quantity NOT NULL CHECK (litres >= 0),
  previous_balance_litres business.quantity,
  difference_litres business.quantity,
  supplier_id text,
  supplier_name text,
  equipment_id text,
  equipment_name text,
  project_id text,
  project_name text,
  ticket_number text,
  odometer_reading text,
  reason text,
  notes text,
  price_per_litre_usd_cents business.quantity CHECK (price_per_litre_usd_cents IS NULL OR price_per_litre_usd_cents >= 0),
  subtotal_usd_cents bigint,
  vat_rate_basis_points integer,
  vat_amount_usd_cents bigint,
  final_total_usd_cents bigint,
  payment_status text NOT NULL DEFAULT 'Unpriced' CHECK (payment_status IN ('Unpriced', 'No Payment Due', 'Unpaid', 'Partially Paid', 'Paid', 'Overpaid')),
  status text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Cancelled')),
  cancellation_reason text,
  cancelled_at business.moment,
  created_at business.moment NOT NULL,
  fuel_price_history_id text,
  consumption_cost_usd_cents bigint CHECK (consumption_cost_usd_cents IS NULL OR consumption_cost_usd_cents >= 0),
  price_override_reason text,
  equipment_type text NOT NULL DEFAULT 'machine' CHECK (equipment_type IN ('machine', 'truck')),
  truck_profile_id text,
  fuel_type text NOT NULL DEFAULT 'diesel' CHECK (fuel_type IN ('diesel', 'gasoline')),
  correction_history_json business.json NOT NULL DEFAULT '[]',
  company_site_id text,
  destination_type text CHECK (destination_type IS NULL
      OR (movement_type = 'fill' AND ((destination_type = 'project' AND project_id IS NOT NULL AND company_site_id IS NULL)
      OR (destination_type = 'company_site' AND company_site_id IS NOT NULL AND project_id IS NULL)
      OR (destination_type = 'unassigned' AND project_id IS NULL AND company_site_id IS NULL)))),
  fuel_source text CHECK (fuel_source IS NULL OR fuel_source IN ('tank', 'station')),
  fuel_station_id text,
  fuel_station_name text,
  batch_id text,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.loads (
  id text PRIMARY KEY,
  transaction_number text NOT NULL UNIQUE,
  confirmed_at business.moment NOT NULL,
  customer_id text NOT NULL,
  customer_name text NOT NULL,
  project_id text,
  project_name text,
  project_location text,
  destination_address text,
  item_id text NOT NULL,
  item_name text NOT NULL,
  item_code text,
  category_name text NOT NULL,
  driver_name text NOT NULL,
  truck_plate text NOT NULL,
  requested_quantity_kg bigint,
  empty_weight_kg bigint NOT NULL,
  full_weight_kg bigint NOT NULL,
  net_weight_kg bigint NOT NULL,
  conversion_id text NOT NULL,
  conversion_name text NOT NULL,
  conversion_rule text NOT NULL,
  output_unit_symbol text NOT NULL,
  converted_quantity business.quantity NOT NULL,
  billed_quantity business.quantity NOT NULL,
  unit_price_usd_cents bigint,
  subtotal_usd_cents bigint,
  vat_rate_basis_points integer,
  vat_amount_usd_cents bigint,
  final_total_usd_cents bigint,
  payment_status text NOT NULL CHECK (payment_status IN ('Unpriced', 'No Payment Due', 'Unpaid', 'Partially Paid', 'Paid', 'Overpaid')),
  signature_status text NOT NULL DEFAULT 'Unsigned' CHECK (signature_status IN ('Unsigned', 'Signed')),
  notes text,
  company_name text NOT NULL,
  company_address text,
  company_phone text,
  company_email text,
  company_tax_vat_number text,
  company_receipt_footer text,
  driver_profile_id text,
  truck_profile_id text,
  signature_json business.json,
  company_logo_uri text,
  is_archived integer NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
  quantity_method text NOT NULL DEFAULT 'weighbridge' CHECK (quantity_method IN ('weighbridge', 'direct')),
  direct_quantity business.quantity,
  direct_unit_id text,
  direct_unit_name text,
  direct_unit_symbol text,
  entered_at business.moment,
  status text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Cancelled')),
  cancellation_reason text,
  cancelled_at business.moment,
  correction_history_json business.json NOT NULL DEFAULT '[]',
  updated_at business.moment,
  driver_role text CHECK (driver_role IS NULL OR driver_role IN ('driver', 'operator')),
  load_number text,
  load_number_series_id text,
  load_number_series_name text,
  supplier_signature_json business.json,
  contract_item_id text,
  sub_project_name text,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  CHECK (full_weight_kg > empty_weight_kg),
  CHECK (net_weight_kg = full_weight_kg - empty_weight_kg)
);

CREATE TABLE business.pavement_calculations (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  name text NOT NULL,
  length_m business.quantity,
  width_m business.quantity,
  area_m2 business.quantity NOT NULL CHECK (area_m2 > 0),
  spread_rate_kg_m2 business.quantity NOT NULL CHECK (spread_rate_kg_m2 > 0),
  density_t_m3 business.quantity NOT NULL CHECK (density_t_m3 > 0),
  allowance_percent business.quantity NOT NULL DEFAULT 0 CHECK (allowance_percent >= 0),
  theoretical_kg business.quantity NOT NULL CHECK (theoretical_kg > 0),
  allowance_kg business.quantity NOT NULL CHECK (allowance_kg >= 0),
  planned_kg business.quantity NOT NULL CHECK (planned_kg > 0),
  thickness_mm business.quantity NOT NULL CHECK (thickness_mm > 0),
  notes text,
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  loose_thickness_factor business.quantity,
  loose_thickness_mm business.quantity,
  area_sections_json business.json,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.project_issues (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  title text NOT NULL,
  description text,
  priority text NOT NULL DEFAULT 'Normal' CHECK (priority IN ('Low', 'Normal', 'High', 'Urgent')),
  status text NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Resolved')),
  due_date business.day,
  resolved_at business.moment,
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.quarry_purchases (
  id text PRIMARY KEY,
  purchase_number text NOT NULL UNIQUE,
  confirmed_at business.moment NOT NULL,
  supplier_id text NOT NULL,
  supplier_name text NOT NULL,
  item_id text NOT NULL,
  item_name text NOT NULL,
  item_code text,
  category_name text NOT NULL,
  quantity_cubic_metres business.quantity NOT NULL CHECK (quantity_cubic_metres > 0),
  driver_profile_id text NOT NULL,
  driver_name text NOT NULL,
  truck_profile_id text NOT NULL,
  truck_plate text NOT NULL,
  supplier_ticket_number text,
  unit_price_usd_cents bigint CHECK (unit_price_usd_cents IS NULL OR unit_price_usd_cents >= 0),
  subtotal_usd_cents bigint,
  vat_rate_basis_points integer,
  vat_amount_usd_cents bigint,
  final_total_usd_cents bigint,
  payment_status text NOT NULL CHECK (payment_status IN ('Unpriced', 'No Payment Due', 'Unpaid', 'Partially Paid', 'Paid', 'Overpaid')),
  notes text,
  status text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Cancelled')),
  cancellation_reason text,
  cancelled_at business.moment,
  project_id text,
  project_name text,
  delivery_method text NOT NULL DEFAULT 'company' CHECK (delivery_method IN ('company', 'supplier')),
  unit_id text,
  unit_name text,
  unit_symbol text,
  price_basis text NOT NULL DEFAULT 'per_unit' CHECK (price_basis IN ('per_unit', 'whole')),
  vat_mode text NOT NULL DEFAULT 'company' CHECK (vat_mode IN ('company', 'none', 'custom')),
  vat_inclusive integer NOT NULL DEFAULT 0 CHECK (vat_inclusive IN (0, 1)),
  correction_history_json business.json NOT NULL DEFAULT '[]',
  updated_at business.moment,
  entered_at business.moment,
  destination_type text CHECK (destination_type IS NULL OR destination_type IN ('project', 'company_site', 'unassigned')),
  company_site_id text,
  pieces integer CHECK (pieces IS NULL OR pieces > 0),
  delivery_group_id text,
  diameter_mm business.quantity CHECK (diameter_mm IS NULL OR diameter_mm > 0),
  length_per_bar_m business.quantity CHECK (length_per_bar_m IS NULL OR length_per_bar_m > 0),
  calculated_weight_kg business.quantity CHECK (calculated_weight_kg IS NULL OR calculated_weight_kg > 0),
  weight_source text CHECK (weight_source IS NULL OR weight_source IN ('typed', 'calculated')),
  contract_item_id text,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.quick_text_documents (
  id text PRIMARY KEY,
  document_number text NOT NULL UNIQUE,
  created_at business.moment NOT NULL,
  title text NOT NULL,
  reference text,
  customer_id text,
  customer_name text,
  project_id text,
  project_name text,
  message text NOT NULL,
  alignment text NOT NULL CHECK (alignment IN ('left', 'center', 'right')),
  emphasis text NOT NULL CHECK (emphasis IN ('normal', 'bold', 'notice')),
  prepared_by text,
  show_signature_line integer NOT NULL DEFAULT 0 CHECK (show_signature_line IN (0, 1)),
  paper_width text NOT NULL CHECK (paper_width IN ('58', '80')),
  company_name text NOT NULL,
  company_address text,
  company_phone text,
  company_email text,
  company_tax_vat_number text,
  company_receipt_footer text,
  company_logo_uri text,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.stock_batches (
  id text PRIMARY KEY,
  item_id text NOT NULL,
  batch_number text NOT NULL UNIQUE,
  sequence integer NOT NULL,
  arrived_at business.moment NOT NULL,
  quantity business.quantity NOT NULL CHECK (quantity > 0),
  supplier_id text,
  supplier_name text,
  invoice_number text,
  price_basis text CHECK (price_basis IN ('per_unit', 'whole')),
  price_usd_cents bigint,
  vat_basis_points integer,
  subtotal_usd_cents bigint,
  total_usd_cents bigint,
  notes text,
  status text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Cancelled')),
  cancellation_reason text,
  cancelled_at business.moment,
  correction_history_json business.json,
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  source_purchase_id text,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  UNIQUE (item_id, sequence)
);

CREATE TABLE business.wall_base_composition_records (
  id text PRIMARY KEY,
  base_id text NOT NULL,
  wall_id text NOT NULL,
  material_type text NOT NULL CHECK (material_type IN ('stone', 'ready_mix')),
  quantity_m3 business.quantity NOT NULL CHECK (quantity_m3 > 0),
  recorded_on business.day NOT NULL,
  notes text,
  cancelled_at business.moment,
  cancelled_reason text,
  correction_history_json business.json NOT NULL DEFAULT '[]',
  created_at business.moment NOT NULL,
  updated_at business.moment,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  CHECK (cancelled_at IS NULL OR cancelled_reason IS NOT NULL)
);

CREATE TABLE business.wall_consumptions (
  id text PRIMARY KEY,
  wall_id text NOT NULL,
  used_on business.day NOT NULL,
  material_type text NOT NULL CHECK (material_type IN ('ready_mix', 'site_mix', 'rebar', 'stone')),
  concrete_purpose text CHECK (concrete_purpose IN ('structural', 'filling', 'cyclopean_matrix', 'mortar', 'footing', 'coping')),
  finished_volume_m3 business.quantity,
  cement_bags business.quantity,
  cement_bag_kg business.quantity,
  sand_quantity business.quantity,
  sand_unit text CHECK (sand_unit IN ('m3', 'tonnes')),
  gravel_quantity business.quantity,
  gravel_unit text CHECK (gravel_unit IN ('m3', 'tonnes')),
  water_litres business.quantity,
  admixture_quantity business.quantity,
  admixture_unit text CHECK (admixture_unit IN ('litres', 'kg')),
  stone_quantity business.quantity,
  stone_unit text CHECK (stone_unit IN ('m3', 'tonnes')),
  rebar_diameter_mm business.quantity,
  rebar_count business.quantity,
  rebar_length_each_m business.quantity,
  total_rebar_length_m business.quantity,
  total_rebar_kg business.quantity,
  rebar_grade text,
  notes text,
  created_at business.moment NOT NULL,
  custom_purpose_id text,
  custom_purpose_label text CHECK ((custom_purpose_id IS NULL AND custom_purpose_label IS NULL)
      OR (custom_purpose_id IS NOT NULL AND custom_purpose_label IS NOT NULL AND length(trim(custom_purpose_label)) > 0 AND concrete_purpose IS NULL AND material_type IN ('ready_mix', 'site_mix'))),
  area_length_m business.quantity CHECK (area_length_m IS NULL OR area_length_m > 0),
  area_height_m business.quantity CHECK (area_height_m IS NULL OR area_height_m > 0),
  area_deduction_m2 business.quantity CHECK (area_deduction_m2 IS NULL OR area_deduction_m2 >= 0),
  area_gross_m2 business.quantity CHECK (area_gross_m2 IS NULL OR area_gross_m2 > 0),
  area_net_m2 business.quantity CHECK ((area_net_m2 IS NULL AND area_length_m IS NULL AND area_height_m IS NULL AND area_deduction_m2 IS NULL AND area_gross_m2 IS NULL)
      OR (area_net_m2 IS NOT NULL AND area_net_m2 > 0 AND area_length_m IS NOT NULL AND area_height_m IS NOT NULL AND area_deduction_m2 IS NOT NULL AND area_gross_m2 IS NOT NULL AND area_deduction_m2 < area_gross_m2 AND material_type IN ('stone', 'ready_mix'))),
  correction_history_json business.json NOT NULL DEFAULT '[]',
  updated_at business.moment,
  volume_length_m business.quantity CHECK (volume_length_m IS NULL OR volume_length_m > 0),
  volume_height_m business.quantity CHECK (volume_height_m IS NULL OR volume_height_m > 0),
  volume_bottom_thickness_m business.quantity CHECK (volume_bottom_thickness_m IS NULL OR volume_bottom_thickness_m > 0),
  volume_top_thickness_m business.quantity CHECK (volume_top_thickness_m IS NULL OR volume_top_thickness_m > 0),
  volume_deduction_m3 business.quantity CHECK (volume_deduction_m3 IS NULL OR volume_deduction_m3 >= 0),
  volume_gross_m3 business.quantity CHECK (volume_gross_m3 IS NULL OR volume_gross_m3 > 0),
  volume_net_m3 business.quantity CHECK ((volume_net_m3 IS NULL AND volume_length_m IS NULL AND volume_height_m IS NULL AND volume_bottom_thickness_m IS NULL AND volume_top_thickness_m IS NULL AND volume_deduction_m3 IS NULL AND volume_gross_m3 IS NULL)
      OR (volume_net_m3 IS NOT NULL AND volume_net_m3 > 0 AND volume_length_m IS NOT NULL AND volume_height_m IS NOT NULL AND volume_bottom_thickness_m IS NOT NULL AND volume_top_thickness_m IS NOT NULL AND volume_deduction_m3 IS NOT NULL AND volume_gross_m3 IS NOT NULL AND volume_deduction_m3 < volume_gross_m3 AND material_type IN ('stone', 'ready_mix'))),
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.waste_dumps (
  id text PRIMARY KEY,
  project_id text,
  company_site_id text,
  company_site_name text,
  work_date business.day NOT NULL,
  dumped_at business.moment NOT NULL,
  material_type text,
  dump_location text,
  truck_profile_id text,
  truck_plate text,
  driver_profile_id text,
  driver_name text,
  notes text,
  status text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Cancelled')),
  cancellation_reason text,
  cancelled_at business.moment,
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  CHECK ((project_id IS NOT NULL AND company_site_id IS NULL) OR (project_id IS NULL AND company_site_id IS NOT NULL))
);

-- ---------------------------------------------------------------------------
-- 6. Money and documents: added once, then only cancelled.
-- ---------------------------------------------------------------------------

CREATE TABLE business.account_payments (
  id text PRIMARY KEY,
  party_type text NOT NULL CHECK (party_type IN ('customer', 'supplier')),
  customer_id text,
  supplier_id text,
  party_name text NOT NULL,
  amount_usd_cents bigint NOT NULL CHECK (amount_usd_cents > 0),
  payment_date business.day NOT NULL,
  method text NOT NULL CHECK (method IN ('cash', 'cheque', 'bank_transfer', 'other')),
  reference text,
  notes text,
  application_mode text NOT NULL CHECK (application_mode IN ('overall', 'oldest', 'selected', 'record')),
  status text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Cancelled')),
  cancellation_reason text,
  cancelled_at business.moment,
  created_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  CHECK ((party_type = 'customer' AND customer_id IS NOT NULL AND supplier_id IS NULL)
      OR (party_type = 'supplier' AND supplier_id IS NOT NULL AND customer_id IS NULL))
);

CREATE TABLE business.business_document_records (
  id text PRIMARY KEY,
  document_id text NOT NULL,
  document_kind text NOT NULL CHECK (document_kind IN ('customer_statement', 'customer_invoice', 'supplier_statement', 'supplier_bill')),
  document_status text NOT NULL CHECK (document_status IN ('Draft', 'Issued', 'Cancelled')),
  issue_date business.day,
  record_type text NOT NULL CHECK (record_type IN ('company_load', 'supplier_load')),
  load_id text,
  supplier_load_id text,
  record_key text NOT NULL,
  snapshot_json business.json NOT NULL,
  position integer NOT NULL DEFAULT 0,
  created_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  UNIQUE (document_id, record_key),
  CHECK ((record_type = 'company_load' AND load_id IS NOT NULL AND supplier_load_id IS NULL AND record_key = 'company_load:' || load_id)
      OR (record_type = 'supplier_load' AND supplier_load_id IS NOT NULL AND load_id IS NULL AND record_key = 'supplier_load:' || supplier_load_id))
);

CREATE TABLE business.business_documents (
  id text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('customer_statement', 'customer_invoice', 'supplier_statement', 'supplier_bill')),
  party_type text NOT NULL CHECK (party_type IN ('customer', 'supplier')),
  customer_id text,
  supplier_id text,
  party_name text NOT NULL,
  status text NOT NULL CHECK (status IN ('Draft', 'Issued', 'Cancelled')),
  draft_number text NOT NULL UNIQUE,
  document_number text UNIQUE,
  period_from business.day,
  period_to business.day,
  selection_method text NOT NULL CHECK (selection_method IN ('date_range', 'manual', 'filtered')),
  issue_date business.day,
  due_date business.day,
  reference text,
  notes text,
  issuer_json business.json,
  recipient_json business.json,
  terms_json business.json,
  signer_json business.json,
  totals_json business.json,
  logo_uri text,
  status_history_json business.json NOT NULL DEFAULT '[]',
  issued_at business.moment,
  cancelled_at business.moment,
  cancellation_reason text,
  created_at business.moment NOT NULL,
  updated_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  CHECK ((party_type = 'customer' AND customer_id IS NOT NULL AND supplier_id IS NULL AND kind IN ('customer_statement', 'customer_invoice'))
      OR (party_type = 'supplier' AND supplier_id IS NOT NULL AND customer_id IS NULL AND kind IN ('supplier_statement', 'supplier_bill'))),
  CHECK (status <> 'Issued' OR document_number IS NOT NULL)
);

CREATE TABLE business.opening_balances (
  id text PRIMARY KEY,
  party_type text NOT NULL CHECK (party_type IN ('customer', 'supplier')),
  customer_id text,
  supplier_id text,
  party_name text NOT NULL,
  original_amount_usd_cents bigint NOT NULL CHECK (original_amount_usd_cents > 0),
  as_of_date business.day NOT NULL,
  reference text,
  notes text,
  payment_status text NOT NULL DEFAULT 'Unpaid' CHECK (payment_status IN ('Unpaid', 'Partially Paid', 'Paid', 'Overpaid')),
  created_at business.moment NOT NULL,
  status text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Cancelled')),
  cancellation_reason text,
  cancelled_at business.moment,
  status_before_cancellation text,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  CHECK ((party_type = 'customer' AND customer_id IS NOT NULL AND supplier_id IS NULL)
      OR (party_type = 'supplier' AND supplier_id IS NOT NULL AND customer_id IS NULL))
);

CREATE TABLE business.payment_entries (
  id text PRIMARY KEY,
  target_type text NOT NULL CHECK (target_type IN ('load', 'quarryPurchase', 'openingBalance', 'fuelDelivery')),
  load_id text,
  quarry_purchase_id text,
  opening_balance_id text,
  fuel_movement_id text,
  amount_usd_cents bigint NOT NULL CHECK (amount_usd_cents > 0),
  payment_date business.day NOT NULL,
  status text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Cancelled')),
  cancellation_reason text,
  cancelled_at business.moment,
  created_at business.moment NOT NULL,
  account_payment_id text,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  CHECK ((target_type = 'load' AND load_id IS NOT NULL AND quarry_purchase_id IS NULL AND opening_balance_id IS NULL AND fuel_movement_id IS NULL)
      OR (target_type = 'quarryPurchase' AND load_id IS NULL AND quarry_purchase_id IS NOT NULL AND opening_balance_id IS NULL AND fuel_movement_id IS NULL)
      OR (target_type = 'openingBalance' AND load_id IS NULL AND quarry_purchase_id IS NULL AND opening_balance_id IS NOT NULL AND fuel_movement_id IS NULL)
      OR (target_type = 'fuelDelivery' AND load_id IS NULL AND quarry_purchase_id IS NULL AND opening_balance_id IS NULL AND fuel_movement_id IS NOT NULL))
);

-- ---------------------------------------------------------------------------
-- 7. History: only added to.
-- ---------------------------------------------------------------------------

CREATE TABLE business.bitumen_adjustments (
  id text PRIMARY KEY,
  batch_id text NOT NULL,
  kg business.quantity NOT NULL,
  reason text NOT NULL,
  estimated_before business.quantity NOT NULL,
  real_after business.quantity NOT NULL,
  created_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.contract_item_adjustments (
  id text PRIMARY KEY,
  contract_item_id text NOT NULL,
  amount business.quantity NOT NULL CHECK (amount <> 0),
  reason text NOT NULL CHECK (length(trim(reason)) > 0),
  created_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.contract_item_history (
  id text PRIMARY KEY,
  contract_item_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('created', 'edited', 'finished', 'reopened', 'cancelled', 'adjusted', 'load_linked', 'load_moved', 'load_unlinked')),
  reason text,
  details_json business.json NOT NULL DEFAULT '{}',
  created_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.contract_item_site_entries (
  id text PRIMARY KEY,
  contract_item_id text NOT NULL,
  entries_segment integer NOT NULL DEFAULT 1,
  kind text NOT NULL DEFAULT 'entry' CHECK (kind IN ('entry', 'opening')),
  entry_date business.day NOT NULL,
  amount business.quantity NOT NULL CHECK (amount <> 0),
  note text,
  created_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  CHECK (amount > 0 OR length(trim(COALESCE(note, ''))) > 0)
);

CREATE TABLE business.contract_whole_target_history (
  id text PRIMARY KEY,
  whole_target_id text NOT NULL,
  kind text NOT NULL,
  reason text,
  details_json business.json NOT NULL DEFAULT '{}',
  created_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.document_signer_events (
  id bigint PRIMARY KEY,
  signer_id text NOT NULL,
  event text NOT NULL CHECK (event IN ('created', 'updated', 'signature_changed', 'disabled', 'enabled', 'used')),
  document_id text,
  details text,
  created_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.fuel_allocation_events (
  id bigint PRIMARY KEY,
  movement_id text NOT NULL,
  caused_by_movement_id text,
  before_json business.json NOT NULL,
  after_json business.json NOT NULL,
  created_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.fuel_price_history (
  id text PRIMARY KEY,
  price_per_litre_usd_cents business.quantity NOT NULL CHECK (price_per_litre_usd_cents >= 0),
  effective_at business.moment NOT NULL,
  changed_by text NOT NULL DEFAULT 'Owner',
  reason text,
  created_at business.moment NOT NULL,
  fuel_type text NOT NULL DEFAULT 'diesel' CHECK (fuel_type IN ('diesel', 'gasoline')),
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.load_company_name_updates (
  id text PRIMARY KEY,
  updated_at business.moment NOT NULL,
  old_name text NOT NULL,
  new_name text NOT NULL,
  loads_count integer NOT NULL CHECK (loads_count > 0),
  details_included integer NOT NULL DEFAULT 0 CHECK (details_included IN (0, 1)),
  note text,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.load_number_issues (
  load_number text PRIMARY KEY,
  load_id text NOT NULL UNIQUE,
  series_id text NOT NULL,
  prefix text NOT NULL,
  year integer NOT NULL,
  sequence integer NOT NULL CHECK (sequence > 0),
  item_id text,
  issued_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  UNIQUE (prefix, year, sequence)
);

CREATE TABLE business.load_versions (
  id text PRIMARY KEY,
  load_id text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  snapshot_json business.json NOT NULL,
  reason text NOT NULL,
  changes_json business.json NOT NULL,
  corrected_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  UNIQUE (load_id, version)
);

CREATE TABLE business.stock_rule_versions (
  id text PRIMARY KEY,
  rule_id text NOT NULL,
  effective_from business.day NOT NULL,
  per_quantity business.quantity NOT NULL CHECK (per_quantity > 0),
  lines_json business.json NOT NULL,
  created_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.stock_use_overrides (
  id text PRIMARY KEY,
  load_id text NOT NULL,
  stock_item_id text NOT NULL,
  quantity business.quantity NOT NULL CHECK (quantity >= 0),
  reason text NOT NULL,
  created_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

-- ---------------------------------------------------------------------------
-- 8. Worked out from the other records.
-- ---------------------------------------------------------------------------

CREATE TABLE business.bitumen_use (
  id text PRIMARY KEY,
  load_id text NOT NULL,
  batch_id text,
  kind text NOT NULL CHECK (kind IN ('use', 'correction', 'reversal', 'moved')),
  kg business.quantity NOT NULL,
  mix_kg business.quantity NOT NULL,
  rule_aggregate_kg business.quantity NOT NULL,
  rule_bitumen_kg business.quantity NOT NULL,
  load_number text,
  load_confirmed_at business.moment,
  item_name text NOT NULL,
  note text,
  created_at business.moment NOT NULL,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE business.fuel_batch_allocations (
  movement_id text NOT NULL,
  batch_id text,
  kind text NOT NULL CHECK (kind IN ('fill', 'cover', 'shortfall', 'adjustment')),
  litres business.quantity NOT NULL,
  position integer NOT NULL,
  calculated_litres business.quantity,
  dip_litres business.quantity,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY (movement_id, position)
);

CREATE TABLE business.stock_use (
  id text PRIMARY KEY,
  group_id text NOT NULL,
  item_id text NOT NULL,
  batch_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('use', 'reversal')),
  quantity business.quantity NOT NULL,
  used_on business.day NOT NULL,
  note text,
  reason text,
  created_at business.moment NOT NULL,
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'load')),
  load_id text,
  load_number text,
  load_quantity business.quantity,
  load_unit text,
  rule_id text,
  rule_version_id text,
  rule_per_quantity business.quantity,
  rule_amount business.quantity,
  dromex_position bigint GENERATED ALWAYS AS IDENTITY
);

-- ---------------------------------------------------------------------------
-- 9. "Only once" rules that are not on a single column. Where the phone treats
--    capital and small letters alike it does so for A to Z only, and so does "C".
-- ---------------------------------------------------------------------------

CREATE UNIQUE INDEX ON business.batch_closures (batch_kind, batch_id) WHERE reopened_at IS NULL;
CREATE UNIQUE INDEX ON business.business_document_records (record_key, document_kind) WHERE document_status = 'Issued';
CREATE UNIQUE INDEX ON business.catalog_items (lower(internal_code COLLATE "C"));
CREATE UNIQUE INDEX ON business.categories (lower(name COLLATE "C"));
CREATE UNIQUE INDEX ON business.company_sites (name_key) WHERE is_active = 1;
CREATE UNIQUE INDEX ON business.construction_lifts (wall_id, sequence) WHERE wall_id IS NOT NULL;
CREATE UNIQUE INDEX ON business.construction_lifts (foundation_id, sequence) WHERE foundation_id IS NOT NULL;
CREATE UNIQUE INDEX ON business.construction_sections (project_id, name_key);
CREATE UNIQUE INDEX ON business.consulting_agencies (name_en_key);
CREATE UNIQUE INDEX ON business.conversion_options (lower(name COLLATE "C"));
CREATE UNIQUE INDEX ON business.custom_directories (name_key);
CREATE UNIQUE INDEX ON business.custom_directory_entries (directory_id, name_key);
CREATE UNIQUE INDEX ON business.customers (is_own_company) WHERE is_own_company = 1;
CREATE UNIQUE INDEX ON business.fuel_stations (name_key) WHERE is_active = 1;
CREATE UNIQUE INDEX ON business.load_number_series (is_default) WHERE is_default = 1;
CREATE UNIQUE INDEX ON business.loads (load_number) WHERE load_number IS NOT NULL;
CREATE UNIQUE INDEX ON business.machine_profiles (lower(identifier COLLATE "C"));
CREATE UNIQUE INDEX ON business.machine_profiles (lower(name COLLATE "C"));
CREATE UNIQUE INDEX ON business.measurement_units (lower(symbol COLLATE "C"));
CREATE UNIQUE INDEX ON business.measurement_units (lower(name COLLATE "C"));
CREATE UNIQUE INDEX ON business.stock_batches (source_purchase_id) WHERE source_purchase_id IS NOT NULL AND status = 'Active';
CREATE UNIQUE INDEX ON business.supervisors (name_key);
CREATE UNIQUE INDEX ON business.truck_profiles (lower(plate COLLATE "C"));
CREATE UNIQUE INDEX ON business.wall_bases (wall_id);
CREATE UNIQUE INDEX ON business.wall_concrete_purposes (label_key);
CREATE UNIQUE INDEX ON business.wall_layers (wall_id, phase_order);
CREATE UNIQUE INDEX ON business.walls (foundation_id) WHERE foundation_id IS NOT NULL;
CREATE UNIQUE INDEX ON business.waste_counter_presets (company_site_id, driver_profile_id, truck_profile_id) WHERE company_site_id IS NOT NULL;
CREATE UNIQUE INDEX ON business.waste_counter_presets (project_id, driver_profile_id, truck_profile_id) WHERE project_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 10. Links, added last because some tables link to each other in a circle, and
--     an index for each.
-- ---------------------------------------------------------------------------

ALTER TABLE business.bitumen_item_rules ADD FOREIGN KEY (item_id) REFERENCES business.catalog_items (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.catalog_items ADD FOREIGN KEY (load_number_series_id) REFERENCES business.load_number_series (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.catalog_items ADD FOREIGN KEY (category_id) REFERENCES business.categories (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.conversion_options ADD FOREIGN KEY (output_unit_id) REFERENCES business.measurement_units (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.conversion_options ADD FOREIGN KEY (input_unit_id) REFERENCES business.measurement_units (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.custom_directory_entries ADD FOREIGN KEY (directory_id) REFERENCES business.custom_directories (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.customers ADD FOREIGN KEY (merged_into_id) REFERENCES business.customers (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.driver_profiles ADD FOREIGN KEY (group_id) REFERENCES business.custom_directories (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.machine_profiles ADD FOREIGN KEY (group_id) REFERENCES business.custom_directories (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.party_billing_contacts ADD FOREIGN KEY (supplier_id) REFERENCES business.suppliers (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.party_billing_contacts ADD FOREIGN KEY (customer_id) REFERENCES business.customers (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.stock_items ADD FOREIGN KEY (item_id) REFERENCES business.catalog_items (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.stock_rules ADD FOREIGN KEY (load_item_id) REFERENCES business.catalog_items (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.truck_profiles ADD FOREIGN KEY (group_id) REFERENCES business.custom_directories (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.waste_counter_presets ADD FOREIGN KEY (truck_profile_id) REFERENCES business.truck_profiles (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.waste_counter_presets ADD FOREIGN KEY (driver_profile_id) REFERENCES business.driver_profiles (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.waste_counter_presets ADD FOREIGN KEY (company_site_id) REFERENCES business.company_sites (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.waste_counter_presets ADD FOREIGN KEY (project_id) REFERENCES business.projects (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.business_document_settings ADD FOREIGN KEY (delivery_signer_id) REFERENCES business.document_signers (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.company_settings ADD FOREIGN KEY (header_signer_id) REFERENCES business.document_signers (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.company_settings ADD FOREIGN KEY (logo_uri) REFERENCES dromex_media (fingerprint) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.company_settings ADD FOREIGN KEY (ministry_logo_uri) REFERENCES dromex_media (fingerprint) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.project_company_profile ADD FOREIGN KEY (signer_id) REFERENCES business.document_signers (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.project_company_profile ADD FOREIGN KEY (customer_id) REFERENCES business.customers (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.project_company_profile ADD FOREIGN KEY (logo_uri) REFERENCES dromex_media (fingerprint) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.construction_sections ADD FOREIGN KEY (project_id) REFERENCES business.projects (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.contract_item_materials ADD FOREIGN KEY (item_id) REFERENCES business.catalog_items (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.contract_item_materials ADD FOREIGN KEY (contract_item_id) REFERENCES business.contract_items (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.contract_items ADD FOREIGN KEY (whole_target_id) REFERENCES business.contract_whole_targets (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.contract_items ADD FOREIGN KEY (unit_id) REFERENCES business.measurement_units (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.contract_items ADD FOREIGN KEY (project_id) REFERENCES business.projects (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.contract_whole_targets ADD FOREIGN KEY (unit_id) REFERENCES business.measurement_units (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.contract_whole_targets ADD FOREIGN KEY (project_id) REFERENCES business.projects (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.foundations ADD FOREIGN KEY (custom_purpose_id) REFERENCES business.wall_concrete_purposes (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.foundations ADD FOREIGN KEY (legacy_wall_id) REFERENCES business.walls (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.foundations ADD FOREIGN KEY (construction_section_id) REFERENCES business.construction_sections (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.foundations ADD FOREIGN KEY (project_id) REFERENCES business.projects (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.projects ADD FOREIGN KEY (parent_project_id) REFERENCES business.projects (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.projects ADD FOREIGN KEY (consulting_agency_id) REFERENCES business.consulting_agencies (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.projects ADD FOREIGN KEY (customer_id) REFERENCES business.customers (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.schedule_tasks ADD FOREIGN KEY (project_id) REFERENCES business.projects (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.wall_bases ADD FOREIGN KEY (custom_purpose_id) REFERENCES business.wall_concrete_purposes (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.wall_bases ADD FOREIGN KEY (wall_id) REFERENCES business.walls (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.wall_layers ADD FOREIGN KEY (wall_id) REFERENCES business.walls (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.walls ADD FOREIGN KEY (foundation_id) REFERENCES business.foundations (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.walls ADD FOREIGN KEY (project_id) REFERENCES business.projects (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.bitumen_batches ADD FOREIGN KEY (supplier_id) REFERENCES business.suppliers (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.bitumen_batches ADD FOREIGN KEY (grade_id) REFERENCES business.bitumen_grades (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.bitumen_fill_portions ADD FOREIGN KEY (batch_id) REFERENCES business.bitumen_batches (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.bitumen_fill_portions ADD FOREIGN KEY (fill_id) REFERENCES business.bitumen_fills (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.bitumen_fills ADD FOREIGN KEY (project_id) REFERENCES business.projects (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.bitumen_fills ADD FOREIGN KEY (truck_id) REFERENCES business.truck_profiles (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.construction_lifts ADD FOREIGN KEY (wall_id) REFERENCES business.walls (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.construction_lifts ADD FOREIGN KEY (foundation_id) REFERENCES business.foundations (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.daily_attendance_places ADD FOREIGN KEY (attendance_id) REFERENCES business.daily_attendance (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.daily_project_reports ADD FOREIGN KEY (consulting_agency_id) REFERENCES business.consulting_agencies (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.daily_project_reports ADD FOREIGN KEY (project_id) REFERENCES business.projects (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.foundation_composition_records ADD FOREIGN KEY (foundation_id) REFERENCES business.foundations (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.fuel_batches ADD FOREIGN KEY (supplier_id) REFERENCES business.suppliers (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.fuel_batches ADD FOREIGN KEY (opening_gauge_movement_id) REFERENCES business.fuel_movements (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.fuel_batches ADD FOREIGN KEY (delivery_movement_id) REFERENCES business.fuel_movements (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.fuel_movements ADD FOREIGN KEY (batch_id) REFERENCES business.fuel_batches (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.fuel_movements ADD FOREIGN KEY (fuel_station_id) REFERENCES business.fuel_stations (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.fuel_movements ADD FOREIGN KEY (company_site_id) REFERENCES business.company_sites (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.fuel_movements ADD FOREIGN KEY (truck_profile_id) REFERENCES business.truck_profiles (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.fuel_movements ADD FOREIGN KEY (fuel_price_history_id) REFERENCES business.fuel_price_history (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.fuel_movements ADD FOREIGN KEY (project_id) REFERENCES business.projects (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.fuel_movements ADD FOREIGN KEY (equipment_id) REFERENCES business.machine_profiles (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.fuel_movements ADD FOREIGN KEY (supplier_id) REFERENCES business.suppliers (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.loads ADD FOREIGN KEY (contract_item_id) REFERENCES business.contract_items (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.loads ADD FOREIGN KEY (load_number_series_id) REFERENCES business.load_number_series (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.loads ADD FOREIGN KEY (direct_unit_id) REFERENCES business.measurement_units (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.loads ADD FOREIGN KEY (truck_profile_id) REFERENCES business.truck_profiles (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.loads ADD FOREIGN KEY (driver_profile_id) REFERENCES business.driver_profiles (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.loads ADD FOREIGN KEY (conversion_id) REFERENCES business.conversion_options (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.loads ADD FOREIGN KEY (item_id) REFERENCES business.catalog_items (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.loads ADD FOREIGN KEY (project_id) REFERENCES business.projects (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.loads ADD FOREIGN KEY (customer_id) REFERENCES business.customers (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.loads ADD FOREIGN KEY (company_logo_uri) REFERENCES dromex_media (fingerprint) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.pavement_calculations ADD FOREIGN KEY (project_id) REFERENCES business.projects (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.project_issues ADD FOREIGN KEY (project_id) REFERENCES business.projects (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.quarry_purchases ADD FOREIGN KEY (contract_item_id) REFERENCES business.contract_items (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.quarry_purchases ADD FOREIGN KEY (company_site_id) REFERENCES business.company_sites (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.quarry_purchases ADD FOREIGN KEY (unit_id) REFERENCES business.measurement_units (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.quarry_purchases ADD FOREIGN KEY (project_id) REFERENCES business.projects (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.quarry_purchases ADD FOREIGN KEY (truck_profile_id) REFERENCES business.truck_profiles (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.quarry_purchases ADD FOREIGN KEY (driver_profile_id) REFERENCES business.driver_profiles (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.quarry_purchases ADD FOREIGN KEY (item_id) REFERENCES business.catalog_items (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.quarry_purchases ADD FOREIGN KEY (supplier_id) REFERENCES business.suppliers (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.quick_text_documents ADD FOREIGN KEY (project_id) REFERENCES business.projects (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.quick_text_documents ADD FOREIGN KEY (customer_id) REFERENCES business.customers (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.quick_text_documents ADD FOREIGN KEY (company_logo_uri) REFERENCES dromex_media (fingerprint) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.stock_batches ADD FOREIGN KEY (source_purchase_id) REFERENCES business.quarry_purchases (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.stock_batches ADD FOREIGN KEY (supplier_id) REFERENCES business.suppliers (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.stock_batches ADD FOREIGN KEY (item_id) REFERENCES business.stock_items (item_id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.wall_base_composition_records ADD FOREIGN KEY (wall_id) REFERENCES business.walls (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.wall_base_composition_records ADD FOREIGN KEY (base_id) REFERENCES business.wall_bases (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.wall_consumptions ADD FOREIGN KEY (custom_purpose_id) REFERENCES business.wall_concrete_purposes (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.wall_consumptions ADD FOREIGN KEY (wall_id) REFERENCES business.walls (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.waste_dumps ADD FOREIGN KEY (driver_profile_id) REFERENCES business.driver_profiles (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.waste_dumps ADD FOREIGN KEY (truck_profile_id) REFERENCES business.truck_profiles (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.waste_dumps ADD FOREIGN KEY (company_site_id) REFERENCES business.company_sites (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.waste_dumps ADD FOREIGN KEY (project_id) REFERENCES business.projects (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.account_payments ADD FOREIGN KEY (supplier_id) REFERENCES business.suppliers (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.account_payments ADD FOREIGN KEY (customer_id) REFERENCES business.customers (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.business_document_records ADD FOREIGN KEY (supplier_load_id) REFERENCES business.quarry_purchases (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.business_document_records ADD FOREIGN KEY (load_id) REFERENCES business.loads (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.business_document_records ADD FOREIGN KEY (document_id) REFERENCES business.business_documents (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.business_documents ADD FOREIGN KEY (supplier_id) REFERENCES business.suppliers (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.business_documents ADD FOREIGN KEY (customer_id) REFERENCES business.customers (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.business_documents ADD FOREIGN KEY (logo_uri) REFERENCES dromex_media (fingerprint) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.opening_balances ADD FOREIGN KEY (supplier_id) REFERENCES business.suppliers (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.opening_balances ADD FOREIGN KEY (customer_id) REFERENCES business.customers (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.payment_entries ADD FOREIGN KEY (account_payment_id) REFERENCES business.account_payments (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.payment_entries ADD FOREIGN KEY (fuel_movement_id) REFERENCES business.fuel_movements (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.payment_entries ADD FOREIGN KEY (opening_balance_id) REFERENCES business.opening_balances (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.payment_entries ADD FOREIGN KEY (quarry_purchase_id) REFERENCES business.quarry_purchases (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.payment_entries ADD FOREIGN KEY (load_id) REFERENCES business.loads (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.bitumen_adjustments ADD FOREIGN KEY (batch_id) REFERENCES business.bitumen_batches (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.contract_item_adjustments ADD FOREIGN KEY (contract_item_id) REFERENCES business.contract_items (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.contract_item_history ADD FOREIGN KEY (contract_item_id) REFERENCES business.contract_items (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.contract_item_site_entries ADD FOREIGN KEY (contract_item_id) REFERENCES business.contract_items (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.contract_whole_target_history ADD FOREIGN KEY (whole_target_id) REFERENCES business.contract_whole_targets (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.document_signer_events ADD FOREIGN KEY (signer_id) REFERENCES business.document_signers (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.load_number_issues ADD FOREIGN KEY (series_id) REFERENCES business.load_number_series (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.load_number_issues ADD FOREIGN KEY (load_id) REFERENCES business.loads (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.load_versions ADD FOREIGN KEY (load_id) REFERENCES business.loads (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.stock_rule_versions ADD FOREIGN KEY (rule_id) REFERENCES business.stock_rules (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.stock_use_overrides ADD FOREIGN KEY (stock_item_id) REFERENCES business.stock_items (item_id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.stock_use_overrides ADD FOREIGN KEY (load_id) REFERENCES business.loads (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.bitumen_use ADD FOREIGN KEY (batch_id) REFERENCES business.bitumen_batches (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.bitumen_use ADD FOREIGN KEY (load_id) REFERENCES business.loads (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.fuel_batch_allocations ADD FOREIGN KEY (batch_id) REFERENCES business.fuel_batches (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.fuel_batch_allocations ADD FOREIGN KEY (movement_id) REFERENCES business.fuel_movements (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.stock_use ADD FOREIGN KEY (load_id) REFERENCES business.loads (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.stock_use ADD FOREIGN KEY (batch_id) REFERENCES business.stock_batches (id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.stock_use ADD FOREIGN KEY (item_id) REFERENCES business.stock_items (item_id) DEFERRABLE INITIALLY DEFERRED;

CREATE INDEX ON business.catalog_items (load_number_series_id);
CREATE INDEX ON business.catalog_items (category_id);
CREATE INDEX ON business.conversion_options (output_unit_id);
CREATE INDEX ON business.conversion_options (input_unit_id);
CREATE INDEX ON business.customers (merged_into_id);
CREATE INDEX ON business.driver_profiles (group_id);
CREATE INDEX ON business.machine_profiles (group_id);
CREATE INDEX ON business.truck_profiles (group_id);
CREATE INDEX ON business.waste_counter_presets (truck_profile_id);
CREATE INDEX ON business.waste_counter_presets (driver_profile_id);
CREATE INDEX ON business.business_document_settings (delivery_signer_id);
CREATE INDEX ON business.company_settings (header_signer_id);
CREATE INDEX ON business.company_settings (logo_uri);
CREATE INDEX ON business.company_settings (ministry_logo_uri);
CREATE INDEX ON business.project_company_profile (signer_id);
CREATE INDEX ON business.project_company_profile (customer_id);
CREATE INDEX ON business.project_company_profile (logo_uri);
CREATE INDEX ON business.contract_item_materials (item_id);
CREATE INDEX ON business.contract_items (whole_target_id);
CREATE INDEX ON business.contract_items (unit_id);
CREATE INDEX ON business.contract_items (project_id);
CREATE INDEX ON business.contract_whole_targets (unit_id);
CREATE INDEX ON business.contract_whole_targets (project_id);
CREATE INDEX ON business.foundations (custom_purpose_id);
CREATE INDEX ON business.foundations (legacy_wall_id);
CREATE INDEX ON business.foundations (construction_section_id);
CREATE INDEX ON business.foundations (project_id);
CREATE INDEX ON business.projects (parent_project_id);
CREATE INDEX ON business.projects (consulting_agency_id);
CREATE INDEX ON business.projects (customer_id);
CREATE INDEX ON business.schedule_tasks (project_id);
CREATE INDEX ON business.wall_bases (custom_purpose_id);
CREATE INDEX ON business.walls (project_id);
CREATE INDEX ON business.bitumen_batches (supplier_id);
CREATE INDEX ON business.bitumen_batches (grade_id);
CREATE INDEX ON business.bitumen_fill_portions (batch_id);
CREATE INDEX ON business.bitumen_fill_portions (fill_id);
CREATE INDEX ON business.bitumen_fills (project_id);
CREATE INDEX ON business.bitumen_fills (truck_id);
CREATE INDEX ON business.daily_attendance_places (attendance_id);
CREATE INDEX ON business.daily_project_reports (consulting_agency_id);
CREATE INDEX ON business.foundation_composition_records (foundation_id);
CREATE INDEX ON business.fuel_batches (supplier_id);
CREATE INDEX ON business.fuel_batches (opening_gauge_movement_id);
CREATE INDEX ON business.fuel_movements (batch_id);
CREATE INDEX ON business.fuel_movements (fuel_station_id);
CREATE INDEX ON business.fuel_movements (company_site_id);
CREATE INDEX ON business.fuel_movements (truck_profile_id);
CREATE INDEX ON business.fuel_movements (fuel_price_history_id);
CREATE INDEX ON business.fuel_movements (project_id);
CREATE INDEX ON business.fuel_movements (equipment_id);
CREATE INDEX ON business.fuel_movements (supplier_id);
CREATE INDEX ON business.loads (contract_item_id);
CREATE INDEX ON business.loads (load_number_series_id);
CREATE INDEX ON business.loads (direct_unit_id);
CREATE INDEX ON business.loads (truck_profile_id);
CREATE INDEX ON business.loads (driver_profile_id);
CREATE INDEX ON business.loads (conversion_id);
CREATE INDEX ON business.loads (item_id);
CREATE INDEX ON business.loads (project_id);
CREATE INDEX ON business.loads (customer_id);
CREATE INDEX ON business.loads (company_logo_uri);
CREATE INDEX ON business.pavement_calculations (project_id);
CREATE INDEX ON business.project_issues (project_id);
CREATE INDEX ON business.quarry_purchases (contract_item_id);
CREATE INDEX ON business.quarry_purchases (company_site_id);
CREATE INDEX ON business.quarry_purchases (unit_id);
CREATE INDEX ON business.quarry_purchases (project_id);
CREATE INDEX ON business.quarry_purchases (truck_profile_id);
CREATE INDEX ON business.quarry_purchases (driver_profile_id);
CREATE INDEX ON business.quarry_purchases (item_id);
CREATE INDEX ON business.quarry_purchases (supplier_id);
CREATE INDEX ON business.quick_text_documents (project_id);
CREATE INDEX ON business.quick_text_documents (customer_id);
CREATE INDEX ON business.quick_text_documents (company_logo_uri);
CREATE INDEX ON business.stock_batches (source_purchase_id);
CREATE INDEX ON business.stock_batches (supplier_id);
CREATE INDEX ON business.wall_base_composition_records (wall_id);
CREATE INDEX ON business.wall_base_composition_records (base_id);
CREATE INDEX ON business.wall_consumptions (custom_purpose_id);
CREATE INDEX ON business.wall_consumptions (wall_id);
CREATE INDEX ON business.waste_dumps (driver_profile_id);
CREATE INDEX ON business.waste_dumps (truck_profile_id);
CREATE INDEX ON business.waste_dumps (company_site_id);
CREATE INDEX ON business.waste_dumps (project_id);
CREATE INDEX ON business.account_payments (supplier_id);
CREATE INDEX ON business.account_payments (customer_id);
CREATE INDEX ON business.business_document_records (supplier_load_id);
CREATE INDEX ON business.business_document_records (load_id);
CREATE INDEX ON business.business_documents (supplier_id);
CREATE INDEX ON business.business_documents (customer_id);
CREATE INDEX ON business.business_documents (logo_uri);
CREATE INDEX ON business.opening_balances (supplier_id);
CREATE INDEX ON business.opening_balances (customer_id);
CREATE INDEX ON business.payment_entries (account_payment_id);
CREATE INDEX ON business.payment_entries (fuel_movement_id);
CREATE INDEX ON business.payment_entries (opening_balance_id);
CREATE INDEX ON business.payment_entries (quarry_purchase_id);
CREATE INDEX ON business.payment_entries (load_id);
CREATE INDEX ON business.bitumen_adjustments (batch_id);
CREATE INDEX ON business.contract_item_adjustments (contract_item_id);
CREATE INDEX ON business.contract_item_history (contract_item_id);
CREATE INDEX ON business.contract_item_site_entries (contract_item_id);
CREATE INDEX ON business.contract_whole_target_history (whole_target_id);
CREATE INDEX ON business.document_signer_events (signer_id);
CREATE INDEX ON business.load_number_issues (series_id);
CREATE INDEX ON business.stock_rule_versions (rule_id);
CREATE INDEX ON business.stock_use_overrides (stock_item_id);
CREATE INDEX ON business.stock_use_overrides (load_id);
CREATE INDEX ON business.bitumen_use (batch_id);
CREATE INDEX ON business.bitumen_use (load_id);
CREATE INDEX ON business.fuel_batch_allocations (batch_id);
CREATE INDEX ON business.stock_use (load_id);
CREATE INDEX ON business.stock_use (batch_id);
CREATE INDEX ON business.stock_use (item_id);

-- ---------------------------------------------------------------------------
-- 11. What happened stays as it was, whichever database user asks. The first
--     two groups and the load number are the phone's own protection rules.
-- ---------------------------------------------------------------------------

CREATE TRIGGER bitumen_adjustments_no_row_change BEFORE UPDATE OR DELETE ON business.bitumen_adjustments
  FOR EACH ROW EXECUTE FUNCTION dromex_never_changes();
CREATE TRIGGER bitumen_fill_portions_no_row_change BEFORE UPDATE OR DELETE ON business.bitumen_fill_portions
  FOR EACH ROW EXECUTE FUNCTION dromex_never_changes();
CREATE TRIGGER contract_item_adjustments_no_row_change BEFORE UPDATE OR DELETE ON business.contract_item_adjustments
  FOR EACH ROW EXECUTE FUNCTION dromex_never_changes();
CREATE TRIGGER contract_item_history_no_row_change BEFORE UPDATE OR DELETE ON business.contract_item_history
  FOR EACH ROW EXECUTE FUNCTION dromex_never_changes();
CREATE TRIGGER contract_item_site_entries_no_row_change BEFORE UPDATE OR DELETE ON business.contract_item_site_entries
  FOR EACH ROW EXECUTE FUNCTION dromex_never_changes();
CREATE TRIGGER contract_whole_target_history_no_row_change BEFORE UPDATE OR DELETE ON business.contract_whole_target_history
  FOR EACH ROW EXECUTE FUNCTION dromex_never_changes();
CREATE TRIGGER document_signer_events_no_row_change BEFORE UPDATE OR DELETE ON business.document_signer_events
  FOR EACH ROW EXECUTE FUNCTION dromex_never_changes();
CREATE TRIGGER fuel_allocation_events_no_row_change BEFORE UPDATE OR DELETE ON business.fuel_allocation_events
  FOR EACH ROW EXECUTE FUNCTION dromex_never_changes();
CREATE TRIGGER fuel_price_history_no_row_change BEFORE UPDATE OR DELETE ON business.fuel_price_history
  FOR EACH ROW EXECUTE FUNCTION dromex_never_changes();
CREATE TRIGGER load_company_name_updates_no_row_change BEFORE UPDATE OR DELETE ON business.load_company_name_updates
  FOR EACH ROW EXECUTE FUNCTION dromex_never_changes();
CREATE TRIGGER load_number_issues_no_row_change BEFORE UPDATE OR DELETE ON business.load_number_issues
  FOR EACH ROW EXECUTE FUNCTION dromex_never_changes();
CREATE TRIGGER load_versions_no_row_change BEFORE UPDATE OR DELETE ON business.load_versions
  FOR EACH ROW EXECUTE FUNCTION dromex_never_changes();
CREATE TRIGGER stock_rule_versions_no_row_change BEFORE UPDATE OR DELETE ON business.stock_rule_versions
  FOR EACH ROW EXECUTE FUNCTION dromex_never_changes();
CREATE TRIGGER stock_use_overrides_no_row_change BEFORE UPDATE OR DELETE ON business.stock_use_overrides
  FOR EACH ROW EXECUTE FUNCTION dromex_never_changes();

-- A fill can only be cancelled.
CREATE FUNCTION business.bitumen_fills_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'Cancelled' OR (NEW.total_kg, NEW.fill_date, NEW.confirmed_at, NEW.truck_name, NEW.destination_type, NEW.created_at)
     IS DISTINCT FROM (OLD.total_kg, OLD.fill_date, OLD.confirmed_at, OLD.truck_name, OLD.destination_type, OLD.created_at) THEN
    RAISE EXCEPTION 'a bitumen fill cannot change; it is cancelled and recorded again'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER bitumen_fills_guard BEFORE UPDATE ON business.bitumen_fills
  FOR EACH ROW EXECUTE FUNCTION business.bitumen_fills_guard();
CREATE TRIGGER bitumen_fills_no_delete BEFORE DELETE ON business.bitumen_fills
  FOR EACH ROW EXECUTE FUNCTION dromex_never_deleted();

CREATE FUNCTION business.loads_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.load_number IS NOT NULL AND NEW.load_number IS DISTINCT FROM OLD.load_number THEN
    RAISE EXCEPTION 'a load number cannot change once it is given'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER loads_guard BEFORE UPDATE ON business.loads
  FOR EACH ROW EXECUTE FUNCTION business.loads_guard();

-- Money and documents. The arguments of the trigger are the columns that may
-- change: the cancellation, and what is worked out from the payments.
CREATE FUNCTION business.only_these_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF to_jsonb(NEW) - TG_ARGV::text[] IS DISTINCT FROM to_jsonb(OLD) - TG_ARGV::text[] THEN
    RAISE EXCEPTION 'business.%: only % may change', TG_TABLE_NAME, array_to_string(TG_ARGV::text[], ', ')
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER account_payments_guard BEFORE UPDATE ON business.account_payments
  FOR EACH ROW EXECUTE FUNCTION business.only_these_change('status', 'cancellation_reason', 'cancelled_at');
CREATE TRIGGER payment_entries_guard BEFORE UPDATE ON business.payment_entries
  FOR EACH ROW EXECUTE FUNCTION business.only_these_change('status', 'cancellation_reason', 'cancelled_at');
CREATE TRIGGER opening_balances_guard BEFORE UPDATE ON business.opening_balances
  FOR EACH ROW EXECUTE FUNCTION business.only_these_change('payment_status', 'status', 'cancellation_reason', 'cancelled_at', 'status_before_cancellation');

-- A draft may change. An issued document can only be cancelled, and a
-- cancelled one stays as it is.
CREATE TRIGGER business_documents_issued BEFORE UPDATE ON business.business_documents
  FOR EACH ROW WHEN (OLD.status = 'Issued')
  EXECUTE FUNCTION business.only_these_change('status', 'cancelled_at', 'cancellation_reason', 'status_history_json', 'updated_at');
CREATE TRIGGER business_documents_cancelled BEFORE UPDATE ON business.business_documents
  FOR EACH ROW WHEN (OLD.status = 'Cancelled' OR (OLD.status = 'Issued' AND NEW.status <> 'Cancelled'))
  EXECUTE FUNCTION dromex_never_changes();

CREATE TRIGGER business_document_records_issued BEFORE UPDATE ON business.business_document_records
  FOR EACH ROW WHEN (OLD.document_status = 'Issued')
  EXECUTE FUNCTION business.only_these_change('document_status');
CREATE TRIGGER business_document_records_cancelled BEFORE UPDATE ON business.business_document_records
  FOR EACH ROW WHEN (OLD.document_status = 'Cancelled' OR (OLD.document_status = 'Issued' AND NEW.document_status <> 'Cancelled'))
  EXECUTE FUNCTION dromex_never_changes();
CREATE TRIGGER business_document_records_no_delete BEFORE DELETE ON business.business_document_records
  FOR EACH ROW WHEN (OLD.document_status <> 'Draft')
  EXECUTE FUNCTION dromex_never_deleted();

CREATE TRIGGER account_payments_no_delete BEFORE DELETE ON business.account_payments
  FOR EACH ROW EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER business_documents_no_delete BEFORE DELETE ON business.business_documents
  FOR EACH ROW EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER opening_balances_no_delete BEFORE DELETE ON business.opening_balances
  FOR EACH ROW EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER payment_entries_no_delete BEFORE DELETE ON business.payment_entries
  FOR EACH ROW EXECUTE FUNCTION dromex_never_deleted();

-- Emptying a table goes around the rules for single rows.
CREATE TRIGGER account_payments_no_truncate BEFORE TRUNCATE ON business.account_payments
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER bitumen_adjustments_no_truncate BEFORE TRUNCATE ON business.bitumen_adjustments
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER bitumen_fill_portions_no_truncate BEFORE TRUNCATE ON business.bitumen_fill_portions
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER bitumen_fills_no_truncate BEFORE TRUNCATE ON business.bitumen_fills
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER business_document_records_no_truncate BEFORE TRUNCATE ON business.business_document_records
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER business_documents_no_truncate BEFORE TRUNCATE ON business.business_documents
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER contract_item_adjustments_no_truncate BEFORE TRUNCATE ON business.contract_item_adjustments
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER contract_item_history_no_truncate BEFORE TRUNCATE ON business.contract_item_history
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER contract_item_site_entries_no_truncate BEFORE TRUNCATE ON business.contract_item_site_entries
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER contract_whole_target_history_no_truncate BEFORE TRUNCATE ON business.contract_whole_target_history
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER document_signer_events_no_truncate BEFORE TRUNCATE ON business.document_signer_events
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER fuel_allocation_events_no_truncate BEFORE TRUNCATE ON business.fuel_allocation_events
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER fuel_price_history_no_truncate BEFORE TRUNCATE ON business.fuel_price_history
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER load_company_name_updates_no_truncate BEFORE TRUNCATE ON business.load_company_name_updates
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER load_number_issues_no_truncate BEFORE TRUNCATE ON business.load_number_issues
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER load_versions_no_truncate BEFORE TRUNCATE ON business.load_versions
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER loads_no_truncate BEFORE TRUNCATE ON business.loads
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER opening_balances_no_truncate BEFORE TRUNCATE ON business.opening_balances
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER payment_entries_no_truncate BEFORE TRUNCATE ON business.payment_entries
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER stock_rule_versions_no_truncate BEFORE TRUNCATE ON business.stock_rule_versions
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER stock_use_overrides_no_truncate BEFORE TRUNCATE ON business.stock_use_overrides
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();
