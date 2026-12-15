import {useEffect,useState} from 'react';
import {Text,TouchableOpacity,View} from 'react-native';

import type {GeneralCandidate,WholeChangePreview,WholeDetail,WholeFinishPreview,WholeModePreview,WholeTargetRepository} from '../../../data/repositories/WholeTargetRepository';
import {AppButton,AppField,Feedback} from '../AppPrimitives';
import {DatePickerField,todayIso} from '../DatePickerField';
import {FocusedSheet,SheetActions} from '../FocusedSheet';
import {contractAmount,contractDay} from './ContractParts';
import {Figures,memberAmount,Note,percentText,Row,styles} from './WholeParts';

export const errorText=(cause:unknown,fallback:string)=>cause instanceof Error?cause.message:fallback;
type SheetProps={detail:WholeDetail;repository:WholeTargetRepository;visible:boolean;onClose:()=>void;onDone:(message:string)=>void};

/** Runs one write and keeps the sheet open, with the typing, when it fails. */
function useSave(visible:boolean,reset:()=>void){
  const[busy,setBusy]=useState(false);const[error,setError]=useState<string|null>(null);
  useEffect(()=>{if(visible){setError(null);reset();}},[visible]); // eslint-disable-line react-hooks/exhaustive-deps
  const run=async(action:()=>Promise<unknown>,after:()=>void)=>{setBusy(true);setError(null);try{await action();after();}catch(cause){setError(errorText(cause,'Could not save the change.'));}finally{setBusy(false);}};
  return{busy,error,setError,run};
}
const totals=(label:string,figures:{allowed:number;used:number;percentUsed:number;remaining?:number},unit:string)=>({label,value:`${contractAmount(figures.used)} of ${contractAmount(figures.allowed)} ${unit}`,sub:figures.remaining===undefined?percentText(figures.percentUsed):`${percentText(figures.percentUsed)} · ${contractAmount(figures.remaining)} left`});

/** Mockup screen 4. Never automatic: the total before and after and the double-count warning come first. */
export function AddGeneralSheet({detail,repository,candidates,visible,onClose,onDone}:SheetProps&{candidates:GeneralCandidate[]}){
  const[itemId,setItemId]=useState('');const[preview,setPreview]=useState<WholeChangePreview|null>(null);
  const{busy,error,setError,run}=useSave(visible,()=>setItemId(candidates[0]?.item.id??''));
  const{whole,figures}=detail,unit=whole.unitSymbol,chosen=candidates.find(value=>value.item.id===itemId);
  useEffect(()=>{setPreview(null);if(!visible||!itemId)return;let active=true;repository.previewAddGeneral(whole.id,itemId).then(value=>{if(active)setPreview(value);}).catch(cause=>{if(active)setError(errorText(cause,'This target cannot be added.'));});return()=>{active=false;};},[visible,itemId,repository,whole.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const names=figures.members.filter(value=>!value.isGeneral).map(value=>value.label).join(', ');
  return <FocusedSheet visible={visible} eyebrow={whole.name.toUpperCase()} title="Add the General target?" onClose={onClose} footer={<SheetActions primaryLabel="Add" disabled={!preview} busy={busy} onCancel={onClose} onPrimary={()=>void run(()=>repository.addGeneralTarget(whole.id,itemId),()=>onDone('General target added.'))}/>}>
    {error?<Feedback kind="error">{error}</Feedback>:null}
    {candidates.map(value=><TouchableOpacity key={value.item.id} style={[styles.card,value.item.id===itemId&&styles.modeOn]} onPress={()=>setItemId(value.item.id)} accessibilityRole="radio" accessibilityState={{checked:value.item.id===itemId}}>
      <Row label={`${value.item.name} · General`} value={`${contractAmount(value.used)} ${unit} used`}/>
    </TouchableOpacity>)}
    {chosen?<Note tone="red"><Text style={styles.rowStrong}>This could be counted twice.</Text> Check that the {contractAmount(chosen.used)} {unit} used in General are not already in {names||'a sub-project'}.</Note>:null}
    {preview?<View style={styles.card}><Text style={styles.rowStrong}>Whole project</Text><Figures items={[totals('Before',preview.before,unit),totals('After',preview.after,unit)]}/></View>:null}
    <Text style={styles.small}>General adds nothing to the total. Only what it used is counted.</Text>
  </FocusedSheet>;
}

export function RemoveGeneralSheet({detail,repository,visible,onClose,onDone}:SheetProps){
  const[reason,setReason]=useState('');
  const{busy,error,run}=useSave(visible,()=>setReason(''));
  const member=detail.figures.members.find(value=>value.isGeneral);
  return <FocusedSheet visible={visible} eyebrow={detail.whole.name.toUpperCase()} title="Remove General target?" onClose={onClose} footer={<SheetActions primaryLabel="Remove" disabled={!reason.trim()} busy={busy} onCancel={onClose} onPrimary={()=>void run(()=>repository.removeGeneralTarget(detail.whole.id,reason),()=>onDone('General target removed from this total.'))}/>}>
    {error?<Feedback kind="error">{error}</Feedback>:null}
    <Note tone="quiet">The General target stays and keeps its quantity, loads and history. It is only taken out of this total.</Note>
    {member?<View style={styles.card}><Row label={`${member.name} · General`} value={memberAmount(member,detail.whole.unitSymbol)}/></View>:null}
    <AppField label="Reason *" value={reason} onChangeText={setReason}/>
  </FocusedSheet>;
}

/** Mockup screen 6. Lists what will be finished now and what is already finished; one date for all. */
export function FinishWholeSheet({detail,repository,visible,onClose,onDone}:SheetProps){
  const[day,setDay]=useState(todayIso());const[preview,setPreview]=useState<WholeFinishPreview|null>(null);
  const{busy,error,setError,run}=useSave(visible,()=>setDay(todayIso()));
  const{whole}=detail,unit=whole.unitSymbol;
  useEffect(()=>{setPreview(null);if(!visible)return;let active=true;repository.previewFinishWhole(whole.id).then(value=>{if(active)setPreview(value);}).catch(cause=>{if(active)setError(errorText(cause,'Could not list the targets.'));});return()=>{active=false;};},[visible,repository,whole.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return <FocusedSheet visible={visible} eyebrow="FINISH" title={`Finish ${whole.name}?`} onClose={onClose} footer={<SheetActions cancelLabel="Back" primaryLabel="Finish" disabled={!preview||!day} busy={busy} onCancel={onClose} onPrimary={()=>void run(()=>repository.finishWholeTarget(whole.id,day),()=>onDone('Finished. The quantity used did not change.'))}/>}>
    <Text style={styles.small}>The work for this target is done. Loads can still be added later and will be counted.</Text>
    {error?<Feedback kind="error">{error}</Feedback>:null}
    <DatePickerField label="Finished on *" value={day} onChange={setDay} maxDate={todayIso()}/>
    {preview?<>
      <Text style={styles.groupLabel}>WILL BE FINISHED NOW ({preview.open.length})</Text>
      {preview.open.map(value=><View key={value.itemId} style={styles.card}><Row label={`${value.label} · ${value.name}`} value={memberAmount(value,unit)}/>{value.usedOnly?null:<Text style={styles.small}>{value.overBy>0?`Over by ${contractAmount(value.overBy)} ${unit}`:`Leftover ${contractAmount(value.remaining)} ${unit}`}</Text>}</View>)}
      {preview.finished.length?<Text style={styles.groupLabel}>ALREADY FINISHED ({preview.finished.length})</Text>:null}
      {preview.finished.map(value=><View key={value.itemId} style={styles.card}><Row label={`${value.label} · ${value.name}`} value={memberAmount(value,unit)}/><Text style={styles.small}>{value.completedOn?`Finished on ${contractDay(value.completedOn)}. `:''}Stays as it is.</Text></View>)}
      <View style={styles.card}><Row label="Whole project used" value={`${contractAmount(preview.figures.used)} of ${contractAmount(preview.figures.allowed)} ${unit} · ${percentText(preview.figures.percentUsed)}`}/><Row label={preview.figures.overBy>0?'Over by':'Leftover'} value={`${contractAmount(preview.figures.overBy||preview.figures.remaining)} ${unit}`}/></View>
      {day?<Text style={styles.small}>Finish marks the whole-project {whole.name}{preview.open.length?` and ${preview.open.map(value=>value.label).join(', ')}`:''} as finished on {contractDay(day)}.</Text>:null}
    </>:null}
  </FocusedSheet>;
}

/** Mockup screen 7. No sub-project target is ticked unless the Owner ticks it. */
export function ReopenWholeSheet({detail,repository,visible,onClose,onDone}:SheetProps){
  const[reason,setReason]=useState('');const[ticked,setTicked]=useState<Set<string>>(new Set());
  const{busy,error,run}=useSave(visible,()=>{setReason('');setTicked(new Set());});
  const{whole,figures}=detail,finished=figures.members.filter(value=>value.status==='complete');
  const toggle=(id:string)=>setTicked(current=>{const next=new Set(current);if(next.has(id))next.delete(id);else next.add(id);return next;});
  return <FocusedSheet visible={visible} eyebrow="REOPEN" title={`Reopen ${whole.name}?`} onClose={onClose} footer={<SheetActions cancelLabel="Back" primaryLabel="Reopen" disabled={!reason.trim()} busy={busy} onCancel={onClose} onPrimary={()=>void run(()=>repository.reopenWholeTarget(whole.id,reason,[...ticked]),()=>onDone('Reopened. The finish stays in the history.'))}/>}>
    <Text style={styles.small}>{whole.completedOn?`Finished on ${contractDay(whole.completedOn)}. `:''}Reopening keeps that in the history.</Text>
    {error?<Feedback kind="error">{error}</Feedback>:null}
    <AppField label="Reason *" value={reason} onChangeText={setReason}/>
    {finished.length?<View style={styles.card}><Text style={styles.rowStrong}>Reopen these too?</Text>
      {finished.map(value=>{const on=ticked.has(value.itemId);return <TouchableOpacity key={value.itemId} style={styles.tick} onPress={()=>toggle(value.itemId)} accessibilityRole="checkbox" accessibilityState={{checked:on}}>
        <View style={[styles.box,on&&styles.boxOn]}>{on?<Text style={styles.boxTick}>✓</Text>:null}</View><View style={styles.flex}><Text style={styles.rowStrong}>{value.label} · {value.name}</Text>{value.completedOn?<Text style={styles.small}>Finished {contractDay(value.completedOn)}</Text>:null}</View>
      </TouchableOpacity>;})}
      <Text style={styles.small}>None ticked: only the whole-project target reopens.</Text>
    </View>:null}
  </FocusedSheet>;
}

/** Mockup screen 8. Before and after, then a reason once anything is used. */
export function TotalModeSheet({detail,repository,visible,onClose,onDone}:SheetProps){
  const[quantity,setQuantity]=useState('');const[reason,setReason]=useState('');
  const[preview,setPreview]=useState<WholeModePreview|null>(null);const[previewError,setPreviewError]=useState<string|null>(null);
  const{busy,error,run}=useSave(visible,()=>{setQuantity('');setReason('');});
  const{whole}=detail,unit=whole.unitSymbol,to=whole.totalMode==='sum'?'set' as const:'sum' as const;
  useEffect(()=>{setPreview(null);setPreviewError(null);if(!visible||(to==='set'&&!quantity.trim()))return;let active=true;repository.previewTotalMode(whole.id,to,quantity).then(value=>{if(active)setPreview(value);}).catch(cause=>{if(active)setPreviewError(errorText(cause,'This change is not possible.'));});return()=>{active=false;};},[visible,repository,whole.id,to,quantity]);
  return <FocusedSheet visible={visible} eyebrow={whole.name.toUpperCase()} title="Change total type" onClose={onClose} footer={<SheetActions cancelLabel="Back" primaryLabel="Change total type" disabled={!preview||(preview.needsReason&&!reason.trim())} busy={busy} onCancel={onClose} onPrimary={()=>void run(()=>repository.changeTotalMode(whole.id,to,{setQuantity:quantity,reason}),()=>onDone('Total type changed.'))}/>}>
    <Note tone="quiet">{to==='set'?'Add up sub-projects → Set and divide. You type the total. Sub-project quantities and used amounts do not change.':'Set and divide → Add up sub-projects. The typed total is no longer used. The total becomes the sum of the sub-projects.'}</Note>
    {error??previewError?<Feedback kind="error">{error??previewError}</Feedback>:null}
    {to==='set'?<AppField label={`Total quantity, ${unit} *`} value={quantity} onChangeText={setQuantity} keyboardType="decimal-pad"/>:null}
    {preview?<>
      <Figures items={([['Now',preview.before],['After',preview.after]] as const).map(([label,value])=>({label,value:`${contractAmount(value.allowed)} ${unit}`,sub:`${contractAmount(value.used)} used · ${percentText(value.percentUsed)}`}))}/>
      <View style={styles.card}>{to==='set'?<Row label={preview.after.overAssigned>0?'Sub-projects exceed the total by':'Unassigned after'} value={`${contractAmount(preview.after.overAssigned||preview.after.unassigned)} ${unit}`}/>:<Row label={`Unassigned ${contractAmount(preview.before.unassigned)} ${unit}`} value="Removed"/>}</View>
      <AppField label={preview.needsReason?'Reason for the change *':'Reason for the change (optional)'} value={reason} onChangeText={setReason}/>
      {preview.needsReason?<Text style={styles.small}>Required because something is already used. It is kept in the history.</Text>:null}
    </>:null}
  </FocusedSheet>;
}

/** Mockup screen 9. Only the link is removed. */
export function CancelWholeSheet({detail,repository,visible,onClose,onDone}:SheetProps){
  const[reason,setReason]=useState('');
  const{busy,error,run}=useSave(visible,()=>setReason(''));
  const{whole,figures}=detail;
  return <FocusedSheet visible={visible} eyebrow={whole.name.toUpperCase()} title="Cancel whole-project target?" onClose={onClose} footer={<>
    <View style={styles.flex}><AppButton label="Cancel target" tone="danger" disabled={!reason.trim()} busy={busy} onPress={()=>void run(()=>repository.cancelWholeTarget(whole.id,reason),()=>onDone('Whole-project target cancelled. The sub-project targets stayed.'))}/></View>
    <AppButton label="Keep it" tone="secondary" disabled={busy} onPress={onClose}/></>}>
    <Note tone="quiet">The sub-project targets stay. They are only unlinked and keep their quantities, loads and history.</Note>
    {figures.members.length?<View style={styles.card}>{figures.members.map(value=><Row key={value.itemId} label={`${value.label} · ${value.name}`} value="Stays"/>)}</View>:null}
    <Text style={styles.small}>The whole-project {whole.name} target is marked Cancelled and stays in the history.</Text>
    {error?<Feedback kind="error">{error}</Feedback>:null}
    <AppField label="Reason *" value={reason} onChangeText={setReason}/>
  </FocusedSheet>;
}
