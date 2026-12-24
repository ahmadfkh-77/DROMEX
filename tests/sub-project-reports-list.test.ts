import {afterEach,describe,expect,it} from 'vitest';

import {SqliteLoadRepository} from '../src/data/repositories/SqliteLoadRepository';
import {SqliteProjectReportRepository} from '../src/data/repositories/SqliteProjectReportRepository';
import {emptyDailyReport} from '../src/domain/projectReports';
import {recordsDatabase} from './support/recordFixtures';
import type {SqliteTestDatabase} from './support/sqliteTestDatabase';

/** Step D (D6): the Project Reports list of a main project also lists every location's reports. */
const databases:SqliteTestDatabase[]=[];
afterEach(()=>{for(const database of databases.splice(0))database.close();});

async function fixture(){
  const {db}=await recordsDatabase(databases);
  const loads=new SqliteLoadRepository(db as never),reports=new SqliteProjectReportRepository(db as never);
  const report=(projectId:string,workDate:string,text:string)=>reports.saveReport({...emptyDailyReport(projectId),workDate,workDescription:text});
  await report('road','2026-12-10','own');
  await report('other','2026-12-12','other project');
  const a=(await loads.createSubProject('road',{name:'Location A',location:'North',startDate:'2026-09-01'})).id;
  const b=(await loads.createSubProject('road',{name:'Location B',location:'South',startDate:'2026-09-01'})).id;
  const z=(await loads.createSubProject('road',{name:'Location Z',location:'East',startDate:'2026-09-01'})).id;
  await report(a,'2026-12-14','A');await report(b,'2026-12-13','B');await report(z,'2026-12-15','Z');
  db.raw.prepare('UPDATE projects SET is_archived=1 WHERE id=?').run(z);
  return {reports,a,b};
}

describe('Project Reports list on a main project',()=>{
  it('lists the family newest first, once each, leaving out other projects and archived locations',async()=>{
    const {reports,a,b}=await fixture();
    const family=await reports.listReports('road','family');
    expect(family.map(value=>[value.projectId,value.workDescription])).toEqual([[a,'A'],[b,'B'],['road','own']]);
  });
  it('keeps the default and a location exactly as before',async()=>{
    const {reports,a}=await fixture();
    expect((await reports.listReports('road')).map(value=>value.workDescription)).toEqual(['own']);
    expect((await reports.listReports('road','own')).map(value=>value.workDescription)).toEqual(['own']);
    for(const scope of ['own','family'] as const)expect((await reports.listReports(a,scope)).map(value=>value.workDescription)).toEqual(['A']);
  });
});
