import {describe,expect,it} from 'vitest';

import {MAIN_OWN_RECORDS_LABEL,type ProjectFamily} from '../src/domain/projectPlace';
import {buildWasteHistory,wasteFamilyKey,wasteFileProjectPart,type WasteHistoryRow} from '../src/domain/wasteHistory';

/** Step D (D7). Waste Dump History of a main project: its whole family in one scope, and the project in the PDF file name. */
const family:ProjectFamily={main:{id:'main',name:'Sample Towers'},locations:[{id:'a',name:'Location A'},{id:'b',name:'Location B'}],isWhole:true};
let n=0;
const row=(projectId:string,projectName:string,driver:string,extra:Partial<WasteHistoryRow>={}):WasteHistoryRow=>({
  id:`d${++n}`,projectId,projectName,projectLocation:null,workDate:'2026-12-10',dumpedAt:'2026-12-10T09:00:00.000Z',materialType:null,dumpLocation:null,truckProfileId:null,truckPlate:null,
  driverProfileId:`drv_${driver}`,driverName:driver,notes:null,status:'Active',cancellationReason:null,cancelledAt:null,createdAt:'2026-12-10T09:00:00.000Z',updatedAt:'2026-12-10T09:00:00.000Z',...extra,
} as WasteHistoryRow);
const rows=[
  row('main','Sample Towers','Omar'),
  row('b','Sample Towers · Location B','Sami'),
  row('a','Sample Towers · Location A','Omar'),row('a','Sample Towers · Location A','Omar'),
  row('a','Sample Towers · Location A','Omar',{status:'Cancelled'}),
  row('other','Harbour Road','Omar'),row('other','Harbour Road','Omar'),
  row('z','Sample Towers · Location Z','Sami'),
];
const range={fromDate:'2026-12-01',toDate:'2026-12-31'};

describe('Waste Dump History of a whole project',()=>{
  const history=buildWasteHistory(rows,range,wasteFamilyKey('main'),family);
  it('counts every location and the main project\'s own dumps once, and nothing from other projects or removed locations',()=>{
    expect(history.total).toBe(4);
    expect(history.cancelledCount).toBe(1);
    expect(history.periodDrivers.map(driver=>[driver.name,driver.count])).toEqual([['Omar',3],['Sami',1]]);
  });
  it('lists the locations in project order and the main project\'s own records last, under their one label',()=>{
    expect(history.periodProjects.map(block=>[block.projectName,block.total])).toEqual([['Sample Towers · Location A',2],['Sample Towers · Location B',1],[MAIN_OWN_RECORDS_LABEL,1]]);
    expect(history.days[0]!.projects.map(block=>block.projectName).at(-1)).toBe(MAIN_OWN_RECORDS_LABEL);
    expect(history.periodProjects.reduce((sum,block)=>sum+block.total,0)).toBe(history.total);
  });
  it('leaves the single-place scopes exactly as they were',()=>{
    const one=buildWasteHistory(rows,range,'project:a');
    expect(one.total).toBe(2);
    expect(one.periodProjects.map(block=>block.projectName)).toEqual(['Sample Towers · Location A']);
    expect(buildWasteHistory(rows,range,'project:a',family)).toEqual(one);
    expect(buildWasteHistory(rows,range).total).toBe(7);
    // The same family key without that family does nothing special.
    expect(buildWasteHistory(rows,range,wasteFamilyKey('main'),null).total).toBe(0);
  });
});

describe('the Waste Dump History file name',()=>{
  it('carries the project, a location as "Main · Location", and nothing for all locations or a company site',()=>{
    expect(`DROMEX-Waste-Dump-History-${wasteFileProjectPart('Sample Towers · Location A')}2026-03-01.pdf`).toBe('DROMEX-Waste-Dump-History-Sample-Towers-Location-A-2026-03-01.pdf');
    expect(`DROMEX-Waste-Dump-History-${wasteFileProjectPart('Harbour Road')}all.pdf`).toBe('DROMEX-Waste-Dump-History-Harbour-Road-all.pdf');
    expect(`DROMEX-Waste-Dump-History-${wasteFileProjectPart('Sample Towers')}2026-03-01.pdf`).toBe('DROMEX-Waste-Dump-History-Sample-Towers-2026-03-01.pdf');
    expect(`DROMEX-Waste-Dump-History-${wasteFileProjectPart(null)}2026-03-01.pdf`).toBe('DROMEX-Waste-Dump-History-2026-03-01.pdf');
    expect(wasteFileProjectPart('')).toBe('');
  });
  it('is built from the chosen scope in the view, and still ends in .pdf',()=>{
    const view=require('node:fs').readFileSync('src/ui/components/WasteHistoryView.tsx','utf8') as string;
    expect(view).toContain('wasteFileProjectPart(fileProject)');
    expect(view).toContain("range.fromDate}.pdf`");
  });
});
