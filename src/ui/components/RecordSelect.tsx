import type {ComponentProps} from 'react';

import type {GroupRecordKind} from '../../domain/directoryGroups';
import {NO_GROUP_SECTION,sectionRecords,type PinnedSection} from '../../domain/groupedPicker';
import {useGroupIndex} from './DirectoryGroupsContext';
import {GroupedSearchableSelect} from './GroupedSearchableSelect';
import {SearchableSelect,type SelectOption} from './SearchableSelect';

type Props=Omit<ComponentProps<typeof SearchableSelect>,'labelAction'>&{
  /** Which saved list the options come from. */
  kind:GroupRecordKind;
  /** The record behind an option, when the option id is not the record id itself. */
  recordIdOf?:(optionId:string)=>string;
  /** Make Receipt's "Used today": shown first, with its own detail line per record. */
  pinned?:PinnedSection&{details:Readonly<Record<string,string>>};
};

/**
 * DEC-563. A picker of saved people, trucks or machines. It is the ordinary searchable list until one of
 * the offered records is in a directory group; then the records are listed under open group headings.
 */
export function RecordSelect({kind,recordIdOf=id=>id,pinned,...props}:Props){
  const index=useGroupIndex();
  const sections=sectionRecords<SelectOption>(props.options,index,kind,option=>recordIdOf(option.id),pinned);
  if(!sections)return <SearchableSelect {...props}/>;
  const groupName=new Map(index[kind].groups.map(group=>[group.id,group.name]));
  const groups=sections.map(section=>({
    id:section.id,label:section.label,eyebrow:section.eyebrow,matchName:section.id!==NO_GROUP_SECTION,
    options:section.records.map(option=>{
      const recordId=recordIdOf(option.id),group=groupName.get(index[kind].groupIdByRecord.get(recordId)??'');
      const isPinned=section.id===pinned?.id;
      return {...option,detail:isPinned?pinned!.details[recordId]??option.detail:option.detail,keywords:isPinned?group:undefined,closedDetail:group??option.detail??''};
    }),
  }));
  return <GroupedSearchableSelect startOpen eyebrow="CHOOSE FROM SAVED RECORDS" searchPlaceholder="Search name or group…" emptyText="No matching records."
    label={props.label} groups={groups} selectedId={props.selectedId} onSelect={props.onSelect} placeholder={props.placeholder} variant={props.variant} allowClear={props.allowClear}/>;
}
