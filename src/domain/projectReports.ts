import type {ContractDayReport} from './contractQuantities';
import type {CustomDirectoryOption,CustomResourceSnapshot} from './customDirectories';
import type {FuelType} from './fuel';
import type {Supervisor,SupervisorSignoffSnapshot} from './supervisors';
import type {ConsultingAgencyOption} from './profiles';
import type {BaseStatus} from './wallBase';
import type {Foundation} from './foundations';
import type {FoundationComposition} from './wallFoundation';
import type {ConstructionLiftReportGroup} from './constructionLiftReport';
import type {LegacyCompositeStage} from './wallConstructionLift';
import type {WallLayer} from './wallDiagram';
import type {WallConsumption,WallPurpose,WallSystem} from './walls';
export type ReportProjectStatus = 'active' | 'completed';
export type MaterialMovement = 'used' | 'transported';
export type WorkerSafetyStatus = 'compliant' | 'missing' | 'not_checked';
// DEC-476. Operators carry their own PPE entries alongside workers and truck drivers.
export type SafetyParticipantType = 'worker' | 'driver' | 'operator';
export type WorkerSafetyEntry = { workerName:string;participantType?:SafetyParticipantType;status:WorkerSafetyStatus;missingItems:string[];notes:string };
export const safetyEquipment=['Helmet','High-visibility vest','Safety boots','Gloves','Safety glasses','Hearing protection','Harness'] as const;

export type ReportProject = {
  id: string;
  name: string;
  customerName: string;
  location: string;
  status: ReportProjectStatus;
  startDate?:string|null;
  endDate?:string|null;
  // DEC-417. The project's current consulting-agency assignment, resolved live (not a snapshot).
  // consultingAgencyIsActive is null when there is no assignment at all, so "assigned but the agency
  // was later deactivated" (false) can be told apart from "never assigned" (null).
  consultingAgencyId?: string | null;
  consultingAgencyNameEn?: string | null;
  consultingAgencyNameAr?: string | null;
  consultingAgencyIsActive?: boolean | null;
};

export type ReportItemOption = { id: string; name: string; categoryName: string };
export type ReportUnitOption = { id: string; name: string; symbol: string };
export type ReportPresenceOption = { id: string; label: string; detail?: string };

export type DailyReportMaterial = {
  id: string;
  itemId: string;
  itemName: string;
  unitId: string;
  unitName: string;
  unitSymbol: string;
  quantity: number;
  movement: MaterialMovement;
};

export type DailyProjectReportDraft = {
  id: string | null;
  projectId: string;
  workDate: string;
  workDescription: string;
  workers: string[];
  workerSafety?: WorkerSafetyEntry[];
  drivers: string[];
  /**
   * DEC-476. The list a name is saved in is its role snapshot: a person selected as a Driver stays
   * under Drivers in this report even if their directory role later changes to Operator. Optional
   * only so records written before DEC-476 still type-check; the repository always returns a list.
   */
  operators?: string[];
  /**
   * DEC-478. Entries selected from Owner-defined directories, copied when selected (directory name,
   * entry name, identifier, report note). Never re-read from the directory; optional only so records
   * written before DEC-478 still type-check -- the repository always returns a list.
   */
  customResources?: CustomResourceSnapshot[];
  truckPlates: string[];
  machines: string[];
  materials: DailyReportMaterial[];
  photos: string[];
  notes: string;
  problemsDelaysIncidents: string;
  weatherSiteConditions: string;
  workStartTime: string;
  workEndTime: string;
  breakMinutes: string;
  nextWorkPlanned: string;
  consultantSignoffEnabled: boolean;
  consultantName: string;
  consultantSignaturePaths: string[];
  // DEC-398. Three independent per-report switches; none gates another, and the agency no longer
  // depends on consultantSignoffEnabled (DEC-399).
  showMinistryHeader: boolean;
  showConsultingAgency: boolean;
  showCustomHeader: boolean;
  // DEC-417, superseding DEC-403/DEC-416 for agency values only. A historical snapshot: the agency
  // this report is linked to, and the exact English/Arabic names captured when that link was made.
  // These change only through an explicit selection on THIS report (inheriting the project's agency
  // when the report is first created, or a deliberate override afterward) -- never by re-reading the
  // agency's current name, and never as a side effect of saving an unrelated field.
  consultingAgencyId: string | null;
  consultingAgencyNameEn: string | null;
  consultingAgencyNameAr: string | null;
  /**
   * DEC-479. Supervisor Sign-off, in the order the supervisors were selected. Each entry is the report's
   * own copy of the name, title, display choice and signature strokes; independent of the Consultant
   * sign-off and of every document header. Optional only so pre-DEC-479 records still type-check.
   */
  supervisorSignoffs?: SupervisorSignoffSnapshot[];
};

export type DailyProjectReport = Omit<DailyProjectReportDraft, 'id'> & {
  id: string;
  createdAt: string;
  updatedAt: string;
};

export type LinkedProjectLoad = {
  id: string;
  transactionNumber: string;
  /** DEC-500. The Company Load number; null on a legacy load. */
  loadNumber?: string | null;
  itemName: string;
  quantity: number;
  unitSymbol: string;
  driverName: string;
  truckPlate: string;
  unitPriceUsd?:number|null;subtotalUsd?:number|null;vatAmountUsd?:number|null;finalTotalUsd?:number|null;
};
/** DEC-480. itemId, supplierId and unitId are the stable keys Supplier Loads are grouped by; absent only on hand-built fixtures. */
export type LinkedQuarryLoad = { id:string; purchaseNumber:string; confirmedAt:string; supplierId?:string|null; supplierName:string; itemId?:string|null; itemName:string; quantity:number; unitId?:string|null; unitSymbol:string; deliveryMethod:'company'|'supplier'; deliveryLabel:string; truckPlate:string|null; supplierTicketNumber:string|null; notes:string|null; unitPriceUsd?:number|null;subtotalUsd?:number|null;vatAmountUsd?:number|null;finalTotalUsd?:number|null };
export type LinkedFuelFill = {id:string;confirmedAt:string;equipmentName:string;fuelType:FuelType;litres:number;pricePerLitreUsd:number|null;consumptionCostUsd:number|null;odometerReading:string|null;notes:string|null};
export type LinkedWasteDump = { id: string; dumpedAt: string; materialType: string; dumpLocation: string; truckPlate: string | null; driverName: string | null; /** The free note typed on the dump; null or absent when none. */ notes?: string | null };
// DEC-453. Wall construction read live for a Daily Report, like every other linked section: each
// consumption record whose wall belongs to the report's project and whose used-on date equals the work
// date, grouped by wall. Corrections therefore appear in the next generated export.
export type LinkedWallWork = { wallId:string; wallName:string; system:WallSystem; purpose:WallPurpose; lengthM:number; heightM:number; bottomThicknessM:number; topThicknessM:number; netVolumeM3:number; plannedVolumeM3:number; layers:WallLayer[]; entries:WallConsumption[];
  // DEC-459/464. The wall's linked foundation, its Construction Section name, the foundation events
  // that happened on this work date, the stage the foundation had reached by that date (so an earlier
  // report never shows a wall that did not exist yet), and its composite composition as of now.
  foundation:Foundation|null; constructionSectionName:string|null; foundationEvents:string[]; foundationStatusAsOf:BaseStatus|null; foundationComposition:FoundationComposition|null;
  // DEC-467. The ordered Lifts of the foundation and of the wall itself, each already
  // projected to this report's work date so a later Stone placement or concrete pour is never shown,
  // plus the read-only legacy composite stage of a foundation that predates the lift model.
  foundationLifts:ConstructionLiftReportGroup|null; wallLifts:ConstructionLiftReportGroup|null; foundationLegacyStage:LegacyCompositeStage|null };
// DEC-464. A foundation with activity on this work date but no wall linked to it yet -- created,
// composition recorded, or curing progressed independently of any wall.
export type LinkedFoundationActivity = { foundation:Foundation; constructionSectionName:string; foundationEvents:string[]; foundationStatusAsOf:BaseStatus; composition:FoundationComposition|null;
  // DEC-467. The same date-projected lift group for a foundation that has no wall yet.
  lifts:ConstructionLiftReportGroup|null; legacyStage:LegacyCompositeStage|null };
/**
 * DEC-537. What the issued Daily Report (PDF and Excel) is asked to include beyond its always-present sections. Every field is optional
 * and the defaults reproduce the output from before: Wall Construction in, Quantity Targets out unless a progress result is given.
 */
export type DailyReportSectionOptions = {
  /** False leaves Wall Construction (and the wall rows of Lifts) out of the issued output. Default true. */
  includeWall?: boolean;
  /** Target progress as of the work date; null or absent leaves Quantity Targets out of the issued output. */
  contractProgress?: ContractDayReport | null;
  /** False drops the whole-project completion row from Quantity Targets. Default true. */
  includeWholeProject?: boolean;
};
export type ProjectCompletionLoad =LinkedProjectLoad & { workDate: string; /** The project (location) the load belongs to; read for a whole-project PDF. */ projectId?: string };
export type ProjectCompletionWasteDump = LinkedWasteDump & { workDate: string; projectId?: string };

export type ProjectReportSetup = {
  projects: ReportProject[];
  items: ReportItemOption[];
  units: ReportUnitOption[];
  presenceOptions: {
    workers: ReportPresenceOption[];
    drivers: ReportPresenceOption[];
    operators: ReportPresenceOption[];
    truckPlates: ReportPresenceOption[];
    machines: ReportPresenceOption[];
  };
  company: { name: string; logoUri: string | null; address: string | null; phone: string | null; email: string | null; taxVatNumber: string | null;
    ministryName: string | null; ministryNameAr: string | null; ministryLogoUri: string | null;
    // Legacy global columns (DEC-391/DEC-398), kept in storage but no longer editable or read by
    // the report editor (DEC-417): agency identity now comes from consultingAgencies below plus
    // each project's and report's own resolved/snapshotted values.
    consultingAgencyName: string | null; consultingAgencyNameAr: string | null;
    customHeaderEn: string | null; customHeaderAr: string | null };
  // DEC-417. Active saved agencies only, for building a project's or report's override picker. A
  // record's own currently-assigned-but-inactive agency is not in this list; combine with
  // resolveConsultingAgencySelectorOptions (domain/profiles.ts) to include it.
  consultingAgencies: ConsultingAgencyOption[];
  /** DEC-478. Active directories with their active entries, for new selections only. */
  customDirectories: CustomDirectoryOption[];
  /** DEC-479. Active saved supervisors, for new sign-off selections only. */
  supervisors: Supervisor[];
};

export function splitPresence(value: string): string[] {
  return value.split(/[\n,]/).map((part) => part.trim()).filter(Boolean);
}

export function addPresence(values: string[], next: string): string[] {
  const clean = next.trim();
  if (!clean || values.some((value) => value.toLocaleLowerCase('en-US') === clean.toLocaleLowerCase('en-US'))) return values;
  return [...values, clean];
}

export function localDateString(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
function validLocalDate(value:string):boolean{const match=/^(\d{4})-(\d{2})-(\d{2})$/.exec(value);if(!match)return false;return localDateString(new Date(Number(match[1]),Number(match[2])-1,Number(match[3])))===value;}

function minutesFromTime(value: string): number {
  const parts = value.split(':');
  return Number(parts[0] ?? 0) * 60 + Number(parts[1] ?? 0);
}

/**
 * @param agency The project's currently assigned consulting agency, resolved by the caller, or
 * null/undefined for "No consulting agency." A new report inherits this once, as a snapshot, at
 * the moment it is created (DEC-417) -- passing null (the project has no agency, or the caller
 * omits the argument) correctly produces a report with no agency by default, which the user may
 * still deliberately override afterward from the saved list. showConsultingAgency itself always
 * starts Off regardless (DEC-398 is unchanged): inheriting a name never turns the header on by
 * itself, exactly as enabling the header never selects a name by itself.
 */
export function emptyDailyReport(
  projectId: string,
  agency?: { id: string; nameEn: string; nameAr: string | null } | null,
): DailyProjectReportDraft {
  return {
    id: null, projectId, workDate: localDateString(), workDescription: '', workers: [], workerSafety:[], drivers: [], operators: [],
    truckPlates: [], machines: [], materials: [], photos: [], notes: '', problemsDelaysIncidents: '',
    weatherSiteConditions: '', workStartTime: '', workEndTime: '', breakMinutes: '', nextWorkPlanned: '',
    consultantSignoffEnabled: false, consultantName: '', consultantSignaturePaths: [],
    showMinistryHeader: false, showConsultingAgency: false, showCustomHeader: false,
    consultingAgencyId: agency?.id ?? null,
    consultingAgencyNameEn: agency?.nameEn ?? null,
    consultingAgencyNameAr: agency?.nameAr ?? null,
  };
}

export type ConsultantSignoffState = 'disabled' | 'incomplete' | 'complete';
/** Single source of truth for "is the sign-off actually complete" — shared by the editor and the PDF template so they can never disagree. */
export function consultantSignoffState(draft: Pick<DailyProjectReportDraft, 'consultantSignoffEnabled' | 'consultantName' | 'consultantSignaturePaths'>): ConsultantSignoffState {
  if (!draft.consultantSignoffEnabled) return 'disabled';
  const hasName = draft.consultantName.trim().length > 0;
  const hasSignature = draft.consultantSignaturePaths.length > 0;
  return hasName && hasSignature ? 'complete' : 'incomplete';
}

export function validateDailyReport(draft: DailyProjectReportDraft): string[] {
  const issues: string[] = [];
  if (!draft.projectId) issues.push('Select a project.');
  if (!validLocalDate(draft.workDate)) issues.push('Work date must be a valid calendar date.');
  else if (draft.workDate > localDateString()) issues.push('Work date cannot be in the future.');
  if (!draft.workDescription.trim()) issues.push('Work description is required.');
  const hasAnyTime = Boolean(draft.workStartTime || draft.workEndTime || draft.breakMinutes);
  if (hasAnyTime) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(draft.workStartTime) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(draft.workEndTime)) {
      issues.push('Working time needs valid start and end values such as 07:00 and 17:00.');
    } else {
      const interval = minutesFromTime(draft.workEndTime) - minutesFromTime(draft.workStartTime);
      const breakMinutes = draft.breakMinutes ? Number(draft.breakMinutes) : 0;
      if (interval < 0) issues.push('Work end time cannot be before start time.');
      if (!Number.isInteger(breakMinutes) || breakMinutes < 0) issues.push('Break must be zero or more whole minutes.');
      else if (interval >= 0 && breakMinutes > interval) issues.push('Break cannot exceed the work interval.');
    }
  }
  return issues;
}

export function netWorkMinutes(draft: DailyProjectReportDraft): number | null {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(draft.workStartTime) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(draft.workEndTime)) return null;
  const interval = minutesFromTime(draft.workEndTime) - minutesFromTime(draft.workStartTime);
  const breakMinutes = draft.breakMinutes ? Number(draft.breakMinutes) : 0;
  if (interval < 0 || !Number.isInteger(breakMinutes) || breakMinutes < 0 || breakMinutes > interval) return null;
  return interval - breakMinutes;
}
