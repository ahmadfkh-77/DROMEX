import {strFromU8,unzipSync} from 'fflate';
import {afterEach,describe,expect,it} from 'vitest';

import {SqliteBusinessReportRepository} from '../src/data/repositories/SqliteBusinessReportRepository';
import {emptyBusinessReportFilters,filterBusinessReportData,type BusinessReportData,type BusinessReportKind,type WorkbookRow} from '../src/domain/businessReports';
import {MAIN_OWN_RECORDS_LABEL} from '../src/domain/projectPlace';
import {buildBusinessWorkbook,sheetsForBusinessReport} from '../src/services/businessWorkbook';
import {recordsDatabase} from './support/recordFixtures';
import {SEED_TIME,type SqliteTestDatabase} from './support/sqliteTestDatabase';

/** Step D, phase D9 (answer 5). Business Excel groups locations under their main project. */
const databases:SqliteTestDatabase[]=[];
afterEach(()=>{for(const database of databases.splice(0))database.close();});

const MAIN='Sample "Towers" أبراج';
const A=`${MAIN} · موقع "أ"`,B=`${MAIN} · موقع "ب"`;
/** Site addresses sort opposite to the location names, so ordering by address would be caught. */
const SITES:Record<string,string>={loc_a:'Zahle',loc_b:'Byblos',loc_c:'Site'};
const PLACE_KEYS=['Main Project ID','Main Project','Location'];

async function fixture(){
  const {db,companyLoad,supplierLoad,report}=await recordsDatabase(databases);
  db.raw.exec("INSERT OR REPLACE INTO company_settings (id,company_name,updated_at) VALUES ('company','DROMEX','2026-09-01')");
  db.raw.prepare("UPDATE projects SET name=? WHERE id='road'").run(MAIN);
  const sub=(id:string,name:string,archived=0)=>db.raw.prepare(`INSERT INTO projects (id,customer_id,name,location,status,start_date,created_at,updated_at,is_archived,parent_project_id) VALUES (?,'customer',?,?,'active','2026-08-01',?,?,?,'road')`).run(id,name,SITES[id]!,SEED_TIME,SEED_TIME,archived);
  sub('loc_b','موقع "ب"');sub('loc_a','موقع "أ"');sub('loc_c','Removed',1);
  companyLoad('sand',{project:'road',quantity:7,priceCents:1000});
  companyLoad('sand',{project:'loc_b',quantity:4});
  companyLoad('sand',{project:'loc_a',quantity:10,priceCents:1000});companyLoad('sand',{project:'loc_a',quantity:2.5});companyLoad('concrete',{project:'loc_a',quantity:5,unit:'m³'});
  companyLoad('sand',{project:'loc_a',quantity:40,status:'Cancelled'});
  companyLoad('sand',{project:'loc_c',quantity:70});companyLoad('sand',{project:'other',quantity:99,priceCents:1000});
  supplierLoad('sand',{project:'loc_a',quantity:12,unit:'m³'});supplierLoad('gravel',{project:'road',quantity:8,unit:'m³'});
  report('loc_a','2026-08-10',[{itemId:'sand',itemName:'Sand',unitId:'unit_ton',unitSymbol:'t',quantity:9,movement:'used'}]);
  report('other','2026-08-10',[]);
  const data=await new SqliteBusinessReportRepository(db as never).getReportData();
  return {db,data};
}

const sheet=(data:BusinessReportData,kind:BusinessReportKind,name:string)=>sheetsForBusinessReport(kind,data).find(value=>value.name===name)!;
const lastKeys=(row:WorkbookRow)=>Object.keys(row).slice(-3);

describe('Business Excel with sub-projects',()=>{
  it('appends the place cells at the end of every per-record sheet of every workbook',async()=>{
    const {data}=await fixture();
    const perRecord:[BusinessReportKind,string[]][]=[
      ['loads',['Loads and Sales']],['quarry',['Purchase Details']],['fuel',['Movement Details']],
      ['projects',['Project Loads','Supplier Loads','Daily Report Index','Materials Summary']],
      ['analysis',['Loads and Sales','Supplier Loads','Daily Reports','Materials Summary']],
    ];
    for(const [kind,names] of perRecord)for(const name of names)for(const row of sheet(data,kind,name).rows)expect(lastKeys(row),name).toEqual(PLACE_KEYS);
    // Project Summary keeps its own site `Location` column and gains only the two main-project cells.
    const summary=sheet(data,'projects','Project Summary').rows;
    for(const row of summary){expect(Object.keys(row).slice(-2)).toEqual(['Main Project ID','Main Project']);expect(row.Location).toBe(({other:'Tyre',road:'Aley',...SITES} as Record<string,string>)[String(row['Project ID'])]);}
    expect(summary.filter(row=>row['Main Project ID']==='road').map(row=>row['Project ID'])).toEqual(['loc_a','loc_b','road']);
    expect(sheet(data,'loads','Summary').rows.find(row=>row.Metric==='Confirmed loads')?.Value).toBe(data.loads.length);
  });

  it('labels and sorts locations, the main project\'s own records last; other projects stay empty',async()=>{
    const {data}=await fixture();
    const rows=sheet(data,'loads','Loads and Sales').rows;
    expect(rows).toHaveLength(data.loads.length);
    const family=rows.filter(row=>row['Main Project ID']==='road');
    expect(family.map(row=>row.Location)).toEqual([A,A,A,A,B,MAIN_OWN_RECORDS_LABEL]);
    expect(family.every(row=>row['Main Project']===MAIN)).toBe(true);
    for(const row of rows.filter(row=>row['Project ID']==='other'||row['Project ID']==='loc_c'))expect(PLACE_KEYS.map(key=>row[key])).toEqual([null,null,null]);
  });

  it('adds Project Groups subtotals per location and project, never across units or sources',async()=>{
    const {data}=await fixture();
    const groups=sheet(data,'loads','Project Groups').rows;
    const line=(level:string,location:string|null,item:string,unit:string)=>groups.find(row=>row.Level===level&&row.Location===location&&String(row.Item).toLowerCase()===item&&row.Unit===unit);
    expect(line('Location',A,'sand','t')).toMatchObject({Records:2,Quantity:12.5,'Unpriced Records':1,'Main Project':MAIN});
    expect(line('Location',A,'concrete','m³')).toMatchObject({Records:1,Quantity:5,'Final Total USD':null});
    expect(line('Location',MAIN_OWN_RECORDS_LABEL,'sand','t')).toMatchObject({Quantity:7});
    const whole=groups.find(row=>row.Level==='Project'&&row['Main Project ID']==='road'&&row.Unit==='t')!;
    const parts=groups.filter(row=>row.Level==='Location'&&row.Unit==='t');
    expect(whole.Quantity).toBe(parts.reduce((sum,row)=>sum+Number(row.Quantity),0));
    expect(whole.Quantity).toBe(23.5);
    expect(whole['Final Total USD']).toBe(parts.reduce((sum,row)=>sum+Number(row['Final Total USD']??0),0));
    const plain=String(data.projects.find(row=>row['Project ID']==='other')!.Project);
    // A project without sub-projects: project level only, its name in Location. The archived sub-project (70 t) is in no group.
    expect(groups.filter(row=>row['Main Project ID']===null).map(row=>[row.Level,row['Main Project'],row.Location,row.Quantity])).toEqual([['Project',null,plain,99]]);
    expect(groups.some(row=>row.Quantity===70)).toBe(false);
    const both=sheet(data,'analysis','Project Groups').rows;
    expect(new Set(both.map(row=>row.Source))).toEqual(new Set(['Company loads','Supplier loads']));
    expect(both.find(row=>row.Source==='Supplier loads'&&row.Level==='Location'&&row.Location===A)).toMatchObject({Unit:'m³',Quantity:12});
    expect(sheet(data,'analysis','Data Dictionary').rows.map(row=>row.Sheet)).toEqual(expect.arrayContaining(['Project Groups','Main Project ID, Main Project, Location']));
  });

  it('keeps the family when filtering by the main project',async()=>{
    const {data}=await fixture();
    const filtered=filterBusinessReportData(data,{...emptyBusinessReportFilters,projectId:'road'});
    expect(new Set(filtered.loads.map(row=>row['Project ID']))).toEqual(new Set(['road','loc_a','loc_b']));
    expect(filtered.quarryPurchases).toHaveLength(2);expect(filtered.dailyReports).toHaveLength(1);
    expect(filtered.activeFilters).toContainEqual({Filter:'Project',Value:`${MAIN} · Locations: موقع "أ", موقع "ب"`});
    const one=filterBusinessReportData(data,{...emptyBusinessReportFilters,projectId:'loc_a'});
    expect(new Set(one.loads.map(row=>row['Project ID']))).toEqual(new Set(['loc_a']));
  });

  it('leaves a workbook without sub-projects with the same sheets and order',async()=>{
    const {data}=await fixture();
    const only=filterBusinessReportData(data,{...emptyBusinessReportFilters,projectId:'other'});
    expect(sheetsForBusinessReport('loads',only).map(value=>value.name)).not.toContain('Project Groups');
    expect(sheet(only,'loads','Loads and Sales').rows).toEqual(only.loads);
  });

  it('writes Arabic headers and labels, and escapes quoted names',async()=>{
    const {data}=await fixture();
    const sheets=sheetsForBusinessReport('quarry',data,'ar');
    const details=sheets.find(value=>value.name==='تفاصيل المشتريات')!.rows[0]!;
    expect(Object.keys(details).slice(-3)).toEqual(['معرف المشروع الرئيسي','المشروع الرئيسي','الموقع']);
    // A stored value that only happens to read "Project" is not translated.
    expect(details['Destination Type']).toBe('Project');
    const groups=sheets.find(value=>value.name==='مجموعات المشاريع')!.rows;
    expect(new Set(groups.map(row=>row['المستوى']))).toEqual(new Set(['الموقع','المشروع']));
    expect(groups.some(row=>row['الموقع']==='سجلات المشروع الرئيسي نفسه')).toBe(true);
    const files=unzipSync(buildBusinessWorkbook('quarry',data,'ar'));
    const xml=Object.entries(files).filter(([path])=>path.startsWith('xl/worksheets/sheet')).map(([,bytes])=>strFromU8(bytes)).join('');
    expect(xml).toContain('Sample &quot;Towers&quot; أبراج · موقع &quot;أ&quot;');
    expect(xml).not.toContain('Sample "Towers"');
  });
});
