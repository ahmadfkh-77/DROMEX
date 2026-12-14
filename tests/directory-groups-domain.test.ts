import {describe,expect,it} from 'vitest';

import {validateCustomDirectoryDraft} from '../src/domain/customDirectories';
import {
  classifyEntryMove,describeGroupMove,filterGroupedSections,groupFitsRecord,groupRecordsByDirectory,truckPlateFromEntry,
  type GroupHeadingSource,
} from '../src/domain/directoryGroups';

/** DEC-563. Directory groups: pure rules for "Belongs to", grouping, filtering and moving typed names. */
const group=(id:string,name:string,belongsTo:GroupHeadingSource['belongsTo'],displayOrder:number,isActive=true):GroupHeadingSource=>({id,name,belongsTo,displayOrder,isActive});

describe('Belongs to validation',()=>{
  it('accepts every kind, needs a title for a typed title, and limits it to 60 characters',()=>{
    for(const belongsTo of ['own','driver','operator','worker','truck','machine'] as const)expect(validateCustomDirectoryDraft({name:'A',belongsTo})).toEqual([]);
    expect(validateCustomDirectoryDraft({name:'A'})).toEqual([]);
    expect(validateCustomDirectoryDraft({name:'A',belongsTo:'title',title:'Site supplies'})).toEqual([]);
    expect(validateCustomDirectoryDraft({name:'A',belongsTo:'title',title:'  '})).toEqual(['Title name is required.']);
    expect(validateCustomDirectoryDraft({name:'A',belongsTo:'title',title:'x'.repeat(61)})).toEqual(['Title name must be 60 characters or fewer.']);
    expect(validateCustomDirectoryDraft({name:'A',belongsTo:'boss' as never})).toEqual(['Choose what the directory belongs to.']);
  });
});

describe('grouping for pickers',()=>{
  const groups=[group('g_out','Outside drivers','driver',1),group('g_co','Company drivers','driver',0),group('g_day','Day operators','operator',2),group('g_old','Old','driver',3,false),group('g_eng','Engineers','own',4)];
  const people=[
    {id:'p1',name:'Samir',role:'driver' as const,groupId:'g_co'},
    {id:'p2',name:'Fadi',role:'driver' as const,groupId:'g_out'},
    {id:'p3',name:'Ziad',role:'operator' as const,groupId:'g_day'},
    {id:'p4',name:'Nabil',role:'driver' as const,groupId:null},
    {id:'p5',name:'Archived member',role:'driver' as const,groupId:'g_old'},
    {id:'p6',name:'Wrong kind',role:'worker' as const,groupId:'g_co'},
    {id:'p7',name:'Lost group',role:'driver' as const,groupId:'missing'},
  ];
  const fits=(record:(typeof people)[number],heading:GroupHeadingSource)=>groupFitsRecord(heading,{kind:'person',role:record.role});

  it('orders groups by directory display order, puts No group last, and sends archived, missing or wrong-kind groups to No group',()=>{
    const sections=groupRecordsByDirectory(people,groups,fits);
    expect(sections.map(section=>section.group?.name??'No group')).toEqual(['Company drivers','Outside drivers','Day operators','No group']);
    expect(sections.map(section=>section.records.map(record=>record.id))).toEqual([['p1'],['p2'],['p3'],['p4','p5','p6','p7']]);
  });

  it('keeps empty groups so a directory screen can show them; filtering hides them',()=>{
    const sections=groupRecordsByDirectory(people.filter(person=>person.id!=='p2'),groups,fits);
    expect(sections.find(section=>section.group?.id==='g_out')?.records).toEqual([]);
    expect(filterGroupedSections(sections,'',record=>record.name).some(section=>section.group?.id==='g_out')).toBe(false);
  });

  it('narrows by record text or by group name, case-insensitively',()=>{
    const sections=groupRecordsByDirectory(people,groups,fits);
    expect(filterGroupedSections(sections,'OUTSIDE',record=>record.name).map(section=>[section.group?.name,section.records.map(record=>record.id)])).toEqual([['Outside drivers',['p2']]]);
    expect(filterGroupedSections(sections,'nab',record=>record.name).map(section=>[section.group?.name??null,section.records.map(record=>record.id)])).toEqual([[null,['p4']]]);
  });

  it('matches a person only to a group of their own role, and trucks and machines to their own kind',()=>{
    expect(groupFitsRecord(group('a','A','driver',0),{kind:'person',role:'driver'})).toBe(true);
    expect(groupFitsRecord(group('a','A','driver',0),{kind:'person',role:'operator'})).toBe(false);
    expect(groupFitsRecord(group('a','A','truck',0),{kind:'truck'})).toBe(true);
    expect(groupFitsRecord(group('a','A','truck',0),{kind:'machine'})).toBe(false);
    expect(groupFitsRecord(group('a','A','own',0),{kind:'truck'})).toBe(false);
    expect(groupFitsRecord(group('a','A','title',0),{kind:'person',role:'worker'})).toBe(false);
  });

  it('describes a bulk move by where each record comes from',()=>{
    const summary=describeGroupMove([{groupId:'g_co'},{groupId:'g_co'},{groupId:null},{groupId:'g_old'}],groups,'g_out');
    expect(summary).toEqual({total:4,target:{id:'g_out',name:'Outside drivers'},from:[{groupId:'g_co',name:'Company drivers',count:2},{groupId:null,name:'No group',count:2}]});
    expect(describeGroupMove([{groupId:'g_co'}],groups,null).target).toEqual({id:null,name:'No group'});
  });
});

describe('truck plate from a typed entry',()=>{
  it('uses the identifier when present, else the name, and flags a name with no digits',()=>{
    expect(truckPlateFromEntry({name:'Blue tipper',identifier:' t 000404 '})).toEqual({plate:'T 000404',source:'identifier',check:false});
    expect(truckPlateFromEntry({name:'T  000101',identifier:null})).toEqual({plate:'T 000101',source:'name',check:false});
    expect(truckPlateFromEntry({name:'Old water truck',identifier:null})).toEqual({plate:'OLD WATER TRUCK',source:'name',check:true});
    expect(truckPlateFromEntry({name:'Old water truck',identifier:null},' b 77 ')).toEqual({plate:'B 77',source:'edited',check:false});
  });
});

describe('classifying typed names before a move',()=>{
  const entry=(id:string,name:string,identifier:string|null=null)=>({id,name,identifier,notes:null});
  const people=[
    {id:'rami',name:'Rami Delto',role:'driver' as const,isActive:true,groupId:'g_out'},
    {id:'omar',name:'omar  teslin',role:'worker' as const,isActive:true,groupId:null},
    {id:'old',name:'Old Hand',role:'driver' as const,isActive:false,groupId:null},
    {id:'oldop',name:'Old Op',role:'operator' as const,isActive:false,groupId:null},
    {id:'twin1',name:'Twin',role:'driver' as const,isActive:true,groupId:null},
    {id:'twin2',name:'twin',role:'driver' as const,isActive:true,groupId:null},
  ];

  it('marks people as new, existing (linked, never duplicated), saved with another role, inactive or ambiguous',()=>{
    const items=classifyEntryMove({kind:'driver',entries:[entry('e1','Walid Henn','Staff 17'),entry('e2','RAMI delto'),entry('e3','Omar Teslin'),entry('e4','Old Hand'),entry('e5','Old Op'),entry('e6','Twin'),entry('e7','walid  henn')],people,trucks:[],machines:[]});
    expect(items.map(item=>[item.entryId,item.status,item.includedByDefault,item.existing?.id??null])).toEqual([
      ['e1','new',true,null],
      ['e2','exists',true,'rami'],
      ['e3','other_role',false,'omar'],
      ['e4','inactive',false,'old'],
      ['e5','inactive',false,'oldop'],
      ['e6','ambiguous',false,null],
      ['e7','duplicate',true,null],
    ]);
    expect(items[2]).toMatchObject({needsRoleChange:true,needsReactivation:false,existing:{role:'worker'}});
    expect(items[4]).toMatchObject({needsRoleChange:true,needsReactivation:true});
    expect(items[6]?.sameAsEntryId).toBe('e1');
  });

  it('matches trucks by plate and machines by name',()=>{
    const trucks=[{id:'t1',plate:'T 000101',isActive:true,groupId:null}];
    const truckItems=classifyEntryMove({kind:'truck',entries:[entry('e1','Blue tipper','T 000404'),entry('e2','t 000101'),entry('e3','Old water truck'),entry('e4','Spare','  ')],people:[],trucks,machines:[],plates:{e4:'  '}});
    expect(truckItems.map(item=>[item.status,item.plate,item.plateSource,item.plateCheck])).toEqual([
      ['new','T 000404','identifier',false],['exists','T 000101','name',false],['new','OLD WATER TRUCK','name',true],['invalid','','edited',false],
    ]);
    const machineItems=classifyEntryMove({kind:'machine',entries:[entry('e1','generator 1'),entry('e2','Loader 9')],people:[],trucks:[],machines:[{id:'m1',name:'Generator 1',isActive:true,groupId:null}]});
    expect(machineItems.map(item=>[item.status,item.existing?.id??null])).toEqual([['exists','m1'],['new',null]]);
  });
});
