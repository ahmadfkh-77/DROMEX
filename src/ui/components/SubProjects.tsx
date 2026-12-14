import {useState} from 'react';
import {Alert,Pressable,StyleSheet,Text,View} from 'react-native';

import type {LoadRepository} from '../../data/repositories/LoadRepository';
import type {Project} from '../../domain/loads';
import {colors,radius,typography} from '../theme';
import {AppButton,AppField,AppPage,EmptyState,Feedback,PageHeader} from './AppPrimitives';
import {DatePickerField,todayIso} from './DatePickerField';
import {ExpandableMenuSection} from './ExpandableMenu';
import {FocusedSheet} from './FocusedSheet';

/** DEC-585. The locations of a main project, in a foldable card on its Command Center, closed by default. */
export function SubProjectList({subProjects,canAdd,open,onToggle,onOpen,onAdd}:{subProjects:Project[];canAdd:boolean;open:boolean;onToggle:()=>void;onOpen:(project:Project)=>void;onAdd:()=>void}){
  return <ExpandableMenuSection title="Sub-projects" hint={subProjects.length?`${subProjects.length} location${subProjects.length===1?'':'s'} in this project.`:'Add one for each location of this project.'} refined polished open={open} onToggle={onToggle}>
    {subProjects.length?subProjects.map(project=><Pressable key={project.id} style={({pressed})=>[styles.row,pressed&&styles.pressed]} onPress={()=>onOpen(project)} accessibilityRole="button" accessibilityLabel={`Open sub-project ${project.name}`}>
      <View style={styles.flex}>
        <Text style={styles.name}>{project.name}</Text>
        <Text style={styles.meta}>{project.location}</Text>
        <Text style={styles.meta}>{`${project.startDate??'Start not recorded'} → ${project.status==='completed'?project.endDate??'Completed':'Active'}`}</Text>
      </View>
      <Text style={styles.chevron}>›</Text>
    </Pressable>):<EmptyState title="No sub-projects" body="Add one for each location of this project. A project without sub-projects works as before."/>}
    {canAdd?<AppButton label="Add sub-project" onPress={onAdd}/>:null}
  </ExpandableMenuSection>;
}

export function NewSubProjectScreen({repository,parent,onBack,onCreated}:{repository:LoadRepository;parent:Project;onBack:()=>void;onCreated:(project:Project)=>void}){
  const[name,setName]=useState('');
  const[location,setLocation]=useState('');
  const[startDate,setStartDate]=useState(todayIso());
  const[notes,setNotes]=useState('');
  const[busy,setBusy]=useState(false);
  const[error,setError]=useState<string|null>(null);
  async function save(){setBusy(true);setError(null);try{onCreated(await repository.createSubProject(parent.id,{name,location,startDate,notes}));}catch(cause){setError(cause instanceof Error?cause.message:'Could not add the sub-project.');setBusy(false);}}
  return <AppPage keyboard>
    <PageHeader eyebrow="NEW SUB-PROJECT" title={parent.name} onBack={onBack}/>
    <Text style={styles.meta}>{`Customer: ${parent.customerName} (from the main project)`}</Text>
    <AppField variant="open" label="Sub-project name *" value={name} onChangeText={setName}/>
    <AppField variant="open" label="Location / destination *" value={location} onChangeText={setLocation} multiline/>
    <DatePickerField variant="open" label="Start date *" value={startDate} onChange={setStartDate} minDate={parent.startDate??undefined} maxDate={todayIso()}/>
    <AppField variant="open" label="Notes" value={notes} onChangeText={setNotes} multiline/>
    {error?<Feedback kind="error">{error}</Feedback>:null}
    <AppButton label="Save sub-project" busy={busy} onPress={()=>void save()}/>
    <AppButton label="Cancel" tone="secondary" disabled={busy} onPress={onBack}/>
  </AppPage>;
}

/** A sub-project is not listed on the Projects page, so its start date and status are managed from its own page. */
export function ManageSubProjectSheet({visible,project,mainStartDate,repository,onClose,onChanged}:{visible:boolean;project:Project;mainStartDate?:string;repository:LoadRepository;onClose:()=>void;onChanged:(project:Project)=>void}){
  const[startDate,setStartDate]=useState(project.startDate??todayIso());
  const[busy,setBusy]=useState(false);
  const[error,setError]=useState<string|null>(null);
  const completed=project.status==='completed';
  async function run(action:()=>Promise<unknown>){setBusy(true);setError(null);try{await action();const updated=(await repository.listProjects()).find(value=>value.id===project.id);if(updated)onChanged(updated);onClose();}catch(cause){setError(cause instanceof Error?cause.message:'Could not update the sub-project.');}finally{setBusy(false);}}
  function changeStatus(){
    Alert.alert(completed?'Reactivate sub-project?':'Mark sub-project completed?',completed?'New loads, reports, issues, and photos are allowed again.':'New loads and daily reports stop. History and exports stay available.',[
      {text:'Cancel',style:'cancel'},
      {text:completed?'Reactivate':'Mark completed',onPress:()=>void run(()=>repository.updateProjectStatus(project.id,completed?'active':'completed'))},
    ]);
  }
  return <FocusedSheet visible={visible} eyebrow="MANAGE SUB-PROJECT" title={project.name} onClose={onClose} footer={<View style={styles.flex}><AppButton label="Done" tone="secondary" onPress={onClose}/></View>}>
    <DatePickerField label="Start date" value={startDate} onChange={setStartDate} minDate={mainStartDate} maxDate={todayIso()}/>
    <AppButton label="Save start date" tone="navy" busy={busy} disabled={startDate===project.startDate} onPress={()=>void run(()=>repository.updateProjectStartDate(project.id,startDate))}/>
    <AppButton label={completed?'Reactivate sub-project':'Mark completed'} tone="secondary" disabled={busy} onPress={changeStatus}/>
    {error?<Feedback kind="error">{error}</Feedback>:null}
  </FocusedSheet>;
}

const styles=StyleSheet.create({
  flex:{flex:1,minWidth:0},
  row:{flexDirection:'row',alignItems:'center',gap:12,padding:14,borderRadius:radius.md,borderWidth:1,borderColor:colors.line,backgroundColor:colors.surface},
  pressed:{opacity:.7},
  name:{...typography.cardTitle,color:colors.ink},
  meta:{...typography.helper,color:colors.muted},
  chevron:{color:colors.brandDark,fontSize:24,fontWeight:'900'},
});
