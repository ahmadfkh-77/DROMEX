/**
 * DEC-563. How a picker puts saved records under group headings. Headings follow the Directories screen
 * (Drivers, Operators, Workers, Trucks, Machines, then each heading's display order) with "No group"
 * last. When no offered record is in any group the picker stays a flat list, exactly as before groups.
 */
import {DIRECTORY_GROUP_KINDS,directoryGroupKindLabels,type DirectoryGroupKind} from './customDirectories';
import {NO_GROUP_LABEL,type GroupHeading,type GroupRecordKind,type GroupedSection} from './directoryGroups';

type KindIndex={groups:GroupHeading[];groupIdByRecord:Map<string,string>};
export type GroupIndex=Record<GroupRecordKind,KindIndex>;
type Grouped={people:GroupedSection<{id:string}>[];trucks:GroupedSection<{id:string}>[];machines:GroupedSection<{id:string}>[]};

const kindIndex=(sections:readonly GroupedSection<{id:string}>[]):KindIndex=>{
  const rank=(kind:DirectoryGroupKind)=>DIRECTORY_GROUP_KINDS.indexOf(kind);
  const groups=sections.flatMap(section=>section.group?[section.group]:[]).sort((a,b)=>rank(a.belongsTo)-rank(b.belongsTo));
  return {groups,groupIdByRecord:new Map(sections.flatMap(section=>section.group?section.records.map(record=>[record.id,section.group!.id] as const):[]))};
};

export function buildGroupIndex(grouped:Grouped):GroupIndex{
  return {person:kindIndex(grouped.people),truck:kindIndex(grouped.trucks),machine:kindIndex(grouped.machines)};
}
export const emptyGroupIndex:GroupIndex=buildGroupIndex({people:[],trucks:[],machines:[]});

export function groupOfRecord(index:GroupIndex,kind:GroupRecordKind,recordId:string):GroupHeading|null{
  const groupId=index[kind].groupIdByRecord.get(recordId);
  return index[kind].groups.find(group=>group.id===groupId)??null;
}

export type RecordSection<T>={id:string;eyebrow:string;label:string;records:T[]};
/** A section shown before the groups (Make Receipt's "Used today"). */
export type PinnedSection={id:string;label:string;eyebrow:string;restLabel:string;restEyebrow:string;recordIds:readonly string[]};
export const NO_GROUP_SECTION='no_group';

/** The sections for the records a picker offers, or null when the list should stay flat. */
export function sectionRecords<T extends {id:string}>(records:readonly T[],index:GroupIndex,kind:GroupRecordKind,recordIdOf:(record:T)=>string=record=>record.id,pinned?:PinnedSection):RecordSection<T>[]|null{
  const first=(pinned?.recordIds??[]).flatMap(id=>records.filter(record=>recordIdOf(record)===id));
  const taken=new Set(first);
  const rest=records.filter(record=>!taken.has(record));
  const grouped=index[kind].groups
    .map(group=>({id:group.id,eyebrow:directoryGroupKindLabels[group.belongsTo].toLocaleUpperCase('en-US'),label:group.name,records:rest.filter(record=>index[kind].groupIdByRecord.get(recordIdOf(record))===group.id)}))
    .filter(section=>section.records.length>0);
  const anyGrouped=records.some(record=>index[kind].groupIdByRecord.has(recordIdOf(record)));
  if(!anyGrouped&&!first.length)return null;
  const placed=new Set(grouped.flatMap(section=>section.records));
  const none=rest.filter(record=>!placed.has(record));
  const sections:RecordSection<T>[]=first.length&&pinned?[{id:pinned.id,eyebrow:pinned.eyebrow,label:pinned.label,records:first}]:[];
  sections.push(...grouped);
  if(none.length)sections.push(!anyGrouped&&pinned
    ?{id:NO_GROUP_SECTION,eyebrow:pinned.restEyebrow,label:pinned.restLabel,records:none}
    :{id:NO_GROUP_SECTION,eyebrow:'NOT GROUPED',label:NO_GROUP_LABEL,records:none});
  return sections;
}

/** Daily Report presence options carry the record id behind a kind prefix; typed history matches no record. */
export function presenceRecordId(kind:GroupRecordKind,optionId:string):string{
  return optionId.replace(kind==='person'?/^(worker|driver|operator)_/:kind==='truck'?/^truck_/:/^machine_/,'');
}

type FilterOption={label:string;detail?:string;keywords?:string};
/** Search: a heading whose name matches keeps all its options; otherwise only matching options stay. */
export function filterOptionGroups<O extends FilterOption,G extends {label:string;options:O[];matchName?:boolean}>(groups:readonly G[],query:string):G[]{
  const needle=query.trim().toLocaleLowerCase('en-US');
  if(!needle)return [...groups];
  const matches=(value:string)=>value.toLocaleLowerCase('en-US').includes(needle);
  return groups
    .map(group=>group.matchName!==false&&matches(group.label)?group:{...group,options:group.options.filter(option=>matches(`${option.label} ${option.detail??''} ${option.keywords??''}`))})
    .filter(group=>group.options.length>0);
}
