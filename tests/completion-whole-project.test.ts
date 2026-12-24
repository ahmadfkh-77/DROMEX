import {readFileSync} from 'node:fs';
import {afterEach,describe,expect,it} from 'vitest';

import {SqliteLoadRepository} from '../src/data/repositories/SqliteLoadRepository';
import {SqliteProjectReportRepository} from '../src/data/repositories/SqliteProjectReportRepository';
import {completionFileName,completionNotReadyText,completionPlaces,completionReadiness} from '../src/domain/projectCompletionScope';
import {MAIN_OWN_RECORDS_LABEL} from '../src/domain/projectPlace';
import {emptyDailyReport} from '../src/domain/projectReports';
import {buildProjectCompletionHtml} from '../src/services/projectCompletionTemplate';
import {recordsDatabase} from './support/recordFixtures';
import type {SqliteTestDatabase} from './support/sqliteTestDatabase';

/** Step D. The Completed Project PDF of a main project covers the whole project once everything is completed. */
const databases:SqliteTestDatabase[]=[];
afterEach(()=>{for(const database of databases.splice(0))database.close();});

describe('completion readiness and file names',()=>{
  it('is ready only when the main project and every location are completed',()=>{
    expect(completionReadiness({name:'Main',status:'completed'},[{name:'A',status:'completed'}])).toEqual({ready:true,waiting:[]});
    const waiting=completionReadiness({name:'Main',status:'active'},[{name:'A',status:'completed'},{name:'B',status:'active'}]);
    expect(waiting).toEqual({ready:false,waiting:['B','the main project']});
    expect(completionNotReadyText(waiting.waiting)).toBe('Not ready: B and the main project are still active. Complete them first, or open a completed location on its own.');
    expect(completionNotReadyText(['Location B'])).toBe('Not ready: Location B is still active. Complete it first, or open a completed location on its own.');
    expect(completionNotReadyText([])).toBe('');
  });
  it('names the files: plain projects as before, whole project and location with the main project',()=>{
    expect(completionFileName({name:'Sample Towers'},{kind:'plain'})).toBe('Completed-Project-Sample-Towers.pdf');
    expect(completionFileName({name:'Sample Towers'},{kind:'whole'})).toBe('DROMEX-Full-Project-Report-Sample-Towers.pdf');
    expect(completionFileName({name:'Location A'},{kind:'location',mainName:'Sample Towers'})).toBe('DROMEX-Full-Project-Report-Sample-Towers-Location-A.pdf');
  });
  it('lists locations first and the main project last, only when it has records',()=>{
    const locations=[{id:'a',name:'Location A'},{id:'b',name:'Location B'}];
    expect(completionPlaces('m',MAIN_OWN_RECORDS_LABEL,locations,false).order).toEqual(['a','b']);
  const places=completionPlaces('m',MAIN_OWN_RECORDS_LABEL,locations,true);
    expect(places.order).toEqual(['a','b','m']);
    expect([places.labelOf('a'),places.labelOf('m')]).toEqual(['Location A',MAIN_OWN_RECORDS_LABEL]);
  });
});

async function fixture(){
  const {db,companyLoad}=await recordsDatabase(databases);
  const loads=new SqliteLoadRepository(db as never),reports=new SqliteProjectReportRepository(db as never);
  const report=(projectId:string,workDate:string,text:string)=>reports.saveReport({...emptyDailyReport(projectId),workDate,workDescription:text});
  await report('road','2026-12-13','Work main');
  const a=(await loads.createSubProject('road',{name:'Location A',location:'North',startDate:'2026-09-01'})).id;
  const b=(await loads.createSubProject('road',{name:'Location B',location:'South',startDate:'2026-09-01'})).id;
  const z=(await loads.createSubProject('road',{name:'Location Z',location:'East',startDate:'2026-09-01'})).id;
  await report(a,'2026-12-14','Work A');await report(b,'2026-12-14','Work B');await report(z,'2026-12-15','Work Z');
  companyLoad('sand',{project:a,day:'2026-12-14'});companyLoad('sand',{project:b,day:'2026-12-14'});companyLoad('sand',{project:'other',day:'2026-12-14'});companyLoad('sand',{project:z,day:'2026-12-15'});
  db.raw.exec('PRAGMA foreign_keys=OFF');
  const dump=(id:string,project:string)=>db.raw.prepare("INSERT INTO waste_dumps (id,project_id,work_date,dumped_at,status,created_at,updated_at) VALUES (?,?,?,?,'Active','2026-12-14T09:00:00','2026-12-14T09:00:00')").run(id,project,'2026-12-14','2026-12-14T09:00:00');
  dump('w1',a);dump('w2',b);dump('w3','other');dump('w4',z);
  db.raw.prepare('UPDATE projects SET is_archived=1 WHERE id=?').run(z);
  return {reports,a,b,z};
}

describe('whole-project completion data',()=>{
  it('reads loads and dumps of the whole family, with their project, leaving out other and archived projects',async()=>{
    const {reports,a,b}=await fixture();
    const loads=await reports.listProjectLoads('road','family'),waste=await reports.listProjectWasteDumps('road','family');
    expect(loads.map(value=>value.projectId).sort()).toEqual([a,b].sort());
    expect(waste.map(value=>value.projectId).sort()).toEqual([a,b].sort());
  });
  it('keeps the default and a location exactly as before',async()=>{
    const {reports,a}=await fixture();
    expect(await reports.listProjectLoads('road')).toEqual([]);
    expect((await reports.listProjectLoads(a)).map(value=>value.projectId)).toEqual([a]);
    expect((await reports.listProjectWasteDumps(a,'own')).map(value=>value.projectId)).toEqual([a]);
  });
});

describe('whole-project completion PDF',()=>{
  const project={id:'m',name:'Sample Towers',location:'Beirut',status:'completed'} as never;
  const company={name:'DROMEX',logoUri:null,address:'',phone:'',email:''} as never;
  const report=(projectId:string,workDate:string)=>({...emptyDailyReport(projectId),id:`r_${projectId}_${workDate}`,workDate,workDescription:`Work ${projectId}`,photos:[]}) as never;
  const load=(projectId:string,workDate:string,number:string)=>({id:number,projectId,workDate,transactionNumber:number,loadNumber:null,itemName:'Base',quantity:10,unitSymbol:'t',driverName:'Omar',truckPlate:'B1'}) as never;
  const dump=(projectId:string,workDate:string)=>({id:`d_${projectId}`,projectId,workDate,dumpedAt:`${workDate}T09:00:00`,materialType:'Soil',dumpLocation:'Pit',truckPlate:null,driverName:null,notes:null}) as never;
  const escapedMain=MAIN_OWN_RECORDS_LABEL.replace("'",'&#39;');
  const places=completionPlaces('m',MAIN_OWN_RECORDS_LABEL,[{id:'a',name:'Location A'},{id:'b',name:'Location B'}],true);
  const html=buildProjectCompletionHtml(project,[report('a','2026-12-14'),report('b','2026-12-14'),report('m','2026-12-13')],[load('a','2026-12-14','TX-1'),load('b','2026-12-14','TX-2')],[dump('a','2026-12-14')],company,null,[{workDate:'2026-12-14',projectId:'b',src:'data:x'}],undefined,places);
  it('adds the Locations table with totals, a location chip on each day, and location columns',()=>{
    expect(html).toContain('<h3>Locations</h3>');
    expect(html).toContain('Whole project</td>');
    expect(html).toContain('<span class="place-chip">Location A</span>');
    expect(html).toContain(`<span class="place-chip">${escapedMain}</span>`);
    expect(html).toContain('<th>Project place</th>');
    expect(html).toContain('Whole project &middot; 2 locations');
  });
  it('lists each day with only its own location\'s loads, and keeps the main project\'s day first by date',()=>{
    const days=html.split('<article class="day-card">').slice(1);
    expect(days).toHaveLength(3);
    expect(days[0]).toContain(escapedMain);
    expect(days[1]).toContain('Location A');expect(days[1]).toContain('1 load</span>');expect(days[1]).toContain('0 photos');
    expect(days[2]).toContain('Location B');expect(days[2]).toContain('1 photo</span>');
  });
  it('prints exactly as before when no places are given',()=>{
    const plain=buildProjectCompletionHtml(project,[report('m','2026-12-13')],[load('m','2026-12-13','TX-3')],[],company,null,[]);
    expect(plain).not.toContain('place-chip">');
    expect(plain).not.toContain('<h3>Locations</h3>');
    expect(plain).not.toContain('Project place');
  });
});

describe('Reports screen wiring',()=>{
  it('names locations and the location file by their bare name, not "Main · Location"',()=>{
    const source=readFileSync('src/ui/screens/ReportsScreen.tsx','utf8');
    expect(source).toContain("completionFileName({ name: tree.byId.get(project.id)?.name ?? project.name }");
    expect(source).toContain(".map(bare)");
    expect(source).toContain("tree.byId.get(value.id)?.name??value.name");
  });
});
