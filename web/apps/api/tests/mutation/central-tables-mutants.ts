import { runMutants, type Mutant } from './run-mutants.ts';

/**
 * Shows that the tests of the server's tables for the business records (DEC-718,
 * step 3) are not decoration: a protection rule is taken away on purpose, one
 * at a time, and a test must notice. The value rules of the tables are not
 * here: tests/integration/business-tables.test.ts takes each of them away
 * itself.
 *
 *   node --experimental-strip-types tests/mutation/central-tables-mutants.ts db
 */

const KEEPING = 'migrations/dromex/0019_dromex_records.sql';
const RECORDS = 'migrations/dromex/0020_business_records.sql';
const ABOUT = ['tests/integration/record-keeping.test.ts'];
const BUSINESS = ['tests/integration/business-records.test.ts'];
const TABLES = ['tests/integration/business-tables.test.ts'];

const broken = (name: string, file: string, find: string, replace: string, tests: string[]): Mutant => ({ name, kind: 'db', file, find, replace, tests });

const MUTANTS: Mutant[] = [
  broken('history can be rewritten', KEEPING, `  RAISE EXCEPTION '% rows are never changed or deleted', TG_TABLE_NAME\n    USING ERRCODE = 'insufficient_privilege';`, '  RETURN COALESCE(NEW, OLD);', ABOUT),
  broken('money can be deleted', KEEPING, `  RAISE EXCEPTION '% rows are never deleted', TG_TABLE_NAME\n    USING ERRCODE = 'insufficient_privilege';`, '  RETURN COALESCE(NEW, OLD);', BUSINESS),
  broken('a version is skipped', KEEPING, 'NEW.version <> OLD.version + 1', 'NEW.version <= OLD.version', ABOUT),
  broken('a change without a person', KEEPING, 'CHECK (version = 1 OR changed_by_user_id IS NOT NULL)', 'CHECK (true)', ABOUT),
  broken('a change without a record', KEEPING, '  CONSTRAINT dromex_change_record FOREIGN KEY (table_name, record_id)\n    REFERENCES dromex_record (table_name, record_id) DEFERRABLE INITIALLY DEFERRED,\n', '', ABOUT),
  broken('the same photos are counted twice', KEEPING, 'UNIQUE NULLS NOT DISTINCT', 'UNIQUE', ABOUT),
  broken('a number is given a second time', KEEPING, 'NEW.next_number <= OLD.next_number', 'NEW.next_number < OLD.next_number', ABOUT),
  broken('a record gets two numbers', KEEPING, '  CONSTRAINT dromex_number_issue_printed_once UNIQUE (kind, full_number),\n  CONSTRAINT dromex_number_issue_one_per_record UNIQUE (kind, record_id)', '  CONSTRAINT dromex_number_issue_printed_once UNIQUE (kind, full_number)', ABOUT),
  broken('the path of a logo on the phone gets in', RECORDS, 'ALTER TABLE business.company_settings ADD FOREIGN KEY (logo_uri) REFERENCES dromex_media (fingerprint) DEFERRABLE INITIALLY DEFERRED;\n', '', BUSINESS),
  broken('a link must be there at once', RECORDS, 'ALTER TABLE business.projects ADD FOREIGN KEY (customer_id) REFERENCES business.customers (id) DEFERRABLE INITIALLY DEFERRED;', 'ALTER TABLE business.projects ADD FOREIGN KEY (customer_id) REFERENCES business.customers (id);', BUSINESS),
  broken('a load gets another number', RECORDS, 'IF OLD.load_number IS NOT NULL AND NEW.load_number IS DISTINCT FROM OLD.load_number THEN', 'IF false THEN', BUSINESS),
  broken('a cancelled bitumen fill comes back', RECORDS, `IF OLD.status = 'Cancelled' OR (NEW.total_kg`, 'IF (NEW.total_kg', BUSINESS),
  broken('the amount of a payment is changed', RECORDS, `BEFORE UPDATE ON business.payment_entries\n  FOR EACH ROW EXECUTE FUNCTION business.only_these_change('status',`, `BEFORE UPDATE ON business.payment_entries\n  FOR EACH ROW EXECUTE FUNCTION business.only_these_change('amount_usd_cents', 'status',`, BUSINESS),
  broken('an issued invoice is changed', RECORDS, `  FOR EACH ROW WHEN (OLD.status = 'Issued')\n`, `  FOR EACH ROW WHEN (OLD.status = 'Nothing')\n`, BUSINESS),
  broken('a cancelled invoice comes back', RECORDS, `(OLD.status = 'Cancelled' OR (OLD.status = 'Issued' AND NEW.status <> 'Cancelled'))`, `(OLD.status = 'Issued' AND NEW.status <> 'Cancelled')`, BUSINESS),
  broken('a line of an issued invoice is deleted', RECORDS, `WHEN (OLD.document_status <> 'Draft')`, `WHEN (OLD.document_status = 'Cancelled')`, BUSINESS),
  broken('two trucks with the same plate in other letters', RECORDS, 'business.truck_profiles (lower(plate COLLATE "C"))', 'business.truck_profiles (plate)', BUSINESS),
  broken('a table loses a column', RECORDS, '  cancellation_reason text,\n  cancelled_at business.moment,\n  created_at business.moment NOT NULL,\n  dromex_position bigint GENERATED ALWAYS AS IDENTITY,\n  CHECK ((party_type', '  cancelled_at business.moment,\n  created_at business.moment NOT NULL,\n  dromex_position bigint GENERATED ALWAYS AS IDENTITY,\n  CHECK ((party_type', TABLES),
  broken('the server may delete a load', 'src/central/tables.ts', "  'measurement_units', 'project_company_profile',", "  'loads', 'measurement_units', 'project_company_profile',", BUSINESS),
];

runMutants('central-tables', MUTANTS);
