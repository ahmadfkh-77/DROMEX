import {useEffect,useRef,useState} from 'react';
import {Text,TouchableOpacity,View} from 'react-native';

import type {GeneralMoveLine,GeneralMoveOutcome,GeneralMovePreview,GeneralMoveState,GeneralMoveUndoPreview,MoveDestination,MoveFigures,WholeTargetRepository} from '../../../data/repositories/WholeTargetRepository';
import {contractTrackingLabel} from '../../../domain/contractQuantities';
import type {GeneralMoveMode,WholeFigures} from '../../../domain/wholeTargets';
import {AppButton,AppField,Feedback} from '../AppPrimitives';
import {FocusedSheet} from '../FocusedSheet';
import {colors} from '../../theme';
import {contractAmount,contractDay,contractUsd} from './ContractParts';
import {historyDay,moveModeText} from './historyText';
import {Figures,Fold,Note,percentText,Row,styles} from './WholeParts';
import {errorText} from './WholeTargetSheets';

/**
 * DEC-588 (output/subprojects-general-mockup.html). Once a project has sub-projects the General target shows only what it used, and a typed
 * part of it can be moved to a sub-project's target. Every figure comes from the repository; these screens only format and ask.
 */

const left=(value:{quantity:number;used:number;percentUsed:number;remaining:number})=>({value:`${contractAmount(value.used)} of ${contractAmount(value.quantity)}`,sub:`${percentText(value.percentUsed)} · ${contractAmount(value.remaining)} left`});
const locationPair=(before:MoveFigures|null,after:MoveFigures,unit:string)=><Figures items={[before?{label:'Before',...left(before),value:`${left(before).value} ${unit}`}:{label:'Before',value:'No target'},{label:'After',...left(after),value:`${left(after).value} ${unit}`}]}/>;
const wholePair=(value:{before:WholeFigures;after:WholeFigures},unit:string)=><Figures items={([['Before',value.before],['After',value.after]] as const).map(([label,figures])=>({label,value:`${contractAmount(figures.used)} of ${contractAmount(figures.allowed)} ${unit}`,sub:`${percentText(figures.percentUsed)} · ${contractAmount(figures.remaining)} left`}))}/>;
const usedPair=(before:number,after:number,unit:string)=><Figures items={[{label:'Before',value:`${contractAmount(before)} ${unit} used`},{label:'After',value:`${contractAmount(after)} ${unit} used`}]}/>;

/** Mockup screens 1, 4a, 5b and 6b: the General target's used amount, the Move button and the Moves list (closed by default). */
export function GeneralMovePanel({state,onMove,onUndo}:{state:GeneralMoveState;onMove:()=>void;onUndo:(move:GeneralMoveLine)=>void}){
  const[open,setOpen]=useState(false);
  const unit=state.unitSymbol,undone=state.moves.filter(value=>value.undoneAt).length;
  const hint=!state.moves.length?'No moves yet':`${state.moves.length} move${state.moves.length===1?'':'s'}${undone?`, ${undone} undone`:''}`;
  // Newest first; an undo is its own line, dated the day it was made.
  const lines=[...state.moves.map(move=>({at:move.createdAt,move,undo:false})),...state.moves.filter(move=>move.undoneAt).map(move=>({at:move.undoneAt!,move,undo:true}))].sort((a,b)=>b.at.localeCompare(a.at));
  return <>
    <View style={styles.card}>
      <Figures items={[{label:'Used',value:`${contractAmount(state.unmoved)} ${unit}`}]}/>
      <Text style={styles.small}>{state.moved>0?`${contractAmount(state.usedAtFirst)} ${unit} at first · ${contractAmount(state.moved)} ${unit} moved`:'From before sub-projects'}{'\n'}No limit, because this project has sub-projects.</Text>
    </View>
    {state.moveBlockedReason===null?<>
      <AppButton label="Move to a sub-project" onPress={onMove}/>
      <Text style={styles.small}>You can still move up to {contractAmount(state.unmoved)} {unit}.</Text>
    </>:<Note tone="quiet">{state.unmoved>0?state.moveBlockedReason:'Nothing left to move.'}</Note>}
    <Fold title="Moves" hint={hint} open={open} onToggle={()=>setOpen(value=>!value)}/>
    {open&&lines.length?<View style={styles.card}>{lines.map(({move,undo})=><View key={`${move.id}${undo?'-undo':''}`} style={styles.history}>
      {undo?<><Text style={styles.rowStrong}>{historyDay(move.undoneAt!)} · Undone: {contractAmount(move.amount)} {unit} to {move.subProjectName}</Text><Text style={styles.small}>Reason: {move.undoReason}</Text></>
        :<><Text style={styles.rowStrong}>{contractDay(move.movedOn)} · {contractAmount(move.amount)} {unit} to {move.subProjectName}</Text>
          <Text style={styles.small}>{moveModeText(move.mode)}{move.targetName?` · ${move.targetName}`:''}{move.createdTarget?' · target created':''}{move.undoneAt?' · undone':''}</Text>
          {move.undoneAt?null:<TouchableOpacity style={undoStyle} onPress={()=>onUndo(move)} accessibilityRole="button"><Text style={undoText}>Undo this move</Text></TouchableOpacity>}</>}
    </View>)}</View>:null}
    {state.splitOn?<Note tone="quiet">Daily Reports dated before the project was split still show the {contractAmount(state.storedQuantity)} {unit} limit.</Note>:null}
  </>;
}
const undoStyle={minHeight:44,justifyContent:'center' as const};
const undoText={color:colors.brandDark,fontSize:13,fontWeight:'900' as const};

type Step='sub'|'target'|'amount';

/** Mockup screens 3a to 3f and 5a: choose the sub-project (and its target when there are several), type the amount, choose how it counts. */
export function GeneralMoveSheet({repository,generalItemId,name,unit,visible,onClose,onDone}:{repository:WholeTargetRepository;generalItemId:string;name:string;unit:string;visible:boolean;onClose:()=>void;onDone:(message:string)=>void}){
  const[destinations,setDestinations]=useState<MoveDestination[]|null>(null);const[step,setStep]=useState<Step>('sub');
  const[subProjectId,setSubProjectId]=useState('');const[targetItemId,setTargetItemId]=useState<string|undefined>(undefined);
  const[amount,setAmount]=useState('');const[limit,setLimit]=useState('');const[price,setPrice]=useState('');const[mode,setMode]=useState<GeneralMoveMode|null>(null);
  const[preview,setPreview]=useState<GeneralMovePreview|null>(null);const[error,setError]=useState<string|null>(null);const[busy,setBusy]=useState(false);
  useEffect(()=>{if(!visible)return;let active=true;setDestinations(null);setStep('sub');setSubProjectId('');setTargetItemId(undefined);setAmount('');setLimit('');setPrice('');setMode(null);setPreview(null);setError(null);
    repository.moveDestinations(generalItemId).then(value=>{if(active)setDestinations(value);}).catch(cause=>{if(active)setError(errorText(cause,'This target cannot be moved.'));});return()=>{active=false;};},[visible,repository,generalItemId]);
  const destination=destinations?.find(value=>value.subProjectId===subProjectId)??null;
  const creating=step==='amount'&&destination!==null&&destination.targets.length===0;
  useEffect(()=>{if(!visible||step!=='amount'||!subProjectId)return;let active=true;
    repository.previewGeneralMove(generalItemId,{subProjectId,targetItemId,amount,...(creating?{newTarget:{quantity:limit,unitPriceUsd:price}}:{})})
      .then(value=>{if(active){setPreview(value);setError(null);}}).catch(cause=>{if(active){setPreview(null);setError(errorText(cause,'This move is not possible.'));}});
    return()=>{active=false;};},[visible,step,subProjectId,targetItemId,amount,limit,price,creating,repository,generalItemId]);
  function chooseSub(value:MoveDestination){setSubProjectId(value.subProjectId);setMode(null);setPreview(null);setError(null);
    if(value.targets.length>1){setTargetItemId(undefined);setStep('target');}else{setTargetItemId(value.targets[0]?.itemId);setStep('amount');}}
  function back(){setError(null);if(step==='amount'&&destination&&destination.targets.length>1){setStep('target');setMode(null);}else if(step==='sub')onClose();else{setStep('sub');setMode(null);setPreview(null);}}
  // Rule 4: a second tap while saving does nothing (the button is also disabled while busy, and the repository refuses a second save).
  const saving=useRef(false);
  async function move(){if(!mode||saving.current)return;saving.current=true;setBusy(true);setError(null);
    try{await repository.moveGeneral(generalItemId,{subProjectId,targetItemId,amount,mode,...(creating?{newTarget:{quantity:limit,unitPriceUsd:price}}:{})});onDone(`${amount.trim()} ${unit} moved to ${destination?.name??'the sub-project'}.`);}
    catch(cause){setError(errorText(cause,'Could not move the amount.'));}finally{saving.current=false;setBusy(false);}}
  const subName=destination?.name??'';
  const title=step==='sub'?'Move to which sub-project?':step==='target'?'Count in which target?':`Move to ${subName}`;
  const amountError=preview?.errors.find(value=>value.includes('at most')||value==='Nothing is left to move.'||value==='The amount must be greater than zero.')??null;
  const otherErrors=preview?.errors.filter(value=>value!==amountError&&!value.startsWith('Enter ')&&!value.startsWith('Choose the target'))??[];
  const ready=!!preview?.ok&&!!preview.outcomes;
  return <FocusedSheet visible={visible} eyebrow={`${name.toUpperCase()} · GENERAL`} title={title} onClose={onClose} footer={<>
    {step==='amount'?<View style={styles.flex}><AppButton label={creating?'Create and move':'Move'} disabled={!ready||!mode} busy={busy} onPress={()=>void move()}/></View>:null}
    <View style={step==='amount'?undefined:styles.flex}><AppButton label="Back" tone="secondary" disabled={busy} onPress={back}/></View></>}>
    {error?<Feedback kind="error">{error}</Feedback>:null}
    {step==='sub'&&destinations?<>
      {destinations.length?<Text style={styles.small}>Every sub-project is listed. Nothing changes yet.</Text>:null}
      {destinations.map(value=>{const only=value.targets.length===1?value.targets[0]!:null;
        return <TouchableOpacity key={value.subProjectId} style={[styles.card,styles.head]} onPress={()=>chooseSub(value)} accessibilityRole="button">
          <View style={styles.flex}><Text style={styles.title}>{value.name}</Text>
            <Text style={styles.small}>{only?`${only.name} · ${contractAmount(only.used)} of ${contractAmount(only.quantity)} ${unit} used`:value.targets.length?`${value.targets.length} targets in ${unit}`:`No target in ${unit} yet`}</Text>
            {only?.blockedReason?<Text style={styles.small}>{only.blockedReason}</Text>:null}</View><Text style={styles.mark}>›</Text>
        </TouchableOpacity>;})}
    </>:null}
    {step==='target'&&destination?<>
      <Text style={styles.small}>{destination.name} · targets in {unit}. Nothing is chosen for you.</Text>
      {destination.targets.map(value=><TouchableOpacity key={value.itemId} style={[styles.card,styles.head]} disabled={Boolean(value.blockedReason)} onPress={()=>{setTargetItemId(value.itemId);setStep('amount');}} accessibilityRole="button" accessibilityState={{disabled:Boolean(value.blockedReason)}}>
        <View style={styles.flex}><Text style={styles.title}>{value.name}</Text><Text style={styles.small}>{contractAmount(value.used)} of {contractAmount(value.quantity)} {unit} used</Text>{value.blockedReason?<Text style={styles.small}>{value.blockedReason}</Text>:null}</View>{value.blockedReason?null:<Text style={styles.mark}>›</Text>}
      </TouchableOpacity>)}
    </>:null}
    {step==='amount'?<AmountStep preview={preview} name={name} unit={unit} subName={subName} creating={creating} amount={amount} onAmount={setAmount} limit={limit} onLimit={setLimit} price={price} onPrice={setPrice} mode={mode} onMode={setMode} amountError={amountError} otherErrors={otherErrors}/>:null}
  </FocusedSheet>;
}

function AmountStep({preview,name,unit,subName,creating,amount,onAmount,limit,onLimit,price,onPrice,mode,onMode,amountError,otherErrors}:{
  preview:GeneralMovePreview|null;name:string;unit:string;subName:string;creating:boolean;amount:string;onAmount:(value:string)=>void;limit:string;onLimit:(value:string)=>void;
  price:string;onPrice:(value:string)=>void;mode:GeneralMoveMode|null;onMode:(value:GeneralMoveMode)=>void;amountError:string|null;otherErrors:string[];
}){
  const target=preview?.target??null,typed=preview?.amount??null,outcomes=preview?.outcomes??null;
  const otherName=target&&target.name.trim().toLowerCase()!==name.trim().toLowerCase();
  const destLabel=otherName?`${subName} · ${target.name}`:subName;
  const amountText=typed===null?'the amount':`${contractAmount(typed)} ${unit}`;
  const limitText=target?`${contractAmount(target.quantity)} ${unit}`:creating&&preview?.creates?.quantity!=null?`${contractAmount(preview.creates.quantity)} ${unit}`:'the limit';
  const choices:{id:GeneralMoveMode;title:string;text:string}[]=[
    {id:'included',title:'Already included',text:target?`The ${amountText} is part of ${subName}'s ${limitText}. The limit stays.`:`The ${amountText} is part of the ${limitText}.`},
    {id:'extra',title:'Extra work',text:creating&&typed!==null&&preview?.creates?.quantity!=null?`The limit becomes ${contractAmount(preview.creates.quantity)} + ${contractAmount(typed)} = ${contractAmount(preview.creates.quantity+typed)} ${unit}.`:`${subName}'s limit goes up by ${amountText}.`},
  ];
  return <>
    {otherName&&target?<View style={styles.card}><Text style={styles.title}>{target.name}</Text><Text style={styles.small}>{subName} · {contractAmount(target.used)} of {contractAmount(target.quantity)} {unit} used.{target.only?` This is its only target in ${unit}.`:''}</Text></View>:null}
    {creating?<Text style={styles.small}>{subName} has no target in {unit} yet.</Text>:null}
    <View>
      <AppField label={`Amount to move, ${unit} *`} value={amount} onChangeText={onAmount} keyboardType="decimal-pad"/>
      {preview?<Text style={styles.small}>{contractAmount(preview.unmoved)} {unit} left in General.</Text>:null}
      {amountError?<Note tone="red">{amountError}</Note>:null}
    </View>
    {creating?<>
      <AppField label={`${subName} limit, ${unit} *`} value={limit} onChangeText={onLimit} keyboardType="decimal-pad"/>
      <View><AppField label={`Price per ${unit} (optional)`} value={price} onChangeText={onPrice} keyboardType="decimal-pad" placeholder="No price"/><Text style={styles.small}>Without a price, no money value is counted for it.</Text></View>
      {preview?.creates?<View style={styles.card}><Text style={styles.title}>Will be created</Text>
        <Row label="Sub-project" value={subName}/><Row label="Target" value={preview.creates.name}/>
        <Row label="Limit typed" value={preview.creates.quantity===null?'—':`${contractAmount(preview.creates.quantity)} ${unit}`}/>
        <Row label="Price" value={preview.creates.unitPriceUsd===null?'None':`${contractUsd(preview.creates.unitPriceUsd)} / ${unit}`}/>
        <Text style={styles.small}>Same materials and tracking as General ({contractTrackingLabel(preview.creates.trackingMode)}{preview.creates.materialNames.length?` · ${preview.creates.materialNames.join(', ')}`:''}).</Text>
      </View>:null}
    </>:null}
    {otherErrors.map(value=><Feedback key={value} kind="error">{value}</Feedback>)}
    {outcomes&&preview?<>
      <Text style={styles.rowStrong}>How should {subName} count this {amountText}? *</Text>
      {choices.map(choice=>{const on=mode===choice.id,outcome:GeneralMoveOutcome=outcomes[choice.id];return <TouchableOpacity key={choice.id} style={[styles.mode,on&&styles.modeOn]} onPress={()=>onMode(choice.id)} accessibilityRole="radio" accessibilityState={{checked:on}}>
        <View style={styles.head}><View style={styles.radio}>{on?<View style={styles.radioDot}/>:null}</View><View style={styles.flex}><Text style={styles.rowStrong}>{choice.title}</Text><Text style={styles.small}>{choice.text}</Text></View></View>
        <Text style={styles.rowStrong}>General</Text>{usedPair(outcome.general.before,outcome.general.after,unit)}
        <Text style={styles.rowStrong}>{destLabel}</Text>{locationPair(outcome.location.before,outcome.location.after,unit)}
        {outcome.whole&&preview.whole?<><Text style={styles.rowStrong}>Whole project{otherName?` ${preview.whole.name}`:''}</Text>{wholePair(outcome.whole,unit)}</>:null}
      </TouchableOpacity>;})}
      {preview.whole?.joins&&target?<Note tone="amber">{target.name} joins the whole-project {preview.whole.name} total, so its {contractAmount(target.quantity)} {unit} limit is added.</Note>:null}
      {preview.valueUsd!==null&&typed!==null&&preview.priceUsd!==null?<Note tone="quiet">The {contractAmount(typed)} {unit} is priced at {subName}'s price: {contractAmount(typed)} {unit} × {contractUsd(preview.priceUsd)} = {contractUsd(preview.valueUsd)}.</Note>:null}
      <Note tone="quiet">Old loads and receipts do not change.</Note>
      {!mode?<Text style={styles.small}>Choose one to turn on {creating?'Create and move':'Move'}.</Text>:null}
    </>:null}
  </>;
}

/** Mockup screens 6a and 6c. A reason is required; refused, with nothing changed, once new loads count at the sub-project since the move. */
export function UndoMoveSheet({repository,move,name,unit,visible,onClose,onDone}:{repository:WholeTargetRepository;move:GeneralMoveLine|null;name:string;unit:string;visible:boolean;onClose:()=>void;onDone:(message:string)=>void}){
  const[preview,setPreview]=useState<GeneralMoveUndoPreview|null>(null);const[reason,setReason]=useState('');const[error,setError]=useState<string|null>(null);const[busy,setBusy]=useState(false);
  useEffect(()=>{if(!visible||!move)return;let active=true;setPreview(null);setReason('');setError(null);
    repository.previewUndoGeneralMove(move.id).then(value=>{if(active)setPreview(value);}).catch(cause=>{if(active)setError(errorText(cause,'This move cannot be undone.'));});return()=>{active=false;};},[visible,repository,move]);
  const saving=useRef(false);
  async function undo(){if(!move||saving.current)return;saving.current=true;setBusy(true);setError(null);try{await repository.undoGeneralMove(move.id,reason);onDone('Move undone. The move and the undo stay in History.');}catch(cause){setError(errorText(cause,'Could not undo the move.'));}finally{saving.current=false;setBusy(false);}}
  const blocked=preview?.blockedReason??null;
  const head=move?<View style={styles.history}><Text style={styles.rowStrong}>{contractDay(move.movedOn)} · {contractAmount(move.amount)} {unit} to {move.subProjectName}</Text><Text style={styles.small}>{moveModeText(move.mode)}</Text></View>:null;
  return <FocusedSheet visible={visible} eyebrow={`${name.toUpperCase()} · GENERAL`} title={blocked?'Cannot undo this move':'Undo this move?'} onClose={onClose} footer={blocked?<View style={styles.flex}><AppButton label="Back" tone="secondary" onPress={onClose}/></View>:<>
    <View style={styles.flex}><AppButton label="Undo move" disabled={!preview||!reason.trim()} busy={busy} onPress={()=>void undo()}/></View><AppButton label="Back" tone="secondary" disabled={busy} onPress={onClose}/></>}>
    {error?<Feedback kind="error">{error}</Feedback>:null}
    {blocked?<><View style={styles.card}>{head}</View><Note tone="red">{blocked}</Note></>:null}
    {preview&&!blocked&&move?<>
      <View style={styles.card}>{head}
        <Text style={styles.rowStrong}>General</Text>{usedPair(preview.general.before,preview.general.after,unit)}
        <Text style={styles.rowStrong}>{move.subProjectName}</Text>{locationPair(preview.location.before,preview.location.after,unit)}
        {preview.whole?<><Text style={styles.rowStrong}>Whole project</Text>{wholePair(preview.whole,unit)}</>:null}
      </View>
      <AppField label="Reason *" value={reason} onChangeText={setReason} placeholder="For example Wrong sub-project"/>
      {move.mode==='extra'?<Note tone="quiet">{move.subProjectName}'s limit goes back down by the moved {contractAmount(move.amount)} {unit}: {contractAmount(preview.location.before.quantity)} {unit} to {contractAmount(preview.location.after.quantity)} {unit}.</Note>:null}
      <Text style={styles.small}>The move and the undo both stay in History.</Text>
    </>:null}
  </FocusedSheet>;
}
