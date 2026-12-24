import {addUnitQuantities,type UnitQuantity} from './deliveredWeight';
import type {Project} from './loads';

export type WorkspaceIssuePriority='Low'|'Normal'|'High'|'Urgent';
export type WorkspaceIssueStatus='Open'|'Resolved';
/**
 * Step D (D2). `locationName` is set only on the whole view of a main project with sub-projects: the record's location
 * ("Location A") or MAIN_OWN_RECORDS_LABEL. Absent on every other page, which stays exactly as before.
 */
export type WorkspaceLocationTag={locationName?:string};
export type WorkspaceIssue={id:string;projectId:string;title:string;description:string|null;priority:WorkspaceIssuePriority;status:WorkspaceIssueStatus;dueDate:string|null;resolvedAt:string|null;createdAt:string;updatedAt:string}&WorkspaceLocationTag;
export type WorkspaceIssueDraft={title:string;description:string;priority:WorkspaceIssuePriority;dueDate:string};
export type WorkspacePhoto={id:string;projectId:string;uri:string;caption:string|null;createdAt:string}&WorkspaceLocationTag;
/** `projectId` (the record's own project) is set together with `locationName`, on the whole view only. */
export type WorkspaceActivity={id:string;type:'Load'|'Daily Report'|'Waste Dump'|'Fuel'|'Quarry'|'Schedule'|'Pavement'|'Wall'|'Issue'|'Photo';occurredAt:string;title:string;detail:string|null;projectId?:string}&WorkspaceLocationTag;
export type WorkspaceActivityGroup={type:WorkspaceActivity['type'];label:string;activities:WorkspaceActivity[]};
export type WorkspaceMetrics={loads:number;netTonnes:number;/** DEC-592. Delivered in units that are not a weight. */otherDelivered:UnitQuantity[];dailyReports:number;wasteDumps:number;fuelLitres:number;quarryPurchases:number;scheduled:number;pavementCalculations:number;walls:number;openIssues:number};
/** Step D (D2). One location's share of the whole-project metrics; the main project's own records are the last entry. */
export type WorkspaceLocationMetrics={projectId:string;label:string;isMainOwn:boolean;metrics:WorkspaceMetrics};
export type ProjectWorkspaceSnapshot={
  project:Project;
  metrics:WorkspaceMetrics;
  /**
   * Step D (D2), R2-R3. Set only on the whole view of a main project with sub-projects: each location in project order,
   * then the main project's own records LAST. `metrics` is then the sum of these entries, each record counted once.
   */
  metricsByLocation?:WorkspaceLocationMetrics[];
  activities:WorkspaceActivity[];
  issues:WorkspaceIssue[];
  photos:WorkspacePhoto[];
};

export const emptyWorkspaceMetrics:WorkspaceMetrics={loads:0,netTonnes:0,otherDelivered:[],dailyReports:0,wasteDumps:0,fuelLitres:0,quarryPurchases:0,scheduled:0,pavementCalculations:0,walls:0,openIssues:0};

/** R3. The whole-project metrics: the sum of the location entries, metric by metric. */
export function sumWorkspaceMetrics(entries:readonly WorkspaceMetrics[]):WorkspaceMetrics{
  const total={...emptyWorkspaceMetrics};
  for(const entry of entries)for(const key of Object.keys(total) as (keyof WorkspaceMetrics)[])if(key!=='otherDelivered')total[key]+=entry[key];
  total.otherDelivered=addUnitQuantities(entries.map(entry=>entry.otherDelivered));
  return total;
}

export function hasWorkspaceRecords(metrics:WorkspaceMetrics):boolean{
  return Object.values(metrics).some(value=>Array.isArray(value)?value.length>0:value!==0);
}

export type GlobalSearchRoute='loads'|'customers'|'projects'|'directory'|'catalog'|'reports'|'quarry'|'quickText'|'financials'|'waste'|'schedule'|'pavement'|'walls';
export type GlobalSearchResult={id:string;kind:string;title:string;subtitle:string;date:string|null;route:GlobalSearchRoute;projectId:string|null};
export type AttentionSnapshot={syncPending:number;unpricedLoads:number;outstandingRecords:number;missingReportsToday:number;incompleteWaste:number;blockedSchedule:number;openIssues:number;loadDrafts:number};

export const emptyWorkspaceIssue:WorkspaceIssueDraft={title:'',description:'',priority:'Normal',dueDate:''};

const activityOrder:ReadonlyArray<{type:WorkspaceActivity['type'];label:string}>=[
  {type:'Load',label:'Loads'},
  {type:'Daily Report',label:'Daily Reports'},
  {type:'Quarry',label:'Supplier Loads'},
  {type:'Waste Dump',label:'Waste Dumps'},
  {type:'Fuel',label:'Fuel Activity'},
  {type:'Schedule',label:'Scheduled Work'},
  {type:'Pavement',label:'Pavement Calculations'},
  {type:'Wall',label:'Walls'},
  {type:'Issue',label:'Project Issues'},
  {type:'Photo',label:'Site Photos'},
];

export function groupWorkspaceActivities(activities:WorkspaceActivity[]):WorkspaceActivityGroup[]{
  return activityOrder.map(group=>({type:group.type,label:group.label,activities:activities.filter(activity=>activity.type===group.type).sort((a,b)=>b.occurredAt.localeCompare(a.occurredAt))})).filter(group=>group.activities.length>0);
}
