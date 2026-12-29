import type { LoadCorrectionContext } from '../../domain/loadCorrection';
import type {
  ConfirmedLoad, ConversionDraft, ConversionOption, LoadCorrectionDraft, LoadDraft, LoadSetupOptions,
  MachineDraft, MachineProfile, MeasurementUnit, Project, ProjectDraft, SubProjectDraft, ProjectInformationDraft, TruckDraft, TruckProfile, UnitDraft,
} from '../../domain/loads';
import type { PersonDraft, PersonProfile } from '../../domain/people';
import type { GroupChoice } from '../../domain/directoryGroups';
import type { CopyKind, FirstCopy } from '../../domain/receiptIdentity';
import type { ConsultingAgencyOption } from '../../domain/profiles';

export type DirectoryProfiles = {
  /** DEC-476. Every person, active and inactive, whatever their role. */
  people: PersonProfile[];
  trucks: TruckProfile[];
  machines: MachineProfile[];
};

export interface LoadRepository {
  getSetupOptions(): Promise<LoadSetupOptions>;
  createUnit(draft: UnitDraft): Promise<MeasurementUnit>;
  createConversion(draft: ConversionDraft): Promise<ConversionOption>;
  listMeasurementUnits(): Promise<MeasurementUnit[]>;
  updateUnit(id:string,draft:UnitDraft):Promise<MeasurementUnit>;
  removeUnit(id:string):Promise<'deleted'|'deactivated'>;
  setUnitActive(id:string,isActive:boolean):Promise<void>;
  listConversionOptions():Promise<ConversionOption[]>;
  updateConversion(id:string,draft:ConversionDraft):Promise<ConversionOption>;
  removeConversion(id:string):Promise<'deleted'|'deactivated'>;
  setConversionActive(id:string,isActive:boolean):Promise<void>;
  createProject(draft: ProjectDraft): Promise<Project>;
  /** DEC-585. Adds a location inside a main project. It appears in listProjects with parentProjectId set. */
  createSubProject(parentProjectId: string, draft: SubProjectDraft): Promise<Project>;
  listProjects(): Promise<Project[]>;
  updateProjectStatus(projectId: string, status: Project['status']): Promise<void>;
  updateProjectStartDate(projectId: string, startDate: string): Promise<Project>;
  /** DEC-404, extended by DEC-417 for the optional agency field. Never the customer, dates, status, or any record. */
  updateProjectInformation(projectId: string, draft: ProjectInformationDraft): Promise<Project>;
  /** DEC-417. Read-only: every active agency, plus the calling project's own current agency even
   * if it has since been deactivated, resolved via resolveConsultingAgencySelectorOptions. */
  listConsultingAgencyOptions(currentAgencyId?: string | null): Promise<ConsultingAgencyOption[]>;
  /**
   * DEC-476. One People directory. A duplicate normalized name is refused in any role; a role change
   * edits the same record and appends to its role history; people are deactivated, never deleted.
   */
  listPeople(): Promise<PersonProfile[]>;
  /** DEC-563: `groupId` puts the new or edited person in a group of their role (see GroupChoice). */
  createPerson(draft: PersonDraft & GroupChoice): Promise<PersonProfile>;
  updatePerson(id: string, draft: PersonDraft & GroupChoice): Promise<PersonProfile>;
  setPersonActive(id: string, isActive: boolean): Promise<void>;
  createTruck(draft: TruckDraft & GroupChoice): Promise<TruckProfile>;
  updateTruck(id:string,draft:TruckDraft & GroupChoice):Promise<TruckProfile>;
  createMachine(draft: MachineDraft & GroupChoice): Promise<MachineProfile>;
  updateMachine(id:string,draft:MachineDraft & GroupChoice):Promise<MachineProfile>;
  getDirectoryProfiles(): Promise<DirectoryProfiles>;
  setTruckActive(id: string, isActive: boolean): Promise<void>;
  setMachineActive(id: string, isActive: boolean): Promise<void>;
  getDraft(): Promise<LoadDraft | null>;
  saveDraft(draft: LoadDraft): Promise<void>;
  clearDraft(): Promise<void>;
  confirmLoad(draft: LoadDraft): Promise<ConfirmedLoad>;
  listLoads(): Promise<ConfirmedLoad[]>;
  /** The load as it is saved now. */
  getLoad(loadId: string): Promise<ConfirmedLoad | null>;
  /** DEC-715. A receipt or Delivery Authorization was printed or shared, before or after the load got its official number. */
  noteCopy(loadId: string, copy: { kind: CopyKind; how: FirstCopy['how']; provisional: boolean }): Promise<void>;
  /** The person says that nobody needs a final copy of this load. */
  finalCopyNotNeeded(loadId: string): Promise<void>;
  saveLoadSignature(loadId: string, signaturePaths: string[]): Promise<ConfirmedLoad>;
  /** DEC-503. Adds, replaces (from a saved signer) or removes the load's supplier signature. */
  saveLoadSupplierSignature(loadId: string, selection: { signerId: string; display: 'name_only' | 'name_with_signature' } | null): Promise<ConfirmedLoad>;
  correctLoad(loadId: string, draft: LoadCorrectionDraft): Promise<ConfirmedLoad>;
  /** Phase 4. What the Correct this load screen needs: this load's own records, payments, saved originals and issued documents. */
  getCorrectionContext(loadId: string): Promise<LoadCorrectionContext>;
  cancelLoad(loadId: string, reason: string): Promise<ConfirmedLoad>;
}
