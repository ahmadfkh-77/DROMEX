/** DEC-563. The rules behind the directory screens, the Group field and bulk moves. Nothing here saves. */
import {DIRECTORY_GROUP_KINDS,directoryGroupKindLabels,isDirectoryGroupKind,type CustomDirectory} from './customDirectories';
import {groupFitsRecord,type EntryMovePreviewItem,type EntryMoveSelection,type GroupChoice,type GroupHeading,type GroupMoveSummary,type GroupRecordShape} from './directoryGroups';
import {personRoleLabels} from './people';

type ListDirectory=Pick<CustomDirectory,'id'|'belongsTo'|'title'|'isActive'>;
export const OWN_LIST_HEADING='Its own list';

/** Active directories under their headings, in the order the headings are shown. */
export function directoryListSections<T extends ListDirectory>(directories:readonly T[]):{heading:string;directories:T[]}[]{
  const active=directories.filter(directory=>directory.isActive);
  const titles=[...new Set(active.filter(directory=>directory.belongsTo==='title').map(directory=>directory.title??''))];
  return [
    ...DIRECTORY_GROUP_KINDS.map(kind=>({heading:directoryGroupKindLabels[kind],directories:active.filter(directory=>directory.belongsTo===kind)})),
    ...titles.map(title=>({heading:title,directories:active.filter(directory=>directory.belongsTo==='title'&&(directory.title??'')===title)})),
    {heading:OWN_LIST_HEADING,directories:active.filter(directory=>directory.belongsTo==='own')},
  ].filter(section=>section.directories.length>0);
}

/**
 * Up and Down order directories inside one heading, while the repository swaps neighbours of the whole
 * list: these are the single moves that take the directory past its neighbour under the same heading.
 */
export function stepsToNeighbour<T extends ListDirectory>(directories:readonly T[],id:string,direction:-1|1):(-1|1)[]{
  const section=directoryListSections(directories).find(value=>value.directories.some(directory=>directory.id===id));
  if(!section)return [];
  const neighbour=section.directories[section.directories.findIndex(directory=>directory.id===id)+direction];
  if(!neighbour)return [];
  const distance=directories.findIndex(directory=>directory.id===neighbour.id)-directories.findIndex(directory=>directory.id===id);
  return Array.from({length:Math.abs(distance)},()=>direction);
}

/**
 * The Group field of a form. `pick` is undefined until the Owner chooses. Only a chosen group that fits is
 * saved, so editing anything else never changes membership (including of an archived group).
 */
export function groupFieldState({groups,record,currentGroupId,pick}:{groups:readonly GroupHeading[];record:GroupRecordShape;currentGroupId:string|null;pick:string|null|undefined}):{options:GroupHeading[];shownId:string|null;save:GroupChoice}{
  const options=groups.filter(group=>groupFitsRecord(group,record));
  const fits=(id:string|null)=>options.some(group=>group.id===id);
  const wanted=pick===undefined?currentGroupId:pick;
  const shownId=fits(wanted)?wanted:null;
  const save=pick!==undefined&&(pick===null||fits(pick))?{groupId:pick}:{};
  return {options,shownId,save};
}

/** "Choose existing": fitting active records plus every current member, who start ticked. */
export function chooseExistingCandidates<T extends {id:string;isActive:boolean;groupId?:string|null}>(records:readonly T[],groupId:string,fits:(record:T)=>boolean):{candidates:T[];memberIds:string[]}{
  const candidates=records.filter(record=>record.groupId===groupId||(record.isActive&&fits(record)));
  return {candidates,memberIds:candidates.filter(record=>record.groupId===groupId).map(record=>record.id)};
}

export function fittingGroups(groups:readonly GroupHeading[],records:readonly GroupRecordShape[]):GroupHeading[]{
  return records.length?groups.filter(group=>records.every(record=>groupFitsRecord(group,record))):[];
}

export function moveRecordNoun(records:readonly GroupRecordShape[],count:number):string{
  const first=records[0];
  if(!first)return 'records';
  if(first.kind==='truck')return count===1?'truck':'trucks';
  if(first.kind==='machine')return count===1?'machine':'machines';
  const role=records.every(record=>record.kind==='person'&&record.role===first.role)?first.role:null;
  if(!role)return count===1?'person':'people';
  return `${personRoleLabels[role].toLocaleLowerCase('en-US')}${count===1?'':'s'}`;
}

export function moveConfirmText(summary:GroupMoveSummary,noun:string):{title:string;message:string;action:string}{
  return {
    title:`Move ${summary.total} ${noun}?`,
    message:`Move ${summary.total} ${noun} to ${summary.target.name}:\n\n${summary.from.map(part=>`${part.count} from ${part.name}`).join('\n')}\n\nPast receipts and reports do not change.`,
    action:`Move ${summary.total}`,
  };
}

export type MoveTicks=Readonly<Record<string,boolean>>;
const blocked=(item:EntryMovePreviewItem)=>item.status==='ambiguous'||item.status==='invalid';
export const movePreviewTickable=(item:EntryMovePreviewItem)=>!blocked(item);
export const movePreviewTicked=(item:EntryMovePreviewItem,ticks:MoveTicks)=>!blocked(item)&&(ticks[item.entryId]??item.includedByDefault);

export function movePreviewTag(item:EntryMovePreviewItem):{label:string;tone:'new'|'link'|'hold'}{
  switch(item.status){
    case 'new':return item.plateCheck?{label:'CHECK',tone:'hold'}:{label:'NEW',tone:'new'};
    case 'exists':return {label:'EXISTS',tone:'link'};
    case 'duplicate':return {label:'SAME',tone:'link'};
    case 'other_role':return {label:(item.existing?.role??'role').toLocaleUpperCase('en-US'),tone:'hold'};
    case 'inactive':return {label:'INACTIVE',tone:'hold'};
    case 'ambiguous':return {label:'2+ MATCH',tone:'hold'};
    case 'invalid':return {label:item.plate?'RESERVED':'NO PLATE',tone:'hold'};
  }
}

/** What is sent on confirm: ticked names only, with the role change or reactivation that tick agreed to. */
export function movePreviewSelections(items:readonly EntryMovePreviewItem[],ticks:MoveTicks,plates:Readonly<Record<string,string>>):EntryMoveSelection[]{
  return items.filter(item=>movePreviewTicked(item,ticks)).map(item=>({
    entryId:item.entryId,
    ...(plates[item.entryId]!==undefined?{plate:plates[item.entryId]}:{}),
    ...(item.needsRoleChange?{changeRole:true}:{}),
    ...(item.needsReactivation?{reactivate:true}:{}),
  }));
}

/**
 * The custom directories a Daily Report offers. One that groups saved records is left out once it has no
 * typed names and nothing selected; its own list and typed titles are always shown.
 */
export function listedResourceOptions<T extends {directory:{id:string;belongsTo:string};entries:readonly unknown[]}>(options:readonly T[],selectedDirectoryIds:readonly string[]):T[]{
  return options.filter(option=>!isDirectoryGroupKind(option.directory.belongsTo)||option.entries.length>0||selectedDirectoryIds.includes(option.directory.id));
}
