import {useCallback,useEffect,useState} from 'react';
import {Alert,StyleSheet,Text,TouchableOpacity,View} from 'react-native';

import type {CustomDirectoryRepository} from '../../data/repositories/CustomDirectoryRepository';
import type {DirectoryGroupRepository,GroupMembers} from '../../data/repositories/DirectoryGroupRepository';
import type {DirectoryProfiles,LoadRepository} from '../../data/repositories/LoadRepository';
import {directoryGroupKindLabels,type CustomDirectory,type CustomDirectoryEntry,type DirectoryGroupKind} from '../../domain/customDirectories';
import {groupFitsRecord,recordKindOfGroup,type GroupHeading} from '../../domain/directoryGroups';
import {chooseExistingCandidates} from '../../domain/directoryManage';
import {buildGroupIndex} from '../../domain/groupedPicker';
import {personRoleLabels,type PersonRole} from '../../domain/people';
import {colors} from '../theme';
import {AppButton,AppPage,Feedback,PageHeader} from './AppPrimitives';
import {ChooseExistingSheet,type ChooseExistingRecord} from './ChooseExistingSheet';
import {LinkButton,TickRow} from './DirectoryParts';
import {EquipmentSheet,type EquipmentSheetTarget} from './EquipmentSheet';
import {MovePreviewSheet} from './MovePreviewSheet';
import {PersonRow,PersonSheet,type PersonSheetTarget} from './PeopleDirectory';

export type GroupDirectoryLoads=Pick<LoadRepository,'getDirectoryProfiles'|'createPerson'|'updatePerson'|'setPersonActive'|'createTruck'|'updateTruck'|'setTruckActive'|'createMachine'|'updateMachine'|'setMachineActive'>;

type State={members:GroupMembers;profiles:DirectoryProfiles;groups:GroupHeading[];entries:CustomDirectoryEntry[]};
const NOUNS:Record<DirectoryGroupKind,{one:string;many:string}>={driver:{one:'driver',many:'drivers'},operator:{one:'operator',many:'operators'},worker:{one:'worker',many:'workers'},truck:{one:'truck',many:'trucks'},machine:{one:'machine',many:'machines'}};

/**
 * DEC-563. Inside a directory that groups real records: add a new one, choose existing ones, see the
 * members, and move names typed here earlier into the real list.
 */
export function GroupDirectoryView({directory,repository,loads,groups,onBack}:{directory:CustomDirectory&{belongsTo:DirectoryGroupKind};repository:Pick<CustomDirectoryRepository,'listEntries'|'setEntryActive'>;loads:GroupDirectoryLoads;groups:DirectoryGroupRepository;onBack:()=>void}){
  const kind=directory.belongsTo,recordKind=recordKindOfGroup(kind),{one,many}=NOUNS[kind],title=directoryGroupKindLabels[kind];
  const[state,setState]=useState<State|null>(null);
  const[error,setError]=useState<string|null>(null);
  const[message,setMessage]=useState<string|null>(null);
  const[busy,setBusy]=useState(false);
  const[personTarget,setPersonTarget]=useState<PersonSheetTarget|null>(null);
  const[equipmentTarget,setEquipmentTarget]=useState<EquipmentSheetTarget|null>(null);
  const[choosing,setChoosing]=useState(false);
  const[ticked,setTicked]=useState<ReadonlySet<string>>(()=>new Set());
  const[previewIds,setPreviewIds]=useState<string[]|null>(null);
  const[archivedOpen,setArchivedOpen]=useState(false);

  const refresh=useCallback(async()=>{
    try{
      const[members,profiles,grouped,entries]=await Promise.all([groups.listGroupMembers(directory.id),loads.getDirectoryProfiles(),groups.listGroupedRecords({includeInactive:true}),repository.listEntries(directory.id)]);
      setState({members,profiles,groups:buildGroupIndex(grouped)[recordKind].groups,entries});
      setTicked(new Set(entries.filter(entry=>entry.isActive).map(entry=>entry.id)));
    }catch(cause){setError(cause instanceof Error?cause.message:'The group could not be loaded.');}
  },[directory.id,groups,loads,repository,recordKind]);
  useEffect(()=>{void refresh();},[refresh]);

  async function run(action:()=>Promise<unknown>,success:string){setBusy(true);setError(null);setMessage(null);try{await action();await refresh();setMessage(success);}catch(cause){setError(cause instanceof Error?cause.message:'The change could not be saved.');}finally{setBusy(false);}}
  /** The sheets keep their own error and stay open, so this rethrows instead of writing the page banner. */
  async function saved(action:()=>Promise<unknown>,success:string){setError(null);setMessage(null);await action();await refresh();setMessage(success);}
  function toggleActive(name:string,isActive:boolean,change:(next:boolean)=>Promise<void>){
    const apply=()=>void run(()=>change(!isActive),isActive?`${name} deactivated.`:`${name} reactivated.`);
    if(isActive)Alert.alert(`Deactivate this ${one}?`,`"${name}" will no longer be offered for new records. Existing history is unchanged, and it can be reactivated at any time.`,[{text:'Keep Active',style:'cancel'},{text:'Deactivate',style:'destructive',onPress:apply}]);
    else apply();
  }

  const header=<PageHeader eyebrow={`CUSTOM DIRECTORY · ${title.toLocaleUpperCase('en-US')}`} title={directory.name} onBack={onBack}/>;
  if(!state)return <AppPage>{header}{error?<><Feedback kind="error">{error}</Feedback><AppButton label="Try again" tone="secondary" onPress={()=>{setError(null);void refresh();}}/></>:<Text style={styles.helper}>Loading…</Text>}</AppPage>;

  const{members,profiles}=state;
  const people=members.people,trucks=members.trucks,machines=members.machines;
  const activeCount=[...people,...trucks,...machines].filter(record=>record.isActive).length;
  const pending=state.entries.filter(entry=>entry.isActive),archived=state.entries.filter(entry=>!entry.isActive);
  const chosen=pending.filter(entry=>ticked.has(entry.id));

  const all:ChooseExistingRecord[]=recordKind==='person'?profiles.people.map(person=>({id:person.id,name:person.name,groupId:person.groupId??null,isActive:person.isActive}))
    :recordKind==='truck'?profiles.trucks.map(truck=>({id:truck.id,name:truck.plate,groupId:truck.groupId??null,isActive:truck.isActive}))
    :profiles.machines.map(machine=>({id:machine.id,name:machine.name,groupId:machine.groupId??null,isActive:machine.isActive}));
  const roles=new Map(profiles.people.map(person=>[person.id,person.role]));
  const existing=chooseExistingCandidates(all.filter(record=>!record.id.startsWith('system_')),directory.id,record=>groupFitsRecord(directory,recordKind==='person'?{kind:'person',role:roles.get(record.id) as PersonRole}:{kind:recordKind}));

  function addNew(){
    if(recordKind==='person')setPersonTarget({person:null,role:kind as PersonRole,groupId:directory.id});
    else if(recordKind==='truck')setEquipmentTarget({kind:'truck',truck:null,groupId:directory.id});
    else setEquipmentTarget({kind:'machine',machine:null,groupId:directory.id});
  }
  const equipmentRow=(id:string,name:string,detail:string,isActive:boolean,edit:()=>void,change:(next:boolean)=>Promise<void>)=><View key={id} style={styles.record}>
    <View><Text style={styles.recordTitle}>{name}</Text><Text style={styles.helper}>{[detail||'No additional information',isActive?null:'Inactive'].filter(Boolean).join(' · ')}</Text></View>
    <View style={styles.actions}><LinkButton label={`Edit ${one}`} onPress={edit} disabled={busy} accessibilityLabel={`Edit ${name}`}/><LinkButton label={isActive?'Deactivate':'Reactivate'} onPress={()=>toggleActive(name,isActive,change)} disabled={busy} accessibilityLabel={`${isActive?'Deactivate':'Reactivate'} ${name}`}/></View>
  </View>;

  return <AppPage keyboard>
    {header}
    {directory.description?<Text style={styles.helper}>{directory.description}</Text>:null}
    {!directory.isActive?<Feedback kind="warning">This directory is archived. Its members are listed under No group until it is restored.</Feedback>:null}
    {error?<Feedback kind="error">{error}</Feedback>:null}{message?<Feedback kind="success">{message}</Feedback>:null}
    {directory.isActive?<>
      <AppButton label={`Add new ${one}`} disabled={busy} onPress={addNew}/>
      <AppButton label={`Choose existing ${many}`} tone="secondary" disabled={busy} onPress={()=>setChoosing(true)}/>
    </>:null}

    {pending.length&&directory.isActive?<>
      <Feedback kind="warning">{`${pending.length} ${pending.length===1?'name was':'names were'} typed here before. Move ${pending.length===1?'it':'them'} into ${title} to use ${pending.length===1?'it':'them'} on receipts.`}</Feedback>
      <View style={styles.headingRow}>
        <Text style={[styles.heading,styles.flex]}>{chosen.length} selected</Text>
        <LinkButton label="Select all" disabled={busy} onPress={()=>setTicked(new Set(pending.map(entry=>entry.id)))}/>
        <LinkButton label="Clear" disabled={busy} onPress={()=>setTicked(new Set())}/>
      </View>
      {pending.map(entry=><TickRow key={entry.id} title={entry.name} detail={[entry.identifier,entry.notes].filter(Boolean).join(' · ')||'No identifier or notes'} on={ticked.has(entry.id)} disabled={busy}
        onPress={()=>setTicked(current=>{const next=new Set(current);if(next.has(entry.id))next.delete(entry.id);else next.add(entry.id);return next;})}
        right={<LinkButton label="Archive" disabled={busy} accessibilityLabel={`Archive ${entry.name}`} onPress={()=>Alert.alert('Archive this entry?',`"${entry.name}" will no longer be offered for new Daily Reports. Reports that already list it keep it, and you can restore it.`,[{text:'Keep active',style:'cancel'},{text:'Archive',style:'destructive',onPress:()=>void run(()=>repository.setEntryActive(entry.id,false),'Entry archived.')}])}/>}/>)}
      <AppButton label={`Move into ${title}`} tone="navy" disabled={busy||!chosen.length} onPress={()=>{setMessage(null);setPreviewIds(chosen.map(entry=>entry.id));}}/>
    </>:null}

    <View style={styles.headingRow}><Text style={styles.heading}>{title}</Text><Text style={styles.count}>{activeCount}</Text></View>
    {people.map(person=><PersonRow key={person.id} person={person} duplicate={false} busy={busy} onEdit={()=>setPersonTarget({person,role:person.role})} onToggle={()=>toggleActive(person.name,person.isActive,next=>loads.setPersonActive(person.id,next))}/>)}
    {trucks.map(truck=>equipmentRow(truck.id,truck.plate,[truck.makeModel,truck.ownerName].filter(Boolean).join(' · '),truck.isActive,()=>setEquipmentTarget({kind:'truck',truck}),next=>loads.setTruckActive(truck.id,next)))}
    {machines.map(machine=>equipmentRow(machine.id,machine.name,[machine.machineType,machine.identifier].filter(Boolean).join(' · '),machine.isActive,()=>setEquipmentTarget({kind:'machine',machine}),next=>loads.setMachineActive(machine.id,next)))}
    {!people.length&&!trucks.length&&!machines.length?<View style={styles.empty}><Text style={styles.recordTitle}>No {many} here yet</Text><Text style={styles.helper}>Add a new {one} or choose existing {many}. Each is in one group at most.</Text></View>:null}

    {archived.length?<>
      <TouchableOpacity style={styles.band} onPress={()=>setArchivedOpen(value=>!value)} accessibilityRole="button" accessibilityState={{expanded:archivedOpen}} accessibilityLabel={`Archived entries, ${archived.length}`}>
        <View style={styles.flex}><Text style={styles.recordTitle}>Archived entries</Text><Text style={styles.helper}>Names moved or archived · {archived.length}</Text></View><Text style={styles.mark}>{archivedOpen?'×':'+'}</Text>
      </TouchableOpacity>
      {archivedOpen?archived.map(entry=><View key={entry.id} style={styles.record}><Text style={styles.recordTitle}>{entry.name}</Text><View style={styles.actions}><LinkButton label="Restore" disabled={busy} accessibilityLabel={`Restore ${entry.name}`} onPress={()=>void run(()=>repository.setEntryActive(entry.id,true),'Entry restored.')}/></View></View>):null}
    </>:null}

    {personTarget?<PersonSheet key={personTarget.person?.id??'new'} target={personTarget} groups={state.groups} busy={busy} onClose={()=>setPersonTarget(null)}
      onSave={(draft,id)=>saved(()=>id?loads.updatePerson(id,draft):loads.createPerson(draft),`${personRoleLabels[draft.role]} ${id?'updated':'saved'}.`)}/>:null}
    {equipmentTarget?<EquipmentSheet key={equipmentTarget.kind==='truck'?equipmentTarget.truck?.id??'new':equipmentTarget.machine?.id??'new'} target={equipmentTarget} groups={state.groups} onClose={()=>setEquipmentTarget(null)}
      onSaveTruck={(draft,id)=>saved(()=>id?loads.updateTruck(id,draft):loads.createTruck(draft),'Truck saved.')}
      onSaveMachine={(draft,id)=>saved(()=>id?loads.updateMachine(id,draft):loads.createMachine(draft),'Machine saved.')}/>:null}
    {choosing?<ChooseExistingSheet group={directory} noun={one} plural={many} records={existing.candidates} memberIds={existing.memberIds} groups={state.groups} onClose={()=>setChoosing(false)}
      onSave={ids=>saved(()=>groups.setGroupMembers(directory.id,ids),'Group updated. Past receipts and reports do not change.')}/>:null}
    {previewIds?<MovePreviewSheet repository={groups} directory={directory} kind={kind} entryIds={previewIds} groups={state.groups} onClose={()=>setPreviewIds(null)}
      onMoved={result=>{const count=result.archivedEntryIds.length;setPreviewIds(null);void refresh().then(()=>setMessage(`Moved ${count} ${count===1?'name':'names'} into ${title}. The old entries are archived.`));}}/>:null}
  </AppPage>;
}

const styles=StyleSheet.create({
  flex:{flex:1,minWidth:0},helper:{color:colors.muted,fontSize:12,lineHeight:18},
  headingRow:{flexDirection:'row',alignItems:'center',gap:14},heading:{color:colors.ink,fontSize:18,fontWeight:'900'},
  count:{color:colors.brandDark,backgroundColor:'#FBE9E4',paddingHorizontal:9,paddingVertical:3,borderRadius:11,fontWeight:'900',fontSize:11,overflow:'hidden'},
  record:{backgroundColor:colors.surface,borderRadius:13,borderWidth:1,borderColor:colors.line,padding:14,gap:6},recordTitle:{color:colors.ink,fontSize:16,fontWeight:'900'},
  actions:{flexDirection:'row',flexWrap:'wrap',columnGap:14},
  empty:{borderWidth:1,borderColor:colors.line,borderStyle:'dashed',borderRadius:14,padding:18,gap:5},
  band:{minHeight:56,backgroundColor:colors.creamSoft,borderRadius:14,borderWidth:1,borderColor:colors.line,paddingHorizontal:16,flexDirection:'row',alignItems:'center',gap:10},
  mark:{color:colors.brandDark,fontSize:24,fontWeight:'700',width:22,textAlign:'center'},
});
