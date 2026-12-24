import type {SQLiteDatabase} from 'expo-sqlite';
import type {DriverProfile,Project,TruckProfile} from '../../domain/loads';
import {asWasteLocation,normalizeWasteLabel,type WasteCounterDraft,type WasteCounterPreset,type WasteDump,type WasteDumpDraft,type WasteLocation,type WasteProjectSummary,type WasteSetup,type WasteSiteSummary} from '../../domain/waste';
import type {WasteHistoryRow} from '../../domain/wasteHistory';
import type {WasteRepository} from './WasteRepository';
import {projectNameSql,resolveRecordProject} from './projectPlace';
type Row={id:string;project_id:string|null;project_name:string|null;company_site_id:string|null;company_site_name:string|null;site_current_name:string|null;work_date:string;dumped_at:string;material_type:string|null;dump_location:string|null;truck_profile_id:string|null;truck_plate:string|null;driver_profile_id:string|null;driver_name:string|null;notes:string|null;status:'Active'|'Cancelled';cancellation_reason:string|null;cancelled_at:string|null;created_at:string;updated_at:string};
type CounterRow={id:string;project_id:string|null;company_site_id:string|null;driver_profile_id:string;driver_name:string;truck_profile_id:string;truck_plate:string;material_type:string|null;dump_location:string|null;notes:string|null;created_at:string;updated_at:string};
const makeId=()=>`waste_dump_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,9)}`;const clean=(v:string)=>v.trim().replace(/\s+/g,' ')||null;const date=(d=new Date())=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
function recordTime(workDate:string){if(!/^\d{4}-\d{2}-\d{2}$/.test(workDate)||workDate>date())throw new Error('Record date must be today or a valid past date.');const now=new Date(),[year=0,month=0,day=0]=workDate.split('-').map(Number),value=new Date(year,month-1,day,now.getHours(),now.getMinutes(),now.getSeconds(),now.getMilliseconds());if(date(value)!==workDate)throw new Error('Select a valid record date.');return value.toISOString();}
function fromRow(r:Row):WasteDump{return{id:r.id,projectId:r.project_id,projectName:r.project_name,companySiteId:r.company_site_id,companySiteName:r.company_site_id?(r.company_site_name??r.site_current_name):null,workDate:r.work_date,dumpedAt:r.dumped_at,materialType:r.material_type,dumpLocation:r.dump_location,truckProfileId:r.truck_profile_id,truckPlate:r.truck_plate,driverProfileId:r.driver_profile_id,driverName:r.driver_name,notes:r.notes,status:r.status,cancellationReason:r.cancellation_reason,cancelledAt:r.cancelled_at,createdAt:r.created_at,updatedAt:r.updated_at};}
const select=`SELECT w.*,${projectNameSql('p')} project_name,s.name site_current_name FROM waste_dumps w LEFT JOIN projects p ON p.id=w.project_id LEFT JOIN company_sites s ON s.id=w.company_site_id`;
const counterSelect=`SELECT x.*,d.name driver_name,t.plate truck_plate FROM waste_counter_presets x JOIN driver_profiles d ON d.id=x.driver_profile_id JOIN truck_profiles t ON t.id=x.truck_profile_id`;
const counterFromRow=(r:CounterRow):WasteCounterPreset=>({id:r.id,projectId:r.project_id,companySiteId:r.company_site_id,driverProfileId:r.driver_profile_id,driverName:r.driver_name,truckProfileId:r.truck_profile_id,truckPlate:r.truck_plate,materialType:r.material_type,dumpLocation:r.dump_location,notes:r.notes,createdAt:r.created_at,updatedAt:r.updated_at});
export class SqliteWasteRepository implements WasteRepository{constructor(private readonly db:SQLiteDatabase){}
  async getSetup():Promise<WasteSetup>{
    const [projects,drivers,trucks,sites]=await Promise.all([
      this.db.getAllAsync<{id:string;customer_id:string;customer_name:string;name:string;location:string;status:'active'|'completed';notes:string|null;start_date:string|null;end_date:string|null}>(`SELECT p.*,${projectNameSql('p')} name,c.name customer_name FROM projects p JOIN customers c ON c.id=p.customer_id WHERE p.status='active' AND p.is_archived=0 ORDER BY ${projectNameSql('p')} COLLATE NOCASE`),
      this.db.getAllAsync<{id:string;name:string;phone:string|null;license_number:string|null;notes:string|null;is_active:number}>("SELECT * FROM driver_profiles WHERE is_active=1 AND person_role='driver' ORDER BY name COLLATE NOCASE"),
      this.db.getAllAsync<{id:string;plate:string;make_model:string|null;capacity_kg:number|null;owner_name:string|null;notes:string|null;is_active:number}>('SELECT * FROM truck_profiles WHERE is_active=1 ORDER BY plate COLLATE NOCASE'),
      this.db.getAllAsync<{id:string;name:string}>('SELECT id,name FROM company_sites WHERE is_active=1 ORDER BY name COLLATE NOCASE'),
    ]);
    return{companySites:sites.map(site=>({id:site.id,name:site.name})),projects:projects.map((p):Project=>({id:p.id,customerId:p.customer_id,customerName:p.customer_name,name:p.name,location:p.location,status:p.status,notes:p.notes,startDate:p.start_date,endDate:p.end_date})),drivers:drivers.map((r):DriverProfile=>({id:r.id,name:r.name,phone:r.phone,licenseNumber:r.license_number,notes:r.notes,isActive:r.is_active===1,role:'driver'})),trucks:trucks.map((r):TruckProfile=>({id:r.id,plate:r.plate,makeModel:r.make_model,capacityKg:r.capacity_kg,ownerName:r.owner_name,notes:r.notes,isActive:r.is_active===1}))};
  }
  /** Checks a Location: an active project (and the date inside its dates) or an active company site. A bare project id means that project. */
  private async resolveLocation(input:WasteLocation|string,workDate?:string,previousProjectId?:string|null):Promise<{projectId:string|null;siteId:string|null;siteName:string|null}>{
    const location=asWasteLocation(input);
    if(location.type==='company_site'){
      const site=await this.db.getFirstAsync<{id:string;name:string}>('SELECT id,name FROM company_sites WHERE id=? AND is_active=1',location.id);
      if(!site)throw new Error('Select an active company site.');
      return{projectId:null,siteId:site.id,siteName:site.name};
    }
    const project=(await this.getSetup()).projects.find(value=>value.id===location.id&&value.status==='active');
    if(!project)throw new Error('Select an active project.');
    await resolveRecordProject(this.db,project.id,previousProjectId);
    if(workDate&&((project.startDate&&workDate<project.startDate)||(project.endDate&&workDate>project.endDate)))throw new Error('The record date must be within the selected project dates.');
    return{projectId:project.id,siteId:null,siteName:null};
  }
  async addWasteDump(locationInput:WasteLocation|string,workDate=date()):Promise<WasteDump>{
    const where=await this.resolveLocation(locationInput,workDate);
    const id=makeId(),createdAt=new Date().toISOString(),dumpedAt=recordTime(workDate);
    await this.db.withTransactionAsync(async()=>{
      await this.db.runAsync('INSERT INTO waste_dumps (id,project_id,company_site_id,company_site_name,work_date,dumped_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',id,where.projectId,where.siteId,where.siteName,workDate,dumpedAt,createdAt,createdAt);
      await this.enqueue('wasteDump',id,{id,projectId:where.projectId,companySiteId:where.siteId,workDate,dumpedAt,enteredAt:createdAt,status:'Active'});
    });
    return this.get(id);
  }
  async addWasteDumpFromCounter(counterId:string,workDate=date()):Promise<WasteDump>{
    const counter=await this.db.getFirstAsync<CounterRow>(`${counterSelect} WHERE x.id=? AND d.is_active=1 AND t.is_active=1`,counterId);
    if(!counter)throw new Error('This counter needs an active project, driver, and truck.');
    let where:{projectId:string|null;siteId:string|null;siteName:string|null};
    try{where=await this.resolveLocation(counter.project_id?{type:'project',id:counter.project_id}:{type:'company_site',id:counter.company_site_id??''},workDate);}
    catch(cause){if(cause instanceof Error&&(cause.message.startsWith('The record date')||cause.message.startsWith('Choose the sub-project')))throw cause;throw new Error(counter.project_id?'This counter needs an active project, driver, and truck.':'This counter needs an active company site, driver, and truck.');}
    const id=makeId(),createdAt=new Date().toISOString(),dumpedAt=recordTime(workDate);
    await this.db.withTransactionAsync(async()=>{
      await this.db.runAsync('INSERT INTO waste_dumps (id,project_id,company_site_id,company_site_name,work_date,dumped_at,material_type,dump_location,truck_profile_id,truck_plate,driver_profile_id,driver_name,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',id,where.projectId,where.siteId,where.siteName,workDate,dumpedAt,counter.material_type,counter.dump_location,counter.truck_profile_id,counter.truck_plate,counter.driver_profile_id,counter.driver_name,counter.notes,createdAt,createdAt);
      await this.enqueue('wasteDump',id,{id,projectId:where.projectId,companySiteId:where.siteId,workDate,dumpedAt,enteredAt:createdAt,materialType:counter.material_type,dumpLocation:counter.dump_location,truckProfileId:counter.truck_profile_id,truckPlate:counter.truck_plate,driverProfileId:counter.driver_profile_id,driverName:counter.driver_name,notes:counter.notes,status:'Active'});
    });
    return this.get(id);
  }
  async listWasteDumps(input:WasteLocation|string):Promise<WasteDump[]>{
    const location=asWasteLocation(input);
    return(await this.db.getAllAsync<Row>(`${select} WHERE ${location.type==='project'?'w.project_id':'w.company_site_id'}=? ORDER BY w.dumped_at DESC`,location.id)).map(fromRow);
  }
  async listWasteHistory(fromDate:string,toDate:string):Promise<WasteHistoryRow[]>{
    return(await this.db.getAllAsync<Row&{project_location:string|null}>(`SELECT w.*,${projectNameSql('p')} project_name,p.location project_location,s.name site_current_name FROM waste_dumps w LEFT JOIN projects p ON p.id=w.project_id LEFT JOIN company_sites s ON s.id=w.company_site_id WHERE w.work_date>=? AND w.work_date<=? ORDER BY w.work_date DESC,w.dumped_at DESC`,fromDate,toDate)).map((r):WasteHistoryRow=>({...fromRow(r),projectLocation:r.project_location}));
  }
  async getCompanyIdentity():Promise<{name:string;logoUri:string|null;contactLine:string|null}>{const row=await this.db.getFirstAsync<{company_name:string|null;logo_uri:string|null;address:string|null;phone:string|null;email:string|null}>("SELECT company_name,logo_uri,address,phone,email FROM company_settings WHERE id='company'");const contact=[row?.address,row?.phone,row?.email].map(value=>value?.trim()).filter(Boolean).join(' · ');return{name:row?.company_name?.trim()||'DROMEX',logoUri:row?.logo_uri?.trim()||null,contactLine:contact||null};}
  async listWasteCounters(input:WasteLocation|string):Promise<WasteCounterPreset[]>{
    const location=asWasteLocation(input);
    return(await this.db.getAllAsync<CounterRow>(`${counterSelect} WHERE ${location.type==='project'?'x.project_id':'x.company_site_id'}=? ORDER BY x.updated_at DESC,d.name COLLATE NOCASE`,location.id)).map(counterFromRow);
  }
  async saveWasteCounter(input:WasteLocation|string,draft:WasteCounterDraft,id?:string):Promise<WasteCounterPreset>{
    const location=asWasteLocation(input),isProject=location.type==='project';
    const stored=id?await this.db.getFirstAsync<{project_id:string|null}>('SELECT project_id FROM waste_counter_presets WHERE id=?',id):null;
    const where=await this.resolveLocation(location,undefined,stored?.project_id);
    const setup=await this.getSetup(),driver=setup.drivers.find(value=>value.id===draft.driverProfileId),truck=setup.trucks.find(value=>value.id===draft.truckProfileId);
    if(!driver)throw new Error('Select an active driver.');
    if(!truck)throw new Error('Select an active truck.');
    const now=new Date().toISOString(),counterId=id??`waste_counter_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,9)}`;
    try{
      await this.db.withTransactionAsync(async()=>{
        if(id)await this.db.runAsync(`UPDATE waste_counter_presets SET driver_profile_id=?,truck_profile_id=?,material_type=?,dump_location=?,notes=?,updated_at=? WHERE id=? AND ${isProject?'project_id':'company_site_id'}=?`,driver.id,truck.id,clean(draft.materialType),clean(draft.dumpLocation),clean(draft.notes),now,id,location.id);
        else await this.db.runAsync('INSERT INTO waste_counter_presets (id,project_id,company_site_id,driver_profile_id,truck_profile_id,material_type,dump_location,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',counterId,where.projectId,where.siteId,driver.id,truck.id,clean(draft.materialType),clean(draft.dumpLocation),clean(draft.notes),now,now);
        await this.enqueue('wasteCounter',counterId,{id:counterId,projectId:where.projectId,companySiteId:where.siteId,driverProfileId:driver.id,driverName:driver.name,truckProfileId:truck.id,truckPlate:truck.plate,materialType:clean(draft.materialType),dumpLocation:clean(draft.dumpLocation),notes:clean(draft.notes),updatedAt:now});
      });
    }catch(cause){if(cause instanceof Error&&cause.message.toLowerCase().includes('unique'))throw new Error(isProject?'This project already has a counter for that driver and truck.':'This company site already has a counter for that driver and truck.');throw cause;}
    const row=await this.db.getFirstAsync<CounterRow>(`${counterSelect} WHERE x.id=?`,counterId);
    if(!row)throw new Error('Waste counter was not found after saving.');
    return counterFromRow(row);
  }
  async removeWasteCounter(id:string):Promise<void>{const row=await this.db.getFirstAsync<CounterRow>(`${counterSelect} WHERE x.id=?`,id);if(!row)throw new Error('Waste counter was not found.');await this.db.withTransactionAsync(async()=>{await this.db.runAsync('DELETE FROM waste_counter_presets WHERE id=?',id);await this.db.runAsync('INSERT INTO sync_outbox (entity_type,entity_id,operation,payload_json,created_at) VALUES (?,?,?,?,?)','wasteCounter',id,'delete',JSON.stringify({id}),new Date().toISOString());});}
  async updateWasteDump(id:string,draft:WasteDumpDraft):Promise<WasteDump>{const existing=await this.get(id);if(existing.status==='Cancelled')throw new Error('A cancelled waste dump cannot be edited.');const setup=await this.getSetup();const driver=setup.drivers.find((v)=>v.id===draft.driverProfileId);const truck=setup.trucks.find((v)=>v.id===draft.truckProfileId);if(draft.driverProfileId&&!driver)throw new Error('Select a valid driver or clear the driver field.');if(draft.truckProfileId&&!truck)throw new Error('Select a valid truck or clear the truck field.');const now=new Date().toISOString();await this.db.withTransactionAsync(async()=>{await this.db.runAsync('UPDATE waste_dumps SET material_type=?,dump_location=?,truck_profile_id=?,truck_plate=?,driver_profile_id=?,driver_name=?,notes=?,updated_at=? WHERE id=?',clean(draft.materialType),clean(draft.dumpLocation),truck?.id??null,truck?.plate??null,driver?.id??null,driver?.name??null,clean(draft.notes),now,id);await this.enqueue('wasteDump',id,{id,...draft,truckPlate:truck?.plate??null,driverName:driver?.name??null,updatedAt:now});});return this.get(id);}
  async cancelWasteDump(id:string,reason:string):Promise<WasteDump>{const value=reason.trim();if(!value)throw new Error('Cancellation reason is required.');const existing=await this.get(id);if(existing.status==='Cancelled')throw new Error('A cancelled waste dump cannot be changed.');const now=new Date().toISOString();await this.db.withTransactionAsync(async()=>{await this.db.runAsync("UPDATE waste_dumps SET status='Cancelled',cancellation_reason=?,cancelled_at=?,updated_at=? WHERE id=?",value,now,now,id);await this.enqueue('wasteDump',id,{id,status:'Cancelled',cancellationReason:value,cancelledAt:now});});return this.get(id);}
  async getProjectSummary(projectId:string):Promise<WasteProjectSummary>{const setup=await this.getSetup();const project=setup.projects.find((p)=>p.id===projectId);if(!project)throw new Error('Project was not found.');const [dumps,reports,loadRows]=await Promise.all([this.listWasteDumps(projectId),this.db.getAllAsync<{work_date:string;photos_json:string;problems_delays_incidents:string|null;work_start_time:string|null;work_end_time:string|null;break_minutes:number|null}>('SELECT work_date,photos_json,problems_delays_incidents,work_start_time,work_end_time,break_minutes FROM daily_project_reports WHERE project_id=?',projectId),this.db.getAllAsync<{item_name:string;output_unit_symbol:string;quantity:number;loads:number}>(`SELECT item_name,output_unit_symbol,SUM(billed_quantity) quantity,COUNT(*) loads FROM loads WHERE project_id=? AND is_archived=0 GROUP BY item_name,output_unit_symbol ORDER BY item_name`,projectId)]);const active=dumps.filter((d)=>d.status==='Active');const group=(values:string[])=>[...values.reduce((m,v)=>m.set(v,(m.get(v)??0)+1),new Map<string,number>())].map(([label,count])=>({label,count})).sort((a,b)=>b.count-a.count);const minutes=reports.reduce((sum,r)=>{if(!r.work_start_time||!r.work_end_time)return sum;const parse=(v:string)=>Number(v.slice(0,2))*60+Number(v.slice(3,5));return sum+Math.max(0,parse(r.work_end_time)-parse(r.work_start_time)-(r.break_minutes??0));},0);const dates=[...active.map((d)=>d.workDate),...reports.map((r)=>r.work_date)].sort();return{project,startDate:dates[0]??null,endDate:dates[dates.length-1]??null,activeCount:active.length,cancelledCount:dumps.length-active.length,byMaterial:group(active.map((d)=>normalizeWasteLabel(d.materialType,'Unspecified material'))),byLocation:group(active.map((d)=>normalizeWasteLabel(d.dumpLocation,'Unspecified location'))),firstDumpAt:active.length?active[active.length-1]!.dumpedAt:null,lastDumpAt:active.length?active[0]!.dumpedAt:null,dailyReportCount:reports.length,deliveredLoadCount:loadRows.reduce((sum,r)=>sum+r.loads,0),deliveredLoads:loadRows.map((r)=>({label:r.item_name,quantity:r.quantity,unit:r.output_unit_symbol,loads:r.loads})),recordedWorkMinutes:minutes,photoCount:reports.reduce((sum,r)=>{try{return sum+(JSON.parse(r.photos_json||'[]') as unknown[]).length;}catch{return sum;}},0),issueDays:reports.filter((r)=>r.problems_delays_incidents?.trim()).length};}
  async getSiteSummary(siteId:string,fromDate?:string,toDate?:string):Promise<WasteSiteSummary>{
    const site=await this.db.getFirstAsync<{id:string;name:string}>('SELECT id,name FROM company_sites WHERE id=?',siteId);
    if(!site)throw new Error('Company site was not found.');
    const dumps=(await this.listWasteDumps({type:'company_site',id:siteId})).filter(dump=>(!fromDate||dump.workDate>=fromDate)&&(!toDate||dump.workDate<=toDate));
    const active=dumps.filter(dump=>dump.status==='Active');
    const group=(values:string[])=>[...values.reduce((map,value)=>map.set(value,(map.get(value)??0)+1),new Map<string,number>())].map(([label,count])=>({label,count})).sort((a,b)=>b.count-a.count||a.label.localeCompare(b.label));
    return{site:{id:site.id,name:site.name},fromDate:fromDate??null,toDate:toDate??null,activeCount:active.length,cancelledCount:dumps.length-active.length,daysWithDumps:new Set(active.map(dump=>dump.workDate)).size,byMaterial:group(active.map(dump=>normalizeWasteLabel(dump.materialType,'Unspecified material'))),byDriver:group(active.map(dump=>normalizeWasteLabel(dump.driverName,'No driver'))),byLocation:group(active.map(dump=>normalizeWasteLabel(dump.dumpLocation,'Unspecified location'))),firstDumpAt:active.length?active[active.length-1]!.dumpedAt:null,lastDumpAt:active.length?active[0]!.dumpedAt:null};
  }
  private async get(id:string){const row=await this.db.getFirstAsync<Row>(`${select} WHERE w.id=?`,id);if(!row)throw new Error('Waste dump was not found.');return fromRow(row);}
  private async enqueue(type:string,id:string,payload:unknown){await this.db.runAsync('INSERT INTO sync_outbox (entity_type,entity_id,operation,payload_json,created_at) VALUES (?,?,?,?,?)',type,id,'upsert',JSON.stringify(payload),new Date().toISOString());}
}
