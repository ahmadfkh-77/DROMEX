import type { ContractDayReport, ContractFinalReport } from '../../domain/contractQuantities';
import type { WholeReport } from '../../domain/wholeContractReport';
import type { DailyProjectReport, DailyProjectReportDraft, LinkedFoundationActivity, LinkedFuelFill, LinkedProjectLoad, LinkedQuarryLoad, LinkedWallWork, LinkedWasteDump, ProjectCompletionLoad, ProjectCompletionWasteDump, ProjectReportSetup } from '../../domain/projectReports';

export interface ProjectReportRepository {
  getSetup(): Promise<ProjectReportSetup>;
  /** Step D (D6). 'family' on a main project also lists every non-archived location's reports, newest first; each report carries its own projectId. */
  listReports(projectId: string, scope?: 'own' | 'family'): Promise<DailyProjectReport[]>;
  getReportForDate(projectId: string, workDate: string): Promise<DailyProjectReport | null>;
  listLinkedLoads(projectId: string, workDate: string): Promise<LinkedProjectLoad[]>;
  listLinkedQuarryLoads(projectId:string,workDate:string):Promise<LinkedQuarryLoad[]>;
  listLinkedFuelFills(projectId:string,workDate:string):Promise<LinkedFuelFill[]>;
  /** DEC-537. Quantity Target progress as of the work date: targets that moved that day, and the whole-project percent. */
  listLinkedContractProgress(projectId:string,workDate:string):Promise<ContractDayReport>;
  /** DEC-540. Final Quantity Target figures of a project, for the Completed Project Report. */
  listProjectContractFinal(projectId:string):Promise<ContractFinalReport>;
  /** DEC-599. A main project's targets and its locations' targets in the three D5 groups; null for a project without locations. */
  listProjectContractWhole(projectId:string):Promise<WholeReport|null>;
  listLinkedWasteDumps(projectId: string, workDate: string): Promise<LinkedWasteDump[]>;
  listLinkedWallWork(projectId: string, workDate: string): Promise<LinkedWallWork[]>;
  /** DEC-464. Foundations with activity on this work date but no wall linked to them yet. */
  listLinkedFoundationActivity(projectId: string, workDate: string): Promise<LinkedFoundationActivity[]>;
  listProjectLoads(projectId: string, scope?: 'own' | 'family'): Promise<ProjectCompletionLoad[]>;
  listProjectWasteDumps(projectId: string, scope?: 'own' | 'family'): Promise<ProjectCompletionWasteDump[]>;
  saveReport(draft: DailyProjectReportDraft): Promise<DailyProjectReport>;
}
