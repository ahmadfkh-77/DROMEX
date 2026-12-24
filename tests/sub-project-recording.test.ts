import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';

import {SqliteAttendanceRepository} from '../src/data/repositories/SqliteAttendanceRepository';
import {SqliteBitumenRepository} from '../src/data/repositories/SqliteBitumenRepository';
import {SqliteBusinessReportRepository} from '../src/data/repositories/SqliteBusinessReportRepository';
import {SqliteCompanyTotalsRepository} from '../src/data/repositories/SqliteCompanyTotalsRepository';
import {SqliteContractQuantitiesRepository} from '../src/data/repositories/SqliteContractQuantitiesRepository';
import {SqliteDayRecordsRepository} from '../src/data/repositories/SqliteDayRecordsRepository';
import {SqliteFuelRepository} from '../src/data/repositories/SqliteFuelRepository';
import {SqliteLoadRepository} from '../src/data/repositories/SqliteLoadRepository';
import {SqlitePavementRepository} from '../src/data/repositories/SqlitePavementRepository';
import {SqliteProjectReportRepository} from '../src/data/repositories/SqliteProjectReportRepository';
import {SqliteQuarryRepository} from '../src/data/repositories/SqliteQuarryRepository';
import {SqliteQuickTextRepository} from '../src/data/repositories/SqliteQuickTextRepository';
import {SqliteScheduleRepository} from '../src/data/repositories/SqliteScheduleRepository';
import {SqliteWallRepository} from '../src/data/repositories/SqliteWallRepository';
import {SqliteWasteRepository} from '../src/data/repositories/SqliteWasteRepository';
import {SqliteWorkspaceRepository} from '../src/data/repositories/SqliteWorkspaceRepository';
import {emptyCompanyTotalsFilters} from '../src/domain/companyTotals';
import type {FuelFillDraft} from '../src/domain/fuel';
import {correctionBaseline} from '../src/domain/loadCorrection';
import {emptyLoadDraft,type LoadDraft} from '../src/domain/loads';
import type {PavementCalculationDraft} from '../src/domain/pavement';
import {emptyDailyReport} from '../src/domain/projectReports';
import {emptyQuarryPurchaseDraft,type QuarryPurchaseDraft} from '../src/domain/quarry';
import {emptyQuickTextDraft} from '../src/domain/quickText';
import {emptyScheduleTask} from '../src/domain/schedule';
import type {WallDraft} from '../src/domain/walls';
import {recordsDatabase} from './support/recordFixtures';
import type {SqliteTestDatabase} from './support/sqliteTestDatabase';

/** DEC-585. Once a project has sub-projects, a new record names one; records it already had stay as General. */
const databases:SqliteTestDatabase[]=[];
beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-12-14T10:00:00'));});
afterEach(()=>{vi.useRealTimers();for(const database of databases.splice(0))database.close();});

const DAY='2026-12-14';
const REFUSED='Choose the sub-project of "Mountain Road".';
const NAME='Mountain Road · Location A';

async function setup(){
  const {db}=await recordsDatabase(databases);
  db.raw.exec("INSERT OR REPLACE INTO company_settings (id,company_name,updated_at) VALUES ('company','DROMEX','2026-09-01');INSERT INTO machine_profiles (id,name,is_active,created_at,updated_at) VALUES ('machine','Loader',1,'2026-09-01','2026-09-01')");
  const d=db as never;
  const repos={
    loads:new SqliteLoadRepository(d),quarry:new SqliteQuarryRepository(d),fuel:new SqliteFuelRepository(d),bitumen:new SqliteBitumenRepository(d),
    quick:new SqliteQuickTextRepository(d),reports:new SqliteProjectReportRepository(d),waste:new SqliteWasteRepository(d),schedule:new SqliteScheduleRepository(d),
    pavement:new SqlitePavementRepository(d),walls:new SqliteWallRepository(d),workspace:new SqliteWorkspaceRepository(d),contracts:new SqliteContractQuantitiesRepository(d),
    attendance:new SqliteAttendanceRepository(d),totals:new SqliteCompanyTotalsRepository(d),days:new SqliteDayRecordsRepository(d),business:new SqliteBusinessReportRepository(d),
  };
  const load=(projectId:string,extra:Partial<LoadDraft>={})=>repos.loads.confirmLoad({...emptyLoadDraft,vat:{mode:'none',ratePercent:''},recordDate:DAY,customerId:'customer',projectId,itemId:'asphalt',driverId:'driver',driverName:'Omar',truckId:'truck',truckPlate:'B123',quantityMethod:'direct',directQuantity:'10',directUnitId:'unit_ton',...extra});
  const supplierDraft=(projectId:string,extra:Partial<QuarryPurchaseDraft>={}):QuarryPurchaseDraft=>({...emptyQuarryPurchaseDraft,recordDate:DAY,supplierId:'sup_a',destinationType:'project',projectId,itemId:'sand',unitId:'unit_ton',quantityCubicMetres:'12',deliveryMethod:'supplier',supplierTruckPlate:'T-1',...extra});
  const fillDraft=(projectId:string,litres='40'):FuelFillDraft=>({fuelType:'diesel',recordDate:DAY,equipmentType:'machine',equipmentId:'machine',projectId,litres,odometerReading:'',pricePerLitreUsd:'',priceOverrideReason:'',notes:''});
  const pavementDraft=(projectId:string,name='Course'):PavementCalculationDraft=>({projectId,name,lengthM:null,widthM:null,areaM2:100,spreadRateKgM2:90,densityTM3:2.4,looseThicknessFactor:null,allowancePercent:0,notes:''});
  const wallDraft=(projectId:string,name:string,foundationId?:string):WallDraft=>({projectId,name,system:'reinforced_concrete',purpose:'retaining',lengthM:10,heightM:2,bottomThicknessM:0.4,topThicknessM:0.4,deductionM3:0,allowancePercent:0,notes:'',foundationId} as WallDraft);
  const foundationDraft=(projectId:string,constructionSectionId:string,reference:string)=>({projectId,constructionSectionId,reference,location:'',lengthM:10,heightM:1,bottomThicknessM:1,topThicknessM:1,deductionM3:0,materialType:null,concretePurpose:null,customPurposeId:null,quantity:null,quantityUnit:null,manualOverride:false,consumptionDate:null,notes:''});
  const task=(projectId:string,title='Base course')=>({...emptyScheduleTask(DAY),projectId,title});
  const report=(projectId:string,workDate=DAY)=>({...emptyDailyReport(projectId),workDate,workDescription:'Paving'});
  const item=(projectId:string,name='Asphalt binder')=>repos.contracts.createItem(projectId,{name,unitId:'unit_ton',quantity:'300',unitPriceUsd:'',materialIds:['asphalt']});
  const addSub=async()=>(await repos.loads.createSubProject('road',{name:'Location A',location:'North side',startDate:'2026-09-01'})).id;
  return {db,repos,load,supplierDraft,fillDraft,pavementDraft,wallDraft,foundationDraft,task,report,item,addSub};
}

describe('new records on a project with sub-projects',()=>{
  it('are refused on the main project and saved on a sub-project under the composite name',async()=>{
    const s=await setup(),{repos}=s,sub=await s.addSub();
    const road={type:'project' as const,id:'road',name:''};

    await expect(s.load('road')).rejects.toThrow(REFUSED);
    await expect(repos.quarry.confirmPurchase(s.supplierDraft('road'))).rejects.toThrow(REFUSED);
    await expect(repos.quarry.confirmDelivery([s.supplierDraft(sub),s.supplierDraft('road')])).rejects.toThrow(REFUSED);
    await expect(repos.fuel.recordFill(s.fillDraft('road'))).rejects.toThrow(REFUSED);
    await expect(repos.quick.save({...emptyQuickTextDraft,projectId:'road',message:'Hi'})).rejects.toThrow(REFUSED);
    await expect(repos.reports.saveReport(s.report('road'))).rejects.toThrow(REFUSED);
    await expect(repos.waste.addWasteDump('road')).rejects.toThrow(REFUSED);
    await expect(repos.waste.saveWasteCounter('road',{driverProfileId:'driver',truckProfileId:'truck',materialType:'',dumpLocation:'',notes:''})).rejects.toThrow(REFUSED);
    await expect(repos.schedule.createTask(s.task('road'))).rejects.toThrow(REFUSED);
    await expect(repos.pavement.saveCalculation(s.pavementDraft('road'))).rejects.toThrow(REFUSED);
    await expect(repos.walls.saveWall(s.wallDraft('road','Wall'))).rejects.toThrow(REFUSED);
    await expect(repos.walls.createConstructionSection({projectId:'road',name:'S',location:'',description:''})).rejects.toThrow(REFUSED);
    await expect(repos.workspace.createIssue('road',{title:'Crack',description:'',priority:'Normal',dueDate:''})).rejects.toThrow(REFUSED);
    await expect(repos.workspace.addProjectPhoto('road','file://a.jpg','')).rejects.toThrow(REFUSED);
    // DEC-590 (A). The main project keeps + Add target for its own Quantity Targets; every other new record is still refused.
    expect((await s.item('road')).projectId).toBe('road');
    await expect(repos.attendance.saveEntry(DAY,{type:'person',id:'driver'},[road])).rejects.toThrow(REFUSED);
    for(const table of ['loads','quarry_purchases','fuel_movements','daily_project_reports','waste_dumps','schedule_tasks','walls','project_issues','daily_attendance'])
      expect(s.db.raw.prepare(`SELECT COUNT(*) count FROM ${table}`).get()).toEqual({count:0});

    const load=await s.load(sub);
    expect(load).toMatchObject({projectName:NAME,subProjectName:'Location A',projectLocation:'North side'});
    const purchase=await repos.quarry.confirmPurchase(s.supplierDraft(sub));
    expect(purchase.projectName).toBe(NAME);
    expect((await repos.quarry.incrementPurchase(purchase.id,5)).projectName).toBe(NAME);
    expect((await repos.fuel.recordFill(s.fillDraft(sub))).projectName).toBe(NAME);
    expect((await repos.quick.save({...emptyQuickTextDraft,projectId:sub,message:'Hi'})).projectName).toBe(NAME);
    await repos.reports.saveReport(s.report(sub));
    expect((await repos.waste.addWasteDump(sub)).projectName).toBe(NAME);
    const counter=await repos.waste.saveWasteCounter(sub,{driverProfileId:'driver',truckProfileId:'truck',materialType:'',dumpLocation:'',notes:''});
    expect((await repos.waste.addWasteDumpFromCounter(counter.id)).projectName).toBe(NAME);
    expect((await repos.schedule.createTask(s.task(sub))).projectName).toBe(NAME);
    expect((await repos.pavement.saveCalculation(s.pavementDraft(sub))).projectName).toBe(NAME);
    const section=await repos.walls.createConstructionSection({projectId:sub,name:'S',location:'',description:''});
    const foundation=await repos.walls.createFoundation(s.foundationDraft(sub,section.id,'F1'));
    expect((await repos.walls.saveWall(s.wallDraft(sub,'Wall',foundation.id))).projectName).toBe(NAME);
    await repos.workspace.createIssue(sub,{title:'Crack',description:'',priority:'Normal',dueDate:''});
    await repos.workspace.addProjectPhoto(sub,'file://a.jpg','');
    await s.item(sub);
    const entry=await repos.attendance.saveEntry(DAY,{type:'person',id:'driver'},[{type:'project',id:sub,name:''}]);
    expect(entry.places[0]!.name).toBe(NAME);

    // No list shows the location alone.
    expect((await repos.loads.getSetupOptions()).projects.map(value=>value.name)).toContain(NAME);
    expect((await repos.quarry.getSetup()).projects.map(value=>value.name)).toContain(NAME);
    expect((await repos.fuel.getSetup()).projects.map(value=>value.name)).toContain(NAME);
    expect((await repos.bitumen.getFillSetup()).projects.map(value=>value.name)).toContain(NAME);
    expect((await repos.quick.getSetup()).projects.map(value=>value.name)).toContain(NAME);
    expect((await repos.reports.getSetup()).projects.map(value=>value.name)).toContain(NAME);
    expect((await repos.waste.getSetup()).projects.map(value=>value.name)).toContain(NAME);
    expect((await repos.schedule.getSetup()).projects.map(value=>value.name)).toContain(NAME);
    expect((await repos.pavement.getSetup()).projects.map(value=>value.name)).toContain(NAME);
    expect((await repos.walls.getSetup()).projects.map(value=>value.name)).toContain(NAME);
    expect((await repos.attendance.getSetup(DAY)).projects.map(value=>value.name)).toContain(NAME);
    expect((await repos.days.listIssues(DAY))[0]!.projectName).toBe(NAME);
    expect((await repos.days.listDailyReports(DAY))[0]!.projectName).toBe(NAME);
    expect((await repos.waste.listWasteHistory(DAY,DAY))[0]!.projectName).toBe(NAME);
    const found=await repos.workspace.search('Mountain Road');
    for(const kind of ['Daily Report','Waste Dump','Schedule','Pavement Calculation','Wall','Project Issue'])
      expect(found.find(value=>value.kind===kind)?.subtitle).toContain(NAME);
    expect(found.filter(value=>value.kind==='Project').map(value=>value.title).sort()).toEqual(['Mountain Road',NAME]);
    const business=JSON.stringify(await repos.business.getReportData());
    expect(business).toContain(NAME);
    expect(business).not.toContain('"Location A"');
    const filters=emptyCompanyTotalsFilters();
    expect(JSON.stringify(await repos.totals.getCompanyLoadTotals(filters))).toContain(NAME);
    await repos.reports.saveReport({...s.report(sub,'2026-12-13'),materials:[{itemId:'sand',itemName:'Sand',movement:'used',quantity:3,unitId:'unit_ton',unitSymbol:'t'}] as never});
    expect((await repos.totals.listUsageRecords(filters))[0]!.projectName).toBe(NAME);
    expect(JSON.stringify(await repos.totals.getCompanyTotals(filters))).toContain(NAME);
  });
});

describe('General records made before the first sub-project',()=>{
  it('can still be corrected on the main project, and what is built on them still works',async()=>{
    const s=await setup(),{repos}=s;
    const load=await s.load('road');
    expect(load).toMatchObject({projectName:'Mountain Road',subProjectName:null});
    const purchase=await repos.quarry.confirmPurchase(s.supplierDraft('road'));
    const fill=await repos.fuel.recordFill(s.fillDraft('road'));
    const report=await repos.reports.saveReport(s.report('road'));
    const task=await repos.schedule.createTask(s.task('road'));
    const pavement=await repos.pavement.saveCalculation(s.pavementDraft('road'));
    const section=await repos.walls.createConstructionSection({projectId:'road',name:'S',location:'',description:''});
    const foundation=await repos.walls.createFoundation(s.foundationDraft('road',section.id,'F1'));
    const counter=await repos.waste.saveWasteCounter('road',{driverProfileId:'driver',truckProfileId:'truck',materialType:'',dumpLocation:'',notes:''});
    await repos.attendance.saveEntry(DAY,{type:'person',id:'driver'},[{type:'project',id:'road',name:''}]);
    const sub=await s.addSub();

    const corrected=await repos.loads.correctLoad(load.id,{...correctionBaseline(load),notes:'Fixed',correctionReason:'Note'});
    expect(corrected).toMatchObject({projectName:'Mountain Road',subProjectName:null,notes:'Fixed'});
    const supplierDraft=s.supplierDraft('road',{quantityCubicMetres:'13'});
    expect((await repos.quarry.correctPurchase(purchase.id,{...supplierDraft,correctionReason:'Qty'})).projectName).toBe('Mountain Road');
    await repos.quarry.cancelPurchase(purchase.id,'Wrong');
    expect((await repos.quarry.reactivatePurchase(purchase.id,{...supplierDraft,correctionReason:'Back'})).status).toBe('Active');
    await expect(repos.quarry.incrementPurchase(purchase.id,5)).rejects.toThrow(REFUSED);
    expect((await repos.fuel.correctFill(fill.id,{...s.fillDraft('road','41'),correctionReason:'Qty'})).projectName).toBe('Mountain Road');
    expect((await repos.reports.saveReport({...s.report('road'),id:report.id,workDescription:'Edited'})).workDescription).toBe('Edited');
    expect((await repos.schedule.updateTask(task.id,s.task('road','Edited'))).title).toBe('Edited');
    expect((await repos.pavement.saveCalculation(s.pavementDraft('road','Edited'),pavement.id)).name).toBe('Edited');
    const wall=await repos.walls.saveWall(s.wallDraft('road','Wall',foundation.id));
    expect((await repos.walls.saveWall(s.wallDraft('road','Edited wall'),wall.id)).projectName).toBe('Mountain Road');
    await repos.walls.createFoundation(s.foundationDraft('road',section.id,'F2'));
    await repos.waste.saveWasteCounter('road',{driverProfileId:'driver',truckProfileId:'truck',materialType:'Soil',dumpLocation:'',notes:''},counter.id);
    await expect(repos.waste.addWasteDumpFromCounter(counter.id)).rejects.toThrow(REFUSED);
    const entry=await repos.attendance.saveEntry(DAY,{type:'person',id:'driver'},[{type:'project',id:'road',name:''},{type:'project',id:sub,name:''}]);
    expect(entry.places.map(value=>value.name)).toEqual(['Mountain Road',NAME]);

    // Moving a General load to a location names it.
    const moved=await repos.loads.correctLoad(load.id,{...correctionBaseline(corrected),projectId:sub,correctionReason:'Location'});
    expect(moved).toMatchObject({projectName:NAME,subProjectName:'Location A'});
  });
});
