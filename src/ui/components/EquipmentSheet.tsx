import {useState} from 'react';

import type {GroupChoice,GroupHeading} from '../../domain/directoryGroups';
import {groupFieldState} from '../../domain/directoryManage';
import type {MachineDraft,MachineProfile,TruckDraft,TruckProfile} from '../../domain/loads';
import {AppField,Feedback} from './AppPrimitives';
import {GroupField} from './DirectoryParts';
import {FocusedSheet,SheetActions} from './FocusedSheet';

export type EquipmentSheetTarget={kind:'truck';truck:TruckProfile|null;groupId?:string}|{kind:'machine';machine:MachineProfile|null;groupId?:string};

/** DEC-563. A truck or machine added or edited from inside its group directory: the same fields as People & Equipment. */
export function EquipmentSheet({target,groups,onSaveTruck,onSaveMachine,onClose}:{
  target:EquipmentSheetTarget;groups:readonly GroupHeading[];
  onSaveTruck:(draft:TruckDraft&GroupChoice,id:string|null)=>Promise<void>;
  onSaveMachine:(draft:MachineDraft&GroupChoice,id:string|null)=>Promise<void>;
  onClose:()=>void;
}){
  const truck=target.kind==='truck'?target.truck:null,machine=target.kind==='machine'?target.machine:null,record=truck??machine;
  const[plate,setPlate]=useState(truck?.plate??'');
  const[makeModel,setMakeModel]=useState(truck?.makeModel??'');
  const[capacity,setCapacity]=useState(truck?.capacityKg==null?'':String(truck.capacityKg));
  const[owner,setOwner]=useState(truck?.ownerName??'');
  const[name,setName]=useState(machine?.name??'');
  const[machineType,setMachineType]=useState(machine?.machineType??'');
  const[identifier,setIdentifier]=useState(machine?.identifier??'');
  const[notes,setNotes]=useState(record?.notes??'');
  const[groupPick,setGroupPick]=useState<string|null|undefined>(target.groupId);
  const[busy,setBusy]=useState(false);
  const[error,setError]=useState<string|null>(null);
  const group=groupFieldState({groups,record:{kind:target.kind},currentGroupId:record?.groupId??null,pick:groupPick});
  const noun=target.kind;

  async function save(){
    setBusy(true);setError(null);
    try{
      if(target.kind==='truck')await onSaveTruck({...group.save,plate,makeModel,capacityKg:capacity.trim()?Number(capacity):null,ownerName:owner,notes},truck?.id??null);
      else await onSaveMachine({...group.save,name,machineType,identifier,notes},machine?.id??null);
      onClose();
    }catch(cause){setError(cause instanceof Error?cause.message:'Could not save the record.');setBusy(false);}
  }

  return <FocusedSheet visible eyebrow={`${record?'EDIT':'NEW'} ${noun.toLocaleUpperCase('en-US')}`} title={(target.kind==='truck'?plate:name).trim()||`Add ${noun}`} onClose={onClose}
    footer={<SheetActions primaryLabel={`Save ${noun}`} busy={busy} onCancel={onClose} onPrimary={()=>void save()}/>}>
    {error?<Feedback kind="error">{error}</Feedback>:null}
    {target.kind==='truck'?<>
      <AppField label="Number plate *" value={plate} onChangeText={setPlate} autoCapitalize="characters"/>
      <GroupField groups={group.options} selectedId={group.shownId} onSelect={setGroupPick}/>
      <AppField label="Make / model" value={makeModel} onChangeText={setMakeModel}/>
      <AppField label="Capacity kg" value={capacity} onChangeText={setCapacity} keyboardType="number-pad"/>
      <AppField label="Owner / company" value={owner} onChangeText={setOwner}/>
    </>:<>
      <AppField label="Machine name *" value={name} onChangeText={setName}/>
      <GroupField groups={group.options} selectedId={group.shownId} onSelect={setGroupPick}/>
      <AppField label="Type / make / model" value={machineType} onChangeText={setMachineType}/>
      <AppField label="Identifier / serial / plate" value={identifier} onChangeText={setIdentifier}/>
    </>}
    <AppField label="Notes" value={notes} onChangeText={setNotes} multiline/>
  </FocusedSheet>;
}
