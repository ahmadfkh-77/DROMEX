import type {AttentionSnapshot,GlobalSearchResult,ProjectWorkspaceSnapshot,WorkspaceActivity,WorkspaceIssue,WorkspaceIssueDraft,WorkspacePhoto} from '../../domain/workspace';
import type {ProjectScope} from './projectPlace';

export interface WorkspaceRepository{
  /**
   * Step D (D2). `scope` 'own' (default) is today's page. 'family' on a main project with sub-projects gives the whole
   * view: family metrics plus `metricsByLocation`, and activities, issues and photos labelled with their location. On a
   * sub-project or a project without sub-projects 'family' is the same as 'own'.
   */
  getProjectWorkspace(projectId:string,scope?:ProjectScope):Promise<ProjectWorkspaceSnapshot>;
  /** The date filter is bounded by `projectId`'s own period; 'family' lists the whole family's records (see above). */
  listProjectActivities(projectId:string,fromDate?:string,toDate?:string,scope?:ProjectScope):Promise<WorkspaceActivity[]>;
  /**
   * Latest effective date (YYYY-MM-DD) of recorded work, by project id. Only Active operational
   * records count -- loads, supplier loads, daily reports, fuel fills, waste dumps, issues, photos --
   * never schedule plans or wall/pavement edits. A project with no such record is absent.
   */
  getLastRecordedActivityDates():Promise<Record<string,string>>;
  createIssue(projectId:string,draft:WorkspaceIssueDraft):Promise<WorkspaceIssue>;
  setIssueResolved(id:string,resolved:boolean):Promise<void>;
  addProjectPhoto(projectId:string,uri:string,caption:string):Promise<WorkspacePhoto>;
  search(query:string):Promise<GlobalSearchResult[]>;
  getAttentionSnapshot():Promise<AttentionSnapshot>;
}
