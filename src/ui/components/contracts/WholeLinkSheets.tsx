import {useEffect,useMemo,useState} from 'react';
import {StyleSheet,Text,TouchableOpacity,View} from 'react-native';

import type {ContractFormSetup,ContractQuantitiesRepository} from '../../../data/repositories/ContractQuantitiesRepository';
import type {WholeLinkInput,WholeLinkOption,WholeLinkPreview,WholeTargetRepository,WholeUnlinkedSub} from '../../../data/repositories/WholeTargetRepository';
import {contractTrackingLabel,type ContractTrackingMode} from '../../../domain/contractQuantities';
import {previewForChoice,type WholeTarget} from '../../../domain/wholeTargets';
import {AppField,Feedback} from '../AppPrimitives';
import {FocusedSheet,SheetActions} from '../FocusedSheet';
import {GroupedSearchableSelect} from '../GroupedSearchableSelect';
import {colors} from '../../theme';
import {contractAmount} from './ContractParts';
import {errorText} from './WholeTargetSheets';
import {Note,styles as parts} from './WholeParts';

/** DEC-590 mockup screens 2, 2b, 3 and 4. Linking one sub-project target to a whole-project target; nothing is pre-selected or automatic. */

/** One choice: name first, then material and unit; the same name is marked, never chosen by itself. */
export function ChoiceRow({title,detail,suggested,refusal,on,onPress}:{title:string;detail:string;suggested:boolean;refusal:string|null;on:boolean;onPress:()=>void}){
  return <TouchableOpacity style={[styles.choice,on&&styles.choiceOn]} onPress={onPress} disabled={Boolean(refusal)} accessibilityRole="radio" accessibilityState={{checked:on,disabled:Boolean(refusal)}} accessibilityLabel={`${title}, ${detail}${suggested?', same name, suggested':''}`}>
    <View style={[parts.radio,styles.radioTop]}>{on?<View style={parts.radioDot}/>:null}</View>
    <View style={parts.flex}>
      <Text style={[styles.choiceTitle,refusal!==null&&styles.muted]}>{title}</Text>
      <Text style={parts.small}>{detail}</Text>
      {suggested?<Text style={styles.suggested}>Same name - suggested</Text>:null}
      {refusal?<Text style={styles.refusal}>{refusal}</Text>:null}
    </View>
  </TouchableOpacity>;
}

/** The whole-project targets a sub-project target can join, same name first (the add-target form and the target page). */
export function WholeOptionList({options,selectedId,onSelect}:{options:WholeLinkOption[];selectedId:string;onSelect:(id:string)=>void}){
  return <>{options.map(option=><ChoiceRow key={option.wholeTargetId} title={option.name} detail={`${option.detail} · ${contractAmount(option.allowed)} ${option.unitSymbol}`} suggested={option.sameName} refusal={option.refusal} on={selectedId===option.wholeTargetId} onPress={()=>onSelect(option.wholeTargetId)}/>)}</>;
}

/** Before and after: add-up mode adds the target's limit and used; set-total mode keeps the total and changes the unassigned amount. */
export function TotalBeforeAfter({whole,preview,afterLabel='AFTER LINKING'}:{whole:WholeTarget;preview:WholeLinkPreview|null;afterLabel?:string}){
  const unit=whole.unitSymbol,before=preview?.before,after=preview?.after??null,set=whole.totalMode==='set';
  return <View style={parts.card}>
    <Text style={parts.rowStrong}>Total, before and after</Text>
    <View style={parts.figures}>
      <View style={parts.figure}><Text style={parts.figureLabel}>NOW</Text><Text style={parts.figureValue}>{before?`${contractAmount(before.allowed)} ${unit}`:'…'}</Text>{before?<Text style={parts.figureSub}>{contractAmount(before.used)} used</Text>:null}</View>
      <View style={parts.figure}><Text style={parts.figureLabel}>{afterLabel}</Text><Text style={parts.figureValue}>{after?`${contractAmount(after.allowed)} ${unit}`:'Choose a target'}</Text>{after?<Text style={parts.figureSub}>{contractAmount(after.used)} used</Text>:null}</View>
    </View>
    {set
      ?<Note tone="quiet">Set a total and divide it: the total stays {contractAmount(whole.setQuantity??0)} {unit}; only the unassigned amount changes{before&&after?`, ${contractAmount(before.unassigned)} → ${contractAmount(after.unassigned)} ${unit}`:''}.{after&&after.overAssigned>0?` The sub-projects would add up to ${contractAmount(after.overAssigned)} ${unit} more than the total.`:''}</Note>
      :<Text style={parts.small}>Add up the sub-projects: the chosen target's limit and use are added.{before&&after&&preview?.target?` ${contractAmount(before.allowed)} + ${contractAmount(preview.target.quantity)} = ${contractAmount(after.allowed)} ${unit}.`:''}</Text>}
  </View>;
}

const MODES:ContractTrackingMode[]=['automatic','linked_manual','manual'];

/** Mockup screens 2 and 2b: from the whole-project target page, link one of the sub-project's targets, or create one only when it has none. */
export function LinkSubSheet({whole,sub,repository,contracts,visible,onClose,onDone}:{whole:WholeTarget;sub:WholeUnlinkedSub|null;repository:WholeTargetRepository;contracts:ContractQuantitiesRepository;visible:boolean;onClose:()=>void;onDone:(message:string)=>void}){
  const[chosen,setChosen]=useState('');const[name,setName]=useState('');const[quantity,setQuantity]=useState('');
  const[tracking,setTracking]=useState<ContractTrackingMode>('automatic');const[materialIds,setMaterialIds]=useState<string[]>([]);
  const[setup,setSetup]=useState<ContractFormSetup|null>(null);
  const[held,setHeld]=useState<{key:string;value:WholeLinkPreview}|null>(null);const[busy,setBusy]=useState(false);const[error,setError]=useState<string|null>(null);
  const creating=Boolean(sub&&!sub.candidates.length),template=sub?.newTargetTemplate??null,unit=whole.unitSymbol;
  useEffect(()=>{if(!visible)return;setChosen('');setName(whole.name);setQuantity('');setError(null);setHeld(null);
    setTracking(template?.trackingMode??'automatic');setMaterialIds(template?.materialIds??[]);},[visible,sub?.subProjectId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{if(visible&&creating&&!template&&!setup)contracts.getSetup().then(setSetup).catch(()=>undefined);},[visible,creating,template,setup,contracts]);
  const input:WholeLinkInput|null=!sub?null:creating?{subProjectId:sub.subProjectId,create:{name,quantity,trackingMode:tracking,materialIds:tracking==='manual'?[]:materialIds}}:chosen?{itemId:chosen}:null;
  const key=JSON.stringify(input);
  // The previous choice's figures are never shown for a new one: until its own preview arrives the total reads "…" and Link stays off.
  const preview=previewForChoice(held,key);
  useEffect(()=>{
    if(!visible)return;let active=true;
    // With nothing chosen the preview still gives the total now.
    repository.previewLink(whole.id,input??{itemId:''}).then(value=>{if(active)setHeld({key,value});}).catch(()=>{if(active)setHeld(null);});
    return()=>{active=false;};
  },[visible,key]); // eslint-disable-line react-hooks/exhaustive-deps
  const groups=useMemo(()=>{
    const byCategory=new Map<string,{id:string;label:string;options:{id:string;label:string;detail?:string}[]}>();
    for(const material of setup?.materials??[]){
      if(materialIds.includes(material.id))continue;
      const group=byCategory.get(material.categoryName)??{id:material.categoryName,label:material.categoryName,options:[]};
      group.options.push({id:material.id,label:material.name,detail:material.unitSymbol?`Usually in ${material.unitSymbol}`:undefined});byCategory.set(material.categoryName,group);
    }
    return[...byCategory.values()];
  },[setup,materialIds]);
  const ready=Boolean(input&&preview?.ok&&preview.after);
  async function save(){if(!input)return;setBusy(true);setError(null);try{await repository.linkTarget(whole.id,input);onDone(creating?`${name.trim()} created on ${sub!.name} and linked.`:`${sub!.name} linked.`);}catch(cause){setError(errorText(cause,'Could not link the target.'));}finally{setBusy(false);}}
  const shownError=error??(input&&preview&&!preview.ok&&(!creating||quantity.trim())?preview.errors.join('\n'):null);
  return <FocusedSheet visible={visible} eyebrow={`${whole.name} · ${sub?.name??''}`.toUpperCase()} title="Link a target" onClose={onClose}
    footer={<SheetActions cancelLabel="Cancel" primaryLabel={creating?'Create and link':'Link'} disabled={!ready} busy={busy} onCancel={onClose} onPrimary={()=>void save()}/>}>
    {whole.status==='complete'?<Note tone="red">Reopen the whole-project target first.</Note>:null}
    {sub&&!creating?<>
      <Text style={parts.small}>Pick one of {sub.name}'s targets in {unit}. Any name works. Nothing is created.</Text>
      {sub.candidates.map(candidate=><ChoiceRow key={candidate.itemId} title={candidate.name} detail={`${candidate.detail} · ${contractAmount(candidate.quantity)} ${unit}`} suggested={candidate.sameName} refusal={candidate.refusal} on={chosen===candidate.itemId} onPress={()=>setChosen(candidate.itemId)}/>)}
    </>:null}
    {sub&&creating?<>
      <Text style={styles.blue}>{sub.name} has no target in {unit}, so there is nothing to link.</Text>
      <View style={parts.card}>
        <Text style={parts.rowStrong}>Create a new target (new)</Text>
        <AppField label="Name" value={name} onChangeText={setName}/>
        <AppField label={`Quantity (${unit})`} value={quantity} onChangeText={setQuantity} keyboardType="decimal-pad"/>
        {template?<Text style={parts.small}>Used is tracked like the targets already in this total: {contractTrackingLabel(template.trackingMode)}{template.materialNames.length?` · ${template.materialNames.join(', ')}`:''}.</Text>:<>
          <Text style={parts.rowStrong}>How used is tracked</Text>
          {MODES.map(mode=>{const on=mode===tracking;return <TouchableOpacity key={mode} style={[styles.choice,on&&styles.choiceOn]} onPress={()=>setTracking(mode)} accessibilityRole="radio" accessibilityState={{checked:on}}><View style={[parts.radio,styles.radioTop]}>{on?<View style={parts.radioDot}/>:null}</View><Text style={styles.choiceTitle}>{contractTrackingLabel(mode)}</Text></TouchableOpacity>;})}
          {tracking!=='manual'?<>
            {materialIds.map(id=><TouchableOpacity key={id} style={parts.tick} onPress={()=>setMaterialIds(current=>current.filter(value=>value!==id))} accessibilityRole="checkbox" accessibilityState={{checked:true}}>
              <View style={[parts.box,parts.boxOn]}><Text style={parts.boxTick}>✓</Text></View><Text style={[parts.rowStrong,parts.flex]}>{setup?.materials.find(value=>value.id===id)?.name}</Text></TouchableOpacity>)}
            <GroupedSearchableSelect label={tracking==='automatic'?'Materials that count *':'Materials (for reference)'} groups={groups} selectedId="" onSelect={id=>setMaterialIds(current=>[...current,id])} placeholder="Search all Catalog materials"/>
          </>:null}
        </>}
      </View>
    </>:null}
    <TotalBeforeAfter whole={whole} preview={preview} afterLabel={creating?'AFTER':'AFTER LINKING'}/>
    {shownError?<Feedback kind="error">{shownError}</Feedback>:null}
  </FocusedSheet>;
}

/** Mockup screen 3: from the sub-project target's own page. */
export function AddToWholeSheet({itemId,itemName,options,repository,visible,onClose,onDone}:{itemId:string;itemName:string;options:WholeLinkOption[];repository:WholeTargetRepository;visible:boolean;onClose:()=>void;onDone:(message:string)=>void}){
  const[chosen,setChosen]=useState('');const[held,setHeld]=useState<{key:string;value:WholeLinkPreview}|null>(null);const[busy,setBusy]=useState(false);const[error,setError]=useState<string|null>(null);
  useEffect(()=>{if(visible){setChosen('');setHeld(null);setError(null);}},[visible]);
  // DEC-590 (amendment, review fixes 2). As in LinkSubSheet: the previous choice's figures are never shown for a new one, Add stays off
  // until the new choice's own preview arrives, and an old error is cleared on a new choice.
  const preview=chosen?previewForChoice(held,chosen):null;
  const choose=(id:string)=>{setChosen(id);setError(null);};
  useEffect(()=>{if(!visible||!chosen)return;let active=true;repository.previewLink(chosen,{itemId}).then(value=>{if(active)setHeld({key:chosen,value});}).catch(cause=>{if(active)setError(errorText(cause,'This link is not possible.'));});return()=>{active=false;};},[visible,chosen,itemId,repository]);
  const unit=preview?.whole.unitSymbol??options[0]?.unitSymbol??'';
  async function save(){setBusy(true);setError(null);try{await repository.linkTarget(chosen,{itemId});onDone(`${itemName} added to ${preview?.whole.name??'the whole-project target'}.`);}catch(cause){setError(errorText(cause,'Could not add the target.'));}finally{setBusy(false);}}
  const shownError=error??(preview&&!preview.ok?preview.errors.join('\n'):null);
  return <FocusedSheet visible={visible} eyebrow={itemName.toUpperCase()} title="Add to whole-project target" onClose={onClose}
    footer={<SheetActions cancelLabel="Cancel" primaryLabel="Add" disabled={!preview?.ok||!preview.after} busy={busy} onCancel={onClose} onPrimary={()=>void save()}/>}>
    <Text style={parts.small}>Whole-project targets in {unit}. You confirm; nothing is linked by itself.</Text>
    <WholeOptionList options={options} selectedId={chosen} onSelect={choose}/>
    <View style={styles.pv}><Text style={parts.small}>Total now → after</Text><Text style={styles.pvValue}>{preview?.after?`${contractAmount(preview.before.allowed)} → ${contractAmount(preview.after.allowed)} ${unit}`:'Choose a target'}</Text></View>
    {preview?.after&&preview.whole.totalMode==='set'?<Note tone="quiet">The total stays; the unassigned amount goes from {contractAmount(preview.before.unassigned)} to {contractAmount(preview.after.unassigned)} {unit}.</Note>:null}
    {shownError?<Feedback kind="error">{shownError}</Feedback>:null}
  </FocusedSheet>;
}

const styles=StyleSheet.create({
  choice:{flexDirection:'row',alignItems:'flex-start',gap:10,borderWidth:1,borderColor:colors.line,borderRadius:12,padding:10,backgroundColor:colors.surface,minHeight:48},
  choiceOn:{borderWidth:2,borderColor:colors.navy,backgroundColor:'#F1F5FA'},
  radioTop:{marginTop:1},
  choiceTitle:{color:colors.ink,fontSize:13.5,fontWeight:'800'},
  muted:{color:colors.muted},
  suggested:{alignSelf:'flex-start',marginTop:3,backgroundColor:'#E5F3EC',color:colors.success,fontSize:10.5,fontWeight:'900',borderRadius:8,paddingHorizontal:7,paddingVertical:2,overflow:'hidden'},
  refusal:{marginTop:3,color:'#6E120B',fontSize:12,fontWeight:'700'},
  blue:{backgroundColor:'#EAF1F6',borderColor:'#A9C2D2',borderWidth:1,borderRadius:12,padding:10,color:colors.navy,fontSize:13,lineHeight:19,overflow:'hidden'},
  pv:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',gap:10,backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:12,paddingHorizontal:12,paddingVertical:10},
  pvValue:{color:colors.navy,fontSize:15,fontWeight:'800',textAlign:'right',flexShrink:1},
});
