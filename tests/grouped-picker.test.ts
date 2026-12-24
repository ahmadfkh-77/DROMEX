import {describe,expect,it} from 'vitest';

import {fillDriverForTruck,lastTripDetail} from '../src/domain/receiptCrew';
import {buildGroupIndex,emptyGroupIndex,filterOptionGroups,groupOfRecord,presenceRecordId,sectionRecords} from '../src/domain/groupedPicker';

/** DEC-563. How pickers put records under group headings, and when they stay flat as before. */
const heading=(id:string,name:string,belongsTo:'driver'|'operator'|'truck'|'machine')=>({id,name,belongsTo});
const index=buildGroupIndex({
  // Display order puts the operator group first; pickers follow the Directories screen: Drivers, then Operators.
  people:[{group:heading('op','Day operators','operator'),records:[{id:'p3'}]},{group:heading('co','Company drivers','driver'),records:[{id:'p1'}]},{group:heading('out','Outside drivers','driver'),records:[{id:'p2'}]},{group:null,records:[{id:'p4'}]}],
  trucks:[{group:heading('tip','Tippers','truck'),records:[{id:'t1'},{id:'t2'}]},{group:null,records:[{id:'t3'}]}],
  machines:[{group:null,records:[{id:'m1'}]}],
});
const options=(...ids:string[])=>ids.map(id=>({id}));
const shape=(sections:ReturnType<typeof sectionRecords<{id:string}>>)=>sections?.map(section=>[section.label,section.eyebrow,section.records.map(record=>record.id)]);

describe('group sections',()=>{
  it('orders headings Drivers then Operators, keeps record order, hides empty headings and puts No group last',()=>{
    expect(shape(sectionRecords(options('p4','p3','p2','p1'),index,'person'))).toEqual([
      ['Company drivers','DRIVERS',['p1']],['Outside drivers','DRIVERS',['p2']],['Day operators','OPERATORS',['p3']],['No group','NOT GROUPED',['p4']]]);
    expect(shape(sectionRecords(options('p1'),index,'person'))).toEqual([['Company drivers','DRIVERS',['p1']]]);
    expect(groupOfRecord(index,'truck','t2')?.name).toBe('Tippers');
    expect(groupOfRecord(index,'truck','t3')).toBeNull();
  });

  it('stays flat when there are no groups, or none of the offered records is in one',()=>{
    expect(sectionRecords(options('p1','p2'),emptyGroupIndex,'person')).toBeNull();
    expect(sectionRecords(options('m1'),index,'machine')).toBeNull();
    expect(sectionRecords(options('p4'),index,'person')).toBeNull();
    expect(sectionRecords([],index,'truck')).toBeNull();
  });

  it('puts pinned records first, in the pinned order, and does not repeat them below',()=>{
    const pinned={id:'today',label:'Used today',eyebrow:'TODAY',restLabel:'All other trucks',restEyebrow:'TRUCKS',recordIds:['t3','t1','gone']};
    expect(shape(sectionRecords(options('t1','t2','t3'),index,'truck',option=>option.id,pinned))).toEqual([['Used today','TODAY',['t3','t1']],['Tippers','TRUCKS',['t2']]]);
    expect(shape(sectionRecords(options('t1','t2','t3'),emptyGroupIndex,'truck',option=>option.id,pinned))).toEqual([['Used today','TODAY',['t3','t1']],['All other trucks','TRUCKS',['t2']]]);
    expect(sectionRecords(options('t2'),emptyGroupIndex,'truck',option=>option.id,pinned)).toBeNull();
  });

  it('reads the record behind a Daily Report presence option; typed history matches no record',()=>{
    expect(presenceRecordId('person','driver_person_9')).toBe('person_9');
    expect(presenceRecordId('person','operator_person_9')).toBe('person_9');
    expect(presenceRecordId('truck','truck_truck_9')).toBe('truck_9');
    expect(presenceRecordId('machine','machine_machine_9')).toBe('machine_9');
    expect(presenceRecordId('truck','truck_history_0')).toBe('history_0');
  });

  it('searches by record text or group name, but the No group heading is not a search word',()=>{
    const groups=[{id:'out',label:'Outside drivers',options:[{id:'a',label:'Fadi'},{id:'b',label:'Rami',detail:'Licence 7'}]},{id:'none',label:'No group',matchName:false,options:[{id:'c',label:'Nabil'}]}];
    const ids=(query:string)=>filterOptionGroups(groups,query).map(group=>group.options.map(option=>option.id));
    expect(ids('')).toEqual([['a','b'],['c']]);
    expect(ids('outside')).toEqual([['a','b']]);
    expect(ids('licence 7')).toEqual([['b']]);
    expect(ids('group')).toEqual([]);
    expect(ids('nab')).toEqual([['c']]);
  });
});

describe('filling the driver from the truck (Make Receipt)',()=>{
  const base={driverMode:'saved' as const,driverId:'',autoDriverId:null as string|null,lastDriverId:'p1' as string|null,eligibleIds:['p1','p2'],signed:false};
  it('fills only when no driver is chosen or the current one was filled',()=>{
    expect(fillDriverForTruck(base)).toEqual({driverId:'p1',autoDriverId:'p1'});
    expect(fillDriverForTruck({...base,driverId:'p2',autoDriverId:'p2'})).toEqual({driverId:'p1',autoDriverId:'p1'});
    expect(fillDriverForTruck({...base,driverId:'p2'})).toBeNull();
    expect(fillDriverForTruck({...base,driverId:'p2',autoDriverId:'p9'})).toBeNull();
  });
  it('never fills a typed name, or a person who is no longer offered',()=>{
    expect(fillDriverForTruck({...base,driverMode:'typed'})).toBeNull();
    expect(fillDriverForTruck({...base,lastDriverId:'gone'})).toBeNull();
    expect(fillDriverForTruck({...base,lastDriverId:null})).toBeNull();
  });
  it('removes an earlier filled driver when the new truck has none, so the note is never wrong',()=>{
    expect(fillDriverForTruck({...base,driverId:'p2',autoDriverId:'p2',lastDriverId:null})).toEqual({driverId:'',autoDriverId:null});
  });
  it('never replaces or clears the driver once a signature is drawn',()=>{
    expect(fillDriverForTruck({...base,signed:true})).toBeNull();
    // A filled driver stays under the signature; only the "filled from last trip" note is dropped.
    for(const lastDriverId of ['p1',null])expect(fillDriverForTruck({...base,signed:true,driverId:'p2',autoDriverId:'p2',lastDriverId})).toEqual({driverId:'p2',autoDriverId:null});
    expect(fillDriverForTruck({...base,signed:true,driverId:'p2'})).toBeNull();
  });
  it('writes the last trip as local time and name',()=>{
    const at=new Date(2026,11,11,8,5).toISOString();
    expect(lastTripDetail(at,'Fadi Merrow')).toBe('Last trip 08:05 · Fadi Merrow');
    expect(lastTripDetail(at,null)).toBe('Last trip 08:05');
  });
});
