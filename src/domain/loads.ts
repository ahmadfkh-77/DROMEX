import {noVatChoice,validateAccountVat,type VatChoice} from './accountVat';
import type { CompanySettings, Customer } from './profiles';
import type { SignerDisplay, SignerSnapshot } from './documentSigners';
import type { TruckCrewRole } from './people';
import type { FirstCopy } from './receiptIdentity';

export type MeasurementUnit = {
  id: string;
  name: string;
  symbol: string;
  isActive: boolean;
};

export type ConversionOption = {
  id: string;
  name: string;
  inputUnitId: string;
  inputUnitName: string;
  inputUnitSymbol: string;
  outputUnitId: string;
  outputUnitName: string;
  outputUnitSymbol: string;
  inputQuantity: number;
  outputQuantity: number;
  decimalPlaces: number;
  isActive: boolean;
};

export type Project = {
  id: string;
  customerId: string;
  customerName: string;
  name: string;
  location: string;
  status: 'active' | 'completed';
  notes: string | null;
  startDate?: string | null;
  endDate?: string | null;
  // DEC-417. The saved consulting agency currently assigned to this project, or null for "No
  // consulting agency." Read live -- unlike a report's snapshot, this is current organisational
  // assignment, not history, so it is corrected in place when it changes.
  consultingAgencyId?: string | null;
  /** DEC-585. The main project of a sub-project (a location inside it); null or absent for a main project. */
  parentProjectId?: string | null;
};

/** DEC-585. The customer is not asked: a sub-project always belongs to its main project's customer. */
export type SubProjectDraft = { name: string; location: string; startDate: string; notes?: string };

export function isSubProjectNameTaken(name: string, siblingNames: string[]): boolean {
  const key = (value: string) => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US');
  return siblingNames.some((value) => key(value) === key(name));
}

export function validateSubProjectDraft(draft: SubProjectDraft, parent: Pick<Project, 'status' | 'startDate' | 'parentProjectId'>, siblingNames: string[]): string[] {
  if (parent.parentProjectId) return ['A sub-project cannot have its own sub-projects.'];
  if (parent.status !== 'active') return ['Reactivate the main project before adding a sub-project.'];
  const issues: string[] = [];
  const name = draft.name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US');
  if (!name) issues.push('Sub-project name is required.');
  else if (isSubProjectNameTaken(name, siblingNames)) issues.push('This project already has a sub-project with that name.');
  if (!draft.location.trim()) issues.push('Location is required.');
  issues.push(...validateProjectStartDate(draft.startDate, { endDate: null }));
  if (parent.startDate && draft.startDate < parent.startDate) issues.push(`Start date cannot be before the main project's start date (${parent.startDate}).`);
  return issues;
}

export type LoadItemOption = {
  id: string;
  name: string;
  internalCode: string | null;
  categoryName: string;
  defaultPriceUsd: number | null;
  defaultUnitId: string | null;
};

/**
 * A person who can be named as the one driving a truck: a Driver for Supplier Loads and Waste Dumps,
 * and a Driver or an Operator on a receipt (DEC-477). `role` is that person's current directory role.
 */
export type DriverProfile = { id: string; name: string; phone: string | null; licenseNumber: string | null; notes: string | null; isActive: boolean; role: TruckCrewRole };
/** DEC-563. `groupId` is the Trucks / Machines directory group, or null; repositories always set it. */
export type TruckProfile = { id: string; plate: string; makeModel: string | null; capacityKg: number | null; ownerName: string | null; notes: string | null; isActive: boolean; groupId?: string | null };
export type MachineProfile = { id: string; name: string; machineType: string | null; identifier: string | null; notes: string | null; isActive: boolean; groupId?: string | null };
export type TruckDraft = { plate: string; makeModel?: string; capacityKg?: number | null; ownerName?: string; notes?: string };
export type MachineDraft = { name: string; machineType?: string; identifier?: string; notes?: string };
export type QuantityMethod = 'weighbridge' | 'direct';
/**
 * `correctionReason` is optional on the type so not-yet-updated screens still compile; the repository
 * requires a non-empty value at runtime. `driverId`, when present and different from the load's person,
 * reassigns the Driver / Operator through the same reasoned, audited correction (DEC-477).
 */
/**
 * Phase 4. Everything else about a confirmed load that can be corrected. Every field is optional: an absent field
 * means "leave as confirmed", so the older partial form of a correction keeps working unchanged.
 */
export type LoadFullCorrectionFields = {
  /** Changes the load's VAT (needs the correction reason). Left out, the load keeps the VAT it was saved with. */
  vat?: VatChoice;
  /** Local calendar date (yyyy-mm-dd). The time of day of the confirmation is kept. */
  recordDate?: string;
  customerId?: string;
  /** '' means no project. */
  projectId?: string;
  itemId?: string;
  /** The driver or operator name; with an empty `driverId` it is typed for this load only. */
  driverName?: string;
  /** '' with a typed `truckPlate` means a plate typed for this load only. */
  truckId?: string;
  truckPlate?: string;
  /** A weighbridge load's conversion, or a direct load's optional conversion ('' = none). */
  conversionId?: string;
  directUnitId?: string;
  /** The driver's drawn signature; [] removes it. Absent keeps it (it is removed when the driver changes). */
  driverSignaturePaths?: string[];
  /** A saved signer for the supplier signature; null removes it. Absent keeps it. */
  supplierSignature?: { signerId: string; display: SignerDisplay } | null;
  /** DEC-536. The Quantity Target this load counts toward: an item id, or '' / null for Not linked. Absent keeps the link, which is still removed automatically when the project or the material no longer fits it (Option 1, DEC-522). */
  contractItemId?: string | null;
};
export type LoadCorrectionDraft = { requestedQuantityKg: string; emptyWeightKg: string; fullWeightKg: string; directQuantity: string; unitPriceUsd: string; destinationAddress: string; notes: string; correctionReason?: string; driverId?: string } & LoadFullCorrectionFields;
export type LoadStatus = 'Active' | 'Cancelled';
export type LoadCorrectionChange = { field: string; originalValue: string | null; newValue: string | null };
export type LoadCorrectionEntry = { correctedAt: string; correctedBy: string; reason: string; changes: LoadCorrectionChange[] };

export type LoadSetupOptions = {
  customers: Customer[];
  items: LoadItemOption[];
  projects: Project[];
  units: MeasurementUnit[];
  conversions: ConversionOption[];
  /** DEC-477. Active Drivers and Operators: everyone who may be named on a receipt. */
  drivers: DriverProfile[];
  trucks: TruckProfile[];
  machines: MachineProfile[];
  companySettings: CompanySettings;
  /** DEC-503. The default signer a new load will carry on its Delivery Authorization, for preview. */
  deliverySignature?: SignerSnapshot | null;
  /** Phase 2. Why no supplier signature will print, when the Plant Company signer is set but cannot sign; null otherwise. */
  supplierSignatureNote?: string | null;
};

export type UnitDraft = { name: string; symbol: string };
export type ConversionDraft = {
  name: string;
  inputUnitId: string;
  outputUnitId: string;
  inputQuantity: number;
  outputQuantity: number;
  decimalPlaces: number;
};
export type ProjectDraft = {
  customerId: string;
  name: string;
  location: string;
  notes?: string;
};

export type LoadDraft = {
  /** The VAT choice for this load: No VAT (the start), Universal or Own %. It starts from the customer's account and can be changed here. */
  vat: VatChoice;
  recordDate:string;
  customerId: string;
  projectId: string;
  /** DEC-522. The contract item this load counts toward: an id, '' for Not linked, absent while not chosen. Never printed on the receipt. */
  contractItemId?: string;
  destinationAddress: string;
  itemId: string;
  driverId: string;
  truckId: string;
  driverName: string;
  truckPlate: string;
  quantityMethod: QuantityMethod;
  requestedQuantityKg: string;
  emptyWeightKg: string;
  fullWeightKg: string;
  conversionId: string;
  directQuantity: string;
  directUnitId: string;
  unitPriceUsd: string;
  notes: string;
  /** Phase 2. The driver's drawn signature, captured while making the receipt. Empty = unsigned (name only). */
  driverSignaturePaths: string[];
};

export const emptyLoadDraft: LoadDraft = {
  vat: noVatChoice,
  recordDate:localLoadDate(),customerId: '', projectId: '', destinationAddress: '', itemId: '', driverId: '', truckId: '', driverName: '',
  truckPlate: '', quantityMethod: 'weighbridge', requestedQuantityKg: '', emptyWeightKg: '', fullWeightKg: '',
  conversionId: '', directQuantity: '', directUnitId: '', unitPriceUsd: '', notes: '', driverSignaturePaths: [],
};

function localLoadDate(date=new Date()){return`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;}

/**
 * DEC-404. The descriptive fields a project may be corrected on. Customer is deliberately absent:
 * reassigning a project between customers moves financial attribution and is a separate audited
 * feature. Start and end dates are absent too, keeping the existing protected start-date workflow
 * as the only way they change.
 */
// consultingAgencyId is intentionally outside projectIdentityChanged's inputs below: assigning an
// agency is not an identity change and never triggers the rename confirmation dialog.
export type ProjectInformationDraft = {name: string; location: string; notes?: string; consultingAgencyId?: string | null};

export function validateProjectInformation(draft: ProjectInformationDraft): string[] {
  const issues: string[] = [];
  if (!draft.name.trim()) issues.push('Project name is required.');
  if (!draft.location.trim()) issues.push('Project location is required.');
  return issues;
}

/**
 * True when saving would change how the project is identified on screens and on newly generated
 * documents, so the editor can ask for confirmation rather than renaming silently (DEC-404).
 * Whitespace-only differences and pure notes edits are not identity changes.
 */
export function projectIdentityChanged(before: Pick<Project, 'name' | 'location'>, draft: ProjectInformationDraft): boolean {
  const same = (a: string, b: string) => a.trim().replace(/\s+/g, ' ') === b.trim().replace(/\s+/g, ' ');
  return !same(before.name, draft.name) || !same(before.location, draft.location);
}

/** Format/range checks only. Whether narrowing the date would exclude existing linked records is a repository-level, DB-backed check. */
export function validateProjectStartDate(startDate: string, project: Pick<Project, 'endDate'>): string[] {
  const issues: string[] = [];
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startDate);
  if (!match) { issues.push('Start date must be a valid date.'); return issues; }
  const [, y, m, d] = match;
  const parsed = new Date(Number(y), Number(m) - 1, Number(d));
  const roundTrip = `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
  if (roundTrip !== startDate) { issues.push('Start date must be a valid date.'); return issues; }
  if (startDate > localLoadDate()) issues.push('Start date cannot be in the future.');
  if (project.endDate && startDate > project.endDate) issues.push("Start date cannot be after the project's end date.");
  return issues;
}

export function isMeaningfulLoadDraft(draft: LoadDraft): boolean {
  return Boolean(
    draft.destinationAddress.trim()
    || draft.itemId
    || draft.driverId
    || draft.truckId
    || draft.driverName.trim()
    || draft.truckPlate.trim()
    || draft.quantityMethod !== 'weighbridge'
    || draft.requestedQuantityKg.trim()
    || draft.emptyWeightKg.trim()
    || draft.fullWeightKg.trim()
    || draft.conversionId
    || draft.directQuantity.trim()
    || draft.directUnitId
    || draft.unitPriceUsd.trim()
    || draft.notes.trim()
    || draft.driverSignaturePaths.length > 0
  );
}

/** The shared delivery context "Create Another Item for Same Delivery" is allowed to carry forward. */
export type SharedDeliveryContext = Pick<
  LoadDraft,
  'recordDate' | 'customerId' | 'projectId' | 'destinationAddress' | 'driverId' | 'driverName' | 'truckId' | 'truckPlate'
>;

/**
 * Builds a genuinely new draft for a second item on the same delivery. Only the shared
 * delivery context (who, where, driver, truck) survives from `source`; everything
 * item-, quantity-, price-, and document-specific resets to `emptyLoadDraft`, including
 * the quantity method, which always returns to the app default rather than being retained.
 * `source` is read only, never mutated, and the result is always a fresh object.
 */
export function createAnotherItemDraft(source: SharedDeliveryContext): LoadDraft {
  return {
    ...emptyLoadDraft,
    recordDate: source.recordDate,
    customerId: source.customerId,
    projectId: source.projectId,
    destinationAddress: source.destinationAddress,
    driverId: source.driverId,
    driverName: source.driverName,
    truckId: source.truckId,
    truckPlate: source.truckPlate,
  };
}

/** The conversion rule text a plain direct load keeps (Phase 2 reads it to tell plain and converted direct loads apart). */
export const ENTERED_DIRECTLY = 'Entered directly';

/**
 * Phase 2. A direct load may also carry a conversion: the entered quantity (in its entered unit) becomes the
 * billed quantity in the conversion's output unit. Returns the two lines a document shows, or null for a plain
 * direct or weighbridge load.
 */
export function directConversionLines(load: Pick<ConfirmedLoad, 'quantityMethod' | 'directQuantity' | 'directUnitSymbol' | 'conversionRule'>): { entered: string; rule: string } | null {
  if (load.quantityMethod !== 'direct' || load.directQuantity == null || !load.conversionRule || load.conversionRule === ENTERED_DIRECTLY) return null;
  return { entered: `${load.directQuantity} ${load.directUnitSymbol ?? ''}`.trim(), rule: load.conversionRule };
}

export type LoadCalculation = {
  netWeightKg: number | null;
  convertedQuantity: number | null;
  billedQuantity: number | null;
  subtotalUsd: number | null;
  vatAmountUsd: number | null;
  finalTotalUsd: number | null;
};

export type ConfirmedLoad = Omit<LoadCalculation, 'netWeightKg' | 'convertedQuantity' | 'billedQuantity'> & {
  quantityMethod: QuantityMethod;
  /** Phase 4. The ids behind this load, used to pre-fill and compare a correction. Absent only on hand-built records. */
  customerId?: string;
  projectId?: string | null;
  itemId?: string;
  truckId?: string | null;
  conversionId?: string;
  directUnitId?: string | null;
  netWeightKg: number | null;
  convertedQuantity: number;
  billedQuantity: number;
  id: string;
  transactionNumber: string;
  confirmedAt: string;
  customerName: string;
  projectName: string | null;
  /** DEC-585. The location printed on its own line; set only for a record of a sub-project. */
  subProjectName?: string | null;
  projectLocation: string | null;
  destinationAddress: string | null;
  itemName: string;
  itemCode: string | null;
  categoryName: string;
  driverName: string;
  /** DEC-477. The role this person served in on this receipt; null on receipts made before it existed. */
  driverRole?: TruckCrewRole | null;
  /** The directory person currently recorded on this load, used to offer a reasoned reassignment. */
  driverId?: string | null;
  truckPlate: string;
  requestedQuantityKg: number | null;
  emptyWeightKg: number | null;
  fullWeightKg: number | null;
  conversionName: string | null;
  conversionRule: string | null;
  directQuantity: number | null;
  directUnitName: string | null;
  directUnitSymbol: string | null;
  outputUnitSymbol: string;
  unitPriceUsd: number | null;
  vatRatePercent: number | null;
  paymentStatus: 'Unpriced' | 'No Payment Due' | 'Unpaid' | 'Partially Paid' | 'Paid' | 'Overpaid';
  signatureStatus: 'Unsigned' | 'Signed';
  signaturePaths: string[];
  notes: string | null;
  companyName: string;
  companyAddress: string | null;
  companyPhone: string | null;
  companyEmail: string | null;
  companyTaxVatNumber: string | null;
  companyReceiptFooter: string | null;
  companyLogoUri: string | null;
  status: LoadStatus;
  cancellationReason: string | null;
  cancelledAt: string | null;
  correctionHistory: LoadCorrectionEntry[];
  /** DEC-500. The generated Company Load number, e.g. ASP-2026-004; null on a legacy load confirmed before series existed. On a device that
   * shares it is "Waiting for number (K7Q4M)" until the server has given it (DEC-715). */
  loadNumber?: string | null;
  /** When it was really entered, whatever its own date is. */
  enteredAt?: string | null;
  /** DEC-715. Copies this device gave away before the number came. */
  firstCopies?: FirstCopy[];
  /** The series display name snapshotted when the number was generated. */
  loadNumberSeriesName?: string | null;
  /** DEC-522. The contract item this load counts toward, or null when it is not linked. Never printed on the receipt. */
  contractItemId?: string | null;
  /** DEC-503. The supplier's (Owner's) signature on the Delivery Authorization, as this load keeps it. */
  supplierSignature?: SignerSnapshot | null;
};

/** Mirrors correctLoad's own field validation so an invalid draft is blocked in the editor instead of surfacing as a raw repository error at Confirm. */
export function correctionValidationError(selected: Pick<ConfirmedLoad, 'quantityMethod'>, draft: LoadCorrectionDraft): string | null {
  const isDirect = selected.quantityMethod === 'direct';
  if (isDirect) {
    const directText = draft.directQuantity.trim().replace(',', '.');
    const direct = /^\d+(\.\d{1,6})?$/.test(directText) ? Number(directText) : NaN;
    if (!Number.isFinite(direct) || direct <= 0) return 'Direct quantity must be greater than zero with no more than six decimals.';
  } else {
    const wholeRequired = (value: string) => (/^\d+$/.test(value.trim()) ? Number(value) : NaN);
    const empty = wholeRequired(draft.emptyWeightKg), full = wholeRequired(draft.fullWeightKg);
    if (!Number.isInteger(empty) || !Number.isInteger(full)) return 'Empty and full weights must be whole kilogram values.';
    if (full <= empty) return 'Full weight must be greater than empty weight.';
    if (draft.requestedQuantityKg.trim() && !/^\d+$/.test(draft.requestedQuantityKg.trim())) return 'Requested quantity must be a whole kilogram value.';
  }
  const priceText = draft.unitPriceUsd.trim().replace(',', '.');
  if (priceText && !/^\d+(\.\d{1,2})?$/.test(priceText)) return 'Unit price must be zero or more with no more than two decimals.';
  return null;
}

function wholeNumber(value: string): number | null {
  if (!/^\d+$/.test(value.trim())) return null;
  return Number(value);
}

function positiveDecimal(value: string): number | null {
  const text = value.trim().replace(',', '.');
  if (!/^\d+(\.\d{1,6})?$/.test(text)) return null;
  const number = Number(text);
  return Number.isFinite(number) && number > 0 ? number : null;
}

export function calculateLoad(
  draft: LoadDraft,
  conversion: ConversionOption | undefined,
  vatRatePercent: number,
): LoadCalculation {
  if (draft.quantityMethod === 'direct') {
    const quantity = positiveDecimal(draft.directQuantity);
    if (quantity == null) return { netWeightKg: null, convertedQuantity: null, billedQuantity: null, subtotalUsd: null, vatAmountUsd: null, finalTotalUsd: null };
    // Phase 2. An optional conversion that starts from the entered unit.
    if (conversion && conversion.inputUnitId === draft.directUnitId) {
      const converted = (quantity / conversion.inputQuantity) * conversion.outputQuantity;
      const factor = 10 ** conversion.decimalPlaces;
      return calculateValue(null, converted, Math.round((converted + Number.EPSILON) * factor) / factor, draft.unitPriceUsd, vatRatePercent);
    }
    return calculateValue(null, quantity, quantity, draft.unitPriceUsd, vatRatePercent);
  }
  const empty = wholeNumber(draft.emptyWeightKg);
  const full = wholeNumber(draft.fullWeightKg);
  const netWeightKg = empty != null && full != null && full > empty ? full - empty : null;
  if (netWeightKg == null || !conversion) {
    return { netWeightKg, convertedQuantity: null, billedQuantity: null, subtotalUsd: null, vatAmountUsd: null, finalTotalUsd: null };
  }
  const convertedQuantity = (netWeightKg / conversion.inputQuantity) * conversion.outputQuantity;
  const factor = 10 ** conversion.decimalPlaces;
  const billedQuantity = Math.round((convertedQuantity + Number.EPSILON) * factor) / factor;
  return calculateValue(netWeightKg, convertedQuantity, billedQuantity, draft.unitPriceUsd, vatRatePercent);
}

function calculateValue(netWeightKg: number | null, convertedQuantity: number, billedQuantity: number, priceText: string, vatRatePercent: number): LoadCalculation {
  if (!priceText.trim()) return { netWeightKg, convertedQuantity, billedQuantity, subtotalUsd: null, vatAmountUsd: null, finalTotalUsd: null };
  const price = Number(priceText.replace(',', '.'));
  if (!Number.isFinite(price) || price < 0) {
    return { netWeightKg, convertedQuantity, billedQuantity, subtotalUsd: null, vatAmountUsd: null, finalTotalUsd: null };
  }
  const subtotalCents = Math.round(billedQuantity * price * 100);
  const vatCents = Math.round(subtotalCents * vatRatePercent / 100);
  return {
    netWeightKg,
    convertedQuantity,
    billedQuantity,
    subtotalUsd: subtotalCents / 100,
    vatAmountUsd: vatCents / 100,
    finalTotalUsd: (subtotalCents + vatCents) / 100,
  };
}

export function validateLoadDraft(draft: LoadDraft, options: LoadSetupOptions): string[] {
  const issues: string[] = [];
  const customer = options.customers.find((value) => value.id === draft.customerId);
  if (!customer) issues.push('Select a saved customer.');
  if (!options.items.some((value) => value.id === draft.itemId)) issues.push('Select a load-enabled item.');
  const driver = options.drivers.find((value) => value.id === draft.driverId);
  const truck = options.trucks.find((value) => value.id === draft.truckId);
  // Phase 2. A driver or truck may be typed for this load only (no saved id); a chosen saved id must still exist.
  if (draft.driverId && !driver) issues.push('Select a saved driver or operator.');
  if (draft.truckId && !truck) issues.push('Select a saved truck.');
  if (!draft.driverName.trim()) issues.push('Driver or operator name is required.');
  if (!draft.truckPlate.trim()) issues.push('Truck plate is required.');
  if (draft.quantityMethod === 'direct') {
    if (positiveDecimal(draft.directQuantity) == null) issues.push('Direct quantity must be greater than zero with no more than six decimals.');
    if (!options.units.some((value) => value.id === draft.directUnitId)) issues.push('Select the direct quantity unit.');
    if (draft.conversionId) {
      const chosen = options.conversions.find((value) => value.id === draft.conversionId);
      if (!chosen) issues.push('Select a conversion or choose No conversion.');
      else if (chosen.inputUnitId !== draft.directUnitId) issues.push('The conversion must start from the unit entered.');
    }
  } else {
    const empty = wholeNumber(draft.emptyWeightKg);
    const full = wholeNumber(draft.fullWeightKg);
    if (empty == null) issues.push('Empty weight must be a whole kilogram value.');
    if (full == null) issues.push('Full weight must be a whole kilogram value.');
    if (empty != null && full != null && full <= empty) issues.push('Full weight must be greater than empty weight.');
    if (!options.conversions.some((value) => value.id === draft.conversionId)) issues.push('Select a conversion.');
  }
  const project = options.projects.find((value) => value.id === draft.projectId);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(draft.recordDate)||draft.recordDate>localLoadDate())issues.push('Record date must be today or a valid past date.');
  else if(project&&((project.startDate&&draft.recordDate<project.startDate)||(project.endDate&&draft.recordDate>project.endDate)))issues.push('The record date must be within the selected project dates.');
  if (customer?.isOwnCompany && !project) issues.push('An own-company load requires a project.');
  if (customer && !customer.isOwnCompany && !project && !draft.destinationAddress.trim()) {
    issues.push('Select a project or enter a destination address.');
  }
  if (project && project.customerId !== customer?.id) issues.push('The selected project belongs to another customer.');
  if (draft.quantityMethod === 'weighbridge' && draft.requestedQuantityKg.trim() && wholeNumber(draft.requestedQuantityKg) == null) {
    issues.push('Requested quantity must be a whole kilogram value.');
  }
  if (draft.unitPriceUsd.trim()) {
    const priceText=draft.unitPriceUsd.trim().replace(',', '.');const price = Number(priceText);
    if (!/^\d+(\.\d{1,2})?$/.test(priceText)||!Number.isFinite(price) || price < 0) issues.push('Unit price must be zero or more with no more than two decimals.');
  }
  if (draft.vat?.mode === 'custom') { try { validateAccountVat(draft.vat); } catch { issues.push('The VAT rate on the price must be a percentage from 0 to 100.'); } }
  if (!options.companySettings.companyName.trim()) issues.push('Save the required company name in Settings.');
  return issues;
}

/** DEC-524. The four steps of Make Receipt, the same pattern as New Supplier Load. */
export const receiptEntrySteps = ['Who and where', 'What left', 'Price (optional)', 'Review and sign'] as const;

/** The step (1 to 4) that holds the field a validation message is about. Anything not tied to a field belongs to step 4. */
export function receiptIssueStep(issue: string): 1 | 2 | 3 | 4 {
  if (/conversion|price|VAT/i.test(issue)) return 3;
  if (/customer|record date|project|destination/i.test(issue)) return 1;
  if (/item|driver|operator|truck|quantity|weight|unit/i.test(issue)) return 2;
  return 4;
}

/** The checks Next stops for on one step. Step 4 rechecks everything before confirming. */
export function receiptStepIssues(step: number, issues: readonly string[]): string[] {
  return step >= 4 ? [...issues] : issues.filter((issue) => receiptIssueStep(issue) === step);
}

export function formatUsd(value: number | null): string {
  return value == null ? 'Unpriced' : `$${value.toFixed(2)}`;
}
