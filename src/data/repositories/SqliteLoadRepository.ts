import { resolveVatRate, validateAccountVat } from '../../domain/accountVat';
import type { SQLiteDatabase } from 'expo-sqlite';

import {
  calculateLoad,
  emptyLoadDraft,
  ENTERED_DIRECTLY,
  type ConfirmedLoad,
  type ConversionDraft,
  type ConversionOption,
  type DriverProfile,
  type LoadDraft,
  type LoadCorrectionDraft,
  type LoadCorrectionEntry,
  type LoadItemOption,
  type LoadSetupOptions,
  type MachineDraft,
  type MachineProfile,
  type MeasurementUnit,
  type Project,
  type ProjectDraft,
  type ProjectInformationDraft,
  type TruckDraft,
  type TruckProfile,
  type UnitDraft,
  validateLoadDraft,
  validateProjectStartDate, isSubProjectNameTaken, validateSubProjectDraft, type SubProjectDraft, validateProjectInformation,
} from '../../domain/loads';
import type { DirectoryProfiles, LoadRepository } from './LoadRepository';
import { resolveDraftGroupId } from './directoryGroupChecks';
import type { GroupChoice } from '../../domain/directoryGroups';
import {paymentStatus} from '../../domain/financials';
import {
  findPersonNameConflict, isPersonRole, isTruckCrewEligible, normalizePersonName, personRoleLabels, truckCrewRoleLabel, validatePersonDraft,
  type PersonDraft, type PersonProfile, type PersonRole, type PersonRoleChange, type TruckCrewRole,
} from '../../domain/people';
import { resolveConsultingAgencySelectorOptions, type ConsultingAgencyOption } from '../../domain/profiles';
import { SqliteProfileRepository } from './SqliteProfileRepository';
import { issueLoadNumber } from './SqliteLoadNumberSeriesRepository';
import { deliverySignatureFor, recordSignerEvent } from './SqliteDocumentSignerRepository';
import { supplierSignatureForNewLoad } from './SqliteCompanyHeaderRepository';
import type { ContractTrackingMode } from '../../domain/contractQuantities';
import { correctionChanges, correctionToLoadDraft, correctionVatRate, isFullCorrection, loadLocalDate, validateLoadCorrection, type LoadCorrectionContext } from '../../domain/loadCorrection';
import type { SignerDisplay, SignerSnapshot } from '../../domain/documentSigners';
import { parseStoredSignature } from '../../domain/supervisors';
import { applyCompanyContractLink, linkAtConfirmation, planCompanyContractLink } from './contractLinks';
import { projectNameSql, resolveRecordProject } from './projectPlace';
import {loadNumberSql,numbersWait} from '../sharing/waitingNumbers';
import type {CopyKind,FirstCopy} from '../../domain/receiptIdentity';

type UnitRow = { id: string; name: string; symbol: string; is_active: number };
type ConversionRow = {
  id: string; name: string; input_unit_id: string; input_unit_name: string;
  input_unit_symbol: string; output_unit_id: string; output_unit_name: string;
  output_unit_symbol: string; input_quantity: number; output_quantity: number;
  decimal_places: number; is_active: number;
};
type ProjectRow = {
  id: string; customer_id: string; customer_name: string; name: string; location: string;
  status: 'active' | 'completed'; notes: string | null;start_date:string|null;end_date:string|null;created_at:string;updated_at:string;
  consulting_agency_id: string | null;
  parent_project_id?: string | null;
};
type ItemRow = {
  id: string; name: string; internal_code: string | null; category_name: string;
  default_receipt_price_usd_cents: number | null; default_unit_id: string | null;
};
/**
 * Internal compatibility rows (migration 24's "Supplier Delivering" driver) share the table but are
 * not people: they never appear in People, in search, or in duplicate checks, and cannot be edited.
 */
const NOT_SYSTEM_ROW = "substr(id,1,7) <> 'system_'";
/** DEC-476. A row of the unified People table, which keeps its legacy name driver_profiles. */
type PersonRow = {
  id: string; name: string; phone: string | null; license_number: string | null; notes: string | null; is_active: number;
  person_role: PersonRole; job_title: string | null; role_history_json: string | null; created_at: string; updated_at: string;
  /** DEC-563 (migration 71). */
  group_id?: string | null;
};
type TruckRow = { id: string; plate: string; make_model: string | null; capacity_kg: number | null; owner_name: string | null; notes: string | null; is_active: number; group_id?: string | null };
type MachineRow = { id: string; name: string; machine_type: string | null; identifier: string | null; notes: string | null; is_active: number; group_id?: string | null };
const truckFromRow = (row: TruckRow): TruckProfile => ({ id: row.id, plate: row.plate, makeModel: row.make_model, capacityKg: row.capacity_kg, ownerName: row.owner_name, notes: row.notes, isActive: row.is_active === 1, groupId: row.group_id ?? null });
const machineFromRow = (row: MachineRow): MachineProfile => ({ id: row.id, name: row.name, machineType: row.machine_type, identifier: row.identifier, notes: row.notes, isActive: row.is_active === 1, groupId: row.group_id ?? null });
type LoadRow = {
  id: string; transaction_number: string; confirmed_at: string; customer_id: string; project_id: string | null; item_id: string; truck_profile_id: string | null; customer_name: string;
  project_name: string | null; sub_project_name?: string | null; project_location: string | null; destination_address: string | null;
  item_name: string; item_code: string | null; category_name: string; driver_name: string;
  truck_plate: string; requested_quantity_kg: number | null; empty_weight_kg: number;
  full_weight_kg: number; net_weight_kg: number; conversion_name: string;
  conversion_rule: string; output_unit_symbol: string; converted_quantity: number;
  billed_quantity: number; unit_price_usd_cents: number | null; subtotal_usd_cents: number | null;
  vat_rate_basis_points: number | null; vat_amount_usd_cents: number | null;
  final_total_usd_cents: number | null; payment_status: ConfirmedLoad['paymentStatus'];
  signature_status: ConfirmedLoad['signatureStatus']; notes: string | null; company_name: string;
  company_address: string | null; company_phone: string | null; company_email: string | null;
  company_tax_vat_number: string | null; company_receipt_footer: string | null;
  signature_json: string | null; company_logo_uri: string | null;
  conversion_id: string;
  quantity_method: 'weighbridge' | 'direct'; direct_quantity: number | null;
  direct_unit_id: string | null; direct_unit_name: string | null; direct_unit_symbol: string | null;
  status: 'Active' | 'Cancelled'; cancellation_reason: string | null; cancelled_at: string | null;
  correction_history_json: string | null;
  driver_profile_id: string | null; driver_role: TruckCrewRole | null;
  shown_number?: string | null; copies_json?: string | null; entered_at?: string | null; load_number_series_name?: string | null; contract_item_id?: string | null;
  supplier_signature_json?: string | null;
};

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}
function clean(value: string): string | null { const next = value.trim().replace(/\s+/g, ' '); return next || null; }
function roleHistory(value: string | null): PersonRoleChange[] {
  try {
    const parsed: unknown = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed.filter((entry): entry is PersonRoleChange => !!entry && typeof entry === 'object' && isPersonRole((entry as PersonRoleChange).fromRole) && isPersonRole((entry as PersonRoleChange).toRole) && typeof (entry as PersonRoleChange).changedAt === 'string') : [];
  } catch { return []; }
}
function personFromRow(row: PersonRow): PersonProfile {
  return {
    id: row.id, name: row.name, role: row.person_role, jobTitle: row.job_title, phone: row.phone, licenseNumber: row.license_number,
    notes: row.notes, isActive: row.is_active === 1, roleHistory: roleHistory(row.role_history_json), groupId: row.group_id ?? null, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}
function crewFromRow(row: PersonRow): DriverProfile {
  return { id: row.id, name: row.name, phone: row.phone, licenseNumber: row.license_number, notes: row.notes, isActive: row.is_active === 1, role: row.person_role === 'operator' ? 'operator' : 'driver' };
}
/** How a correction's audit history names the person on a receipt, e.g. "Ali Mansour (Operator)". */
function crewLabel(name: string | null, role: TruckCrewRole | null): string | null {
  return name ? `${name} (${truckCrewRoleLabel(role)})` : null;
}
function localToday(){const value=new Date();return`${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}`;}
function unitFromRow(row: UnitRow): MeasurementUnit {
  return { id: row.id, name: row.name, symbol: row.symbol, isActive: row.is_active === 1 };
}
function conversionFromRow(row: ConversionRow): ConversionOption {
  return {
    id: row.id, name: row.name, inputUnitId: row.input_unit_id, inputUnitName: row.input_unit_name,
    inputUnitSymbol: row.input_unit_symbol, outputUnitId: row.output_unit_id,
    outputUnitName: row.output_unit_name, outputUnitSymbol: row.output_unit_symbol,
    inputQuantity: row.input_quantity, outputQuantity: row.output_quantity,
    decimalPlaces: row.decimal_places, isActive: row.is_active === 1,
  };
}
function safeCorrectionHistory(value: string | null): LoadCorrectionEntry[] {
  try { return JSON.parse(value || '[]') as LoadCorrectionEntry[]; } catch { return []; }
}
/** DEC-503. Reads a load's supplier-signature copy without ever throwing; anything unreadable is left off. */
function parseSupplierSignature(json: string | null | undefined): SignerSnapshot | null {
  if (!json) return null;
  try {
    const value = JSON.parse(json) as Partial<SignerSnapshot>;
    if (!value || typeof value.name !== 'string' || (value.display !== 'name_only' && value.display !== 'name_with_signature')) return null;
    const strokes = parseStoredSignature(JSON.stringify(value.signature ?? []));
    if (strokes.damaged) return null;
    return { signerId: String(value.signerId ?? ''), name: value.name, jobTitle: value.jobTitle ?? null, department: value.department ?? null, display: value.display, signature: strokes.strokes };
  } catch { return null; }
}
function projectFromRow(row: ProjectRow): Project {
  return { id: row.id, customerId: row.customer_id, customerName: row.customer_name, name: row.name, location: row.location, status: row.status, notes: row.notes,startDate:row.start_date??row.created_at.slice(0,10),endDate:row.end_date??(row.status==='completed'?row.updated_at.slice(0,10):null),consultingAgencyId:row.consulting_agency_id,parentProjectId:row.parent_project_id??null };
}
/** DEC-715. Every load with the number it has, or the one it waits for, and the copies given away before that. */
const LOADS = `SELECT loads.*, ${loadNumberSql('loads')} shown_number, (SELECT copies_json FROM sharing_waited_loads WHERE load_id = loads.id) copies_json FROM loads`;
function firstCopies(value: string | null | undefined): FirstCopy[] {
  try { return JSON.parse(value ?? '[]') as FirstCopy[]; } catch { return []; }
}
function loadFromRow(row: LoadRow): ConfirmedLoad {
  const quantityMethod = row.quantity_method ?? 'weighbridge';
  const directConverted = quantityMethod === 'direct' && (row.conversion_rule ?? ENTERED_DIRECTLY) !== ENTERED_DIRECTLY;
  return {
    quantityMethod,
    customerId: row.customer_id, projectId: row.project_id, itemId: row.item_id, truckId: row.truck_profile_id, conversionId: row.conversion_id, directUnitId: row.direct_unit_id,
    id: row.id, transactionNumber: row.transaction_number, confirmedAt: row.confirmed_at,
    customerName: row.customer_name, projectName: row.project_name, subProjectName: row.sub_project_name ?? null, projectLocation: row.project_location,
    destinationAddress: row.destination_address, itemName: row.item_name, itemCode: row.item_code,
    categoryName: row.category_name, driverName: row.driver_name, driverRole: row.driver_role ?? null, driverId: row.driver_profile_id, truckPlate: row.truck_plate,
    requestedQuantityKg: quantityMethod === 'weighbridge' ? row.requested_quantity_kg : null,
    emptyWeightKg: quantityMethod === 'weighbridge' ? row.empty_weight_kg : null,
    fullWeightKg: quantityMethod === 'weighbridge' ? row.full_weight_kg : null,
    netWeightKg: quantityMethod === 'weighbridge' ? row.net_weight_kg : null,
    // Phase 2. A direct load shows its conversion only when one was used; a plain direct load keeps these empty, as before.
    conversionName: quantityMethod === 'weighbridge' || directConverted ? row.conversion_name : null,
    conversionRule: quantityMethod === 'weighbridge' || directConverted ? row.conversion_rule : null,
    directQuantity: row.direct_quantity, directUnitName: row.direct_unit_name, directUnitSymbol: row.direct_unit_symbol,
    outputUnitSymbol: row.output_unit_symbol, convertedQuantity: row.converted_quantity,
    billedQuantity: row.billed_quantity, unitPriceUsd: row.unit_price_usd_cents == null ? null : row.unit_price_usd_cents / 100,
    subtotalUsd: row.subtotal_usd_cents == null ? null : row.subtotal_usd_cents / 100,
    vatRatePercent: row.vat_rate_basis_points == null ? null : row.vat_rate_basis_points / 100,
    vatAmountUsd: row.vat_amount_usd_cents == null ? null : row.vat_amount_usd_cents / 100,
    finalTotalUsd: row.final_total_usd_cents == null ? null : row.final_total_usd_cents / 100,
    paymentStatus: row.payment_status, signatureStatus: row.signature_status,
    signaturePaths: row.signature_json ? JSON.parse(row.signature_json) as string[] : [], notes: row.notes,
    companyName: row.company_name, companyAddress: row.company_address, companyPhone: row.company_phone,
    companyEmail: row.company_email, companyTaxVatNumber: row.company_tax_vat_number,
    companyReceiptFooter: row.company_receipt_footer, companyLogoUri: row.company_logo_uri,
    status: row.status ?? 'Active', cancellationReason: row.cancellation_reason, cancelledAt: row.cancelled_at,
    correctionHistory: safeCorrectionHistory(row.correction_history_json),
    loadNumber: row.shown_number ?? null, enteredAt: row.entered_at ?? null, firstCopies: firstCopies(row.copies_json), loadNumberSeriesName: row.load_number_series_name ?? null, contractItemId: row.contract_item_id ?? null,
    supplierSignature: parseSupplierSignature(row.supplier_signature_json),
  };
}

export class SqliteLoadRepository implements LoadRepository {
  private readonly profiles: SqliteProfileRepository;
  constructor(private readonly db: SQLiteDatabase) { this.profiles = new SqliteProfileRepository(db); }

  async getSetupOptions(): Promise<LoadSetupOptions> {
    const [customers, companySettings, unitRows, conversionRows, projectRows, itemRows, crewRows, truckRows, machineRows] = await Promise.all([
      this.profiles.listCustomers(),
      this.profiles.getCompanySettings(),
      this.db.getAllAsync<UnitRow>('SELECT * FROM measurement_units WHERE is_active = 1 ORDER BY name COLLATE NOCASE'),
      this.db.getAllAsync<ConversionRow>(`SELECT c.*, iu.name input_unit_name, iu.symbol input_unit_symbol,
        ou.name output_unit_name, ou.symbol output_unit_symbol FROM conversion_options c
        JOIN measurement_units iu ON iu.id = c.input_unit_id JOIN measurement_units ou ON ou.id = c.output_unit_id
        WHERE c.is_active = 1 AND iu.is_active=1 AND ou.is_active=1 ORDER BY c.name COLLATE NOCASE`),
      this.db.getAllAsync<ProjectRow>(`SELECT p.*, ${projectNameSql('p')} name, c.name customer_name FROM projects p JOIN customers c ON c.id = p.customer_id
        WHERE p.status = 'active' AND p.is_archived = 0 ORDER BY ${projectNameSql('p')} COLLATE NOCASE`),
      this.db.getAllAsync<ItemRow>(`SELECT i.id, i.name, i.internal_code, i.default_unit_id, c.name category_name,
        i.default_receipt_price_usd_cents FROM catalog_items i JOIN categories c ON c.id = i.category_id
        WHERE i.is_active = 1 AND i.loads_enabled = 1 ORDER BY i.name COLLATE NOCASE`),
      // DEC-477. Everyone who may be named on a receipt: active Drivers and Operators, never Workers.
      this.db.getAllAsync<PersonRow>("SELECT * FROM driver_profiles WHERE is_active = 1 AND person_role IN ('driver','operator') ORDER BY name COLLATE NOCASE"),
      this.db.getAllAsync<TruckRow>('SELECT * FROM truck_profiles WHERE is_active = 1 ORDER BY plate COLLATE NOCASE'),
      this.db.getAllAsync<MachineRow>('SELECT * FROM machine_profiles WHERE is_active = 1 ORDER BY name COLLATE NOCASE'),
    ]);
    const items: LoadItemOption[] = itemRows.map((row) => ({
      id: row.id, name: row.name, internalCode: row.internal_code, categoryName: row.category_name,
      defaultPriceUsd: row.default_receipt_price_usd_cents == null ? null : row.default_receipt_price_usd_cents / 100,
      defaultUnitId: row.default_unit_id,
    }));
    const drivers: DriverProfile[] = crewRows.map(crewFromRow);
    const trucks: TruckProfile[] = truckRows.map((row) => ({ id: row.id, plate: row.plate, makeModel: row.make_model, capacityKg: row.capacity_kg, ownerName: row.owner_name, notes: row.notes, isActive: row.is_active === 1 }));
    const machines: MachineProfile[] = machineRows.map((row) => ({ id: row.id, name: row.name, machineType: row.machine_type, identifier: row.identifier, notes: row.notes, isActive: row.is_active === 1 }));
    // Phase 2. The Plant Company's default signer signs new loads; the Delivery Authorization default signer is the fallback.
    const supplier = await supplierSignatureForNewLoad(this.db);
    return { customers: customers.filter((value) => value.isActive), companySettings, units: unitRows.map(unitFromRow), conversions: conversionRows.map(conversionFromRow), projects: projectRows.map(projectFromRow), items, drivers, trucks, machines, deliverySignature: supplier.signature, supplierSignatureNote: supplier.note };
  }

  async createUnit(draft: UnitDraft): Promise<MeasurementUnit> {
    const name = draft.name.trim().replace(/\s+/g, ' '); const symbol = draft.symbol.trim();
    if (!name || !symbol) throw new Error('Unit name and symbol are required.');
    const now = new Date().toISOString(); const unit = { id: makeId('unit'), name, symbol, isActive: true };
    await this.db.withTransactionAsync(async () => {
      await this.db.runAsync('INSERT INTO measurement_units (id, name, symbol, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', unit.id, name, symbol, now, now);
      await this.enqueue('measurementUnit', unit.id, unit);
    });
    return unit;
  }

  async createConversion(draft: ConversionDraft): Promise<ConversionOption> {
    if (!draft.name.trim() || !draft.inputUnitId || !draft.outputUnitId) throw new Error('Conversion name and both units are required.');
    if (!(draft.inputQuantity > 0) || !(draft.outputQuantity > 0)) throw new Error('Conversion quantities must be positive.');
    if (!Number.isInteger(draft.decimalPlaces) || draft.decimalPlaces < 0 || draft.decimalPlaces > 6) throw new Error('Decimal places must be a whole number from 0 to 6.');
    const now = new Date().toISOString(); const id = makeId('conversion');
    await this.db.withTransactionAsync(async () => {
      await this.db.runAsync(`INSERT INTO conversion_options (id, name, input_unit_id, output_unit_id, input_quantity,
        output_quantity, decimal_places, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, draft.name.trim(), draft.inputUnitId, draft.outputUnitId, draft.inputQuantity, draft.outputQuantity, draft.decimalPlaces, now, now);
      await this.enqueue('conversionOption', id, { id, ...draft, isActive: true });
    });
    const options = await this.getSetupOptions();
    const created = options.conversions.find((value) => value.id === id); if (!created) throw new Error('Conversion was not saved.'); return created;
  }

  async listMeasurementUnits():Promise<MeasurementUnit[]>{return (await this.db.getAllAsync<UnitRow>('SELECT * FROM measurement_units ORDER BY is_active DESC,name COLLATE NOCASE')).map(unitFromRow);}
  async updateUnit(id:string,draft:UnitDraft):Promise<MeasurementUnit>{const name=draft.name.trim().replace(/\s+/g,' '),symbol=draft.symbol.trim();if(!name||!symbol)throw new Error('Unit name and symbol are required.');const now=new Date().toISOString();const result=await this.db.runAsync('UPDATE measurement_units SET name=?,symbol=?,updated_at=? WHERE id=?',name,symbol,now,id);if(!result.changes)throw new Error('Measurement unit was not found.');const row=await this.db.getFirstAsync<UnitRow>('SELECT * FROM measurement_units WHERE id=?',id);await this.enqueue('measurementUnit',id,{...unitFromRow(row!),updatedAt:now});return unitFromRow(row!);}
  async removeUnit(id:string):Promise<'deleted'|'deactivated'>{const references=await this.db.getFirstAsync<{total:number}>(`SELECT (SELECT COUNT(*) FROM conversion_options WHERE input_unit_id=? OR output_unit_id=?)+(SELECT COUNT(*) FROM catalog_items WHERE default_unit_id=?)+(SELECT COUNT(*) FROM loads WHERE direct_unit_id=?) total`,id,id,id,id);if((references?.total??0)>0){await this.db.withTransactionAsync(async()=>{await this.db.runAsync('UPDATE measurement_units SET is_active=0,updated_at=? WHERE id=?',new Date().toISOString(),id);await this.db.runAsync('UPDATE conversion_options SET is_active=0,updated_at=? WHERE input_unit_id=? OR output_unit_id=?',new Date().toISOString(),id,id);await this.enqueue('measurementUnit',id,{id,isActive:false});});return'deactivated';}await this.db.runAsync('DELETE FROM measurement_units WHERE id=?',id);await this.enqueue('measurementUnit',id,{id,deleted:true});return'deleted';}
  async setUnitActive(id:string,isActive:boolean):Promise<void>{if(isActive){const row=await this.db.getFirstAsync<UnitRow>('SELECT * FROM measurement_units WHERE id=?',id);if(!row)throw new Error('Measurement unit was not found.');}await this.db.runAsync('UPDATE measurement_units SET is_active=?,updated_at=? WHERE id=?',isActive?1:0,new Date().toISOString(),id);if(!isActive)await this.db.runAsync('UPDATE conversion_options SET is_active=0,updated_at=? WHERE input_unit_id=? OR output_unit_id=?',new Date().toISOString(),id,id);await this.enqueue('measurementUnit',id,{id,isActive});}
  async listConversionOptions():Promise<ConversionOption[]>{return (await this.db.getAllAsync<ConversionRow>(`SELECT c.*,iu.name input_unit_name,iu.symbol input_unit_symbol,ou.name output_unit_name,ou.symbol output_unit_symbol FROM conversion_options c JOIN measurement_units iu ON iu.id=c.input_unit_id JOIN measurement_units ou ON ou.id=c.output_unit_id ORDER BY c.is_active DESC,c.name COLLATE NOCASE`)).map(conversionFromRow);}
  async updateConversion(id:string,draft:ConversionDraft):Promise<ConversionOption>{if(!draft.name.trim()||!draft.inputUnitId||!draft.outputUnitId)throw new Error('Conversion name and both units are required.');if(!(draft.inputQuantity>0)||!(draft.outputQuantity>0))throw new Error('Conversion quantities must be positive.');if(!Number.isInteger(draft.decimalPlaces)||draft.decimalPlaces<0||draft.decimalPlaces>6)throw new Error('Decimal places must be a whole number from 0 to 6.');const now=new Date().toISOString();const result=await this.db.runAsync('UPDATE conversion_options SET name=?,input_unit_id=?,output_unit_id=?,input_quantity=?,output_quantity=?,decimal_places=?,updated_at=? WHERE id=?',draft.name.trim(),draft.inputUnitId,draft.outputUnitId,draft.inputQuantity,draft.outputQuantity,draft.decimalPlaces,now,id);if(!result.changes)throw new Error('Conversion option was not found.');await this.enqueue('conversionOption',id,{id,...draft,updatedAt:now});const row=(await this.listConversionOptions()).find(value=>value.id===id);if(!row)throw new Error('Conversion option could not be reloaded.');return row;}
  async removeConversion(id:string):Promise<'deleted'|'deactivated'>{const used=await this.db.getFirstAsync<{total:number}>('SELECT COUNT(*) total FROM loads WHERE conversion_id=?',id);if((used?.total??0)>0){await this.setConversionActive(id,false);return'deactivated';}await this.db.runAsync('DELETE FROM conversion_options WHERE id=?',id);await this.enqueue('conversionOption',id,{id,deleted:true});return'deleted';}
  async setConversionActive(id:string,isActive:boolean):Promise<void>{if(isActive){const row=await this.db.getFirstAsync<{units_active:number}>('SELECT MIN(iu.is_active,ou.is_active) units_active FROM conversion_options c JOIN measurement_units iu ON iu.id=c.input_unit_id JOIN measurement_units ou ON ou.id=c.output_unit_id WHERE c.id=?',id);if(!row)throw new Error('Conversion option was not found.');if(!row.units_active)throw new Error('Reactivate both measurement units before this conversion.');}await this.db.runAsync('UPDATE conversion_options SET is_active=?,updated_at=? WHERE id=?',isActive?1:0,new Date().toISOString(),id);await this.enqueue('conversionOption',id,{id,isActive});}

  async createProject(draft: ProjectDraft): Promise<Project> {
    if (!draft.customerId || !draft.name.trim() || !draft.location.trim()) throw new Error('Customer, project name, and location are required.');
    const customer = (await this.profiles.listCustomers()).find((value) => value.id === draft.customerId && value.isActive);
    if (!customer) throw new Error('Select an active customer.');
    const now = new Date().toISOString(); const id = makeId('project');
    await this.db.withTransactionAsync(async () => {
      await this.db.runAsync(`INSERT INTO projects (id, customer_id, name, location, notes, start_date, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, id, draft.customerId, draft.name.trim(), draft.location.trim(), clean(draft.notes ?? ''), localToday(),now, now);
      await this.enqueue('project', id, { id, ...draft, status: 'active' });
    });
    return { id, customerId: customer.id, customerName: customer.name, name: draft.name.trim(), location: draft.location.trim(), status: 'active', notes: clean(draft.notes ?? ''),startDate:localToday(),endDate:null };
  }

  async createSubProject(parentProjectId: string, draft: SubProjectDraft): Promise<Project> {
    const parentRow = await this.db.getFirstAsync<ProjectRow>(`SELECT p.*, c.name customer_name FROM projects p JOIN customers c ON c.id = p.customer_id WHERE p.id = ? AND p.is_archived = 0`, parentProjectId);
    if (!parentRow) throw new Error('Main project was not found.');
    const parent = projectFromRow(parentRow);
    const siblings = await this.db.getAllAsync<{ name: string }>('SELECT name FROM projects WHERE parent_project_id = ? AND is_archived = 0', parentProjectId);
    const issues = validateSubProjectDraft(draft, parent, siblings.map((value) => value.name));
    if (issues.length) throw new Error(issues.join('\n'));
    const name = draft.name.trim().replace(/\s+/g, ' '); const location = draft.location.trim().replace(/\s+/g, ' '); const notes = clean(draft.notes ?? '');
    const now = new Date().toISOString(); const id = makeId('project');
    const project: Project = { id, customerId: parent.customerId, customerName: parent.customerName, name, location, status: 'active', notes, startDate: draft.startDate, endDate: null, consultingAgencyId: parent.consultingAgencyId ?? null, parentProjectId };
    await this.db.withTransactionAsync(async () => {
      await this.db.runAsync(`INSERT INTO projects (id, customer_id, name, location, notes, start_date, consulting_agency_id, parent_project_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, project.customerId, name, location, notes, draft.startDate, project.consultingAgencyId ?? null, parentProjectId, now, now);
      await this.enqueue('project', id, project);
    });
    return project;
  }

  async listProjects(): Promise<Project[]> {
    const rows = await this.db.getAllAsync<ProjectRow>(`SELECT p.*, c.name customer_name FROM projects p JOIN customers c ON c.id = p.customer_id WHERE p.is_archived = 0 ORDER BY CASE p.status WHEN 'active' THEN 0 ELSE 1 END, p.name COLLATE NOCASE`);
    return rows.map(projectFromRow);
  }

  async updateProjectStatus(projectId: string, status: Project['status']): Promise<void> {
    if (status !== 'active' && status !== 'completed') throw new Error('Select a valid project status.');
    const project = await this.db.getFirstAsync<ProjectRow>(`SELECT p.*, c.name customer_name FROM projects p JOIN customers c ON c.id = p.customer_id WHERE p.id = ?`, projectId);
    if (!project) throw new Error('Project was not found.');
    if (status === 'completed') {
      const open = await this.db.getFirstAsync<{ name: string }>("SELECT name FROM projects WHERE parent_project_id = ? AND status = 'active' AND is_archived = 0 ORDER BY name COLLATE NOCASE", projectId);
      if (open) throw new Error(`Mark the sub-project "${open.name}" completed first.`);
    } else if (project.parent_project_id) {
      const parent = await this.db.getFirstAsync<{ status: string }>('SELECT status FROM projects WHERE id = ?', project.parent_project_id);
      if (parent?.status === 'completed') throw new Error('Reactivate the main project first.');
    }
    const now = new Date().toISOString();
    await this.db.withTransactionAsync(async () => {
      await this.db.runAsync('UPDATE projects SET status = ?, start_date=COALESCE(start_date,substr(created_at,1,10)), end_date=?, updated_at = ? WHERE id = ?', status,status==='completed'?localToday():null,now, projectId);
      await this.enqueue('project', projectId, { ...projectFromRow(project), status,endDate:status==='completed'?localToday():null, updatedAt: now });
    });
  }

  async updateProjectStartDate(projectId: string, startDate: string): Promise<Project> {
    const row = await this.db.getFirstAsync<ProjectRow>(`SELECT p.*, c.name customer_name FROM projects p JOIN customers c ON c.id = p.customer_id WHERE p.id = ?`, projectId);
    if (!row) throw new Error('Project was not found.');
    const project = projectFromRow(row);
    const issues = validateProjectStartDate(startDate, project);
    if (issues.length) throw new Error(issues.join('\n'));
    if (project.parentProjectId) {
      const parent = await this.db.getFirstAsync<{ start_date: string | null }>('SELECT start_date FROM projects WHERE id = ?', project.parentProjectId);
      if (parent?.start_date && startDate < parent.start_date) throw new Error(`Start date cannot be before the main project's start date (${parent.start_date}).`);
    } else {
      const early = await this.db.getFirstAsync<{ name: string; start_date: string }>('SELECT name, start_date FROM projects WHERE parent_project_id = ? AND is_archived = 0 AND start_date < ? ORDER BY start_date LIMIT 1', projectId, startDate);
      if (early) throw new Error(`Cannot move the start date to ${startDate}: the sub-project "${early.name}" starts on ${early.start_date}.`);
    }
    if (project.startDate && startDate > project.startDate) {
      const conflict = await this.earliestLinkedRecordBefore(projectId, startDate);
      if (conflict) throw new Error(`Cannot move the start date to ${startDate} — ${conflict.label} is recorded on ${conflict.date}, before that date. Correct or cancel that record first, or choose an earlier start date.`);
    }
    const now = new Date().toISOString();
    await this.db.withTransactionAsync(async () => {
      await this.db.runAsync('UPDATE projects SET start_date = ?, updated_at = ? WHERE id = ?', startDate, now, projectId);
      await this.enqueue('project', projectId, { ...projectFromRow(row), startDate, updatedAt: now });
    });
    const updated = await this.db.getFirstAsync<ProjectRow>(`SELECT p.*, c.name customer_name FROM projects p JOIN customers c ON c.id = p.customer_id WHERE p.id = ?`, projectId);
    if (!updated) throw new Error('Project was not found after saving.');
    return projectFromRow(updated);
  }

  /**
   * DEC-404. Updates only `name`, `location`, and `notes` on the project row. It touches no other
   * column and no other table, so transaction numbers, stored snapshots, payments, financial
   * calculations, generated documents, and every project relationship are untouched by construction.
   * Confirmed records keep the `project_name` they snapshotted; screens and newly generated
   * documents read the live row and therefore show the correction (DEC-403).
   */
  async updateProjectInformation(projectId: string, draft: ProjectInformationDraft): Promise<Project> {
    const issues = validateProjectInformation(draft);
    if (issues.length) throw new Error(issues.join('\n'));
    const row = await this.db.getFirstAsync<ProjectRow>(`SELECT p.*, c.name customer_name FROM projects p JOIN customers c ON c.id = p.customer_id WHERE p.id = ?`, projectId);
    if (!row) throw new Error('Project was not found.');
    const name = draft.name.trim().replace(/\s+/g, ' ');
    const location = draft.location.trim().replace(/\s+/g, ' ');
    const notes = clean(draft.notes ?? '');
    if (row.parent_project_id) {
      const siblings = await this.db.getAllAsync<{ name: string }>('SELECT name FROM projects WHERE parent_project_id = ? AND id <> ? AND is_archived = 0', row.parent_project_id, projectId);
      if (isSubProjectNameTaken(name, siblings.map((value) => value.name))) throw new Error('This project already has a sub-project with that name.');
    }
    // Absent from the draft leaves the current assignment untouched; an explicit null clears it to
    // "No consulting agency." Either way this is a live, corrected-in-place assignment (DEC-417),
    // never a historical snapshot -- unlike a report's captured agency name.
    const consultingAgencyId = 'consultingAgencyId' in draft ? (draft.consultingAgencyId ?? null) : row.consulting_agency_id;
    const now = new Date().toISOString();
    await this.db.withTransactionAsync(async () => {
      await this.db.runAsync('UPDATE projects SET name = ?, location = ?, notes = ?, consulting_agency_id = ?, updated_at = ? WHERE id = ?', name, location, notes, consultingAgencyId, now, projectId);
      await this.enqueue('project', projectId, { ...projectFromRow(row), name, location, notes, consultingAgencyId, updatedAt: now });
      // A sub-project follows its main project's consulting agency (DEC-585 amendment): when the main
      // project's agency changes, every sub-project under it takes the same value, in this transaction.
      if (!row.parent_project_id && consultingAgencyId !== (row.consulting_agency_id ?? null)) {
        const subs = await this.db.getAllAsync<ProjectRow>('SELECT p.* , c.name customer_name FROM projects p JOIN customers c ON c.id = p.customer_id WHERE p.parent_project_id = ?', projectId);
        for (const sub of subs) {
          await this.db.runAsync('UPDATE projects SET consulting_agency_id = ?, updated_at = ? WHERE id = ?', consultingAgencyId, now, sub.id);
          await this.enqueue('project', sub.id, { ...projectFromRow(sub), consultingAgencyId, updatedAt: now });
        }
      }
    });
    const updated = await this.db.getFirstAsync<ProjectRow>(`SELECT p.*, c.name customer_name FROM projects p JOIN customers c ON c.id = p.customer_id WHERE p.id = ?`, projectId);
    if (!updated) throw new Error('Project was not found after saving.');
    return projectFromRow(updated);
  }

  async listConsultingAgencyOptions(currentAgencyId?: string | null): Promise<ConsultingAgencyOption[]> {
    const all = await this.profiles.listConsultingAgencies();
    const options: ConsultingAgencyOption[] = all.map(agency => ({ id: agency.id, nameEn: agency.nameEn, nameAr: agency.nameAr, isActive: agency.isActive }));
    const active = options.filter(option => option.isActive);
    const current = currentAgencyId ? options.find(option => option.id === currentAgencyId) ?? null : null;
    return resolveConsultingAgencySelectorOptions(active, current);
  }

  private async earliestLinkedRecordBefore(projectId: string, newStartDate: string): Promise<{ label: string; date: string } | null> {
    const checks: { label: string; sql: string }[] = [
      { label: 'A confirmed load', sql: 'SELECT MIN(date(confirmed_at)) earliest FROM loads WHERE project_id = ?' },
      { label: 'A supplier load', sql: 'SELECT MIN(date(confirmed_at)) earliest FROM quarry_purchases WHERE project_id = ?' },
      { label: 'A fuel movement', sql: 'SELECT MIN(date(confirmed_at)) earliest FROM fuel_movements WHERE project_id = ?' },
      { label: 'A daily report', sql: 'SELECT MIN(work_date) earliest FROM daily_project_reports WHERE project_id = ?' },
      { label: 'A waste dump', sql: 'SELECT MIN(work_date) earliest FROM waste_dumps WHERE project_id = ?' },
    ];
    let earliest: { label: string; date: string } | null = null;
    for (const check of checks) {
      const row = await this.db.getFirstAsync<{ earliest: string | null }>(check.sql, projectId);
      if (row?.earliest && row.earliest < newStartDate && (!earliest || row.earliest < earliest.date)) earliest = { label: check.label, date: row.earliest };
    }
    return earliest;
  }

  async listPeople(): Promise<PersonProfile[]> {
    return (await this.db.getAllAsync<PersonRow>(`SELECT * FROM driver_profiles WHERE ${NOT_SYSTEM_ROW} ORDER BY is_active DESC, name COLLATE NOCASE, id`)).map(personFromRow);
  }

  async createPerson(draft: PersonDraft & GroupChoice): Promise<PersonProfile> {
    const issues = validatePersonDraft(draft); if (issues.length) throw new Error(issues.join('\n'));
    await this.assertNoPersonConflict(draft, null);
    const groupId = await resolveDraftGroupId(this.db, draft.groupId, { kind: 'person', role: draft.role }) ?? null;
    const now = new Date().toISOString(); const id = makeId('person');
    await this.db.withTransactionAsync(async () => {
      await this.db.runAsync(`INSERT INTO driver_profiles (id, name, phone, license_number, notes, is_active, created_at, updated_at, person_role, job_title, role_history_json, group_id)
        VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, '[]', ?)`, id, normalizePersonName(draft.name), clean(draft.phone ?? ''), clean(draft.licenseNumber ?? ''), clean(draft.notes ?? ''), now, now, draft.role, clean(draft.jobTitle ?? ''), groupId);
      const created = await this.personById(id);
      await this.enqueue('person', id, created);
    });
    return this.personById(id);
  }

  /**
   * A role change is appended to the person's own history; nothing that references them is touched.
   * DEC-563: a role change also takes the person out of their group (a group holds one role), unless the
   * draft names a group of the new role; a draft without `groupId` otherwise keeps the group.
   */
  async updatePerson(id: string, draft: PersonDraft & GroupChoice): Promise<PersonProfile> {
    const issues = validatePersonDraft(draft); if (issues.length) throw new Error(issues.join('\n'));
    const current = await this.db.getFirstAsync<PersonRow>(`SELECT * FROM driver_profiles WHERE id = ? AND ${NOT_SYSTEM_ROW}`, id);
    if (!current) throw new Error('Person was not found.');
    await this.assertNoPersonConflict(draft, id);
    const now = new Date().toISOString();
    const history = roleHistory(current.role_history_json);
    const nextHistory = current.person_role === draft.role ? history : [...history, { changedAt: now, fromRole: current.person_role, toRole: draft.role }];
    const requested = await resolveDraftGroupId(this.db, draft.groupId, { kind: 'person', role: draft.role });
    const groupId = requested !== undefined ? requested : current.person_role === draft.role ? current.group_id ?? null : null;
    await this.db.withTransactionAsync(async () => {
      await this.db.runAsync('UPDATE driver_profiles SET name=?, phone=?, license_number=?, notes=?, person_role=?, job_title=?, role_history_json=?, group_id=?, updated_at=? WHERE id=?',
        normalizePersonName(draft.name), clean(draft.phone ?? ''), clean(draft.licenseNumber ?? ''), clean(draft.notes ?? ''), draft.role, clean(draft.jobTitle ?? ''), JSON.stringify(nextHistory), groupId, now, id);
      await this.enqueue('person', id, await this.personById(id));
    });
    return this.personById(id);
  }

  async setPersonActive(id: string, isActive: boolean): Promise<void> {
    if (!await this.db.getFirstAsync<{ id: string }>(`SELECT id FROM driver_profiles WHERE id = ? AND ${NOT_SYSTEM_ROW}`, id)) throw new Error('Person was not found.');
    await this.setDirectoryProfileActive('driver_profiles', 'person', id, isActive);
  }

  private async personById(id: string): Promise<PersonProfile> {
    const row = await this.db.getFirstAsync<PersonRow>('SELECT * FROM driver_profiles WHERE id = ?', id);
    if (!row) throw new Error('Person was not found.');
    return personFromRow(row);
  }

  private async assertNoPersonConflict(draft: PersonDraft, editingId: string | null): Promise<void> {
    const conflict = findPersonNameConflict(draft, await this.listPeople(), editingId);
    if (conflict) throw new Error(`${conflict.name} is already in People as ${conflict.role === 'operator' ? 'an' : 'a'} ${personRoleLabels[conflict.role]}${conflict.isActive ? '' : ' (inactive)'}. Open that person and change their role instead of adding them again.`);
  }

  async createTruck(draft: TruckDraft & GroupChoice): Promise<TruckProfile> {
    const plate = draft.plate.trim().toUpperCase(); if (!plate) throw new Error('Truck plate is required.');
    if (draft.capacityKg != null && (!Number.isInteger(draft.capacityKg) || draft.capacityKg <= 0)) throw new Error('Capacity must be a positive whole kilogram value.');
    const groupId = await resolveDraftGroupId(this.db, draft.groupId, { kind: 'truck' }) ?? null;
    const now = new Date().toISOString(); const truck: TruckProfile = { id: makeId('truck'), plate, makeModel: clean(draft.makeModel ?? ''), capacityKg: draft.capacityKg ?? null, ownerName: clean(draft.ownerName ?? ''), notes: clean(draft.notes ?? ''), isActive: true, groupId };
    await this.db.withTransactionAsync(async () => {
      await this.db.runAsync(`INSERT INTO truck_profiles (id, plate, make_model, capacity_kg, owner_name, notes, group_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, truck.id, truck.plate, truck.makeModel, truck.capacityKg, truck.ownerName, truck.notes, groupId, now, now);
      await this.enqueue('truckProfile', truck.id, truck);
    }); return truck;
  }

  async updateTruck(id:string,draft:TruckDraft & GroupChoice):Promise<TruckProfile>{
    const plate=draft.plate.trim().toUpperCase();if(!plate)throw new Error('Truck plate is required.');
    if(draft.capacityKg!=null&&(!Number.isInteger(draft.capacityKg)||draft.capacityKg<=0))throw new Error('Capacity must be a positive whole kilogram value.');
    const groupId=await resolveDraftGroupId(this.db,draft.groupId,{kind:'truck'});const now=new Date().toISOString();
    try{const result=await this.db.runAsync('UPDATE truck_profiles SET plate=?,make_model=?,capacity_kg=?,owner_name=?,notes=?,group_id=CASE WHEN ? THEN ? ELSE group_id END,updated_at=? WHERE id=?',plate,clean(draft.makeModel??''),draft.capacityKg??null,clean(draft.ownerName??''),clean(draft.notes??''),groupId===undefined?0:1,groupId??null,now,id);if(!result.changes)throw new Error('Truck was not found.');}
    catch(cause){if(cause instanceof Error&&cause.message.toLowerCase().includes('unique'))throw new Error('Another truck already uses this plate.');throw cause;}
    const row=await this.db.getFirstAsync<TruckRow>('SELECT * FROM truck_profiles WHERE id=?',id);if(!row)throw new Error('Truck was not found after saving.');
    const truck=truckFromRow(row);await this.enqueue('truckProfile',id,{...truck,updatedAt:now});return truck;
  }

  async createMachine(draft: MachineDraft & GroupChoice): Promise<MachineProfile> {
    const name = draft.name.trim().replace(/\s+/g, ' '); if (!name) throw new Error('Machine name is required.');
    const groupId = await resolveDraftGroupId(this.db, draft.groupId, { kind: 'machine' }) ?? null;
    const now = new Date().toISOString(); const machine: MachineProfile = { id: makeId('machine'), name, machineType: clean(draft.machineType ?? ''), identifier: clean(draft.identifier ?? ''), notes: clean(draft.notes ?? ''), isActive: true, groupId };
    await this.db.withTransactionAsync(async () => {
      await this.db.runAsync('INSERT INTO machine_profiles (id,name,machine_type,identifier,notes,group_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)', machine.id, machine.name, machine.machineType, machine.identifier, machine.notes, groupId, now, now);
      await this.enqueue('machineProfile', machine.id, machine);
    }); return machine;
  }

  async updateMachine(id:string,draft:MachineDraft & GroupChoice):Promise<MachineProfile>{
    const name=draft.name.trim().replace(/\s+/g,' ');if(!name)throw new Error('Machine name is required.');const groupId=await resolveDraftGroupId(this.db,draft.groupId,{kind:'machine'});const now=new Date().toISOString();
    try{const result=await this.db.runAsync('UPDATE machine_profiles SET name=?,machine_type=?,identifier=?,notes=?,group_id=CASE WHEN ? THEN ? ELSE group_id END,updated_at=? WHERE id=?',name,clean(draft.machineType??''),clean(draft.identifier??''),clean(draft.notes??''),groupId===undefined?0:1,groupId??null,now,id);if(!result.changes)throw new Error('Machine was not found.');}
    catch(cause){if(cause instanceof Error&&cause.message.toLowerCase().includes('unique'))throw new Error('Another machine already uses this name or identifier.');throw cause;}
    const row=await this.db.getFirstAsync<MachineRow>('SELECT * FROM machine_profiles WHERE id=?',id);if(!row)throw new Error('Machine was not found after saving.');
    const machine=machineFromRow(row);await this.enqueue('machineProfile',id,{...machine,updatedAt:now});return machine;
  }

  async getDirectoryProfiles(): Promise<DirectoryProfiles> {
    const [people, truckRows, machineRows] = await Promise.all([
      this.listPeople(),
      this.db.getAllAsync<TruckRow>('SELECT * FROM truck_profiles ORDER BY is_active DESC, plate COLLATE NOCASE'),
      this.db.getAllAsync<MachineRow>('SELECT * FROM machine_profiles ORDER BY is_active DESC, name COLLATE NOCASE'),
    ]);
    return {
      people,
      trucks: truckRows.map(truckFromRow),
      machines: machineRows.map(machineFromRow),
    };
  }

  async setTruckActive(id: string, isActive: boolean): Promise<void> { await this.setDirectoryProfileActive('truck_profiles', 'truckProfile', id, isActive); }
  async setMachineActive(id: string, isActive: boolean): Promise<void> { await this.setDirectoryProfileActive('machine_profiles', 'machineProfile', id, isActive); }

  async getDraft(): Promise<LoadDraft | null> {
    const row = await this.db.getFirstAsync<{ payload_json: string }>('SELECT payload_json FROM load_drafts WHERE id = ?', 'current');
    if (!row) return null;
    try { return { ...emptyLoadDraft, ...(JSON.parse(row.payload_json) as Partial<LoadDraft>) }; } catch { return null; }
  }
  async saveDraft(draft: LoadDraft): Promise<void> {
    const now=new Date().toISOString();await this.db.withTransactionAsync(async()=>{await this.db.runAsync(`INSERT INTO load_drafts (id, payload_json, updated_at) VALUES ('current', ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`, JSON.stringify(draft), now);await this.db.runAsync("DELETE FROM sync_outbox WHERE entity_type='loadDraft' AND entity_id='current'");await this.db.runAsync("INSERT INTO sync_outbox (entity_type,entity_id,operation,payload_json,created_at) VALUES ('loadDraft','current','upsert',?,?)",JSON.stringify(draft),now);});
  }
  async clearDraft(): Promise<void> { const now=new Date().toISOString();await this.db.withTransactionAsync(async()=>{await this.db.runAsync('DELETE FROM load_drafts WHERE id = ?', 'current');await this.db.runAsync("DELETE FROM sync_outbox WHERE entity_type='loadDraft' AND entity_id='current'");await this.db.runAsync("INSERT INTO sync_outbox (entity_type,entity_id,operation,payload_json,created_at) VALUES ('loadDraft','current','delete','{}',?)",now);}); }

  async confirmLoad(draft: LoadDraft): Promise<ConfirmedLoad> {
    const options = await this.getSetupOptions(); const issues = validateLoadDraft(draft, options);
    if (issues.length) throw new Error(issues.join('\n'));
    const customer = options.customers.find((value) => value.id === draft.customerId)!;
    const project = options.projects.find((value) => value.id === draft.projectId);
    const item = options.items.find((value) => value.id === draft.itemId)!;
    const conversion = options.conversions.find((value) => value.id === draft.conversionId);
    const directUnit = options.units.find((value) => value.id === draft.directUnitId);
    const vatRate = resolveVatRate(validateAccountVat(draft.vat), options.companySettings.vatRatePercent);
    const calculation = calculateLoad(draft, conversion, vatRate);
    if (calculation.convertedQuantity == null || calculation.billedQuantity == null || (draft.quantityMethod === 'weighbridge' && calculation.netWeightKg == null)) throw new Error('Load calculations are incomplete.');
    if (draft.quantityMethod === 'direct' && !directUnit) throw new Error('The direct quantity unit is unavailable.');
    if (draft.quantityMethod === 'weighbridge' && !conversion) throw new Error('The selected conversion is unavailable.');
    // DEC-477. The person's name and role are snapshotted from the directory as they are now, so a
    // draft saved before a rename or role change still confirms with what is true at confirmation.
    // Phase 2. A driver or truck may be typed for this load only: no saved person or truck is created or linked.
    const crew = draft.driverId ? options.drivers.find((value) => value.id === draft.driverId) : undefined;
    const driverName = crew?.name ?? clean(draft.driverName) ?? '';
    const enteredQuantity = draft.quantityMethod === 'direct' ? Number(draft.directQuantity.trim().replace(',', '.')) : null;
    const enteredAt=new Date().toISOString();const now=new Date(),[year=0,month=0,day=0]=draft.recordDate.split('-').map(Number);const confirmedAt=new Date(year,month-1,day,now.getHours(),now.getMinutes(),now.getSeconds(),now.getMilliseconds()).toISOString(); const id = makeId('load');
    let transactionNumber = '';
    await this.db.withTransactionAsync(async () => {
      // DEC-585. A project with sub-projects takes no new load itself; a sub-project's load also keeps its location name.
      const place = project ? await resolveRecordProject(this.db, project.id) : null;
      const state = await this.db.getFirstAsync<{ device_code: string; next_load_sequence: number }>('SELECT device_code, next_load_sequence FROM device_state WHERE id = ?', 'local');
      if (!state) throw new Error('Device numbering is not configured.');
      const date = new Date(confirmedAt); const localDate = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
      transactionNumber = `${localDate}-${state.device_code}-${String(state.next_load_sequence).padStart(5, '0')}`;
      const price = draft.unitPriceUsd.trim() ? Number(draft.unitPriceUsd.replace(',', '.')) : null;
      const paymentStatus: ConfirmedLoad['paymentStatus'] = price == null ? 'Unpriced' : price === 0 ? 'No Payment Due' : 'Unpaid';
      const isDirect = draft.quantityMethod === 'direct';
      // Phase 2. A direct load keeps the entered quantity and unit; with a conversion it is billed in the output unit.
      const directConverted = isDirect && !!conversion;
      const retainedRow = conversion ? null : await this.db.getFirstAsync<ConversionRow>(`SELECT c.*, iu.name input_unit_name, iu.symbol input_unit_symbol,
        ou.name output_unit_name, ou.symbol output_unit_symbol FROM conversion_options c
        JOIN measurement_units iu ON iu.id=c.input_unit_id JOIN measurement_units ou ON ou.id=c.output_unit_id WHERE c.id=?`, 'conversion_kg_ton');
      const retainedConversion:ConversionOption|undefined=conversion??(retainedRow?conversionFromRow(retainedRow):undefined);
      if (!retainedConversion) throw new Error('The built-in receipt compatibility conversion is unavailable.');
      await this.db.runAsync(`INSERT INTO loads (id, transaction_number, confirmed_at, customer_id, customer_name,
        project_id, project_name, sub_project_name, project_location, destination_address, item_id, item_name, item_code, category_name,
        driver_name, truck_plate, driver_profile_id, truck_profile_id, requested_quantity_kg, empty_weight_kg, full_weight_kg, net_weight_kg, conversion_id,
        conversion_name, conversion_rule, output_unit_symbol, converted_quantity, billed_quantity, unit_price_usd_cents,
        subtotal_usd_cents, vat_rate_basis_points, vat_amount_usd_cents, final_total_usd_cents, payment_status, notes,
        company_name, company_address, company_phone, company_email, company_tax_vat_number, company_receipt_footer, company_logo_uri,
        quantity_method, direct_quantity, direct_unit_id, direct_unit_name, direct_unit_symbol,entered_at,driver_role)
        VALUES (${Array.from({length:49},()=>'?').join(', ')})`,
        id, transactionNumber, confirmedAt, customer.id, customer.name, project?.id ?? null, place?.projectName ?? null, place?.subProjectName ?? null,
        project?.location ?? null, clean(draft.destinationAddress), item.id, item.name, item.internalCode, item.categoryName,
        driverName, draft.truckPlate.trim().toUpperCase(), crew?.id ?? null, draft.truckId || null, !isDirect && draft.requestedQuantityKg.trim() ? Number(draft.requestedQuantityKg) : null,
        isDirect ? 0 : Number(draft.emptyWeightKg), isDirect ? 1 : Number(draft.fullWeightKg), isDirect ? 1 : calculation.netWeightKg,
        retainedConversion.id, isDirect && !directConverted ? 'Direct quantity' : retainedConversion.name,
        isDirect && !directConverted ? ENTERED_DIRECTLY : `${retainedConversion.inputQuantity} ${retainedConversion.inputUnitSymbol} = ${retainedConversion.outputQuantity} ${retainedConversion.outputUnitSymbol}`,
        isDirect && !directConverted ? directUnit!.symbol : retainedConversion.outputUnitSymbol, calculation.convertedQuantity, calculation.billedQuantity, price == null ? null : Math.round(price * 100),
        calculation.subtotalUsd == null ? null : Math.round(calculation.subtotalUsd * 100), price == null ? null : Math.round(vatRate * 100),
        calculation.vatAmountUsd == null ? null : Math.round(calculation.vatAmountUsd * 100), calculation.finalTotalUsd == null ? null : Math.round(calculation.finalTotalUsd * 100),
        paymentStatus, clean(draft.notes), options.companySettings.companyName, options.companySettings.address,
        options.companySettings.phone, options.companySettings.email, options.companySettings.taxVatNumber, options.companySettings.receiptFooter, options.companySettings.logoUri,
        draft.quantityMethod, isDirect ? enteredQuantity : null, isDirect ? directUnit!.id : null, isDirect ? directUnit!.name : null, isDirect ? directUnit!.symbol : null,enteredAt,crew?.role ?? null);
      // Phase 2. The driver's signature, drawn while making the receipt, is saved with the load in the same transaction.
      if (draft.driverSignaturePaths.length) {
        await this.db.runAsync("UPDATE loads SET signature_json = ?, signature_status = 'Signed' WHERE id = ?", JSON.stringify(draft.driverSignaturePaths), id);
        await this.enqueue('loadSignature', id, { loadId: id, signaturePaths: draft.driverSignaturePaths, signatureStatus: 'Signed' });
      }
      // DEC-500. The Company Load number is generated in this same transaction, so the load and its number are saved together or not at all.
      // DEC-734. On a device that shares the server gives it, so until then the load has none.
      const waits = await numbersWait(this.db);
      if (waits) await this.db.runAsync('INSERT INTO sharing_waited_loads (load_id) VALUES (?)', id);
      const issued = waits ? null : await issueLoadNumber(this.db, { loadId: id, itemId: item.id, recordDate: draft.recordDate, issuedAt: enteredAt });
      // DEC-503. The default supplier signature is copied onto the load in the same transaction.
      const supplierSignature = (await supplierSignatureForNewLoad(this.db)).signature;
      if (supplierSignature) {
        await this.db.runAsync('UPDATE loads SET supplier_signature_json = ? WHERE id = ?', JSON.stringify(supplierSignature), id);
        await recordSignerEvent(this.db, supplierSignature.signerId, 'used', enteredAt, null, `Delivery Authorization ${transactionNumber}`);
      }
      // DEC-522. The chosen contract item is checked and saved with the load; a wrong choice rolls the whole confirmation back.
      await linkAtConfirmation(this.db, 'company', id, draft.contractItemId, enteredAt);
      await this.db.runAsync('UPDATE device_state SET next_load_sequence = next_load_sequence + 1 WHERE id = ?', 'local');
      await this.db.runAsync('DELETE FROM load_drafts WHERE id = ?', 'current');
      await this.db.runAsync("DELETE FROM sync_outbox WHERE entity_type='loadDraft' AND entity_id='current'");
      await this.db.runAsync("INSERT INTO sync_outbox (entity_type,entity_id,operation,payload_json,created_at) VALUES ('loadDraft','current','delete','{}',?)",confirmedAt);
      await this.enqueue('load', id, { id, transactionNumber, confirmedAt,enteredAt, loadNumber: issued?.loadNumber ?? null });
    });
    const row = await this.db.getFirstAsync<LoadRow>(`${LOADS} WHERE id = ?`, id);
    if (!row) throw new Error('Confirmed load was not found.'); return loadFromRow(row);
  }

  async listLoads(): Promise<ConfirmedLoad[]> {
    const rows = await this.db.getAllAsync<LoadRow>(`${LOADS} WHERE is_archived = 0 ORDER BY confirmed_at DESC`); return rows.map(loadFromRow);
  }
  async getLoad(loadId: string): Promise<ConfirmedLoad | null> {
    const row = await this.db.getFirstAsync<LoadRow>(`${LOADS} WHERE id = ?`, loadId);
    return row ? loadFromRow(row) : null;
  }
  /** DEC-715. A provisional copy is remembered until a final one takes its place, or the person says that it need not. */
  async noteCopy(loadId: string, copy: { kind: CopyKind; how: FirstCopy['how']; provisional: boolean }): Promise<void> {
    await this.changeCopies(loadId, (copies) => {
      const others = copies.filter((each) => each.kind !== copy.kind), had = copies.find((each) => each.kind === copy.kind);
      if (copy.provisional) return [...others, { kind: copy.kind, how: copy.how, madeAt: new Date().toISOString(), answer: null }];
      return had ? [...others, { ...had, answer: 'final' }] : copies;
    });
  }
  async finalCopyNotNeeded(loadId: string): Promise<void> {
    await this.changeCopies(loadId, (copies) => copies.map((each) => ({ ...each, answer: each.answer ?? 'not_needed' })));
  }
  private async changeCopies(loadId: string, change: (copies: FirstCopy[]) => FirstCopy[]): Promise<void> {
    await this.db.withTransactionAsync(async () => {
      const row = await this.db.getFirstAsync<{ copies_json: string }>('SELECT copies_json FROM sharing_waited_loads WHERE load_id = ?', loadId);
      // Only a load that waited here can have had a copy without a number.
      if (row) await this.db.runAsync('UPDATE sharing_waited_loads SET copies_json = ? WHERE load_id = ?', JSON.stringify(change(firstCopies(row.copies_json))), loadId);
    });
  }
  async saveLoadSignature(loadId: string, signaturePaths: string[]): Promise<ConfirmedLoad> {
    const row = await this.db.getFirstAsync<LoadRow>(`${LOADS} WHERE id = ?`, loadId);
    if (!row) throw new Error('Load was not found.');
    const paths = signaturePaths.filter((value) => value.trim());
    await this.db.withTransactionAsync(async () => {
      await this.db.runAsync("UPDATE loads SET signature_json = ?, signature_status = ? WHERE id = ?", paths.length ? JSON.stringify(paths) : null, paths.length ? 'Signed' : 'Unsigned', loadId);
      await this.enqueue('loadSignature', loadId, { loadId, signaturePaths: paths, signatureStatus: paths.length ? 'Signed' : 'Unsigned' });
    });
    const updated = await this.db.getFirstAsync<LoadRow>(`${LOADS} WHERE id = ?`, loadId);
    if (!updated) throw new Error('Updated load was not found.'); return loadFromRow(updated);
  }
  /** DEC-503. Adds, replaces or removes the supplier signature a load's Delivery Authorization carries. */
  async saveLoadSupplierSignature(loadId: string, selection: { signerId: string; display: SignerDisplay } | null): Promise<ConfirmedLoad> {
    const row = await this.db.getFirstAsync<LoadRow>(`${LOADS} WHERE id = ?`, loadId);
    if (!row) throw new Error('Load was not found.');
    if ((row.status ?? 'Active') === 'Cancelled') throw new Error('A cancelled load cannot be signed.');
    const snapshot = selection ? await deliverySignatureFor(this.db, selection) : null;
    const now = new Date().toISOString();
    await this.db.withTransactionAsync(async () => {
      await this.db.runAsync('UPDATE loads SET supplier_signature_json = ?, updated_at = ? WHERE id = ?', snapshot ? JSON.stringify(snapshot) : null, now, loadId);
      if (snapshot) await recordSignerEvent(this.db, snapshot.signerId, 'used', now, null, `Delivery Authorization ${row.transaction_number}`);
      await this.enqueue('loadSupplierSignature', loadId, { loadId, signerId: snapshot?.signerId ?? null, display: snapshot?.display ?? null, updatedAt: now });
    });
    const updated = await this.db.getFirstAsync<LoadRow>(`${LOADS} WHERE id = ?`, loadId);
    if (!updated) throw new Error('Updated load was not found.'); return loadFromRow(updated);
  }

  async correctLoad(loadId:string,draft:LoadCorrectionDraft):Promise<ConfirmedLoad>{
    const row=await this.db.getFirstAsync<LoadRow>(`${LOADS} WHERE id=?`,loadId);if(!row)throw new Error('Load was not found.');
    if((row.status??'Active')==='Cancelled')throw new Error('A cancelled load cannot be corrected.');
    const reason=(draft.correctionReason??'').trim();if(!reason)throw new Error('Correction reason is required.');
    if(isFullCorrection(draft))return this.correctLoadFull(row,draft,reason);
    const isDirect=(row.quantity_method??'weighbridge')==='direct';
    const whole=(value:string,optional=false)=>optional&&!value.trim()?null:/^\d+$/.test(value.trim())?Number(value):NaN;
    const directText=draft.directQuantity.trim().replace(',','.');
    const direct=/^\d+(\.\d{1,6})?$/.test(directText)?Number(directText):NaN;
    const empty=isDirect?row.empty_weight_kg:whole(draft.emptyWeightKg);
    const full=isDirect?row.full_weight_kg:whole(draft.fullWeightKg);
    const requested=isDirect?null:whole(draft.requestedQuantityKg,true);
    if(isDirect&&(!Number.isFinite(direct)||direct<=0))throw new Error('Direct quantity must be greater than zero with no more than six decimals.');
    if(!isDirect&&(!Number.isInteger(empty)||!Number.isInteger(full)))throw new Error('Empty and full weights must be whole kilogram values.');
    if(!isDirect&&(full as number)<=(empty as number))throw new Error('Full weight must be greater than empty weight.');
    if(!isDirect&&requested!=null&&!Number.isInteger(requested))throw new Error('Requested quantity must be a whole kilogram value.');
    const priceText=draft.unitPriceUsd.trim().replace(',','.');if(priceText&&!/^\d+(\.\d{1,2})?$/.test(priceText))throw new Error('Unit price must be zero or more with no more than two decimals.');const price=priceText?Number(priceText):null;
    let net:number;let converted:number;let billed:number;
    if(isDirect&&(row.conversion_rule??ENTERED_DIRECTLY)!==ENTERED_DIRECTLY){
      // Phase 2. A direct load that used a conversion keeps it: the corrected entered quantity is converted with the retained rule.
      const conversion=await this.db.getFirstAsync<{input_quantity:number;output_quantity:number;decimal_places:number}>('SELECT input_quantity,output_quantity,decimal_places FROM conversion_options WHERE id=?',row.conversion_id);if(!conversion)throw new Error('The retained conversion is unavailable.');net=1;converted=direct/conversion.input_quantity*conversion.output_quantity;const factor=10**conversion.decimal_places;billed=Math.round((converted+Number.EPSILON)*factor)/factor;
    }else if(isDirect){net=1;converted=direct;billed=direct;}else{const conversion=await this.db.getFirstAsync<{input_quantity:number;output_quantity:number;decimal_places:number}>('SELECT input_quantity,output_quantity,decimal_places FROM conversion_options WHERE id=?',row.conversion_id);if(!conversion)throw new Error('The retained conversion is unavailable.');net=(full as number)-(empty as number);converted=net/conversion.input_quantity*conversion.output_quantity;const factor=10**conversion.decimal_places;billed=Math.round((converted+Number.EPSILON)*factor)/factor;}
    const subtotal=price==null?null:Math.round(billed*price*100);const vat=price==null?null:Math.round((subtotal??0)*(row.vat_rate_basis_points??0)/10000);const total=subtotal==null?null:subtotal+(vat??0);
    const paid=await this.activePaymentCents(loadId);
    if(total==null&&paid>0)throw new Error('A load with active payments cannot be corrected to Unpriced.');
    const paymentStatusValue=total==null?'Unpriced':paymentStatus(total,paid);
    const now=new Date().toISOString();
    const oldValues:Record<string,string|null>=isDirect
      ?{'Direct quantity':row.direct_quantity==null?null:String(row.direct_quantity),'Unit price':row.unit_price_usd_cents==null?null:String(row.unit_price_usd_cents/100),'Destination address':row.destination_address,Notes:row.notes}
      :{'Requested quantity kg':row.requested_quantity_kg==null?null:String(row.requested_quantity_kg),'Empty weight kg':String(row.empty_weight_kg),'Full weight kg':String(row.full_weight_kg),'Unit price':row.unit_price_usd_cents==null?null:String(row.unit_price_usd_cents/100),'Destination address':row.destination_address,Notes:row.notes};
    const newValues:Record<string,string|null>=isDirect
      ?{'Direct quantity':String(direct),'Unit price':price==null?null:String(price),'Destination address':clean(draft.destinationAddress),Notes:clean(draft.notes)}
      :{'Requested quantity kg':requested==null?null:String(requested),'Empty weight kg':String(empty),'Full weight kg':String(full),'Unit price':price==null?null:String(price),'Destination address':clean(draft.destinationAddress),Notes:clean(draft.notes)};
    // DEC-477. Reassigning the Driver / Operator is one more audited field of the same correction. The
    // new person must be an active Driver or Operator, and their current name and role are snapshotted.
    // A signed load keeps its person: the signature was given by them, and relabelling it would
    // attribute someone else's signature to the new name.
    let crew:{id:string;name:string;role:TruckCrewRole}={id:row.driver_profile_id??'',name:row.driver_name,role:row.driver_role??'driver'};
    if(draft.driverId&&draft.driverId!==row.driver_profile_id){
      const person=await this.db.getFirstAsync<PersonRow>(`SELECT * FROM driver_profiles WHERE id=? AND ${NOT_SYSTEM_ROW}`,draft.driverId);
      if(!person||!isTruckCrewEligible(personFromRow(person)))throw new Error('Select an active driver or operator.');
      if(row.signature_json&&(JSON.parse(row.signature_json) as unknown[]).length)throw new Error(`This load is signed by ${row.driver_name}. The person on a signed load cannot be changed.`);
      crew={id:person.id,name:person.name,role:person.person_role==='operator'?'operator':'driver'};
      oldValues['Driver / Operator']=crewLabel(row.driver_name,row.driver_role);
      newValues['Driver / Operator']=crewLabel(crew.name,crew.role);
    }
    const changes=Object.keys(newValues).filter(field=>newValues[field]!==oldValues[field]).map(field=>({field,originalValue:oldValues[field]??null,newValue:newValues[field]??null}));
    if(!changes.length)throw new Error('No information was changed.');
    const history=[...safeCorrectionHistory(row.correction_history_json),{correctedAt:now,correctedBy:'Admin',reason,changes}];
    const crewChanged=crew.id!==(row.driver_profile_id??'');
    await this.db.withTransactionAsync(async()=>{
      await this.saveVersion(row,reason,changes,now);
      await this.db.runAsync('UPDATE loads SET requested_quantity_kg=?,empty_weight_kg=?,full_weight_kg=?,net_weight_kg=?,direct_quantity=?,converted_quantity=?,billed_quantity=?,unit_price_usd_cents=?,subtotal_usd_cents=?,vat_amount_usd_cents=?,final_total_usd_cents=?,payment_status=?,destination_address=?,notes=?,correction_history_json=?,updated_at=? WHERE id=?',requested,empty,full,net,isDirect?direct:null,converted,billed,price==null?null:Math.round(price*100),subtotal,vat,total,paymentStatusValue,clean(draft.destinationAddress),clean(draft.notes),JSON.stringify(history),now,loadId);
      if(crewChanged)await this.db.runAsync('UPDATE loads SET driver_profile_id=?,driver_name=?,driver_role=? WHERE id=?',crew.id,crew.name,crew.role,loadId);
      await this.enqueue('load',loadId,{id:loadId,correctedAt:now,reason,changes,paymentStatus:paymentStatusValue,updatedAt:now});
    });
    const updated=await this.db.getFirstAsync<LoadRow>(`${LOADS} WHERE id=?`,loadId);if(!updated)throw new Error('Corrected load was not found.');return loadFromRow(updated);
  }
  /** Saves the load exactly as it is now, before a correction changes it. Append-only: version n is the load before correction n. */
  private async saveVersion({shown_number:_number,copies_json:_copies,...row}:LoadRow,reason:string,changes:unknown,correctedAt:string):Promise<void>{
    const next=await this.db.getFirstAsync<{next:number}>('SELECT COALESCE(MAX(version),0)+1 next FROM load_versions WHERE load_id=?',row.id);
    const version=next?.next??1;
    await this.db.runAsync('INSERT INTO load_versions (id,load_id,version,snapshot_json,reason,changes_json,corrected_at) VALUES (?,?,?,?,?,?,?)',makeId('loadver'),row.id,version,JSON.stringify(row),reason,JSON.stringify(changes),correctedAt);
    await this.enqueue('loadVersion',row.id+':'+version,{loadId:row.id,version,correctedAt});
  }

  async getCorrectionContext(loadId:string):Promise<LoadCorrectionContext>{
    const row=await this.db.getFirstAsync<LoadRow>(`${LOADS} WHERE id=?`,loadId);if(!row)throw new Error('Load was not found.');
    const options=await this.getSetupOptions();
    const customers=[...options.customers];
    if(!customers.some(value=>value.id===row.customer_id)){const found=(await this.profiles.listCustomers()).find(value=>value.id===row.customer_id);if(found)customers.push(found);}
    const projects=[...options.projects];
    if(row.project_id&&!projects.some(value=>value.id===row.project_id)){const found=await this.db.getFirstAsync<ProjectRow>(`SELECT p.*, ${projectNameSql('p')} name, c.name customer_name FROM projects p JOIN customers c ON c.id = p.customer_id WHERE p.id = ?`,row.project_id);if(found)projects.push(projectFromRow(found));}
    const items=[...options.items];
    if(!items.some(value=>value.id===row.item_id)){const found=await this.db.getFirstAsync<ItemRow>('SELECT i.id, i.name, i.internal_code, i.default_unit_id, c.name category_name, i.default_receipt_price_usd_cents FROM catalog_items i JOIN categories c ON c.id = i.category_id WHERE i.id = ?',row.item_id);if(found)items.push({id:found.id,name:found.name,internalCode:found.internal_code,categoryName:found.category_name,defaultPriceUsd:found.default_receipt_price_usd_cents==null?null:found.default_receipt_price_usd_cents/100,defaultUnitId:found.default_unit_id});}
    const conversions=[...options.conversions];
    if(row.conversion_id&&!conversions.some(value=>value.id===row.conversion_id)){const found=(await this.listConversionOptions()).find(value=>value.id===row.conversion_id);if(found)conversions.push(found);}
    const units=[...options.units];
    if(row.direct_unit_id&&!units.some(value=>value.id===row.direct_unit_id)){const found=(await this.listMeasurementUnits()).find(value=>value.id===row.direct_unit_id);if(found)units.push(found);}
    const drivers=[...options.drivers];
    if(row.driver_profile_id&&!drivers.some(value=>value.id===row.driver_profile_id)){const found=await this.db.getFirstAsync<PersonRow>('SELECT * FROM driver_profiles WHERE id=?',row.driver_profile_id);if(found)drivers.push(crewFromRow(found));}
    const trucks=[...options.trucks];
    if(row.truck_profile_id&&!trucks.some(value=>value.id===row.truck_profile_id)){const found=await this.db.getFirstAsync<TruckRow>('SELECT * FROM truck_profiles WHERE id=?',row.truck_profile_id);if(found)trucks.push({id:found.id,plate:found.plate,makeModel:found.make_model,capacityKg:found.capacity_kg,ownerName:found.owner_name,notes:found.notes,isActive:found.is_active===1});}
    const paid=await this.db.getFirstAsync<{count:number;total:number}>("SELECT COUNT(*) count, COALESCE(SUM(amount_usd_cents),0) total FROM payment_entries WHERE load_id=? AND status='Active'",loadId);
    const versions=await this.db.getAllAsync<{version:number;corrected_at:string;reason:string}>('SELECT version, corrected_at, reason FROM load_versions WHERE load_id=? ORDER BY version',loadId);
    const issued=await this.db.getFirstAsync<{count:number}>("SELECT COUNT(*) count FROM business_document_records WHERE load_id=? AND document_status='Issued'",loadId);
    const target=row.contract_item_id?await this.db.getFirstAsync<{name:string;tracking_mode:ContractTrackingMode|null}>('SELECT name,tracking_mode FROM contract_items WHERE id=?',row.contract_item_id):null;
    return {options:{...options,customers,projects,items,conversions,units,drivers,trucks},activePaymentCount:paid?.count??0,activePaymentCents:paid?.total??0,versions:versions.map(value=>({version:value.version,correctedAt:value.corrected_at,reason:value.reason})),issuedDocumentCount:issued?.count??0,contractTargetName:target?.name??null,...(target?{contractTargetMode:target.tracking_mode??'automatic'}:{})};
  }

  /** Phase 4. The full correction: every field of a confirmed load can change, the original is saved first, and the load number never changes. */
  private async correctLoadFull(row:LoadRow,draft:LoadCorrectionDraft,reason:string):Promise<ConfirmedLoad>{
    const loadId=row.id;
    const selected=loadFromRow(row);
    const context=await this.getCorrectionContext(loadId);
    const options=context.options;
    const issues=validateLoadCorrection(selected,draft,options,context.activePaymentCents);
    if(issues.length)throw new Error(issues.join('\n'));
    const supplier=draft.supplierSignature?await deliverySignatureFor(this.db,draft.supplierSignature):null;
    const supplierLabel=supplier?`${supplier.name}${supplier.display==='name_only'?' (name only)':''}`:'None';
    const effective=correctionToLoadDraft(selected,draft);
    // DEC-536. The target the corrected load counts toward: the one named in the correction, or the existing one while it still fits.
    const plan=await planCompanyContractLink(this.db,loadId,draft.contractItemId,effective.projectId||null,effective.itemId,options.items.find(value=>value.id===effective.itemId)?.name??selected.itemName);
    if(plan.problem)throw new Error(plan.problem);
    const changes=correctionChanges(selected,draft,options,()=>supplierLabel,plan.final!==plan.previousId?{was:plan.previousName,now:plan.finalName,wasMode:plan.previousMode,nowMode:plan.finalMode}:undefined);
    if(!changes.length)throw new Error('No information was changed.');
    const isDirect=selected.quantityMethod==='direct';
    const conversion=options.conversions.find(value=>value.id===effective.conversionId);
    const directUnit=options.units.find(value=>value.id===effective.directUnitId);
    const vatRate=correctionVatRate(selected,draft,options.companySettings.vatRatePercent);
    const calculation=calculateLoad(effective,conversion,vatRate);
    if(calculation.convertedQuantity==null||calculation.billedQuantity==null||(!isDirect&&calculation.netWeightKg==null))throw new Error('Load calculations are incomplete.');
    const cents=(value:number|null)=>value==null?null:Math.round(value*100);
    const priceText=effective.unitPriceUsd.trim().replace(',','.');const price=priceText?Number(priceText):null;
    const subtotal=cents(calculation.subtotalUsd),vat=cents(calculation.vatAmountUsd),total=cents(calculation.finalTotalUsd);
    if(total==null&&context.activePaymentCents>0)throw new Error('A load with active payments cannot be corrected to Unpriced.');
    const paymentStatusValue=total==null?'Unpriced':paymentStatus(total,context.activePaymentCents);
    const customer=options.customers.find(value=>value.id===effective.customerId)!;
    const project=effective.projectId?options.projects.find(value=>value.id===effective.projectId):undefined;
    const item=options.items.find(value=>value.id===effective.itemId)!;
    const crew=effective.driverId?options.drivers.find(value=>value.id===effective.driverId):undefined;
    const driverName=crew?.name??clean(effective.driverName)??'';
    const now=new Date().toISOString();
    let confirmedAt=row.confirmed_at;
    if(effective.recordDate!==loadLocalDate(row.confirmed_at)){const old=new Date(row.confirmed_at),[year=0,month=0,day=0]=effective.recordDate.split('-').map(Number);confirmedAt=new Date(year,month-1,day,old.getHours(),old.getMinutes(),old.getSeconds(),old.getMilliseconds()).toISOString();}
    let conversionId=row.conversion_id,conversionName=row.conversion_name,conversionRule=row.conversion_rule,outputSymbol=row.output_unit_symbol;
    if(conversion){conversionId=conversion.id;conversionName=conversion.name;conversionRule=`${conversion.inputQuantity} ${conversion.inputUnitSymbol} = ${conversion.outputQuantity} ${conversion.outputUnitSymbol}`;outputSymbol=conversion.outputUnitSymbol;}
    else if(isDirect){
      const retained=await this.db.getFirstAsync<{id:string}>('SELECT id FROM conversion_options WHERE id=?','conversion_kg_ton');
      conversionId=retained?.id??row.conversion_id;conversionName='Direct quantity';conversionRule=ENTERED_DIRECTLY;outputSymbol=directUnit!.symbol;
    }
    const entered=isDirect?Number(effective.directQuantity.trim().replace(',','.')):null;
    const history=[...safeCorrectionHistory(row.correction_history_json),{correctedAt:now,correctedBy:'Admin',reason,changes}];
    const place=project?await resolveRecordProject(this.db,project.id,row.project_id):null;
    const signaturePaths=effective.driverSignaturePaths;
    await this.db.withTransactionAsync(async()=>{
      await this.saveVersion(row,reason,changes,now);
      await this.db.runAsync(`UPDATE loads SET confirmed_at=?,customer_id=?,customer_name=?,project_id=?,project_name=?,sub_project_name=?,project_location=?,destination_address=?,item_id=?,item_name=?,item_code=?,category_name=?,
        driver_name=?,driver_profile_id=?,driver_role=?,truck_plate=?,truck_profile_id=?,requested_quantity_kg=?,empty_weight_kg=?,full_weight_kg=?,net_weight_kg=?,
        conversion_id=?,conversion_name=?,conversion_rule=?,output_unit_symbol=?,converted_quantity=?,billed_quantity=?,direct_quantity=?,direct_unit_id=?,direct_unit_name=?,direct_unit_symbol=?,
        unit_price_usd_cents=?,subtotal_usd_cents=?,vat_rate_basis_points=?,vat_amount_usd_cents=?,final_total_usd_cents=?,payment_status=?,notes=?,signature_json=?,signature_status=?,correction_history_json=?,updated_at=? WHERE id=?`,
        confirmedAt,customer.id,customer.name,project?.id??null,place?.projectName??null,place?.subProjectName??null,project?.location??null,clean(effective.destinationAddress),item.id,item.name,item.internalCode,item.categoryName,
        driverName,crew?.id??null,crew?.role??null,effective.truckPlate.trim().toUpperCase(),effective.truckId||null,
        !isDirect&&effective.requestedQuantityKg.trim()?Number(effective.requestedQuantityKg):null,isDirect?0:Number(effective.emptyWeightKg),isDirect?1:Number(effective.fullWeightKg),isDirect?1:calculation.netWeightKg,
        conversionId,conversionName,conversionRule,outputSymbol,calculation.convertedQuantity,calculation.billedQuantity,
        isDirect?entered:null,isDirect?directUnit!.id:null,isDirect?directUnit!.name:null,isDirect?directUnit!.symbol:null,
        price==null?null:Math.round(price*100),subtotal,price==null?null:Math.round(vatRate*100),vat,total,paymentStatusValue,clean(effective.notes),signaturePaths.length?JSON.stringify(signaturePaths):null,signaturePaths.length?'Signed':'Unsigned',JSON.stringify(history),now,loadId);
      await applyCompanyContractLink(this.db,loadId,plan,now,selected.loadNumber??selected.transactionNumber);
      if(draft.supplierSignature!==undefined){
        await this.db.runAsync('UPDATE loads SET supplier_signature_json=? WHERE id=?',supplier?JSON.stringify(supplier):null,loadId);
        if(supplier)await recordSignerEvent(this.db,supplier.signerId,'used',now,null,`Delivery Authorization ${row.transaction_number}`);
      }
      await this.enqueue('load',loadId,{id:loadId,correctedAt:now,reason,changes,paymentStatus:paymentStatusValue,updatedAt:now});
    });
    const updated=await this.db.getFirstAsync<LoadRow>(`${LOADS} WHERE id=?`,loadId);if(!updated)throw new Error('Corrected load was not found.');return loadFromRow(updated);
  }
  async cancelLoad(loadId:string,reason:string):Promise<ConfirmedLoad>{
    const value=reason.trim();if(!value)throw new Error('Cancellation reason is required.');
    const row=await this.db.getFirstAsync<LoadRow>(`${LOADS} WHERE id=?`,loadId);if(!row)throw new Error('Load was not found.');
    if((row.status??'Active')==='Cancelled')throw new Error('This load is already cancelled.');
    const paid=await this.activePaymentCents(loadId);
    if(paid>0)throw new Error('Cancel all active payments for this load first.');
    const now=new Date().toISOString();
    await this.db.withTransactionAsync(async()=>{
      await this.db.runAsync("UPDATE loads SET status='Cancelled',cancellation_reason=?,cancelled_at=?,updated_at=? WHERE id=?",value,now,now,loadId);
      await this.enqueue('load',loadId,{id:loadId,status:'Cancelled',cancellationReason:value,cancelledAt:now,updatedAt:now});
    });
    const updated=await this.db.getFirstAsync<LoadRow>(`${LOADS} WHERE id=?`,loadId);if(!updated)throw new Error('Cancelled load was not found.');return loadFromRow(updated);
  }
  private async activePaymentCents(loadId:string):Promise<number>{
    const row=await this.db.getFirstAsync<{total:number}>("SELECT COALESCE(SUM(amount_usd_cents),0) total FROM payment_entries WHERE load_id=? AND status='Active'",loadId);
    return row?.total??0;
  }
  private async enqueue(entityType: string, entityId: string, payload: unknown): Promise<void> {
    await this.db.runAsync(`INSERT INTO sync_outbox (entity_type, entity_id, operation, payload_json, created_at)
      VALUES (?, ?, 'upsert', ?, ?)`, entityType, entityId, JSON.stringify(payload), new Date().toISOString());
  }
  private async setDirectoryProfileActive(table: 'driver_profiles'|'truck_profiles'|'machine_profiles', entityType: string, id: string, isActive: boolean): Promise<void> {
    const exists = await this.db.getFirstAsync<{ id: string }>(`SELECT id FROM ${table} WHERE id = ?`, id);
    if (!exists) throw new Error('The saved profile was not found.');
    const updatedAt = new Date().toISOString();
    await this.db.withTransactionAsync(async () => {
      await this.db.runAsync(`UPDATE ${table} SET is_active = ?, updated_at = ? WHERE id = ?`, isActive ? 1 : 0, updatedAt, id);
      await this.enqueue(entityType, id, { id, isActive, updatedAt });
    });
  }
}
