import {describe,expect,it} from 'vitest';

import {listedResourceOptions} from '../src/domain/directoryManage';

import {classifyEntryMove} from '../src/domain/directoryGroups';
import {
  chooseExistingCandidates,directoryListSections,fittingGroups,groupFieldState,moveConfirmText,moveRecordNoun,
  movePreviewSelections,movePreviewTag,movePreviewTicked,stepsToNeighbour,
} from '../src/domain/directoryManage';

/** DEC-563. The rules behind the directory screens. */
const directory=(id:string,belongsTo:string,title:string|null=null,isActive=true)=>({id,name:id,belongsTo:belongsTo as never,title,isActive});

describe('Directories list headings',()=>{
  const list=[directory('eng','own'),directory('ops','operator'),directory('tanks','title','Site supplies'),directory('drv1','driver'),directory('old','driver',null,false),directory('tip','truck'),directory('drv2','driver'),directory('gen','machine')];
  it('groups active directories under Drivers, Operators, Workers, Trucks, Machines, typed titles, then Its own list',()=>{
    expect(directoryListSections(list).map(section=>[section.heading,section.directories.map(value=>value.id)])).toEqual([
      ['Drivers',['drv1','drv2']],['Operators',['ops']],['Trucks',['tip']],['Machines',['gen']],['Site supplies',['tanks']],['Its own list',['eng']]]);
  });
  it('moves a directory past its neighbour under the same heading, however far apart they are stored',()=>{
    expect(stepsToNeighbour(list,'drv2',-1)).toEqual([-1,-1,-1]);
    expect(stepsToNeighbour(list,'drv1',1)).toEqual([1,1,1]);
    expect(stepsToNeighbour(list,'drv1',-1)).toEqual([]);
    expect(stepsToNeighbour(list,'eng',1)).toEqual([]);
  });
});

describe('Group field of a person, truck or machine form',()=>{
  const groups=[{id:'co',name:'Company drivers',belongsTo:'driver' as const},{id:'day',name:'Day operators',belongsTo:'operator' as const}];
  const state=(pick:string|null|undefined,current:string|null,role:'driver'|'operator'|'worker')=>groupFieldState({groups,record:{kind:'person',role},currentGroupId:current,pick});
  it('offers only groups of the record role and shows the current one',()=>{
    expect(state(undefined,'co','driver')).toEqual({options:[groups[0]],shownId:'co',save:{}});
    expect(state(undefined,'co','worker')).toEqual({options:[],shownId:null,save:{}});
  });
  it('sends a group only when it was chosen and fits; otherwise the stored membership is left alone',()=>{
    expect(state('day','co','operator').save).toEqual({groupId:'day'});
    expect(state(null,'co','driver').save).toEqual({groupId:null});
    expect(state('co','co','operator')).toEqual({options:[groups[1]],shownId:null,save:{}});
    // A member of an archived directory keeps it unless the Owner picks something.
    expect(state(undefined,'archived','driver').save).toEqual({});
  });
});

describe('Choose existing',()=>{
  it('lists fitting active records and every current member, so saving never drops an inactive member by accident',()=>{
    const records=[{id:'a',isActive:true,role:'driver',groupId:'g'},{id:'b',isActive:false,role:'driver',groupId:'g'},{id:'c',isActive:true,role:'driver',groupId:null},{id:'d',isActive:true,role:'worker',groupId:null},{id:'e',isActive:false,role:'driver',groupId:null}];
    const result=chooseExistingCandidates(records as never,'g',record=>(record as unknown as {role:string}).role==='driver');
    expect(result.candidates.map(record=>record.id)).toEqual(['a','b','c']);
    expect(result.memberIds).toEqual(['a','b']);
  });
});

describe('Bulk move',()=>{
  const groups=[{id:'co',name:'Company drivers',belongsTo:'driver' as const},{id:'out',name:'Outside drivers',belongsTo:'driver' as const},{id:'day',name:'Day operators',belongsTo:'operator' as const}];
  const drivers=[{kind:'person' as const,role:'driver' as const},{kind:'person' as const,role:'driver' as const}];
  it('offers only groups every selected record fits',()=>{
    expect(fittingGroups(groups,drivers).map(group=>group.id)).toEqual(['co','out']);
    expect(fittingGroups(groups,[...drivers,{kind:'person',role:'operator'}])).toEqual([]);
    expect(fittingGroups(groups,[{kind:'truck'}])).toEqual([]);
  });
  it('names what is moving and says from where to where',()=>{
    expect(moveRecordNoun(drivers,2)).toBe('drivers');
    expect(moveRecordNoun([drivers[0]!],1)).toBe('driver');
    expect(moveRecordNoun([drivers[0]!,{kind:'person',role:'worker'}],2)).toBe('people');
    expect(moveRecordNoun([{kind:'truck'}],1)).toBe('truck');
    expect(moveConfirmText({total:3,target:{id:'out',name:'Outside drivers'},from:[{groupId:'co',name:'Company drivers',count:2},{groupId:null,name:'No group',count:1}]},'drivers'))
      .toEqual({title:'Move 3 drivers?',message:'Move 3 drivers to Outside drivers:\n\n2 from Company drivers\n1 from No group\n\nPast receipts and reports do not change.',action:'Move 3'});
  });
});

describe('Move preview',()=>{
  const items=classifyEntryMove({kind:'driver',trucks:[],machines:[],
    entries:[{id:'e1',name:'Walid',identifier:null,notes:null},{id:'e2',name:'Rami',identifier:null,notes:null},{id:'e3',name:'Omar',identifier:null,notes:null},{id:'e4',name:'Sam',identifier:null,notes:null},{id:'e5',name:'Twin',identifier:null,notes:null}],
    people:[{id:'p1',name:'Rami',role:'driver',isActive:true,groupId:null},{id:'p2',name:'Omar',role:'worker',isActive:true,groupId:null},{id:'p3',name:'Sam',role:'worker',isActive:false,groupId:null},{id:'p4',name:'Twin',role:'driver',isActive:true,groupId:null},{id:'p5',name:'Twin',role:'driver',isActive:true,groupId:null}]});
  it('tags each state and ticks only the safe ones until the Owner decides',()=>{
    expect(items.map(item=>movePreviewTag(item).label)).toEqual(['NEW','EXISTS','WORKER','INACTIVE','2+ MATCH']);
    expect(items.map(item=>movePreviewTicked(item,{}))).toEqual([true,true,false,false,false]);
    expect(movePreviewTicked(items[4]!,{e5:true})).toBe(false);
  });
  it('sends a role change or reactivation only for a ticked name, and nothing for unticked ones',()=>{
    expect(movePreviewSelections(items,{e1:false,e3:true,e4:true,e5:true},{})).toEqual([
      {entryId:'e2'},{entryId:'e3',changeRole:true},{entryId:'e4',changeRole:true,reactivate:true}]);
  });
  it('does not call a reserved plate a missing one',()=>{
    const[item]=classifyEntryMove({kind:'truck',people:[],machines:[],trucks:[],reservedPlates:['SUPPLIER-DELIVERY'],entries:[{id:'t1',name:'supplier-delivery',identifier:null,notes:null}]});
    expect(movePreviewTag(item!).label).toBe('RESERVED');
  });
  it('tags a truck plate to check and sends only edited plates',()=>{
    const trucks=classifyEntryMove({kind:'truck',people:[],machines:[],trucks:[],entries:[{id:'t1',name:'Blue tipper',identifier:'T 4',notes:null},{id:'t2',name:'Old water truck',identifier:null,notes:null}]});
    expect(trucks.map(item=>movePreviewTag(item).label)).toEqual(['NEW','CHECK']);
    expect(movePreviewSelections(trucks,{},{t2:'T 9'})).toEqual([{entryId:'t1'},{entryId:'t2',plate:'T 9'}]);
  });
});

describe('Daily Report custom resources',()=>{
  const option=(id:string,belongsTo:'driver'|'own'|'title',entries:number)=>({directory:{id,belongsTo},entries:Array(entries).fill({})});
  it('hides an empty directory only when it groups saved records and nothing is selected from it',()=>{
    const options=[option('d0','driver',0),option('d1','driver',1),option('picked','driver',0),option('own','own',0),option('title','title',0)];
    expect(listedResourceOptions(options,['picked']).map(value=>value.directory.id)).toEqual(['d1','picked','own','title']);
  });
});
