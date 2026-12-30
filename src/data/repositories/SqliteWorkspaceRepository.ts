import {deliveredTally} from '../../domain/deliveredWeight';
import type {SQLiteDatabase} from 'expo-sqlite';
import {isMeaningfulLoadDraft,type LoadDraft,type Project} from '../../domain/loads';
import {locationLabel,type ProjectFamily} from '../../domain/projectPlace';
import {emptyWorkspaceMetrics,hasWorkspaceRecords,sumWorkspaceMetrics,type AttentionSnapshot,type GlobalSearchResult,type ProjectWorkspaceSnapshot,type WorkspaceActivity,type WorkspaceIssue,type WorkspaceIssueDraft,type WorkspaceLocationMetrics,type WorkspaceMetrics,type WorkspacePhoto} from '../../domain/workspace';
import type {WorkspaceRepository} from './WorkspaceRepository';
import {projectFamily,projectNameSql,projectScopeSql,resolveRecordProject,type ProjectScope} from './projectPlace';
import {oldReferencesOf} from '../../domain/oldNumber';
import {NEW_RECEIPTS_FROM} from '../../domain/receiptIdentity';
import {REFERENCE,referenceOf} from '../../domain/waitingNumber';
import {loadNumberSql} from '../sharing/waitingNumbers';

/** The number a load's papers carry: titleOf in the domain. */
const LOAD_TITLE=`CASE WHEN COALESCE(loads.entered_at,loads.confirmed_at)>='${NEW_RECEIPTS_FROM}' THEN COALESCE(${loadNumberSql('loads')},transaction_number) ELSE transaction_number END`;

type CountRow={count:number;value?:number|null};
type IssueRow={id:string;project_id:string;title:string;description:string|null;priority:WorkspaceIssue['priority'];status:WorkspaceIssue['status'];due_date:string|null;resolved_at:string|null;created_at:string;updated_at:string};
type PhotoRow={id:string;project_id:string;uri:string;caption:string|null;created_at:string};
type ActivityRow={id:string;type:WorkspaceActivity['type'];occurred_at:string;title:string;detail:string|null;project_id?:string};
type GroupedCountRow={project_id:string;count:number;value?:number|null};
type SearchRow={id:string;kind:string;title:string;subtitle:string|null;date:string|null;route:GlobalSearchResult['route'];project_id:string|null};
const id=(prefix:string)=>`${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,9)}`;
const clean=(value:string)=>value.trim().replace(/\s+/g,' ')||null;
const issue=(row:IssueRow):WorkspaceIssue=>({id:row.id,projectId:row.project_id,title:row.title,description:row.description,priority:row.priority,status:row.status,dueDate:row.due_date,resolvedAt:row.resolved_at,createdAt:row.created_at,updatedAt:row.updated_at});
const photo=(row:PhotoRow):WorkspacePhoto=>({id:row.id,projectId:row.project_id,uri:row.uri,caption:row.caption,createdAt:row.created_at});
const activity=(row:ActivityRow):WorkspaceActivity=>({id:row.id,type:row.type,occurredAt:row.occurred_at,title:row.title,detail:row.detail});
const familyActivity=(row:ActivityRow,whole:ProjectFamily):WorkspaceActivity=>tagged({...activity(row),projectId:row.project_id!},row.project_id!,whole);
/**
 * Every project-linked record kind, each with its own `project_id`. `scope` is the condition on `project_id` (R1); it
 * appears once per kind, so bind `activityProjectParams` (its parameters repeated for the 10 kinds).
 */
const activityUnionSql=(scope:string)=>`
  SELECT id,'Load' type,confirmed_at occurred_at,${LOAD_TITLE} title,item_name||' · '||printf('%.3f',billed_quantity)||' '||output_unit_symbol detail,project_id FROM loads WHERE ${scope} AND is_archived=0 AND status='Active'
  UNION ALL SELECT id,'Daily Report',work_date||'T12:00:00',work_description,'Daily project report',project_id FROM daily_project_reports WHERE ${scope}
  UNION ALL SELECT id,'Waste Dump',dumped_at,COALESCE(material_type,'Waste dump'),COALESCE(driver_name,'')||CASE WHEN truck_plate IS NULL THEN '' ELSE ' · '||truck_plate END,project_id FROM waste_dumps WHERE ${scope} AND status='Active'
  UNION ALL SELECT id,'Fuel',confirmed_at,COALESCE(equipment_name,'Equipment fill'),printf('%.2f L',litres)||CASE WHEN odometer_reading IS NULL THEN '' ELSE ' · Odometer '||odometer_reading END,project_id FROM fuel_movements WHERE ${scope} AND movement_type='fill' AND status='Active'
  UNION ALL SELECT id,'Quarry',confirmed_at,purchase_number,item_name||' · '||quantity_cubic_metres||' '||COALESCE(unit_symbol,'m³'),project_id FROM quarry_purchases WHERE ${scope} AND status='Active'
  UNION ALL SELECT id,'Schedule',start_date||'T00:00:00',title,status||' · '||priority,project_id FROM schedule_tasks WHERE ${scope}
  UNION ALL SELECT id,'Pavement',updated_at,name,printf('%.0f kg/m² · %.3f t planned',spread_rate_kg_m2,planned_kg/1000.0),project_id FROM pavement_calculations WHERE ${scope}
  UNION ALL SELECT id,'Wall',updated_at,name,printf('%.2f m³ planned',planned_volume_m3),project_id FROM walls WHERE ${scope}
  UNION ALL SELECT id,'Issue',created_at,title,status||' · '||priority,project_id FROM project_issues WHERE ${scope}
  UNION ALL SELECT id,'Photo',created_at,COALESCE(caption,'Site photo'),'Project photo',project_id FROM project_media WHERE ${scope}`;
const activityProjectParams=(params:readonly string[])=>Array.from({length:10},()=>params).flat();
/** The activity source for a page: today's own records, or (whole view) the family's, each with its project id. */
function activitySource(projectId:string,whole:ProjectFamily|null){
  const scoped=projectScopeSql('project_id',projectId,whole?'family':'own');
  return{sql:activityUnionSql(scoped.sql),params:activityProjectParams(scoped.params),columns:whole?'id,type,occurred_at,title,detail,project_id':'id,type,occurred_at,title,detail'};
}
/** On the whole view each record carries its own project id and location label; on every other page nothing is added. */
const tagged=<T extends object>(value:T,projectId:string,whole:ProjectFamily|null):T=>whole?{...value,locationName:locationLabel(projectId,whole)??undefined}:value;

type LoadWeightRow={project_id:string;quantity_method:'weighbridge'|'direct'|null;net_weight_kg:number|null;direct_quantity:number|null;direct_unit_symbol:string|null;billed_quantity:number|null;output_unit_symbol:string|null};
/** DEC-592. Load count, delivered tonnes and the units that are not a weight. */
const loadMetrics=(rows:readonly LoadWeightRow[])=>{const tally=deliveredTally(rows.map(row=>({quantityMethod:row.quantity_method??'weighbridge',netWeightKg:row.net_weight_kg,directQuantity:row.direct_quantity,directUnitSymbol:row.direct_unit_symbol,billedQuantity:row.billed_quantity,outputUnitSymbol:row.output_unit_symbol})));return{loads:rows.length,netTonnes:tally.kg/1000,otherDelivered:tally.other};};

export class SqliteWorkspaceRepository implements WorkspaceRepository{
  constructor(private readonly db:SQLiteDatabase){}

  async getProjectWorkspace(projectId:string,scope:ProjectScope='own'):Promise<ProjectWorkspaceSnapshot>{
    const project=await this.loadProject(projectId);
    if(scope==='family'){const family=await projectFamily(this.db,projectId);if(family.isWhole)return this.getWholeWorkspace(project,family);}
    const[loads,reports,waste,fuel,quarry,scheduled,pavement,walls,openIssues,issues,photos,activities]=await Promise.all([
      this.db.getAllAsync<LoadWeightRow>(`SELECT project_id,quantity_method,net_weight_kg,direct_quantity,direct_unit_symbol,billed_quantity,output_unit_symbol FROM loads WHERE project_id=? AND is_archived=0 AND status='Active'`,projectId),
      this.db.getFirstAsync<CountRow>('SELECT COUNT(*) count FROM daily_project_reports WHERE project_id=?',projectId),
      this.db.getFirstAsync<CountRow>(`SELECT COUNT(*) count FROM waste_dumps WHERE project_id=? AND status='Active'`,projectId),
      this.db.getFirstAsync<CountRow>(`SELECT COUNT(*) count,COALESCE(SUM(litres),0) value FROM fuel_movements WHERE project_id=? AND movement_type='fill' AND status='Active'`,projectId),
      this.db.getFirstAsync<CountRow>(`SELECT COUNT(*) count FROM quarry_purchases WHERE project_id=? AND status='Active'`,projectId),
      this.db.getFirstAsync<CountRow>(`SELECT COUNT(*) count FROM schedule_tasks WHERE project_id=? AND status<>'Completed'`,projectId),
      this.db.getFirstAsync<CountRow>(`SELECT COUNT(*) count FROM pavement_calculations WHERE project_id=?`,projectId),
      this.db.getFirstAsync<CountRow>(`SELECT COUNT(*) count FROM walls WHERE project_id=?`,projectId),
      this.db.getFirstAsync<CountRow>(`SELECT COUNT(*) count FROM project_issues WHERE project_id=? AND status='Open'`,projectId),
      this.db.getAllAsync<IssueRow>(`SELECT * FROM project_issues WHERE project_id=? ORDER BY CASE status WHEN 'Open' THEN 0 ELSE 1 END,CASE priority WHEN 'Urgent' THEN 0 WHEN 'High' THEN 1 WHEN 'Normal' THEN 2 ELSE 3 END,created_at DESC`,projectId),
      this.db.getAllAsync<PhotoRow>('SELECT * FROM project_media WHERE project_id=? ORDER BY created_at DESC',projectId),
      this.recentActivities(projectId,null),
    ]);
    return{project,metrics:{...loadMetrics(loads),dailyReports:reports?.count??0,wasteDumps:waste?.count??0,fuelLitres:Number(fuel?.value??0),quarryPurchases:quarry?.count??0,scheduled:scheduled?.count??0,pavementCalculations:pavement?.count??0,walls:walls?.count??0,openIssues:openIssues?.count??0},activities,issues:issues.map(issue),photos:photos.map(photo)};
  }

  private async loadProject(projectId:string):Promise<Project>{
    const row=await this.db.getFirstAsync<{id:string;customer_id:string;customer_name:string;name:string;location:string;status:Project['status'];notes:string|null;start_date:string|null;end_date:string|null;created_at:string;updated_at:string;parent_project_id:string|null}>(`SELECT p.parent_project_id,p.id,p.customer_id,c.name customer_name,p.name,p.location,p.status,p.notes,p.start_date,p.end_date,p.created_at,p.updated_at FROM projects p JOIN customers c ON c.id=p.customer_id WHERE p.id=? AND p.is_archived=0`,projectId);
    if(!row)throw new Error('Project was not found.');
    return{id:row.id,customerId:row.customer_id,customerName:row.customer_name,name:row.name,location:row.location,status:row.status,notes:row.notes,startDate:row.start_date??row.created_at.slice(0,10),endDate:row.end_date??(row.status==='completed'?row.updated_at.slice(0,10):null),parentProjectId:row.parent_project_id};
  }

  /** The latest 50 records of each kind, newest first. */
  private async recentActivities(projectId:string,whole:ProjectFamily|null):Promise<WorkspaceActivity[]>{
    const source=activitySource(projectId,whole);
    const rows=await this.db.getAllAsync<ActivityRow>(`SELECT ${source.columns} FROM (SELECT activity.*,ROW_NUMBER() OVER (PARTITION BY type ORDER BY occurred_at DESC) activity_rank FROM (${source.sql}) activity) WHERE activity_rank<=50 ORDER BY occurred_at DESC`,...source.params);
    return rows.map(row=>whole?familyActivity(row,whole):activity(row));
  }

  /**
   * Step D (D2), R1-R3. The whole view of a main project: every metric is counted per record's own project over the family
   * (main + non-archived sub-projects), one entry per location in project order, then the main project's own records LAST
   * (left out when it has none); the whole-project metrics are the sum of the entries, so each record is counted once.
   */
  private async getWholeWorkspace(project:Project,whole:ProjectFamily):Promise<ProjectWorkspaceSnapshot>{
    const projectId=project.id;
    const scoped=projectScopeSql('project_id',projectId,'family');
    const grouped=(sql:string)=>this.db.getAllAsync<GroupedCountRow>(`${sql.replace('{scope}',scoped.sql)} GROUP BY project_id`,...scoped.params);
    const[loads,reports,waste,fuel,quarry,scheduled,pavement,walls,openIssues,issues,photos,activities]=await Promise.all([
      this.db.getAllAsync<LoadWeightRow>(`SELECT project_id,quantity_method,net_weight_kg,direct_quantity,direct_unit_symbol,billed_quantity,output_unit_symbol FROM loads WHERE ${scoped.sql} AND is_archived=0 AND status='Active'`,...scoped.params),
      grouped('SELECT project_id,COUNT(*) count FROM daily_project_reports WHERE {scope}'),
      grouped(`SELECT project_id,COUNT(*) count FROM waste_dumps WHERE {scope} AND status='Active'`),
      grouped(`SELECT project_id,COUNT(*) count,COALESCE(SUM(litres),0) value FROM fuel_movements WHERE {scope} AND movement_type='fill' AND status='Active'`),
      grouped(`SELECT project_id,COUNT(*) count FROM quarry_purchases WHERE {scope} AND status='Active'`),
      grouped(`SELECT project_id,COUNT(*) count FROM schedule_tasks WHERE {scope} AND status<>'Completed'`),
      grouped('SELECT project_id,COUNT(*) count FROM pavement_calculations WHERE {scope}'),
      grouped('SELECT project_id,COUNT(*) count FROM walls WHERE {scope}'),
      grouped(`SELECT project_id,COUNT(*) count FROM project_issues WHERE {scope} AND status='Open'`),
      this.db.getAllAsync<IssueRow>(`SELECT * FROM project_issues WHERE ${scoped.sql} ORDER BY CASE status WHEN 'Open' THEN 0 ELSE 1 END,CASE priority WHEN 'Urgent' THEN 0 WHEN 'High' THEN 1 WHEN 'Normal' THEN 2 ELSE 3 END,created_at DESC`,...scoped.params),
      this.db.getAllAsync<PhotoRow>(`SELECT * FROM project_media WHERE ${scoped.sql} ORDER BY created_at DESC`,...scoped.params),
      this.recentActivities(projectId,whole),
    ]);
    const of=(rows:GroupedCountRow[],id:string)=>rows.find(row=>row.project_id===id);
    const metricsOf=(id:string):WorkspaceMetrics=>({...emptyWorkspaceMetrics,
      ...loadMetrics(loads.filter(row=>row.project_id===id)),dailyReports:of(reports,id)?.count??0,wasteDumps:of(waste,id)?.count??0,
      fuelLitres:Number(of(fuel,id)?.value??0),quarryPurchases:of(quarry,id)?.count??0,scheduled:of(scheduled,id)?.count??0,
      pavementCalculations:of(pavement,id)?.count??0,walls:of(walls,id)?.count??0,openIssues:of(openIssues,id)?.count??0});
    const metricsByLocation:WorkspaceLocationMetrics[]=whole.locations.map(location=>({projectId:location.id,label:locationLabel(location.id,whole)!,isMainOwn:false,metrics:metricsOf(location.id)}));
    const mainOwn=metricsOf(whole.main.id);
    // R2. The own-records section is listed whenever the main project has a record of its own, even one no metric counts
    // (a photo, a resolved issue, a completed task): the same record kinds as the timeline.
    const ownRecord=hasWorkspaceRecords(mainOwn)||Boolean((await this.db.getFirstAsync<{found:number}>(`SELECT EXISTS(SELECT 1 FROM (${activityUnionSql('project_id=?')})) found`,...activityProjectParams([whole.main.id])))?.found);
    if(ownRecord)metricsByLocation.push({projectId:whole.main.id,label:locationLabel(whole.main.id,whole)!,isMainOwn:true,metrics:mainOwn});
    return{project,metrics:sumWorkspaceMetrics(metricsByLocation.map(entry=>entry.metrics)),metricsByLocation,activities,
      issues:issues.map(row=>tagged(issue(row),row.project_id,whole)),photos:photos.map(row=>tagged(photo(row),row.project_id,whole))};
  }

  async getLastRecordedActivityDates():Promise<Record<string,string>>{
    // Effective dates, as the rest of the app records them: a report's and a waste dump's work date,
    // every other record's confirmation or creation instant in local time.
    const rows=await this.db.getAllAsync<{project_id:string;day:string|null}>(`SELECT project_id,MAX(day) day FROM (
        SELECT project_id,date(confirmed_at,'localtime') day FROM loads WHERE is_archived=0 AND status='Active'
        UNION ALL SELECT project_id,date(confirmed_at,'localtime') FROM quarry_purchases WHERE status='Active'
        UNION ALL SELECT project_id,work_date FROM daily_project_reports
        UNION ALL SELECT project_id,date(confirmed_at,'localtime') FROM fuel_movements WHERE movement_type='fill' AND status='Active'
        UNION ALL SELECT project_id,work_date FROM waste_dumps WHERE status='Active'
        UNION ALL SELECT project_id,date(created_at,'localtime') FROM project_issues
        UNION ALL SELECT project_id,date(created_at,'localtime') FROM project_media
      ) WHERE project_id IS NOT NULL AND day IS NOT NULL GROUP BY project_id`);
    return Object.fromEntries(rows.filter(row=>row.day).map(row=>[row.project_id,row.day as string]));
  }

  async listProjectActivities(projectId:string,fromDate='',toDate='',scope:ProjectScope='own'):Promise<WorkspaceActivity[]>{
    if(fromDate&&toDate&&fromDate>toDate)throw new Error('From date cannot be after To date.');
    const project=await this.db.getFirstAsync<{start_date:string|null;end_date:string|null;created_at:string;updated_at:string;status:Project['status']}>(`SELECT start_date,end_date,created_at,updated_at,status FROM projects WHERE id=? AND is_archived=0`,projectId);if(!project)throw new Error('Project was not found.');const projectStart=project.start_date??project.created_at.slice(0,10),projectEnd=project.status==='completed'?(project.end_date??project.updated_at.slice(0,10)):this.today();if(fromDate&&fromDate<projectStart)throw new Error(`From date cannot be before the project start date (${projectStart}).`);if(toDate&&toDate<projectStart)throw new Error(`To date cannot be before the project start date (${projectStart}).`);if(fromDate&&fromDate>projectEnd)throw new Error(`From date cannot be after the project ${project.status==='completed'?'finish date':'current date'} (${projectEnd}).`);if(toDate&&toDate>projectEnd)throw new Error(`To date cannot be after the project ${project.status==='completed'?'finish date':'current date'} (${projectEnd}).`);
    // Step D (D2). The whole view filters the family's records by the same dates (the main project's period bounds them).
    const family=scope==='family'?await projectFamily(this.db,projectId):null,whole=family?.isWhole?family:null,source=activitySource(projectId,whole);
    const conditions:string[]=[];const params:string[]=[...source.params];if(fromDate){conditions.push('substr(occurred_at,1,10)>=?');params.push(fromDate);}if(toDate){conditions.push('substr(occurred_at,1,10)<=?');params.push(toDate);}const where=conditions.length?`WHERE ${conditions.join(' AND ')}`:'';
    const rows=await this.db.getAllAsync<ActivityRow>(`SELECT ${source.columns} FROM (${source.sql}) ${where} ORDER BY occurred_at DESC LIMIT 500`,...params);
    return rows.map(row=>whole?familyActivity(row,whole):activity(row));
  }

  async createIssue(projectId:string,draft:WorkspaceIssueDraft):Promise<WorkspaceIssue>{
    const title=draft.title.trim();if(!title)throw new Error('Issue title is required.');if(!(['Low','Normal','High','Urgent'] as const).includes(draft.priority))throw new Error('Choose a valid priority.');
    const project=await this.db.getFirstAsync<{id:string}>(`SELECT id FROM projects WHERE id=? AND status='active' AND is_archived=0`,projectId);if(!project)throw new Error('Reactivate the project before adding an issue.');
    await resolveRecordProject(this.db,projectId);
    const issueId=id('project_issue'),now=new Date().toISOString();await this.db.withTransactionAsync(async()=>{await this.db.runAsync('INSERT INTO project_issues (id,project_id,title,description,priority,due_date,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',issueId,projectId,title,clean(draft.description),draft.priority,draft.dueDate||null,now,now);await this.enqueue('projectIssue',issueId,{id:issueId,projectId,...draft,status:'Open',createdAt:now,updatedAt:now});});return this.getIssue(issueId);
  }

  async setIssueResolved(issueId:string,resolved:boolean):Promise<void>{const now=new Date().toISOString();const result=await this.db.runAsync(`UPDATE project_issues SET status=?,resolved_at=?,updated_at=? WHERE id=?`,resolved?'Resolved':'Open',resolved?now:null,now,issueId);if(!result.changes)throw new Error('Project issue was not found.');await this.enqueue('projectIssue',issueId,{id:issueId,status:resolved?'Resolved':'Open',resolvedAt:resolved?now:null,updatedAt:now});}

  async addProjectPhoto(projectId:string,uri:string,caption:string):Promise<WorkspacePhoto>{if(!uri)throw new Error('Choose or capture a photo.');const project=await this.db.getFirstAsync<{id:string}>(`SELECT id FROM projects WHERE id=? AND status='active' AND is_archived=0`,projectId);if(!project)throw new Error('Reactivate the project before adding a photo.');await resolveRecordProject(this.db,projectId);const photoId=id('project_photo'),now=new Date().toISOString();await this.db.withTransactionAsync(async()=>{await this.db.runAsync('INSERT INTO project_media (id,project_id,uri,caption,created_at) VALUES (?,?,?,?,?)',photoId,projectId,uri,clean(caption),now);await this.enqueue('projectPhoto',photoId,{id:photoId,projectId,uri,caption:clean(caption),createdAt:now});});const row=await this.db.getFirstAsync<PhotoRow>('SELECT * FROM project_media WHERE id=?',photoId);if(!row)throw new Error('Project photo was not found after saving.');return photo(row);}

  /** DEC-715, OQ-216. Which loads a paper is about: one from before their number, or one with the number they had before. */
  private async loadsOfPaper(typed:string):Promise<string[]>{
    const reference=typed.toUpperCase(),old=await this.db.getAllAsync<{id:string;history:string}>(`SELECT id,correction_history_json AS history FROM loads WHERE correction_history_json LIKE '%already had this number.%'
      UNION ALL SELECT id,correction_history_json FROM quarry_purchases WHERE correction_history_json LIKE '%already had this number.%'`);
    const found=old.filter(row=>oldReferencesOf(JSON.parse(row.history) as Parameters<typeof oldReferencesOf>[0]).some(number=>number.toUpperCase().includes(reference))).map(row=>row.id);
    if(!REFERENCE.test(reference))return found;
    return found.concat((await this.db.getAllAsync<{id:string}>('SELECT id FROM loads WHERE COALESCE(entered_at,confirmed_at)>=?',NEW_RECEIPTS_FROM)).map(row=>row.id).filter(id=>referenceOf(id)===reference));
  }

  async search(query:string):Promise<GlobalSearchResult[]>{const value=query.trim();if(value.length<2)return[];const like=`%${value.replace(/[\\%_]/g,character=>`\\${character}`)}%`;const rows=await this.db.getAllAsync<SearchRow>(`SELECT * FROM (
      SELECT id,'Load' kind,${LOAD_TITLE} title,(CASE WHEN status='Cancelled' THEN 'CANCELLED · ' ELSE '' END)||customer_name||' · '||COALESCE(project_name,'No project')||' · '||item_name||' · '||driver_name||' · '||truck_plate subtitle,confirmed_at date,'loads' route,project_id FROM loads WHERE is_archived=0 AND (id IN (SELECT value FROM json_each(?)) OR COALESCE(load_number,'') LIKE ? ESCAPE '\\' OR transaction_number LIKE ? ESCAPE '\\' OR customer_name LIKE ? ESCAPE '\\' OR COALESCE(project_name,'') LIKE ? ESCAPE '\\' OR item_name LIKE ? ESCAPE '\\' OR driver_name LIKE ? ESCAPE '\\' OR truck_plate LIKE ? ESCAPE '\\')
      UNION ALL SELECT id,'Customer',name,COALESCE(phone,'')||CASE WHEN email IS NULL THEN '' ELSE ' · '||email END,created_at,'customers',NULL FROM customers WHERE name LIKE ? ESCAPE '\\' OR COALESCE(phone,'') LIKE ? ESCAPE '\\' OR COALESCE(email,'') LIKE ? ESCAPE '\\'
      UNION ALL SELECT id,'Project',${projectNameSql('projects')},location||' · '||status,updated_at,'projects',id FROM projects WHERE is_archived=0 AND (${projectNameSql('projects')} LIKE ? ESCAPE '\\' OR location LIKE ? ESCAPE '\\')
      UNION ALL SELECT id,CASE person_role WHEN 'worker' THEN 'Worker' WHEN 'operator' THEN 'Operator' ELSE 'Driver' END,name,COALESCE(job_title||' · ','')||COALESCE(phone,''),created_at,'directory',NULL FROM driver_profiles WHERE substr(id,1,7) <> 'system_' AND (name LIKE ? ESCAPE '\\' OR COALESCE(phone,'') LIKE ? ESCAPE '\\')
      UNION ALL SELECT id,'Truck',plate,COALESCE(make_model,''),created_at,'directory',NULL FROM truck_profiles WHERE plate LIKE ? ESCAPE '\\' OR COALESCE(make_model,'') LIKE ? ESCAPE '\\'
      UNION ALL SELECT i.id,'Item',i.name,COALESCE(i.internal_code,'')||' · '||c.name,i.created_at,'catalog',NULL FROM catalog_items i JOIN categories c ON c.id=i.category_id WHERE i.name LIKE ? ESCAPE '\\' OR COALESCE(i.internal_code,'') LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\'
      UNION ALL SELECT id,'Supplier',name,COALESCE(phone,''),created_at,'quarry',NULL FROM suppliers WHERE name LIKE ? ESCAPE '\\' OR COALESCE(phone,'') LIKE ? ESCAPE '\\'
      UNION ALL SELECT id,'Supplier Load',purchase_number,supplier_name||' · '||COALESCE(project_name,(SELECT name FROM company_sites cs WHERE cs.id=quarry_purchases.company_site_id),'No project')||' · '||item_name||' · '||driver_name||' · '||truck_plate,confirmed_at,'quarry',project_id FROM quarry_purchases WHERE id IN (SELECT value FROM json_each(?1)) OR purchase_number LIKE ? ESCAPE '\\' OR supplier_name LIKE ? ESCAPE '\\' OR COALESCE(project_name,(SELECT name FROM company_sites cs WHERE cs.id=quarry_purchases.company_site_id),'') LIKE ? ESCAPE '\\' OR item_name LIKE ? ESCAPE '\\' OR driver_name LIKE ? ESCAPE '\\' OR truck_plate LIKE ? ESCAPE '\\'
      UNION ALL SELECT r.id,'Daily Report',r.work_description,${projectNameSql('p')}||' · '||r.work_date,r.work_date,'reports',r.project_id FROM daily_project_reports r JOIN projects p ON p.id=r.project_id WHERE r.work_description LIKE ? ESCAPE '\\' OR ${projectNameSql('p')} LIKE ? ESCAPE '\\'
      UNION ALL SELECT id,'Quick Text',document_number||' · '||title,COALESCE(project_name,customer_name,'')||' · '||substr(message,1,100),created_at,'quickText',project_id FROM quick_text_documents WHERE document_number LIKE ? ESCAPE '\\' OR title LIKE ? ESCAPE '\\' OR message LIKE ? ESCAPE '\\' OR COALESCE(reference,'') LIKE ? ESCAPE '\\'
      UNION ALL SELECT w.id,'Waste Dump',COALESCE(w.material_type,'Waste dump'),${projectNameSql('p')}||' · '||COALESCE(w.driver_name,'')||' · '||COALESCE(w.truck_plate,''),w.dumped_at,'waste',w.project_id FROM waste_dumps w JOIN projects p ON p.id=w.project_id WHERE COALESCE(w.material_type,'') LIKE ? ESCAPE '\\' OR ${projectNameSql('p')} LIKE ? ESCAPE '\\' OR COALESCE(w.driver_name,'') LIKE ? ESCAPE '\\' OR COALESCE(w.truck_plate,'') LIKE ? ESCAPE '\\'
      UNION ALL SELECT schedule_tasks.id,'Schedule',schedule_tasks.title,${projectNameSql('projects')}||' · '||schedule_tasks.status||' · '||schedule_tasks.priority,schedule_tasks.start_date,'schedule',schedule_tasks.project_id FROM schedule_tasks JOIN projects ON projects.id=schedule_tasks.project_id WHERE schedule_tasks.title LIKE ? ESCAPE '\\' OR ${projectNameSql('projects')} LIKE ? ESCAPE '\\'
      UNION ALL SELECT x.id,'Pavement Calculation',x.name,${projectNameSql('p')}||' · '||printf('%.0f kg/m² · %.3f t',x.spread_rate_kg_m2,x.planned_kg/1000.0),x.updated_at,'pavement',x.project_id FROM pavement_calculations x JOIN projects p ON p.id=x.project_id WHERE x.name LIKE ? ESCAPE '\\' OR COALESCE(x.notes,'') LIKE ? ESCAPE '\\' OR ${projectNameSql('p')} LIKE ? ESCAPE '\\'
      UNION ALL SELECT w.id,'Wall',w.name,${projectNameSql('p')}||' · '||printf('%.2f m³ planned',w.planned_volume_m3),w.updated_at,'walls',w.project_id FROM walls w JOIN projects p ON p.id=w.project_id WHERE w.name LIKE ? ESCAPE '\\' OR COALESCE(w.notes,'') LIKE ? ESCAPE '\\' OR ${projectNameSql('p')} LIKE ? ESCAPE '\\'
      UNION ALL SELECT id,'Payment','Payment · $'||printf('%.2f',amount_usd_cents/100.0),target_type||' · '||payment_date,payment_date,'financials',NULL FROM payment_entries WHERE payment_date LIKE ? ESCAPE '\\' OR target_type LIKE ? ESCAPE '\\'
      UNION ALL SELECT i.id,'Project Issue',i.title,${projectNameSql('p')}||' · '||i.status||' · '||i.priority,i.created_at,'projects',i.project_id FROM project_issues i JOIN projects p ON p.id=i.project_id WHERE i.title LIKE ? ESCAPE '\\' OR COALESCE(i.description,'') LIKE ? ESCAPE '\\' OR ${projectNameSql('p')} LIKE ? ESCAPE '\\'
    ) ORDER BY date DESC,title COLLATE NOCASE LIMIT 80`,JSON.stringify(await this.loadsOfPaper(value)),...Array(50).fill(like));
    return rows.map(row=>({id:row.id,kind:row.kind,title:row.title,subtitle:row.subtitle??'',date:row.date,route:row.route,projectId:row.project_id}));
  }

  async getAttentionSnapshot():Promise<AttentionSnapshot>{const today=this.today();const[pending,unpriced,outstanding,missing,incomplete,blocked,issues,drafts]=await Promise.all([
    // DEC-734. On a device that shares, what waits for the server; the earlier list is never sent and only grows.
    this.db.getFirstAsync<CountRow>(`SELECT CASE WHEN EXISTS(SELECT 1 FROM sharing_state) THEN (SELECT COUNT(*) FROM sharing_packets WHERE state<>'saved') ELSE (SELECT COUNT(*) FROM sync_outbox) END count`),
    this.db.getFirstAsync<CountRow>(`SELECT COUNT(*) count FROM loads WHERE is_archived=0 AND status='Active' AND payment_status='Unpriced'`),
    this.db.getFirstAsync<CountRow>(`SELECT (SELECT COUNT(*) FROM loads WHERE is_archived=0 AND status='Active' AND payment_status IN ('Unpaid','Partially Paid'))+(SELECT COUNT(*) FROM quarry_purchases WHERE status='Active' AND payment_status IN ('Unpaid','Partially Paid'))+(SELECT COUNT(*) FROM fuel_movements WHERE status='Active' AND movement_type='delivery' AND payment_status IN ('Unpaid','Partially Paid'))+(SELECT COUNT(*) FROM opening_balances WHERE status='Active' AND payment_status IN ('Unpaid','Partially Paid')) count`),
    this.db.getFirstAsync<CountRow>(`SELECT COUNT(*) count FROM projects p WHERE p.status='active' AND p.is_archived=0 AND EXISTS(SELECT 1 FROM loads l WHERE l.project_id=p.id AND l.is_archived=0 AND l.status='Active' AND substr(l.confirmed_at,1,10)=?) AND NOT EXISTS(SELECT 1 FROM daily_project_reports r WHERE r.project_id=p.id AND r.work_date=?)`,today,today),
    this.db.getFirstAsync<CountRow>(`SELECT COUNT(*) count FROM waste_dumps WHERE status='Active' AND (material_type IS NULL OR dump_location IS NULL OR driver_profile_id IS NULL OR truck_profile_id IS NULL)`),
    this.db.getFirstAsync<CountRow>(`SELECT COUNT(*) count FROM schedule_tasks WHERE status='Blocked'`),
    this.db.getFirstAsync<CountRow>(`SELECT COUNT(*) count FROM project_issues WHERE status='Open'`),
    this.db.getFirstAsync<{payload_json:string}>('SELECT payload_json FROM load_drafts WHERE id=?','current'),
  ]);let loadDrafts=0;if(drafts?.payload_json){try{loadDrafts=isMeaningfulLoadDraft(JSON.parse(drafts.payload_json) as LoadDraft)?1:0;}catch{loadDrafts=0;}}return{syncPending:pending?.count??0,unpricedLoads:unpriced?.count??0,outstandingRecords:outstanding?.count??0,missingReportsToday:missing?.count??0,incompleteWaste:incomplete?.count??0,blockedSchedule:blocked?.count??0,openIssues:issues?.count??0,loadDrafts};}

  private async getIssue(issueId:string){const row=await this.db.getFirstAsync<IssueRow>('SELECT * FROM project_issues WHERE id=?',issueId);if(!row)throw new Error('Project issue was not found.');return issue(row);}
  private async enqueue(type:string,entityId:string,payload:unknown){await this.db.runAsync(`INSERT INTO sync_outbox (entity_type,entity_id,operation,payload_json,created_at) VALUES (?,?,?,?,?)`,type,entityId,'upsert',JSON.stringify(payload),new Date().toISOString());}
  private today(){const value=new Date();return`${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}`;}
}
