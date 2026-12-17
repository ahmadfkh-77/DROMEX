import {useEffect,useMemo,useState} from 'react';
import {ActivityIndicator,Alert,StyleSheet,Text,TouchableOpacity,View} from 'react-native';

import type {ContractFormSetup,ContractItemDetail,ContractQuantitiesRepository} from '../../data/repositories/ContractQuantitiesRepository';
import type {WholeLinkOption,WholeTargetRepository} from '../../data/repositories/WholeTargetRepository';
import {contractChangeLines,contractModeChangeSummary,contractReasonHelp,contractTrackingMode,validateContractItemDraft,type ContractItemDraft,type ContractModePlan,type ContractTrackingMode} from '../../domain/contractQuantities';
import {localDateKey} from '../../domain/fuel';
import type {Project} from '../../domain/loads';
import {AppButton,AppCard,AppField,AppPage,Feedback,PageHeader} from '../components/AppPrimitives';
import {GroupedSearchableSelect} from '../components/GroupedSearchableSelect';
import {SearchableSelect} from '../components/SearchableSelect';
import {contractAmount,contractDay} from '../components/contracts/ContractParts';
import {WholeOptionList} from '../components/contracts/WholeLinkSheets';
import {Fold} from '../components/contracts/WholeParts';
import {targetHistoryText} from '../components/contracts/historyText';
import {colors} from '../theme';

const emptyDraft:ContractItemDraft={name:'',unitId:'',quantity:'',unitPriceUsd:'',materialIds:[],trackingMode:'automatic'};

/** DEC-556 mockup tabs 1 and 2: how "used" is tracked. Chosen when the target is created; changing it later is a later phase. */
export const TRACKING_CHOICES:{id:ContractTrackingMode;title:string;badge:string;text:string}[]=[
  {id:'automatic',title:'Calculated from loads',badge:'AUTOMATIC',text:'Used = the loads you link to this target, plus adjustments. Needs at least one material.'},
  {id:'linked_manual',title:'I enter it, material linked',badge:'LINKED MANUAL',text:'The unit you track on site differs from the delivered unit. You log used by hand; the material stays linked for reference.'},
  {id:'manual',title:'I enter it, no material',badge:'MANUAL',text:'Nothing in the Catalog to calculate from (for example Site clearance).'},
];

/**
 * DEC-522 Phase D1 (mockup tab 4). Add or edit a target: name, target quantity, unit, an optional price, and the Catalog
 * materials whose loads count, each with its usual unit beside the item's unit. Once loads or adjustments count, every edit needs a reason
 * and the old values stay in the history. A mistaken item is cancelled with a reason, never deleted.
 */
export function ContractItemFormScreen({project,contracts,wholeTargets,contractItemId,onBack,onSaved}:{
  project:Project;contracts:ContractQuantitiesRepository;contractItemId:string|null;onBack:()=>void;onSaved:()=>void;
  /** DEC-590 (D). A new target on a sub-project may be added to a whole-project target in the same save. */
  wholeTargets?:WholeTargetRepository;
}){
  const[setup,setSetup]=useState<ContractFormSetup|null>(null);
  const[detail,setDetail]=useState<ContractItemDetail|null>(null);
  const[loadError,setLoadError]=useState<string|null>(null);
  const[draft,setDraft]=useState<ContractItemDraft>(emptyDraft);
  const[touched,setTouched]=useState(false);
  const[reason,setReason]=useState('');
  const[busy,setBusy]=useState(false);
  const[error,setError]=useState<string|null>(null);
  const[cancelling,setCancelling]=useState(false);
  const[cancelReason,setCancelReason]=useState('');
  const[openWhole,setOpenWhole]=useState(false);const[wholeOptions,setWholeOptions]=useState<WholeLinkOption[]>([]);const[wholeId,setWholeId]=useState('');

  useEffect(()=>{
    let active=true;
    Promise.all([contracts.getSetup(),contractItemId?contracts.getItem(contractItemId):Promise.resolve(null)]).then(([form,item])=>{
      if(!active)return;
      setSetup(form);setDetail(item);
      if(item)setDraft({name:item.item.name,unitId:item.item.unitId,quantity:String(item.item.quantity),unitPriceUsd:item.item.unitPriceUsd===null?'':item.item.unitPriceUsd.toFixed(2),materialIds:item.item.materialIds,trackingMode:contractTrackingMode(item.item)});
    }).catch(cause=>{if(active)setLoadError(cause instanceof Error?cause.message:'Could not open the target.');});
    return()=>{active=false;};
  },[contracts,contractItemId]);

  const change=(patch:Partial<ContractItemDraft>)=>{setDraft(current=>({...current,...patch}));setTouched(true);setError(null);};
  const mode=contractTrackingMode(draft);
  /** DEC-556 Phase 3: changing how used is tracked on an existing target. Previewed first; going back to Automatic needs a tick. */
  const[target,setTarget]=useState<ContractTrackingMode|null>(null);
  const[plan,setPlan]=useState<ContractModePlan|null>(null);
  const[planError,setPlanError]=useState<string|null>(null);
  const[understood,setUnderstood]=useState(false);
  const[modeReason,setModeReason]=useState('');
  useEffect(()=>{
    setPlan(null);setPlanError(null);setUnderstood(false);setModeReason('');
    if(!target||!contractItemId)return;
    let active=true;
    contracts.previewModeChange(contractItemId,target).then(value=>{if(active)setPlan(value);}).catch(cause=>{if(active)setPlanError(cause instanceof Error?cause.message:'This change is not possible.');});
    return()=>{active=false;};
  },[contracts,contractItemId,target]);
  /** Manual has no material: choosing it clears any ticked material so the saved target is consistent. */
  const chooseMode=(next:ContractTrackingMode)=>change(next==='manual'?{trackingMode:next,materialIds:[]}:{trackingMode:next});
  const result=useMemo(()=>validateContractItemDraft(draft),[draft]);
  const unitSymbol=setup?.units.find(unit=>unit.id===draft.unitId)?.symbol??'';
  const names=useMemo(()=>Object.fromEntries((setup?.materials??[]).map(material=>[material.id,material.name])),[setup]);
  const changes=detail&&result.ok?contractChangeLines(detail.item,{...result.value,unitSymbol,materialIds:[...result.value.materialIds].sort()},names):[];
  const editing=Boolean(detail);
  // DEC-590 (D). Only a new target on a sub-project; the list follows the unit and puts the same name first. Nothing is picked for the Owner.
  const offerWhole=!contractItemId&&Boolean(project.parentProjectId)&&Boolean(wholeTargets);
  useEffect(()=>{
    if(!offerWhole||!draft.unitId){setWholeOptions([]);return;}
    let active=true;
    wholeTargets!.wholeTargetsForNewTarget(project.id,draft.unitId,draft.name).then(value=>{if(active)setWholeOptions(value);}).catch(()=>{if(active)setWholeOptions([]);});
    return()=>{active=false;};
  },[offerWhole,wholeTargets,project.id,draft.unitId,draft.name]);
  useEffect(()=>{if(wholeId&&!wholeOptions.some(value=>value.wholeTargetId===wholeId&&!value.refusal))setWholeId('');},[wholeOptions,wholeId]);
  const cancelled=Boolean(detail?.item.cancelledAt);
  const needsReason=editing&&Boolean(detail?.editNeedsReason);
  const savedMode=detail?contractTrackingMode(detail.item):'automatic';
  const canSave=!busy&&!cancelled&&result.ok&&(!editing||(changes.length>0&&(!needsReason||reason.trim().length>0)));
  const groups=useMemo(()=>{
    const byCategory=new Map<string,{id:string;label:string;options:{id:string;label:string;detail?:string}[]}>();
    for(const material of setup?.materials??[]){
      if(draft.materialIds.includes(material.id))continue;
      const group=byCategory.get(material.categoryName)??{id:material.categoryName,label:material.categoryName,options:[]};
      group.options.push({id:material.id,label:material.name,detail:material.unitSymbol?`Usually in ${material.unitSymbol}`:undefined});
      byCategory.set(material.categoryName,group);
    }
    return [...byCategory.values()];
  },[setup,draft.materialIds]);

  const needsModeReason=Boolean(detail?.editNeedsReason);
  const canSwitch=!busy&&!cancelled&&Boolean(plan)&&(!plan?.needsConfirm||understood)&&(!needsModeReason||modeReason.trim().length>0);
  async function switchMode(){
    if(!detail||!target)return;
    setBusy(true);setError(null);
    try{await contracts.changeTrackingMode(detail.item.id,target,{reason:modeReason,confirmed:understood});onSaved();}
    catch(cause){setError(cause instanceof Error?cause.message:'Could not change how used is tracked.');}finally{setBusy(false);}
  }
  async function save(){
    setBusy(true);setError(null);
    try{
      if(detail)await contracts.editItem(detail.item.id,draft,reason);
      else if(wholeId&&wholeTargets)await wholeTargets.createTargetAndLink(project.id,draft,wholeId);
      else await contracts.createItem(project.id,draft);
      onSaved();
    }catch(cause){setError(cause instanceof Error?cause.message:'Could not save the target.');}finally{setBusy(false);}
  }
  function confirmCancel(){
    if(!detail)return;
    if(!cancelReason.trim()){setError('Enter the reason for cancelling this target.');return;}
    Alert.alert('Cancel this target?','It stays in the history, keeps its loads listed, and is left out of the project totals. This cannot be undone.',[
      {text:'Keep it',style:'cancel'},
      {text:'Cancel target',style:'destructive',onPress:()=>{setBusy(true);setError(null);contracts.cancelItem(detail.item.id,cancelReason).then(onSaved).catch(cause=>setError(cause instanceof Error?cause.message:'Could not cancel the target.')).finally(()=>setBusy(false));}},
    ]);
  }

  const title=detail?detail.item.name:'Target';
  if(loadError)return <AppPage><PageHeader eyebrow={project.name} title={title} onBack={onBack}/><Feedback kind="error">{loadError}</Feedback></AppPage>;
  if(!setup||(contractItemId&&!detail))return <AppPage><PageHeader eyebrow={project.name} title={title} onBack={onBack}/><View style={styles.center}><ActivityIndicator size="large" color={colors.brand}/></View></AppPage>;

  const showErrors=touched&&!result.ok;
  const mismatched=draft.materialIds.map(id=>setup.materials.find(material=>material.id===id)).filter(material=>material&&draft.unitId&&material.unitId&&material.unitId!==draft.unitId);

  return <AppPage keyboard>
    <PageHeader eyebrow={editing?'Edit':project.name} title={title} onBack={onBack}/>
    {cancelled?<Feedback kind="warning">This target was cancelled. It stays in the history and is left out of the totals.</Feedback>:null}
    {showErrors?<Feedback kind="error">{result.errors.join('\n')}</Feedback>:null}
    {error?<Feedback kind="error">{error}</Feedback>:null}
    <AppCard>
      <AppField label="Name *" value={draft.name} onChangeText={name=>change({name})} placeholder="For example Base course" editable={!cancelled}/>
      <View style={styles.row}>
        <View style={styles.flex}><AppField label="Target quantity *" value={draft.quantity} onChangeText={quantity=>change({quantity})} keyboardType="decimal-pad" editable={!cancelled}/></View>
        <View style={styles.flex}><SearchableSelect label="Unit *" options={setup.units.map(unit=>({id:unit.id,label:unit.symbol,detail:unit.name}))} selectedId={draft.unitId} onSelect={unitId=>change({unitId})} placeholder="Choose"/></View>
      </View>
      <AppField label={`Target price per unit, USD${unitSymbol?` / ${unitSymbol}`:''} (optional)`} value={draft.unitPriceUsd} onChangeText={unitPriceUsd=>change({unitPriceUsd})} keyboardType="decimal-pad" placeholder="Not set" editable={!cancelled}/>
    </AppCard>

    <AppCard title="How is “used” tracked?" hint={editing?'To change it, pick another way. You see exactly what changes before you confirm, and no site entry is ever deleted.':undefined}>
      {TRACKING_CHOICES.map(option=>{
        const current=editing&&option.id===mode;
        const on=editing?option.id===(target??mode):option.id===mode;
        return <TouchableOpacity key={option.id} style={[styles.mode,on&&styles.modeOn]} onPress={()=>editing?setTarget(option.id===mode?null:option.id):chooseMode(option.id)} disabled={cancelled||busy} accessibilityRole="radio" accessibilityState={{checked:on,disabled:cancelled}} accessibilityLabel={`${option.title}, ${option.badge}${current?', current':''}`}>
          <View style={styles.radio}>{on?<View style={styles.radioDot}/>:null}</View>
          <View style={styles.flex}><Text style={styles.modeTitle}>{option.title}  <Text style={[styles.badge,option.id==='manual'?styles.badgeManual:option.id==='linked_manual'?styles.badgeLinked:styles.badgeAuto]}> {option.badge} </Text>{current?<Text style={styles.currentTag}>  CURRENT</Text>:null}</Text><Text style={styles.helper}>{option.text}</Text></View>
        </TouchableOpacity>;
      })}
      {mode==='manual'&&!target?<Text style={styles.quiet}>No material is linked. Used is the sum of the entries you log. After saving, open the target and tap Log used quantity to record what was done each day.</Text>:null}
      {editing&&target&&planError?<Text style={styles.problem}>{planError}</Text>:null}
      {editing&&target&&plan?<View style={styles.switchBox}>
        {(()=>{const summary=contractModeChangeSummary(plan,unitSymbol);return <Text style={summary.tone==='red'?styles.problem:summary.tone==='green'?styles.good:styles.quiet}><Text style={styles.bold}>{summary.headline}</Text> {summary.body}</Text>;})()}
        <View style={styles.beforeAfter}>
          <View style={styles.baCell}><Text style={styles.baLabel}>USED NOW</Text><Text style={styles.baValue}>{contractAmount(plan.usedBefore)} {unitSymbol}</Text></View>
          <Text style={styles.baArrow}>→</Text>
          <View style={styles.baCell}><Text style={styles.baLabel}>USED AFTER</Text><Text style={styles.baValue}>{contractAmount(plan.usedAfter)} {unitSymbol}</Text></View>
        </View>
        {plan.to==='automatic'&&mismatched.length?<Text style={styles.amber}><Text style={styles.bold}>Check the unit.</Text> Loads count only in the target's own unit ({unitSymbol}). Loads in another unit are listed as "not counted".</Text>:null}
        {plan.to==='linked_manual'&&plan.from==='automatic'?<Text style={styles.quiet}>Loads stay linked and are shown as FROM LOADS, never added again. Adjustments keep counting.</Text>:null}
        {plan.needsConfirm?<TouchableOpacity style={styles.confirm} onPress={()=>setUnderstood(value=>!value)} accessibilityRole="checkbox" accessibilityState={{checked:understood}}>
          <View style={[styles.box,understood&&styles.boxOn]}>{understood?<Text style={styles.tick}>✓</Text>:null}</View>
          <Text style={[styles.flex,styles.confirmText]}>I understand these entries will stop counting</Text>
        </TouchableOpacity>:null}
        <AppField label={needsModeReason?'Reason for the change *':'Reason for the change (optional)'} value={modeReason} onChangeText={setModeReason} placeholder="For example Tracked in metres on site"/>
        {needsModeReason?<Text style={styles.helper}>{contractReasonHelp(savedMode,'tracking')}</Text>:null}
        <AppButton label="Change how used is tracked" onPress={()=>void switchMode()} disabled={!canSwitch} busy={busy}/>
        {!canSwitch&&!busy?<Text style={styles.helper}>The button stays grey until {plan.needsConfirm?'the box is ticked and ':''}{needsModeReason?'a reason is written':'you are ready'}.</Text>:null}
      </View>:null}
    </AppCard>

    {mode!=='manual'?<AppCard title={mode==='linked_manual'?'Materials (for reference)':'Materials that count'} hint={mode==='linked_manual'?'Ticking a material does not calculate used. Its delivered quantity is shown beside used, in its own unit.':"The Catalog materials whose loads can count toward this item. Each shows its usual unit beside the item's unit. Tap a material to take it off."}>
      {draft.materialIds.length?draft.materialIds.map(id=>{
        const material=setup.materials.find(value=>value.id===id);
        const materialUnit=material?.unitSymbol??null,same=Boolean(material?.unitId&&material.unitId===draft.unitId);
        return <TouchableOpacity key={id} style={styles.material} onPress={()=>change({materialIds:draft.materialIds.filter(value=>value!==id)})} disabled={cancelled} accessibilityRole="checkbox" accessibilityState={{checked:true}} accessibilityLabel={`${material?.name??id}, take off`}>
          <View style={[styles.box,styles.boxOn]}><Text style={styles.tick}>✓</Text></View>
          <View style={styles.flex}><Text style={styles.materialName}>{material?.name??'Material no longer in the Catalog'}</Text><Text style={styles.helper}>{material?.categoryName??''}</Text></View>
          <View style={styles.units}><Text style={[styles.unit,!same&&materialUnit&&draft.unitId?styles.unitBad:null]}>{materialUnit??'no usual unit'}{draft.unitId&&materialUnit?` ${same?'=':'≠'} ${unitSymbol}`:''}</Text><Text style={styles.unitHint}>material · item</Text></View>
        </TouchableOpacity>;
      }):<Text style={styles.helper}>None ticked yet.</Text>}
      {mismatched.map(material=>mode==='linked_manual'
        ?<Text key={material!.id} style={styles.amber}><Text style={styles.bold}>Two units.</Text> {material!.name} is delivered in {material!.unitSymbol}; this target is used in {unitSymbol}. Nothing is converted and the loads do not count. You log {unitSymbol} by hand.</Text>
        :<Text key={material!.id} style={styles.amber}><Text style={styles.bold}>{material!.name} is usually in {material!.unitSymbol}.</Text> Its loads in {material!.unitSymbol} will be listed as "not counted, unit differs". Only loads recorded in {unitSymbol} count. Nothing is converted.</Text>)}
      {!cancelled?<GroupedSearchableSelect label="Add a material" groups={groups} selectedId="" onSelect={id=>change({materialIds:[...draft.materialIds,id]})} placeholder="Search all Catalog materials"/>:null}
    </AppCard>:null}

    {offerWhole?<>
      <Fold title="Add to whole-project target" hint={wholeId?`Optional · ${wholeOptions.find(value=>value.wholeTargetId===wholeId)?.name??''}`:'Optional'} open={openWhole} onToggle={()=>setOpenWhole(value=>!value)}/>
      {openWhole?<AppCard>
        {wholeOptions.length?<WholeOptionList options={wholeOptions} selectedId={wholeId} onSelect={id=>setWholeId(current=>current===id?'':id)}/>:null}
        <Text style={styles.helper}>{!draft.unitId?'Choose the unit first.':wholeOptions.length?`Whole-project targets in ${unitSymbol}. Not linked unless you pick one.`:`No whole-project target in ${unitSymbol} yet.`}</Text>
      </AppCard>:null}
    </>:null}
    {editing&&changes.length?<Text style={styles.quiet}>Changed: {changes.join(' · ')}.</Text>:null}
    {needsReason&&changes.length?<AppCard>
      <AppField label="Reason for the change *" value={reason} onChangeText={setReason} placeholder="For example Variation order VO-03 approved"/>
      <Text style={styles.helper}>{contractReasonHelp(savedMode,'edit')}</Text>
    </AppCard>:null}
    {!cancelled?<AppButton label={editing?'Save change':'Save target'} onPress={()=>void save()} disabled={!canSave} busy={busy}/>:null}

    {detail?<AppCard title="History">
      {detail.history.map(line=><View key={line.id} style={styles.history}>
        <Text style={styles.historyTitle}>{contractDay(localDateKey(new Date(line.createdAt)))} · {targetHistoryText(line,detail.item.unitSymbol).title}</Text>
        {targetHistoryText(line,detail.item.unitSymbol).detail?<Text style={styles.helper}>{targetHistoryText(line,detail.item.unitSymbol).detail}</Text>:null}
        {line.reason?<Text style={styles.helper}>{line.reason}</Text>:null}
      </View>)}
    </AppCard>:null}

    {detail&&!cancelled?(cancelling?<AppCard title="Cancel this target" hint="It stays in the history with its loads listed, and is left out of the project totals.">
      <AppField label="Reason *" value={cancelReason} onChangeText={setCancelReason} placeholder="For example Created by mistake"/>
      <AppButton label="Cancel target" tone="danger" onPress={confirmCancel} busy={busy}/>
      <AppButton label="Keep it" tone="secondary" onPress={()=>{setCancelling(false);setCancelReason('');}}/>
    </AppCard>:<AppButton label="Cancel this target" tone="secondary" onPress={()=>setCancelling(true)}/>):null}
  </AppPage>;
}

const styles=StyleSheet.create({
  center:{alignItems:'center',paddingVertical:30},
  row:{flexDirection:'row',gap:10},
  flex:{flex:1,minWidth:0},
  helper:{color:colors.muted,fontSize:13,lineHeight:19},
  bold:{fontWeight:'800'},
  material:{minHeight:56,flexDirection:'row',alignItems:'center',gap:10,paddingVertical:8,borderTopWidth:1,borderTopColor:'#EEE9DF'},
  box:{width:26,height:26,borderRadius:7,borderWidth:2,borderColor:colors.navy,alignItems:'center',justifyContent:'center'},
  boxOn:{backgroundColor:colors.navy},
  tick:{color:'#FFF',fontWeight:'900'},
  materialName:{color:colors.ink,fontSize:14,fontWeight:'800'},
  units:{alignItems:'flex-end',gap:3},
  unit:{color:colors.navy,backgroundColor:'#E8EDF3',fontSize:12,fontWeight:'800',borderRadius:8,paddingHorizontal:8,paddingVertical:3,overflow:'hidden'},
  unitBad:{color:colors.danger,backgroundColor:'#FDECEA'},
  unitHint:{color:colors.muted,fontSize:10,fontWeight:'700'},
  mode:{flexDirection:'row',alignItems:'flex-start',gap:10,borderWidth:2,borderColor:'#E1DBCF',borderRadius:14,padding:10,marginTop:6},
  modeOn:{borderColor:colors.navy,backgroundColor:'#F1F5FA'},
  radio:{width:22,height:22,borderRadius:11,borderWidth:2,borderColor:colors.navy,alignItems:'center',justifyContent:'center',marginTop:2},
  radioDot:{width:10,height:10,borderRadius:5,backgroundColor:colors.navy},
  modeTitle:{color:colors.ink,fontSize:14,fontWeight:'800'},
  badge:{fontSize:10,fontWeight:'900',color:'#FFF',overflow:'hidden'},
  currentTag:{color:colors.muted,fontSize:10,fontWeight:'800'},
  switchBox:{gap:10,marginTop:6},
  problem:{backgroundColor:'#FDECEA',borderColor:'#F0ABA4',borderWidth:1,borderRadius:12,padding:10,color:'#7A1912',fontSize:13,lineHeight:19,overflow:'hidden'},
  good:{backgroundColor:'#E6F4EA',borderColor:'#A9D8B8',borderWidth:1,borderRadius:12,padding:10,color:'#17693B',fontSize:13,lineHeight:19,overflow:'hidden'},
  beforeAfter:{flexDirection:'row',alignItems:'center',gap:8},
  baCell:{flex:1,backgroundColor:'#FFF',borderColor:'#D3DDE7',borderWidth:1.5,borderRadius:10,padding:7,alignItems:'center'},
  baLabel:{color:colors.muted,fontSize:9.5,fontWeight:'800'},
  baValue:{color:colors.navy,fontSize:16,fontWeight:'900'},
  baArrow:{color:colors.navy,fontSize:18,fontWeight:'900'},
  confirm:{flexDirection:'row',alignItems:'center',gap:10,minHeight:44},
  confirmText:{color:colors.ink,fontSize:13,fontWeight:'700'},
  badgeAuto:{backgroundColor:'#1E7B4B'},badgeLinked:{backgroundColor:'#B7791F'},badgeManual:{backgroundColor:'#D9571F'},
  amber:{backgroundColor:'#FFF4DC',borderColor:'#EFC979',borderWidth:1,borderRadius:12,padding:10,color:'#5E3A00',fontSize:13,lineHeight:19,overflow:'hidden'},
  quiet:{backgroundColor:'#EEF2F6',borderColor:'#D3DDE7',borderWidth:1,borderRadius:12,padding:10,color:'#24384D',fontSize:13,lineHeight:19,overflow:'hidden'},
  history:{paddingVertical:8,borderTopWidth:1,borderTopColor:'#EEE9DF',gap:2},
  historyTitle:{color:colors.ink,fontSize:14,fontWeight:'800'},
});
