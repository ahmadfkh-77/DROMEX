import {SqliteBusinessReportRepository} from '../src/data/repositories/SqliteBusinessReportRepository';
import {buildDashboardSnapshot,resolveDashboardRange} from '../src/domain/dashboard';
import {readFileSync} from 'node:fs';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';

import {SqliteFuelRepository} from '../src/data/repositories/SqliteFuelRepository';
import {SqliteLoadRepository} from '../src/data/repositories/SqliteLoadRepository';
import {SqlitePavementRepository} from '../src/data/repositories/SqlitePavementRepository';
import {SqliteProjectReportRepository} from '../src/data/repositories/SqliteProjectReportRepository';
import {SqliteQuarryRepository} from '../src/data/repositories/SqliteQuarryRepository';
import {SqliteScheduleRepository} from '../src/data/repositories/SqliteScheduleRepository';
import {SqliteWallRepository} from '../src/data/repositories/SqliteWallRepository';
import {SqliteWasteRepository} from '../src/data/repositories/SqliteWasteRepository';
import {SqliteWorkspaceRepository} from '../src/data/repositories/SqliteWorkspaceRepository';
import type {FuelFillDraft} from '../src/domain/fuel';
import {emptyLoadDraft,type LoadDraft} from '../src/domain/loads';
import type {PavementCalculationDraft} from '../src/domain/pavement';
import {emptyDailyReport} from '../src/domain/projectReports';
import {MAIN_OWN_RECORDS_LABEL} from '../src/domain/projectPlace';
import {emptyQuarryPurchaseDraft,type QuarryPurchaseDraft} from '../src/domain/quarry';
import {emptyScheduleTask} from '../src/domain/schedule';
import type {WallDraft} from '../src/domain/walls';
import {emptyWorkspaceMetrics,sumWorkspaceMetrics,type WorkspaceMetrics} from '../src/domain/workspace';
import {recordsDatabase} from './support/recordFixtures';
import type {SqliteTestDatabase} from './support/sqliteTestDatabase';

/** Step D, phase D2 (answers 2 and 6). The Command Center of a main project shows the whole project, split by location. */
const databases:SqliteTestDatabase[]=[];
beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-12-14T10:00:00'));});
afterEach(()=>{vi.useRealTimers();for(const database of databases.splice(0))database.close();});

const DAY='2026-12-14';
const METRIC_KEYS=Object.keys(emptyWorkspaceMetrics).sort();

/** Own records on Mountain Road, then sub-projects B and A (A sorts first) and an archived C, with records on each. */
async function fixture(){
  const {db}=await recordsDatabase(databases);
  db.raw.exec("INSERT OR REPLACE INTO company_settings (id,company_name,updated_at) VALUES ('company','DROMEX','2026-09-01');INSERT INTO machine_profiles (id,name,is_active,created_at,updated_at) VALUES ('machine','Loader',1,'2026-09-01','2026-09-01')");
  const d=db as never;
  const loads=new SqliteLoadRepository(d),quarry=new SqliteQuarryRepository(d),fuel=new SqliteFuelRepository(d),reports=new SqliteProjectReportRepository(d),
    waste=new SqliteWasteRepository(d),schedule=new SqliteScheduleRepository(d),pavement=new SqlitePavementRepository(d),walls=new SqliteWallRepository(d),workspace=new SqliteWorkspaceRepository(d);
  const load=(projectId:string,extra:Partial<LoadDraft>={})=>loads.confirmLoad({...emptyLoadDraft,vat:{mode:'none',ratePercent:''},recordDate:DAY,customerId:'customer',projectId,itemId:'asphalt',driverId:'driver',driverName:'Omar',truckId:'truck',truckPlate:'B123',quantityMethod:'direct',directQuantity:'10',directUnitId:'unit_ton',...extra});
  const supplierDraft=(projectId:string):QuarryPurchaseDraft=>({...emptyQuarryPurchaseDraft,recordDate:DAY,supplierId:'sup_a',destinationType:'project',projectId,itemId:'sand',unitId:'unit_m3',quantityCubicMetres:'12',deliveryMethod:'supplier',supplierTruckPlate:'T-1'});
  const fillDraft=(projectId:string,litres:string):FuelFillDraft=>({fuelType:'diesel',recordDate:DAY,equipmentType:'machine',equipmentId:'machine',projectId,litres,odometerReading:'',pricePerLitreUsd:'',priceOverrideReason:'',notes:''});
  const pavementDraft=(projectId:string):PavementCalculationDraft=>({projectId,name:'Course',lengthM:null,widthM:null,areaM2:100,spreadRateKgM2:90,densityTM3:2.4,looseThicknessFactor:null,allowancePercent:0,notes:''});
  const everything=async(projectId:string,tag:string,litres:string)=>{
    await load(projectId);
    await quarry.confirmPurchase(supplierDraft(projectId));
    await fuel.recordFill(fillDraft(projectId,litres));
    await waste.addWasteDump(projectId);
    await reports.saveReport({...emptyDailyReport(projectId),workDate:DAY,workDescription:`Paving ${tag}`});
    await workspace.createIssue(projectId,{title:`Crack ${tag}`,description:'',priority:'Normal',dueDate:''});
    await workspace.addProjectPhoto(projectId,`file://${projectId}.jpg`,`Photo ${tag}`);
    await schedule.createTask({...emptyScheduleTask(DAY),projectId,title:'Base course'});
    await pavement.saveCalculation(pavementDraft(projectId));
    const section=await walls.createConstructionSection({projectId,name:'S',location:'',description:''});
    const foundation=await walls.createFoundation({projectId,constructionSectionId:section.id,reference:'F1',location:'',lengthM:10,heightM:1,bottomThicknessM:1,topThicknessM:1,deductionM3:0,materialType:null,concretePurpose:null,customPurposeId:null,quantity:null,quantityUnit:null,manualOverride:false,consumptionDate:null,notes:''});
    await walls.saveWall({projectId,name:'Wall',system:'reinforced_concrete',purpose:'retaining',lengthM:10,heightM:2,bottomThicknessM:0.4,topThicknessM:0.4,deductionM3:0,allowancePercent:0,notes:'',foundationId:foundation.id} as WallDraft);
  };
  await everything('road','own','30');
  await everything('other','other','5');
  const b=(await loads.createSubProject('road',{name:'Location B',location:'South side',startDate:'2026-09-01'})).id;
  const a=(await loads.createSubProject('road',{name:'Location A',location:'North side',startDate:'2026-09-01'})).id;
  const c=(await loads.createSubProject('road',{name:'Location C',location:'East side',startDate:'2026-09-01'})).id;
  await everything(a,'A','40');await everything(b,'B','20');await everything(c,'C','70');
  await load(a,{directQuantity:'5'});
  await workspace.createIssue(b,{title:'Second B issue',description:'',priority:'High',dueDate:''});
  db.raw.prepare('UPDATE projects SET is_archived=1 WHERE id=?').run(c);
  return {db,a,b,c,workspace,loads,load};
}

/** A real weighbridge load: net = full - empty, in kg. */
const weighbridge=(emptyKg:number,fullKg:number):Partial<LoadDraft>=>({quantityMethod:'weighbridge',emptyWeightKg:String(emptyKg),fullWeightKg:String(fullKg),conversionId:'conversion_kg_ton',directQuantity:'',directUnitId:''});

const close=(left:WorkspaceMetrics,right:WorkspaceMetrics)=>{
  expect(Object.keys(left).sort()).toEqual(METRIC_KEYS);
  for(const key of METRIC_KEYS as (keyof WorkspaceMetrics)[])if(key==='otherDelivered')expect(left[key]).toEqual(right[key]);else expect(left[key],key).toBeCloseTo(right[key],9);
};

describe('the whole view of a main project (Command Center)',()=>{
  it('keeps the same metrics, counts them over the family, and each metric equals the sum of the locations and own records',async()=>{
    const {a,b,workspace}=await fixture();
    const whole=await workspace.getProjectWorkspace('road','family');
    // The same metrics as today, no new or renamed one.
    expect(Object.keys(whole.metrics).sort()).toEqual(METRIC_KEYS);
    expect(whole.metricsByLocation!.map(entry=>[entry.label,entry.isMainOwn])).toEqual([['Location A',false],['Location B',false],[MAIN_OWN_RECORDS_LABEL,true]]);
    expect(whole.metricsByLocation!.map(entry=>entry.projectId)).toEqual([a,b,'road']);
    // R3: the whole metric is the sum of the sections.
    close(whole.metrics,sumWorkspaceMetrics(whole.metricsByLocation!.map(entry=>entry.metrics)));
    // Each section is exactly what that place's own page counts (each record once, in its own location).
    for(const entry of whole.metricsByLocation!)close(entry.metrics,(await workspace.getProjectWorkspace(entry.projectId,'own')).metrics);
    // Loads = company loads only (A: 2 company loads, 1 supplier load); the archived C and other projects are left out.
    expect(whole.metricsByLocation![0]!.metrics).toMatchObject({loads:2,quarryPurchases:1,fuelLitres:40});
    expect(whole.metrics).toMatchObject({loads:4,quarryPurchases:3,dailyReports:3,wasteDumps:3,fuelLitres:90,scheduled:3,pavementCalculations:3,walls:3,openIssues:4});
    expect(whole.metrics.netTonnes).toBeGreaterThan(whole.metricsByLocation![0]!.metrics.netTonnes);
  });

  it('DEC-592: counts typed tonnes as tonnes, keeps m³ apart, and Home agrees with the Command Center',async()=>{
    const {db,a,workspace,load}=await fixture();
    await load(a,{directQuantity:'8',directUnitId:'unit_m3'});
    const whole=await workspace.getProjectWorkspace('road','family');
    // Typed tonnes: A 10 + 5, B 10, own records 10. The m³ load adds nothing to tonnes.
    expect(whole.metrics.netTonnes).toBeCloseTo(35,9);
    expect(whole.metrics.otherDelivered).toEqual([{unit:'m³',quantity:8}]);
    const data=await new SqliteBusinessReportRepository(db as never).getReportData();
    const direct=data.loads.filter(row=>row['Project ID']===a);
    expect(direct.map(row=>row['Net Weight kg'])).toEqual([null,null,null]);
    const home=buildDashboardSnapshot(data,resolveDashboardRange('custom',DAY)).production.projects;
    expect(home.find(project=>project.id===a)).toMatchObject({netTonnes:15,otherDelivered:[{unit:'m³',quantity:8}]});
  });

  it('counts Delivered (t) from the real net weights, per location and for the whole project',async()=>{
    const {a,b,workspace,load}=await fixture();
    const before=await workspace.getProjectWorkspace('road','family');
    await load(a,weighbridge(10000,22000));
    await load(a,weighbridge(9000,15500));
    await load(b,weighbridge(11000,19500));
    const after=await workspace.getProjectWorkspace('road','family');
    const tonnes=(snapshot:typeof after,index:number)=>snapshot.metricsByLocation![index]!.metrics.netTonnes;
    expect(tonnes(after,0)-tonnes(before,0)).toBeCloseTo(12+6.5,9);
    expect(tonnes(after,1)-tonnes(before,1)).toBeCloseTo(8.5,9);
    expect(tonnes(after,2)).toBeCloseTo(tonnes(before,2),9);
    expect(after.metrics.netTonnes-before.metrics.netTonnes).toBeCloseTo(12+6.5+8.5,9);
    expect(after.metrics.netTonnes).toBeCloseTo(after.metricsByLocation!.reduce((sum,entry)=>sum+entry.metrics.netTonnes,0),9);
    for(const [index,id] of [[0,a],[1,b]] as const)expect(tonnes(after,index)).toBeCloseTo((await workspace.getProjectWorkspace(id)).metrics.netTonnes,9);
    expect(after.metrics.loads).toBe(before.metrics.loads+3);
  });

  it('rejects a family date filter outside the main project period exactly like the own path, and an in-period filter covers every location',async()=>{
    const {a,b,workspace}=await fixture();
    // Mountain Road starts 2026-08-01 and is active, so the period ends today (2026-12-14).
    for(const [from,to] of [['2026-07-31','2026-12-14'],['2026-08-01','2026-12-15'],['2026-07-01','2026-07-31'],['2026-12-15','2026-12-20']] as const){
      const own=await workspace.listProjectActivities('road',from,to).then(()=>'accepted',(cause:Error)=>cause.message);
      expect(own).not.toBe('accepted');
      await expect(workspace.listProjectActivities('road',from,to,'family')).rejects.toThrow(own);
    }
    const rows=await workspace.listProjectActivities('road','2026-08-01','2026-12-14','family');
    expect(new Set(rows.map(row=>row.locationName))).toEqual(new Set(['Location A','Location B',MAIN_OWN_RECORDS_LABEL]));
    expect(new Set(rows.map(row=>row.projectId))).toEqual(new Set([a,b,'road']));
    expect(rows.map(row=>row.id).sort()).toEqual((await workspace.listProjectActivities('road','','','family')).map(row=>row.id).sort());
  });

  it("labels a main project's own photo and resolved issue as its own records, and the totals stay correct",async()=>{
    const {db,loads,load,workspace}=await fixture();
    db.raw.exec("INSERT INTO projects (id,customer_id,name,location,status,start_date,created_at,updated_at,is_archived) VALUES ('tower','customer','Sample Towers','Beirut','active','2026-08-01','2026-08-01T00:00:00Z','2026-08-01T00:00:00Z',0)");
    const ownIssue=await workspace.createIssue('tower',{title:'Gate permit',description:'',priority:'Normal',dueDate:''});
    await workspace.setIssueResolved(ownIssue.id,true);
    await workspace.addProjectPhoto('tower','file://gate.jpg','Site gate');
    const sub=(await loads.createSubProject('tower',{name:'Location A',location:'North',startDate:'2026-09-01'})).id;
    await load(sub,weighbridge(10000,22000));
    await workspace.createIssue(sub,{title:'Drainage',description:'',priority:'Normal',dueDate:''});
    const whole=await workspace.getProjectWorkspace('tower','family');
    expect(whole.issues.map(value=>[value.title,value.status,value.locationName]).sort()).toEqual([['Drainage','Open','Location A'],['Gate permit','Resolved',MAIN_OWN_RECORDS_LABEL]]);
    expect(whole.photos.map(value=>[value.caption,value.locationName])).toEqual([['Site gate',MAIN_OWN_RECORDS_LABEL]]);
    expect(whole.activities.filter(row=>row.projectId==='tower').map(row=>[row.type,row.locationName]).sort()).toEqual([['Issue',MAIN_OWN_RECORDS_LABEL],['Photo',MAIN_OWN_RECORDS_LABEL]]);
    // The own records are counted in no metric, so their section is all zero but still listed last; the totals are the location's.
    expect(whole.metricsByLocation!.map(entry=>[entry.label,entry.isMainOwn])).toEqual([['Location A',false],[MAIN_OWN_RECORDS_LABEL,true]]);
    expect(whole.metricsByLocation![1]!.metrics).toEqual(emptyWorkspaceMetrics);
    close(whole.metrics,sumWorkspaceMetrics(whole.metricsByLocation!.map(entry=>entry.metrics)));
    close(whole.metrics,(await workspace.getProjectWorkspace(sub)).metrics);
    expect(whole.metrics).toMatchObject({loads:1,openIssues:1});
    expect(whole.metrics.netTonnes).toBeCloseTo(12,9);
  });

  it('labels every timeline and record-type row with its location, and lists the family only',async()=>{
    const {a,b,c,workspace}=await fixture();
    const whole=await workspace.getProjectWorkspace('road','family');
    const label:Record<string,string>={[a]:'Location A',[b]:'Location B',road:MAIN_OWN_RECORDS_LABEL};
    const expected=(await Promise.all([a,b,'road'].map(id=>workspace.listProjectActivities(id)))).flat();
    const timeline=await workspace.listProjectActivities('road','','','family');
    for(const rows of [whole.activities,timeline]){
      expect(rows.map(row=>row.id).sort()).toEqual(expected.map(row=>row.id).sort());
      expect(new Set(rows.map(row=>`${row.type}:${row.id}`)).size).toBe(rows.length);
      for(const row of rows)expect(row.locationName,row.title).toBe(label[row.projectId!]);
      expect(rows.some(row=>row.projectId===c||row.projectId==='other')).toBe(false);
    }
    expect(timeline.find(row=>row.title==='Crack A')).toMatchObject({type:'Issue',projectId:a,locationName:'Location A'});
    expect(timeline.find(row=>row.title==='Paving own')).toMatchObject({type:'Daily Report',projectId:'road',locationName:MAIN_OWN_RECORDS_LABEL});
  });

  it('filters the timeline by date over the family',async()=>{
    const {db,a,b,workspace}=await fixture();
    db.raw.prepare("UPDATE project_issues SET created_at='2026-12-02T09:00:00.000Z' WHERE title IN ('Crack A','Second B issue')").run();
    db.raw.prepare("UPDATE daily_project_reports SET work_date='2026-12-03' WHERE work_description='Paving own'").run();
    const rows=await workspace.listProjectActivities('road','2026-12-01','2026-12-03','family');
    expect(rows[0]).toMatchObject({title:'Paving own',projectId:'road',locationName:MAIN_OWN_RECORDS_LABEL});
    expect(rows.map(row=>[row.title,row.projectId,row.locationName]).sort()).toEqual([
      ['Crack A',a,'Location A'],
      ['Paving own','road',MAIN_OWN_RECORDS_LABEL],
      ['Second B issue',b,'Location B'],
    ]);
    // Today's own scope still sees the main project's own record only.
    expect((await workspace.listProjectActivities('road','2026-12-01','2026-12-03')).map(row=>row.title)).toEqual(['Paving own']);
    await expect(workspace.listProjectActivities('road','2026-12-04','2026-12-03','family')).rejects.toThrow('From date cannot be after To date.');
  });

  it('lists the family issues and photos with their location, and an issue of a location can be resolved from the main page',async()=>{
    const {a,c,workspace}=await fixture();
    const whole=await workspace.getProjectWorkspace('road','family');
    const issue=whole.issues.find(value=>value.title==='Crack A')!;
    expect(issue).toMatchObject({projectId:a,locationName:'Location A',status:'Open'});
    expect(whole.issues.map(value=>[value.title,value.locationName]).sort()).toEqual([['Crack A','Location A'],['Crack B','Location B'],['Crack own',MAIN_OWN_RECORDS_LABEL],['Second B issue','Location B']]);
    // Today's order is kept over the family: open first, then by priority.
    expect(whole.issues[0]).toMatchObject({title:'Second B issue',priority:'High'});
    expect(whole.issues.some(value=>value.projectId===c)).toBe(false);
    expect(whole.photos.map(value=>[value.caption,value.locationName]).sort()).toEqual([['Photo A','Location A'],['Photo B','Location B'],['Photo own',MAIN_OWN_RECORDS_LABEL]]);
    await workspace.setIssueResolved(issue.id,true);
    const after=await workspace.getProjectWorkspace('road','family');
    expect(after.issues.find(value=>value.id===issue.id)).toMatchObject({status:'Resolved',locationName:'Location A'});
    expect(after.metrics.openIssues).toBe(whole.metrics.openIssues-1);
    expect(after.metricsByLocation![0]!.metrics.openIssues).toBe(0);
    expect((await workspace.getProjectWorkspace(a)).issues.find(value=>value.id===issue.id)?.status).toBe('Resolved');
    await workspace.setIssueResolved(issue.id,false);
    expect((await workspace.getProjectWorkspace('road','family')).metrics.openIssues).toBe(whole.metrics.openIssues);
  });
});

describe('pages that stay exactly as today',()=>{
  it('a sub-project page is unchanged, whichever scope is asked',async()=>{
    const {a,workspace}=await fixture();
    const own=await workspace.getProjectWorkspace(a);
    expect(await workspace.getProjectWorkspace(a,'family')).toEqual(own);
    expect(own.metricsByLocation).toBeUndefined();
    expect(own.metrics).toMatchObject({loads:2,quarryPurchases:1,openIssues:1});
    for(const row of [...own.activities,...own.issues,...own.photos])expect('locationName' in row).toBe(false);
    expect(own.activities.every(row=>!('projectId' in row))).toBe(true);
    expect(await workspace.listProjectActivities(a,'','','family')).toEqual(await workspace.listProjectActivities(a));
  });

  it('a project without sub-projects is unchanged, whichever scope is asked',async()=>{
    const {workspace}=await fixture();
    const own=await workspace.getProjectWorkspace('other');
    expect(await workspace.getProjectWorkspace('other','family')).toEqual(own);
    expect(own.metricsByLocation).toBeUndefined();
    expect(own.metrics).toMatchObject({loads:1,quarryPurchases:1,fuelLitres:5,openIssues:1});
    expect(await workspace.listProjectActivities('other','2026-12-14','2026-12-14','family')).toEqual(await workspace.listProjectActivities('other','2026-12-14','2026-12-14'));
  });

  it("the main project's default (own) scope is today's own-records page",async()=>{
    const {workspace}=await fixture();
    const own=await workspace.getProjectWorkspace('road');
    expect(own.metricsByLocation).toBeUndefined();
    expect(own.metrics).toMatchObject({loads:1,quarryPurchases:1,fuelLitres:30,openIssues:1});
    expect(own.issues.map(value=>value.title)).toEqual(['Crack own']);
    expect(own.activities.every(row=>!('locationName' in row))).toBe(true);
  });

  it('an archived sub-project leaves the whole view; with every sub-project archived the page is the own page again',async()=>{
    const {db,a,b,c,workspace}=await fixture();
    const whole=await workspace.getProjectWorkspace('road','family');
    expect(whole.metricsByLocation!.some(entry=>entry.projectId===c)).toBe(false);
    expect([...whole.activities,...whole.issues,...whole.photos].some(row=>row.projectId===c)).toBe(false);
    db.raw.prepare('UPDATE projects SET is_archived=1 WHERE id IN (?,?)').run(a,b);
    expect(await workspace.getProjectWorkspace('road','family')).toEqual(await workspace.getProjectWorkspace('road'));
  });
});

describe('the Command Center screen',()=>{
  const screen=readFileSync('src/ui/screens/ProjectCommandCenterScreen.tsx','utf8');
  it('asks for the whole view on a main project only, keeps the three groups, and folds the split closed by default',()=>{
    expect(screen).toContain("const scope=isSubProject?'own':'family';");
    expect(screen).toContain('repository.getProjectWorkspace(project.id,scope)');
    expect(screen).toContain('repository.listProjectActivities(project.id,timelineFrom,timelineTo,scope)');
    for(const label of ['Site Activity','Project Control','Planning & Engineering','Loads','Delivered','Supplier Loads','Waste Dumps','Fuel Used','Daily Reports','Open Issues','Open Schedule','Pavement Calculations','Walls'])expect(screen).toContain(`label:'${label}'`);
    // The fold is controlled by the screen's `open` set, which starts empty unless an issues/photos panel is asked for.
    expect(screen).toContain('title="Split by location"');
    expect(screen).toContain('open={open.has(splitKey)}');
    expect(screen).toContain('useState<Set<string>>(()=>new Set(initialPanel?[initialPanel]:[]))');
  });
});
