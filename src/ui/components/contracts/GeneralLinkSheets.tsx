import {useEffect,useState} from 'react';
import {Text,TouchableOpacity,View} from 'react-native';

import type {GeneralLinkOptions,GeneralLinkOutcome,GeneralLinkPreview,GeneralUndoPreview,TargetFigures,WholeTargetRepository} from '../../../data/repositories/WholeTargetRepository';
import {contractTrackingLabel} from '../../../domain/contractQuantities';
import type {WholeFigures} from '../../../domain/wholeTargets';
import {AppButton,AppField,Feedback} from '../AppPrimitives';
import {FocusedSheet} from '../FocusedSheet';
import {contractAmount,contractUsd} from './ContractParts';
import {historyDay,linkModeText} from './historyText';
import {Figures,Note,percentText,Row,styles} from './WholeParts';
import {errorText} from './WholeTargetSheets';

const figure=(label:string,quantity:number,used:number,percentUsed:number,unit:string)=>({label,value:`${contractAmount(used)} of ${contractAmount(quantity)} ${unit}`,sub:percentText(percentUsed)});
const locationFigures=(before:TargetFigures,after:TargetFigures,unit:string)=><Figures items={[figure('Before',before.quantity,before.used,before.percentUsed,unit),figure('After',after.quantity,after.used,after.percentUsed,unit)]}/>;
const wholeFigures=(value:{before:WholeFigures;after:WholeFigures},unit:string)=><Figures items={[figure('Before',value.before.allowed,value.before.used,value.before.percentUsed,unit),figure('After',value.after.allowed,value.after.used,value.after.percentUsed,unit)]}/>;
const total=(value:WholeFigures,unit:string)=>`${contractAmount(value.used)} of ${contractAmount(value.allowed)} ${unit}`;
const unchanged=(value:GeneralLinkOutcome)=>value.whole!==null&&value.whole.before.used===value.whole.after.used&&value.whole.before.allowed===value.whole.after.allowed;

/** Mockup screens 4b to 4d: choose the sub-project, see before and after, then Link. Nothing is chosen for the Owner. */
export function GeneralLinkSheet({repository,generalItemId,name,visible,onClose,onDone}:{repository:WholeTargetRepository;generalItemId:string;name:string;visible:boolean;onClose:()=>void;onDone:(message:string)=>void}){
  const[options,setOptions]=useState<GeneralLinkOptions|null>(null);const[preview,setPreview]=useState<GeneralLinkPreview|null>(null);
  const[merge,setMerge]=useState<'extra'|'included'|null>(null);const[error,setError]=useState<string|null>(null);const[busy,setBusy]=useState(false);
  useEffect(()=>{if(!visible)return;let active=true;setOptions(null);setPreview(null);setMerge(null);setError(null);
    repository.linkOptions(generalItemId).then(value=>{if(active)setOptions(value);}).catch(cause=>{if(active)setError(errorText(cause,'This target cannot be linked.'));});return()=>{active=false;};},[visible,repository,generalItemId]);
  async function choose(subProjectId:string){setError(null);setMerge(null);try{setPreview(await repository.previewGeneralLink(generalItemId,subProjectId));}catch(cause){setError(errorText(cause,'This sub-project cannot be chosen.'));}}
  async function link(){if(!preview)return;setBusy(true);setError(null);try{await repository.linkGeneral(generalItemId,preview.subProjectId,preview.kind==='merge'?merge!:undefined);onDone(`Linked to ${preview.subProjectName}.`);}catch(cause){setError(errorText(cause,'Could not link the target.'));}finally{setBusy(false);}}
  const unit=options?.general.unitSymbol??'';
  const others=options?.subProjects.filter(value=>value.projectId!==preview?.subProjectId).map(value=>value.name).join(', ')??'';
  const title=!preview?'Link to which sub-project?':preview.kind==='move'?`This becomes ${preview.subProjectName}'s target`:`Link to ${preview.subProjectName}`;
  return <FocusedSheet visible={visible} eyebrow={`${name.toUpperCase()} · GENERAL`} title={title} onClose={onClose} footer={<>
    {preview?<View style={styles.flex}><AppButton label="Link" disabled={preview.kind==='merge'&&!merge} busy={busy} onPress={()=>void link()}/></View>:null}
    <View style={preview?undefined:styles.flex}><AppButton label="Back" tone="secondary" disabled={busy} onPress={preview?()=>{setPreview(null);setError(null);}:onClose}/></View></>}>
    {error?<Feedback kind="error">{error}</Feedback>:null}
    {!preview&&options?<>
      <Text style={styles.small}>{contractAmount(options.used)} of {contractAmount(options.general.quantity)} {unit} used. Nothing changes until you confirm on the next screen.</Text>
      {options.subProjects.map(sub=><TouchableOpacity key={sub.projectId} style={[styles.card,styles.head]} disabled={Boolean(sub.blockedReason)} onPress={()=>void choose(sub.projectId)} accessibilityRole="button" accessibilityState={{disabled:Boolean(sub.blockedReason)}}>
        <View style={styles.flex}><Text style={styles.title}>{sub.name}</Text><Text style={styles.small}>{sub.match?`Has ${name} · ${contractAmount(sub.match.used)} of ${contractAmount(sub.match.quantity)} ${unit} used`:`No ${name} target in ${unit} yet`}</Text>{sub.blockedReason?<Text style={styles.small}>{sub.blockedReason}</Text>:null}</View>{sub.blockedReason?null:<Text style={styles.mark}>›</Text>}
      </TouchableOpacity>)}
    </>:null}
    {preview?.kind==='move'?<Move preview={preview} others={others}/>:null}
    {preview?.kind==='merge'?<Merge preview={preview} merge={merge} onMerge={setMerge}/>:null}
  </FocusedSheet>;
}

function Move({preview,others}:{preview:GeneralLinkPreview;others:string}){
  const{general,whole}=preview,unit=general.unitSymbol,outcome=preview.outcomes.move as GeneralLinkOutcome,after=outcome.location.after!;
  return <>
    <View style={styles.card}><Text style={styles.title}>{preview.subProjectName} · {general.name}</Text><Row label="Quantity" value={`${contractAmount(after.quantity)} ${unit}`}/><Row label="Used" value={`${contractAmount(after.used)} of ${contractAmount(after.quantity)} ${unit} · ${percentText(after.percentUsed)}`}/><Row label="Remaining" value={`${contractAmount(Math.max(0,after.quantity-after.used))} ${unit}`}/></View>
    <Note tone="red">This could be counted twice. Check that the {contractAmount(general.used)} {unit} used in General are not already in {others||'another sub-project'}.</Note>
    {whole&&outcome.whole?<View style={styles.card}><Text style={styles.rowStrong}>{whole.joins?'Joins the':'In the'} whole-project {whole.name} target</Text>{wholeFigures(outcome.whole,unit)}
      <Text style={styles.small}>{unchanged(outcome)?'Already counted there, so it stays':'Already counted there? Then it stays'} {total(outcome.whole.after,unit)}. It is not added again.</Text>
      {whole.totalMode==='set'?<Text style={styles.small}>In “Set and divide”, the typed total stays. The unassigned part gets smaller.</Text>:null}
    </View>:null}
    <Note tone="quiet">Loads already recorded stay as General and are not changed. Only the target is counted under {preview.subProjectName}.</Note>
    <Text style={styles.small}>Kept in History. You can undo it later, with a reason.</Text>
  </>;
}

function Merge({preview,merge,onMerge}:{preview:GeneralLinkPreview;merge:'extra'|'included'|null;onMerge:(value:'extra'|'included')=>void}){
  const{general,whole,subProjectName}=preview,target=preview.target!,unit=general.unitSymbol,extra=preview.outcomes.extra!,included=preview.outcomes.included!;
  const choices=[{id:'extra' as const,title:'Extra work',text:`The ${contractAmount(general.quantity)} ${unit} is added on top of the ${contractAmount(target.quantity)} ${unit}.`,outcome:extra},
    {id:'included' as const,title:`Already included in the ${contractAmount(target.quantity)} ${unit}`,text:`The quantity stays ${contractAmount(target.quantity)} ${unit}.`,outcome:included}];
  const verb=(value:GeneralLinkOutcome)=>unchanged(value)?'stays':'becomes';
  return <>
    <View style={styles.card}><Row label="General target" value={`${contractAmount(general.used)} of ${contractAmount(general.quantity)} ${unit} used`}/><Row label={`${subProjectName} target`} value={`${contractAmount(target.used)} of ${contractAmount(target.quantity)} ${unit} used`}/>
      <Row label={`${subProjectName} keeps`} value={`${target.unitPriceUsd===null?'Unpriced':`${contractUsd(target.unitPriceUsd)} / ${unit}`} · ${contractTrackingLabel(target.tracking)}`}/><Text style={styles.small}>Its own price and way of counting do not change.</Text></View>
    <Note tone="red">This could be counted twice. Check that the {contractAmount(general.used)} {unit} used in General are not already in the {contractAmount(target.used)} {unit} of {subProjectName}. Both choices add them.</Note>
    <Text style={styles.rowStrong}>What is the old {contractAmount(general.quantity)} {unit}? *</Text>
    {choices.map(choice=>{const on=merge===choice.id;return <TouchableOpacity key={choice.id} style={[styles.mode,on&&styles.modeOn]} onPress={()=>onMerge(choice.id)} accessibilityRole="radio" accessibilityState={{checked:on}}>
      <View style={styles.head}><View style={styles.radio}>{on?<View style={styles.radioDot}/>:null}</View><View style={styles.flex}><Text style={styles.rowStrong}>{choice.title}</Text><Text style={styles.small}>{choice.text}</Text></View></View>
      <Text style={styles.rowStrong}>{subProjectName}</Text>{locationFigures(choice.outcome.location.before!,choice.outcome.location.after!,unit)}
      {choice.outcome.whole?<><Text style={styles.rowStrong}>Whole project</Text>{wholeFigures(choice.outcome.whole,unit)}</>:null}
    </TouchableOpacity>;})}
    {preview.leaves?<View style={styles.card}><Text style={styles.rowStrong}>Leaves the whole-project {preview.leaves.name} target</Text>{wholeFigures(preview.leaves,unit)}</View>:null}
    {extra.whole&&included.whole?<Note tone="amber">General already in the whole total? It is never added twice. Extra work: the total {verb(extra)} {total(extra.whole.after,unit)}. Already included: it {verb(included)} {total(included.whole.after,unit)}.</Note>:null}
    {whole?.totalMode==='set'?<Note tone="quiet">In “Set and divide”, the typed total stays. With Extra work, the unassigned part gets smaller.</Note>:null}
    <Note tone="quiet">Loads already recorded stay as General and are not changed.</Note>
    <Text style={styles.small}>Kept in History. You can undo it later, with a reason.</Text>
    {!merge?<Text style={styles.small}>Choose one to turn on Link.</Text>:null}
  </>;
}

/** Mockup screen 4e. A reason is required; refused once new sub-project loads count against it. */
export function UndoLinkSheet({repository,generalItemId,name,unit,visible,onClose,onDone}:{repository:WholeTargetRepository;generalItemId:string;name:string;unit:string;visible:boolean;onClose:()=>void;onDone:(message:string)=>void}){
  const[preview,setPreview]=useState<GeneralUndoPreview|null>(null);const[reason,setReason]=useState('');const[error,setError]=useState<string|null>(null);const[busy,setBusy]=useState(false);
  useEffect(()=>{if(!visible)return;let active=true;setPreview(null);setReason('');setError(null);
    repository.previewUndoGeneralLink(generalItemId).then(value=>{if(active)setPreview(value);}).catch(cause=>{if(active)setError(errorText(cause,'This link cannot be undone.'));});return()=>{active=false;};},[visible,repository,generalItemId]);
  async function undo(){setBusy(true);setError(null);try{await repository.undoGeneralLink(generalItemId,reason);onDone('Link undone.');}catch(cause){setError(errorText(cause,'Could not undo the link.'));}finally{setBusy(false);}}
  const change=(before:{quantity:number;used:number},after:{quantity:number;used:number})=>`${contractAmount(before.used)} of ${contractAmount(before.quantity)} → ${contractAmount(after.used)} of ${contractAmount(after.quantity)} ${unit}`;
  return <FocusedSheet visible={visible} eyebrow={`${name.toUpperCase()}${preview?` · ${preview.subProjectName.toUpperCase()}`:''}`} title="Undo this link?" onClose={onClose} footer={<>
    <View style={styles.flex}><AppButton label="Undo link" disabled={!preview||Boolean(preview.blockedReason)||!reason.trim()} busy={busy} onPress={()=>void undo()}/></View><AppButton label="Back" tone="secondary" disabled={busy} onPress={onClose}/></>}>
    {error?<Feedback kind="error">{error}</Feedback>:null}
    {preview?<>
      {preview.blockedReason?<Feedback kind="warning">{preview.blockedReason}</Feedback>:null}
      <View style={styles.card}><Text style={styles.rowStrong}>{historyDay(preview.linkedAt)} · General target linked</Text><Text style={styles.small}>{linkModeText(preview.mode,preview.general.quantity,unit)}</Text>
        <Row label={preview.subProjectName} value={preview.location.after?change(preview.location.before!,preview.location.after):'No longer has this target'}/>
        {preview.whole?<Row label="Whole project" value={change({quantity:preview.whole.before.allowed,used:preview.whole.before.used},{quantity:preview.whole.after.allowed,used:preview.whole.after.used})}/>:null}
        <Row label="General target" value={`Back: ${contractAmount(preview.general.used)} of ${contractAmount(preview.general.quantity)} ${unit}`}/></View>
      <AppField label="Reason *" value={reason} onChangeText={setReason} placeholder="For example Wrong sub-project"/>
      <Text style={styles.small}>The link and the undo both stay in History.</Text>
    </>:null}
  </FocusedSheet>;
}
