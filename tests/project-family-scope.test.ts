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
import {projectFamily,projectScopeSql} from '../src/data/repositories/projectPlace';
import type {FuelFillDraft} from '../src/domain/fuel';
import {emptyLoadDraft,type LoadDraft} from '../src/domain/loads';
import type {PavementCalculationDraft} from '../src/domain/pavement';
import {emptyDailyReport} from '../src/domain/projectReports';
import {MAIN_OWN_RECORDS_LABEL,fileSafeName,locationLabel,placeName,splitByLocation,wholeProjectTitle,type ProjectFamily} from '../src/domain/projectPlace';
import {emptyQuarryPurchaseDraft,type QuarryPurchaseDraft} from '../src/domain/quarry';
import {emptyScheduleTask} from '../src/domain/schedule';
import type {WallDraft} from '../src/domain/walls';
import {recordsDatabase} from './support/recordFixtures';
import type {SqliteTestDatabase} from './support/sqliteTestDatabase';

/** Step D, phase D1 (DEC-585 (6)(D)). R1 family, R2 one owner per record and own records last, R3 combined = sum of sections. */
const databases:SqliteTestDatabase[]=[];
beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-12-14T10:00:00'));});
afterEach(()=>{vi.useRealTimers();for(const database of databases.splice(0))database.close();});

const DAY='2026-12-14';
const TABLES:{table:string;where?:string}[]=[
  {table:'loads'},{table:'quarry_purchases'},{table:'fuel_movements',where:"movement_type='fill'"},{table:'waste_dumps'},
  {table:'daily_project_reports'},{table:'project_issues'},{table:'project_media'},{table:'schedule_tasks'},{table:'pavement_calculations'},{table:'walls'},
];

/** Own records on Mountain Road, then sub-projects B and A (A sorts first), an archived C, and records on each. */
async function fixture(){
  const {db}=await recordsDatabase(databases);
  db.raw.exec("INSERT OR REPLACE INTO company_settings (id,company_name,updated_at) VALUES ('company','DROMEX','2026-09-01');INSERT INTO machine_profiles (id,name,is_active,created_at,updated_at) VALUES ('machine','Loader',1,'2026-09-01','2026-09-01')");
  const d=db as never;
  const loads=new SqliteLoadRepository(d),quarry=new SqliteQuarryRepository(d),fuel=new SqliteFuelRepository(d),reports=new SqliteProjectReportRepository(d),
    waste=new SqliteWasteRepository(d),schedule=new SqliteScheduleRepository(d),pavement=new SqlitePavementRepository(d),walls=new SqliteWallRepository(d),workspace=new SqliteWorkspaceRepository(d);
  const load=(projectId:string,extra:Partial<LoadDraft>={})=>loads.confirmLoad({...emptyLoadDraft,vat:{mode:'none',ratePercent:''},recordDate:DAY,customerId:'customer',projectId,itemId:'asphalt',driverId:'driver',driverName:'Omar',truckId:'truck',truckPlate:'B123',quantityMethod:'direct',directQuantity:'10',directUnitId:'unit_ton',...extra});
  const supplierDraft=(projectId:string):QuarryPurchaseDraft=>({...emptyQuarryPurchaseDraft,recordDate:DAY,supplierId:'sup_a',destinationType:'project',projectId,itemId:'sand',unitId:'unit_m3',quantityCubicMetres:'12',deliveryMethod:'supplier',supplierTruckPlate:'T-1'});
  const fillDraft=(projectId:string):FuelFillDraft=>({fuelType:'diesel',recordDate:DAY,equipmentType:'machine',equipmentId:'machine',projectId,litres:'40',odometerReading:'',pricePerLitreUsd:'',priceOverrideReason:'',notes:''});
  const pavementDraft=(projectId:string):PavementCalculationDraft=>({projectId,name:'Course',lengthM:null,widthM:null,areaM2:100,spreadRateKgM2:90,densityTM3:2.4,looseThicknessFactor:null,allowancePercent:0,notes:''});
  /** One record of every kind on `projectId`. */
  const everything=async(projectId:string)=>{
    await load(projectId);
    await quarry.confirmPurchase(supplierDraft(projectId));
    await fuel.recordFill(fillDraft(projectId));
    await waste.addWasteDump(projectId);
    await reports.saveReport({...emptyDailyReport(projectId),workDate:DAY,workDescription:'Paving'});
    await workspace.createIssue(projectId,{title:'Crack',description:'',priority:'Normal',dueDate:''});
    await workspace.addProjectPhoto(projectId,`file://${projectId}.jpg`,'');
    await schedule.createTask({...emptyScheduleTask(DAY),projectId,title:'Base course'});
    await pavement.saveCalculation(pavementDraft(projectId));
    const section=await walls.createConstructionSection({projectId,name:'S',location:'',description:''});
    const foundation=await walls.createFoundation({projectId,constructionSectionId:section.id,reference:'F1',location:'',lengthM:10,heightM:1,bottomThicknessM:1,topThicknessM:1,deductionM3:0,materialType:null,concretePurpose:null,customPurposeId:null,quantity:null,quantityUnit:null,manualOverride:false,consumptionDate:null,notes:''});
    await walls.saveWall({projectId,name:'Wall',system:'reinforced_concrete',purpose:'retaining',lengthM:10,heightM:2,bottomThicknessM:0.4,topThicknessM:0.4,deductionM3:0,allowancePercent:0,notes:'',foundationId:foundation.id} as WallDraft);
  };
  await everything('road');
  await everything('other');
  const b=(await loads.createSubProject('road',{name:'Location B',location:'South side',startDate:'2026-09-01'})).id;
  const a=(await loads.createSubProject('road',{name:'Location A',location:'North side',startDate:'2026-09-01'})).id;
  const c=(await loads.createSubProject('road',{name:'Location C',location:'East side',startDate:'2026-09-01'})).id;
  await everything(a);await everything(b);await everything(c);
  await load(a,{directQuantity:'5'});
  db.raw.prepare('UPDATE projects SET is_archived=1 WHERE id=?').run(c);
  return {db,a,b,c,workspace};
}

const ids=async(db:SqliteTestDatabase,table:string,where:string|undefined,projectId:string,scope:'own'|'family'='family')=>{
  const scoped=projectScopeSql('project_id',projectId,scope);
  return db.getAllAsync<{id:string;project_id:string}>(`SELECT id,project_id FROM ${table} WHERE ${scoped.sql}${where?` AND ${where}`:''}`,...scoped.params);
};

describe('the project family (R1)',()=>{
  it('is the main project and its non-archived sub-projects in project order; a sub-project is its own family',async()=>{
    const {db,a,b}=await fixture();
    const family=await projectFamily(db as never,'road');
    expect(family).toEqual({main:{id:'road',name:'Mountain Road'},locations:[{id:a,name:'Location A'},{id:b,name:'Location B'}],isWhole:true});
    expect(await projectFamily(db as never,a)).toEqual({main:{id:a,name:'Mountain Road · Location A'},locations:[],isWhole:false});
    expect(await projectFamily(db as never,'other')).toEqual({main:{id:'other',name:'Coastal Road'},locations:[],isWhole:false});
    await expect(projectFamily(db as never,'missing')).rejects.toThrow('Project was not found.');
  });

  it('selects every family record exactly once across every record kind, and leaves out archived sub-projects and other projects',async()=>{
    const {db,a,b,c}=await fixture();
    const family=await projectFamily(db as never,'road');
    for(const {table,where} of TABLES){
      const rows=await ids(db,table,where,'road');
      const expected=table==='loads'?{road:1,[a]:2,[b]:1}:{road:1,[a]:1,[b]:1};
      const counted:Record<string,number>={};for(const row of rows)counted[row.project_id]=(counted[row.project_id]??0)+1;
      expect(counted,table).toEqual(expected);
      expect(new Set(rows.map(row=>row.id)).size,table).toBe(rows.length);
      expect(rows.some(row=>row.project_id===c||row.project_id==='other'),table).toBe(false);
      const split=splitByLocation(rows,row=>row.project_id,family);
      expect(split.sections.map(section=>section.label),table).toEqual(['Location A','Location B',MAIN_OWN_RECORDS_LABEL]);
      expect(split.sections.at(-1)!.isMainOwn,table).toBe(true);
      expect(split.outside,table).toEqual([]);
      expect(split.sections.flatMap(section=>section.rows.map(row=>row.id)).sort(),table).toEqual(rows.map(row=>row.id).sort());
      // 'own' keeps today's behaviour; a sub-project's family is itself.
      expect((await ids(db,table,where,'road','own')).map(row=>row.project_id),table).toEqual(['road']);
      expect(new Set((await ids(db,table,where,a)).map(row=>row.project_id)),table).toEqual(new Set([a]));
      expect((await ids(db,table,where,c,'own')).length,table).toBeGreaterThan(0);
    }
  });

  it('own scope is the plain equality and family scope binds the id twice',()=>{
    expect(projectScopeSql('l.project_id','road','own')).toEqual({sql:'l.project_id = ?',params:['road']});
    expect(projectScopeSql('project_id','road')).toEqual({sql:'project_id IN (SELECT id FROM projects WHERE id = ? OR (parent_project_id = ? AND is_archived = 0))',params:['road','road']});
  });
});

describe('sections and combined totals (R2, R3)',()=>{
  it('totals each location per unit, the main project last, and the combined total equals the sum of the sections and the family SQL',async()=>{
    const {db}=await fixture();
    const family=await projectFamily(db as never,'road');
    const scoped=projectScopeSql('project_id','road');
    const deliveries=await db.getAllAsync<{project_id:string;unit:string;quantity:number}>(
      `SELECT project_id,output_unit_symbol unit,billed_quantity quantity FROM loads WHERE ${scoped.sql}
       UNION ALL SELECT project_id,unit_symbol,quantity_cubic_metres FROM quarry_purchases WHERE ${scoped.sql}`,...scoped.params,...scoped.params);
    const split=splitByLocation(deliveries,row=>row.project_id,family,row=>({unit:row.unit,quantity:row.quantity}));
    const units=new Set(deliveries.map(row=>row.unit));
    expect(units.size).toBe(2);
    for(const section of split.sections)expect(section.totals.map(total=>total.unit).sort()).toEqual([...units].sort());
    // Location A carries 10 t + 5 t; never added to m³.
    const tonne=[...units].find(unit=>deliveries.some(row=>row.unit===unit&&row.quantity===5))!;
    expect(split.sections[0]!.totals.find(total=>total.unit===tonne)).toEqual({unit:tonne,quantity:15,records:2});
    for(const unit of units){
      const combined=split.combined.find(total=>total.unit===unit)!;
      const sumOfSections=split.sections.reduce((sum,section)=>sum+(section.totals.find(total=>total.unit===unit)?.quantity??0),0);
      const recordsOfSections=split.sections.reduce((sum,section)=>sum+(section.totals.find(total=>total.unit===unit)?.records??0),0);
      const familySql=await db.getFirstAsync<{quantity:number;records:number}>(
        `SELECT SUM(quantity) quantity,COUNT(*) records FROM (SELECT output_unit_symbol unit,billed_quantity quantity FROM loads WHERE ${scoped.sql}
         UNION ALL SELECT unit_symbol,quantity_cubic_metres FROM quarry_purchases WHERE ${scoped.sql}) WHERE unit=?`,...scoped.params,...scoped.params,unit);
      expect(combined).toEqual({unit,quantity:sumOfSections,records:recordsOfSections});
      expect(combined.quantity).toBe(familySql!.quantity);
      expect(combined.records).toBe(familySql!.records);
    }
    expect(split.combined).toHaveLength(2);
  });

  it('puts the own records last whatever the row order, leaves out empty sections and keeps rows outside the family apart',()=>{
    const family:ProjectFamily={main:{id:'m',name:'Sample Towers'},locations:[{id:'a',name:'A'},{id:'b',name:'B'}],isWhole:true};
    const rows=[{p:'m',q:1,u:'t'},{p:'b',q:2,u:'t'},{p:'x',q:9,u:'t'},{p:'m',q:3,u:'m³'},{p:'b',q:4,u:'t'}];
    const split=splitByLocation(rows,row=>row.p,family,row=>({unit:row.u,quantity:row.q}));
    expect(split.sections.map(section=>[section.label,section.rows.length])).toEqual([['B',2],[MAIN_OWN_RECORDS_LABEL,2]]);
    expect(split.outside).toEqual([{p:'x',q:9,u:'t'}]);
    expect(split.sections[1]!.totals).toEqual([{unit:'t',quantity:1,records:1},{unit:'m³',quantity:3,records:1}]);
    expect(split.combined).toEqual([{unit:'t',quantity:7,records:3},{unit:'m³',quantity:3,records:1}]);
    expect(splitByLocation(rows,row=>row.p,family).combined).toEqual([]);
  });
});

describe('labels and names',()=>{
  const family:ProjectFamily={main:{id:'m',name:'Sample Towers'},locations:[{id:'a',name:'A'},{id:'b',name:'B'}],isWhole:true};
  it('titles the whole project and labels each record with its location',()=>{
    expect(wholeProjectTitle({name:'Sample Towers'},['A','B'])).toBe('Sample Towers · Locations: A, B');
    expect(wholeProjectTitle('Sample Towers',family.locations.map(location=>location.name))).toBe('Sample Towers · Locations: A, B');
    expect(wholeProjectTitle('Harbour Road',[])).toBe('Harbour Road');
    expect(MAIN_OWN_RECORDS_LABEL).toBe("Main project's own records");
    expect(locationLabel('a',family)).toBe('A');
    expect(locationLabel('m',family)).toBe(MAIN_OWN_RECORDS_LABEL);
    expect(locationLabel('x',family)).toBeNull();
    expect(locationLabel('h',{main:{id:'h',name:'Harbour Road'},locations:[],isWhole:false})).toBe('Harbour Road');
  });
  it('makes file-safe names',()=>{
    expect(fileSafeName('Sample Towers · A')).toBe('Sample-Towers-A');
    expect(fileSafeName(placeName('Sample Towers','Location A'))).toBe('Sample-Towers-Location-A');
    expect(fileSafeName(' Block 3 / East:  ·  2026 ')).toBe('Block-3-East-2026');
    expect(fileSafeName('برج · أ')).toBe('برج-أ');
  });
});

describe('global search (no change)',()=>{
  it('finds location records by the main project name and opens them on their sub-project',async()=>{
    const {a,b,workspace}=await fixture();
    const found=await workspace.search('Mountain Road');
    for(const [id,name] of [[a,'Location A'],[b,'Location B']] as const){
      const issue=found.find(result=>result.kind==='Project Issue'&&result.projectId===id);
      expect(issue?.subtitle).toContain(placeName('Mountain Road',name));
    }
  });

  it('refuses a column name that is not a plain identifier',()=>{
    expect(()=>projectScopeSql('project_id; DROP TABLE loads','x')).toThrow('Invalid column name.');
    expect(()=>projectScopeSql('l.project_id','x').sql).not.toThrow();
  });
});
