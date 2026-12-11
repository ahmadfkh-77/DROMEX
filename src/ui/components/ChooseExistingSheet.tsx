import {useState} from 'react';
import {StyleSheet,Text,TextInput} from 'react-native';

import {NO_GROUP_LABEL,type GroupHeading} from '../../domain/directoryGroups';
import {colors} from '../theme';
import {Feedback} from './AppPrimitives';
import {TickRow} from './DirectoryParts';
import {FocusedSheet,SheetActions} from './FocusedSheet';

export type ChooseExistingRecord={id:string;name:string;groupId:string|null;isActive:boolean};

/** DEC-563. The ticked records become exactly the group's members; unticking only takes a record out of the group. */
export function ChooseExistingSheet({group,noun,plural,records,memberIds,groups,onSave,onClose}:{
  group:{id:string;name:string};noun:string;plural:string;records:readonly ChooseExistingRecord[];memberIds:readonly string[];groups:readonly GroupHeading[];
  onSave:(ids:string[])=>Promise<void>;onClose:()=>void;
}){
  const[ticked,setTicked]=useState<ReadonlySet<string>>(()=>new Set(memberIds));
  const[query,setQuery]=useState('');
  const[busy,setBusy]=useState(false);
  const[error,setError]=useState<string|null>(null);
  const needle=query.trim().toLocaleLowerCase('en-US');
  const visible=records.filter(record=>!needle||record.name.toLocaleLowerCase('en-US').includes(needle));
  const added=[...ticked].filter(id=>!memberIds.includes(id)).length;
  const removed=memberIds.filter(id=>!ticked.has(id)).length;
  const changes=[added?`${added} added`:null,removed?`${removed} removed`:null].filter(Boolean).join(', ');

  function toggle(id:string){setTicked(current=>{const next=new Set(current);if(next.has(id))next.delete(id);else next.add(id);return next;});}
  function groupLine(record:ChooseExistingRecord){
    const current=groups.find(value=>value.id===record.groupId);
    const moving=current&&current.id!==group.id&&ticked.has(record.id);
    return [current?.name??NO_GROUP_LABEL,moving?'will move':null,record.isActive?null:'Inactive'].filter(Boolean).join(' · ');
  }
  async function save(){
    setBusy(true);setError(null);
    try{await onSave([...ticked]);onClose();}
    catch(cause){setError(cause instanceof Error?cause.message:'The group could not be saved.');setBusy(false);}
  }

  return <FocusedSheet visible eyebrow={group.name.toLocaleUpperCase('en-US')} title={`Choose existing ${plural}`} onClose={onClose}
    footer={<SheetActions primaryLabel={changes?`Save (${changes})`:'Save'} busy={busy} disabled={!changes} onCancel={onClose} onPrimary={()=>void save()}/>}>
    {error?<Feedback kind="error">{error}</Feedback>:null}
    <TextInput style={styles.search} value={query} onChangeText={setQuery} placeholder="Search name…" placeholderTextColor="#89939B" accessibilityLabel={`Search ${plural}`}/>
    {visible.map(record=><TickRow key={record.id} title={record.name} detail={groupLine(record)} on={ticked.has(record.id)} disabled={busy} onPress={()=>toggle(record.id)}/>)}
    {!visible.length?<Text style={styles.helper}>{records.length?'No matching records.':`No saved ${plural} yet. Add a new one instead.`}</Text>:null}
    <Text style={styles.helper}>{`Unticking a name that is already here puts that ${noun} in "No group". Nobody is deleted.`}</Text>
  </FocusedSheet>;
}

const styles=StyleSheet.create({
  search:{minHeight:48,borderWidth:1,borderColor:colors.line,borderRadius:12,backgroundColor:colors.surface,paddingHorizontal:14,color:colors.ink},
  helper:{color:colors.muted,fontSize:12,lineHeight:18},
});
