import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';

import {DATABASE_VERSION,migrateDatabase} from '../src/data/database/migrations';
import {SqliteLoadRepository} from '../src/data/repositories/SqliteLoadRepository';
import {SqliteTestDatabase,migratedDatabaseWithProject} from './support/sqliteTestDatabase';

/** DEC-585. A sub-project is a projects row that names its main project; one level only, same customer. */
const databases:SqliteTestDatabase[]=[];
beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-12-14T10:00:00'));});
afterEach(()=>{vi.useRealTimers();for(const database of databases.splice(0))database.close();});

async function setup(){
  const db=await migratedDatabaseWithProject(databases);
  const loads=new SqliteLoadRepository(db as never);
  const add=(name:string,startDate='2026-09-01',parent='road')=>loads.createSubProject(parent,{name,location:'North side',startDate});
  return {db,loads,add};
}

describe('migration 72',()=>{
  it('adds an empty parent column and changes nothing about existing projects',async()=>{
    const {db}=await setup();
    db.raw.exec('DROP INDEX idx_projects_parent;PRAGMA foreign_keys = OFF;ALTER TABLE projects DROP COLUMN parent_project_id;PRAGMA user_version = 71;');
    const before=db.raw.prepare("SELECT * FROM projects WHERE id='road'").get() as object;
    await migrateDatabase(db as never);
    expect(DATABASE_VERSION).toBeGreaterThanOrEqual(72);
    expect(db.raw.prepare("SELECT * FROM projects WHERE id='road'").get()).toEqual({...before,parent_project_id:null});
  });
});

describe('sub-projects',()=>{
  it('copies the customer, keeps the main project and lists both',async()=>{
    const {loads,add}=await setup();
    const created=await add('  Location   A ');
    expect(created.name).toBe('Location A');
    expect(created.customerId).toBe('customer');
    expect(created.parentProjectId).toBe('road');
    const all=await loads.listProjects();
    expect(all.find(value=>value.id===created.id)?.parentProjectId).toBe('road');
    expect(all.find(value=>value.id==='road')?.parentProjectId).toBe(null);
  });

  it('refuses a repeated name, a second level, and a start before the main project',async()=>{
    const {add}=await setup();
    const first=await add('Location A');
    await expect(add('location a')).rejects.toThrow('already has a sub-project');
    await expect(add('Inner','2026-09-02',first.id)).rejects.toThrow('cannot have its own');
    await expect(add('Early','2026-07-01')).rejects.toThrow("before the main project's start date");
    await expect(add('Future','2027-01-01')).rejects.toThrow('future');
  });

  it('keeps the dates and status of the two levels consistent',async()=>{
    const {loads,add}=await setup();
    const child=await add('Location A','2026-09-01');
    await expect(loads.updateProjectStartDate('road','2026-09-05')).rejects.toThrow('Location A');
    await expect(loads.updateProjectStartDate(child.id,'2026-07-01')).rejects.toThrow('main project');
    await expect(loads.updateProjectStatus('road','completed')).rejects.toThrow('Location A');
    await loads.updateProjectStatus(child.id,'completed');
    await loads.updateProjectStatus('road','completed');
    await expect(loads.updateProjectStatus(child.id,'active')).rejects.toThrow('main project');
    await expect(add('Location B')).rejects.toThrow('Reactivate the main project');
  });

  it('keeps names unique when a sub-project is renamed',async()=>{
    const {loads,add}=await setup();
    await add('Location A');
    const second=await add('Location B');
    await expect(loads.updateProjectInformation(second.id,{name:' location  a ',location:'North side'})).rejects.toThrow('already has a sub-project');
    expect((await loads.updateProjectInformation(second.id,{name:'location b',location:'North side'})).name).toBe('location b');
  });
});

describe('sub-project consulting agency follows its main project (DEC-585 amendment, 2026-12-15)',()=>{
  it('a later change to the main project agency moves every sub-project to the same agency',async()=>{
    const {db,loads,add}=await setup();
    db.raw.exec(`INSERT INTO consulting_agencies (id,name_en,name_ar,name_en_key,is_active,created_at,updated_at) VALUES
      ('agency_cedar','Cedar Engineering',NULL,'cedar engineering',1,'2026-12-14','2026-12-14'),
      ('agency_oak','Oakridge Partners',NULL,'oakridge partners',1,'2026-12-14','2026-12-14');`);
    await loads.updateProjectInformation('road',{name:'Road',location:'Beirut',consultingAgencyId:'agency_cedar'});
    const a=await add('Location A');
    const b=await add('Location B');
    expect((await loads.listProjects()).find(p=>p.id===a.id)?.consultingAgencyId).toBe('agency_cedar');
    await loads.updateProjectInformation('road',{name:'Road',location:'Beirut',consultingAgencyId:'agency_oak'});
    const after=await loads.listProjects();
    expect(after.find(p=>p.id===a.id)?.consultingAgencyId).toBe('agency_oak');
    expect(after.find(p=>p.id===b.id)?.consultingAgencyId).toBe('agency_oak');
    expect(after.find(p=>p.id==='road')?.consultingAgencyId).toBe('agency_oak');
  });

  it('a sub-project agency change does not change the main project or its other sub-projects',async()=>{
    const {db,loads,add}=await setup();
    db.raw.exec(`INSERT INTO consulting_agencies (id,name_en,name_ar,name_en_key,is_active,created_at,updated_at) VALUES
      ('agency_cedar','Cedar Engineering',NULL,'cedar engineering',1,'2026-12-14','2026-12-14'),
      ('agency_oak','Oakridge Partners',NULL,'oakridge partners',1,'2026-12-14','2026-12-14');`);
    await loads.updateProjectInformation('road',{name:'Road',location:'Beirut',consultingAgencyId:'agency_cedar'});
    const a=await add('Location A');
    const b=await add('Location B');
    await loads.updateProjectInformation(a.id,{name:'Location A',location:'North side',consultingAgencyId:'agency_oak'});
    const after=await loads.listProjects();
    expect(after.find(p=>p.id===a.id)?.consultingAgencyId).toBe('agency_oak');
    expect(after.find(p=>p.id===b.id)?.consultingAgencyId).toBe('agency_cedar');
    expect(after.find(p=>p.id==='road')?.consultingAgencyId).toBe('agency_cedar');
  });
});
