import {useEffect,useMemo,useState} from 'react';
import {ActivityIndicator,Text,TouchableOpacity,View} from 'react-native';

import type {ContractFormSetup,ContractQuantitiesRepository} from '../../data/repositories/ContractQuantitiesRepository';
import type {WholeDetail,WholeFormLocation,WholePreview,WholeTargetRepository} from '../../data/repositories/WholeTargetRepository';
import {contractTrackingLabel,type ContractTrackingMode} from '../../domain/contractQuantities';
import {REOPEN_WHOLE_FIRST,typedQuantity,type WholeTargetDraft,type WholeTotalMode} from '../../domain/wholeTargets';
import {AppButton,AppField,AppPage,Feedback,PageHeader} from '../components/AppPrimitives';
import {contractAmount,contractUsd} from '../components/contracts/ContractParts';
import {CardFold,Note,Row,styles} from '../components/contracts/WholeParts';
import {errorText} from '../components/contracts/WholeTargetSheets';
import {FocusedSheet} from '../components/FocusedSheet';
import {GroupedSearchableSelect} from '../components/GroupedSearchableSelect';
import {SearchableSelect} from '../components/SearchableSelect';
import {SegmentedChoice} from '../components/SegmentedChoice';
import {colors} from '../theme';
import {TRACKING_CHOICES} from './ContractItemFormScreen';

type Typed={quantity?:string;unitPriceUsd?:string;reason?:string};
const priceText=(value:number|null)=>value===null?'Unpriced':contractUsd(value);

/**
 * DEC-586, mockup screens 2 and 3. Name, unit, total type, then one card per sub-project. Nothing is saved until the
 * "These will be created" check is confirmed; Back keeps the typing.
 */
export function WholeTargetFormScreen({projectId,projectName,wholeTargetId,repository,contracts,onBack,onSaved}:{projectId:string;projectName:string;wholeTargetId:string|null;repository:WholeTargetRepository;contracts:ContractQuantitiesRepository;onBack:()=>void;onSaved:()=>void}){
  const[setup,setSetup]=useState<ContractFormSetup|null>(null);const[detail,setDetail]=useState<WholeDetail|null>(null);
  const[name,setName]=useState('');const[unitId,setUnitId]=useState('');const[totalMode,setTotalMode]=useState<WholeTotalMode>('sum');const[setQuantity,setSetQuantity]=useState('');
  const[locations,setLocations]=useState<WholeFormLocation[]>([]);const[typed,setTyped]=useState<Record<string,Typed>>({});const[open,setOpen]=useState<Set<string>>(new Set());
  const[tracking,setTracking]=useState<ContractTrackingMode>('automatic');const[materialIds,setMaterialIds]=useState<string[]>([]);
  const[reason,setReason]=useState('');const[preview,setPreview]=useState<WholePreview|null>(null);
  const[error,setError]=useState<string|null>(null);const[busy,setBusy]=useState(false);

  useEffect(()=>{let active=true;Promise.all([contracts.getSetup(),wholeTargetId?repository.getWholeTarget(wholeTargetId):Promise.resolve(null)]).then(([form,current])=>{
    if(!active)return;setSetup(form);setDetail(current);
    if(current){const{whole}=current;setName(whole.name);setUnitId(whole.unitId);setTotalMode(whole.totalMode);setSetQuantity(whole.setQuantity===null?'':String(whole.setQuantity));}
  }).catch(cause=>{if(active)setError(errorText(cause,'Could not open the form.'));});return()=>{active=false;};},[contracts,repository,wholeTargetId]);
  useEffect(()=>{let active=true;repository.wholeFormLocations(projectId,name,unitId,wholeTargetId??undefined).then(value=>{if(active)setLocations(value);}).catch(cause=>{if(active)setError(errorText(cause,'Could not list the sub-projects.'));});return()=>{active=false;};},[repository,projectId,name,unitId,wholeTargetId]);

  const unit=setup?.units.find(value=>value.id===unitId)?.symbol??'';
  const patch=(id:string,value:Typed)=>{setTyped(current=>({...current,[id]:{...current[id],...value}}));setError(null);};
  const toggle=(id:string)=>setOpen(current=>{const next=new Set(current);if(next.has(id))next.delete(id);else next.add(id);return next;});
  const creating=locations.some(value=>!value.match&&typed[value.subProjectId]?.quantity?.trim());
  const general=detail?.figures.members.find(value=>value.isGeneral);
  const assigned=locations.reduce((sum,value)=>{const text=typed[value.subProjectId]?.quantity?.trim();return sum+((text?typedQuantity(text):null)??value.match?.quantity??0);},general?.quantity??0);
  const total=typedQuantity(setQuantity);
  const needsReason=detail!==null&&detail.figures.used>0&&(name.trim()!==detail.whole.name||(totalMode==='set'&&total!==detail.whole.setQuantity));
  // A finished target takes nothing new, and saving would add any matching target that is not in it yet.
  const finished=detail?.whole.status==='complete';
  const outside=(match:WholeFormLocation['match'])=>finished&&!detail?.figures.members.some(value=>value.itemId===match?.itemId);
  const wouldAdd=locations.some(value=>value.match&&outside(value.match));
  const draft:WholeTargetDraft={name,unitId,totalMode,setQuantity,locations:locations.map(value=>({subProjectId:value.subProjectId,...typed[value.subProjectId]})),
    ...(creating?{newTargets:{trackingMode:tracking,materialIds:tracking==='manual'?[]:materialIds}}:{}),reason};
  const groups=useMemo(()=>{
    const byCategory=new Map<string,{id:string;label:string;options:{id:string;label:string;detail?:string}[]}>();
    for(const material of setup?.materials??[]){
      if(materialIds.includes(material.id))continue;
      const group=byCategory.get(material.categoryName)??{id:material.categoryName,label:material.categoryName,options:[]};
      group.options.push({id:material.id,label:material.name,detail:material.unitSymbol?`Usually in ${material.unitSymbol}`:undefined});byCategory.set(material.categoryName,group);
    }
    return[...byCategory.values()];
  },[setup,materialIds]);

  async function review(){setBusy(true);setError(null);try{const value=await repository.previewWholeTarget(projectId,draft,wholeTargetId??undefined);if(value.ok)setPreview(value);else setError(value.errors.join('\n'));}catch(cause){setError(errorText(cause,'Check the form.'));}finally{setBusy(false);}}
  async function save(){setBusy(true);setError(null);try{if(wholeTargetId)await repository.editWholeTarget(wholeTargetId,draft);else await repository.createWholeTarget(projectId,draft);setPreview(null);onSaved();}catch(cause){setError(errorText(cause,'Could not save the target.'));}finally{setBusy(false);}}

  const eyebrow=wholeTargetId?'EDIT WHOLE-PROJECT TARGET':'NEW WHOLE-PROJECT TARGET';
  if(!setup)return <AppPage><PageHeader eyebrow={eyebrow} title={projectName} onBack={onBack}/>{error?<Feedback kind="error">{error}</Feedback>:<ActivityIndicator size="large" color={colors.brand}/>}</AppPage>;
  return <AppPage keyboard>
    <PageHeader eyebrow={eyebrow} title={projectName} onBack={onBack}/>
    <View style={styles.card}>
      <AppField label="Name *" value={name} onChangeText={setName} placeholder="For example Concrete"/>
      {detail?<Row label="Unit" value={detail.whole.unitSymbol}/>:<SearchableSelect label="Unit *" options={setup.units.map(value=>({id:value.id,label:value.symbol,detail:value.name}))} selectedId={unitId} onSelect={setUnitId} placeholder="Choose"/>}
      {detail?<Row label="Total type" value={totalMode==='set'?'Set and divide':'Add up sub-projects'}/>:<SegmentedChoice label="Total type *" options={[{id:'sum' as const,label:'Add up sub-projects'},{id:'set' as const,label:'Set and divide'}]} selectedId={totalMode} onSelect={setTotalMode}/>}
      {totalMode==='set'?<AppField label={`Total quantity${unit?`, ${unit}`:''} *`} value={setQuantity} onChangeText={setSetQuantity} keyboardType="decimal-pad"/>:null}
      {needsReason?<AppField label="Reason for the change *" value={reason} onChangeText={setReason}/>:null}
    </View>
    <Text style={styles.groupLabel}>SUB-PROJECTS</Text>
    {locations.map(location=>{
      const{subProjectId:id,match}=location,entry=typed[id]??{};
      const savedPrice=match?.unitPriceUsd==null?'':match.unitPriceUsd.toFixed(2);
      const quantity=entry.quantity??(match?String(match.quantity):''),price=entry.unitPriceUsd??savedPrice,next=typedQuantity(quantity);
      const changed=match!==null&&((next!==null&&next!==match.quantity)||price.trim().replace(',','.')!==savedPrice);
      const hint=!match?'No target yet - type a quantity to create it':open.has(id)?`Existing target “${match.name}” · ${contractAmount(match.used)} ${unit} used`:`Has “${match.name}” · ${contractAmount(match.quantity)} ${unit} · ${contractAmount(match.used)} used`;
      if(!match&&finished)return <View key={id} style={styles.card}><Text style={styles.title}>{location.name}</Text><Text style={styles.small}>No target yet. {REOPEN_WHOLE_FIRST}</Text></View>;
      return <CardFold key={id} title={location.name} hint={hint} open={open.has(id)} onToggle={()=>toggle(id)}>
        <View style={styles.row}>
          <View style={styles.flex}><AppField label={`Quantity${unit?`, ${unit}`:''}`} value={quantity} onChangeText={value=>patch(id,{quantity:value})} keyboardType="decimal-pad"/></View>
          <View style={styles.flex}><AppField label={`Price${unit?` / ${unit}`:''} (optional)`} value={price} onChangeText={value=>patch(id,{unitPriceUsd:value})} keyboardType="decimal-pad" placeholder="Unpriced"/></View>
        </View>
        {changed&&match.editNeedsReason?<AppField label={`Reason for the change *${next!==null&&next!==match.quantity?` (${contractAmount(match.quantity)} → ${contractAmount(next)} ${unit})`:''}`} value={entry.reason??''} onChangeText={value=>patch(id,{reason:value})}/>:null}
      </CardFold>;
    })}
    {creating?<View style={styles.card}>
      <Text style={styles.rowStrong}>For the new sub-project targets (chosen once)</Text>
      {TRACKING_CHOICES.map(option=>{const on=option.id===tracking;return <TouchableOpacity key={option.id} style={[styles.mode,styles.head,on&&styles.modeOn]} onPress={()=>setTracking(option.id)} accessibilityRole="radio" accessibilityState={{checked:on}}>
        <View style={styles.radio}>{on?<View style={styles.radioDot}/>:null}</View><View style={styles.flex}><Text style={styles.rowStrong}>{option.title} · {option.badge}</Text><Text style={styles.small}>{option.text}</Text></View>
      </TouchableOpacity>;})}
      {tracking!=='manual'?<>
        <Text style={styles.rowStrong}>Materials that count{tracking==='automatic'?' *':''}</Text>
        {materialIds.map(id=><TouchableOpacity key={id} style={styles.tick} onPress={()=>setMaterialIds(current=>current.filter(value=>value!==id))} accessibilityRole="checkbox" accessibilityState={{checked:true}}>
          <View style={[styles.box,styles.boxOn]}><Text style={styles.boxTick}>✓</Text></View><Text style={[styles.rowStrong,styles.flex]}>{setup.materials.find(value=>value.id===id)?.name}</Text>
        </TouchableOpacity>)}
        <GroupedSearchableSelect label="Add a material" groups={groups} selectedId="" onSelect={id=>setMaterialIds(current=>[...current,id])} placeholder="Search all Catalog materials"/>
      </>:null}
    </View>:null}
    {totalMode==='set'&&total!==null?(assigned>total+1e-9
      ?<Note tone="amber">The sub-projects add up to {contractAmount(assigned-total)} {unit} more than the total. Sub-projects: {contractAmount(assigned)} {unit}. Total: {contractAmount(total)} {unit}. You can still save.</Note>
      :<Note tone="quiet">{assigned>0?`Divided: ${contractAmount(assigned)} of ${contractAmount(total)} ${unit}. `:''}Unassigned: {contractAmount(total-assigned)} {unit}.</Note>):null}
    {error&&!preview?<Feedback kind="error">{error}</Feedback>:null}
    {wouldAdd?<Note tone="amber">{REOPEN_WHOLE_FIRST}</Note>:null}
    <AppButton label="Review and save" disabled={wouldAdd} busy={busy&&!preview} onPress={()=>void review()}/>
    <FocusedSheet visible={Boolean(preview)} eyebrow={name.trim().toUpperCase()} title={wholeTargetId?'Check the changes':'These will be created'} onClose={()=>setPreview(null)} footer={<>
      <View style={styles.flex}><AppButton label={wholeTargetId?'Save':'Create'} busy={busy} onPress={()=>void save()}/></View><AppButton label="Back" tone="secondary" disabled={busy} onPress={()=>{setPreview(null);setError(null);}}/></>}>
      {preview?<Check preview={preview} existing={Boolean(wholeTargetId)}/>:null}
      {error?<Feedback kind="error">{error}</Feedback>:null}
    </FocusedSheet>
  </AppPage>;
}

function Check({preview,existing}:{preview:WholePreview;existing:boolean}){
  const unit=preview.unitSymbol;
  const linked=preview.links.map(value=>value.subProjectName).concat(preview.creates.map(value=>value.subProjectName)).sort().join(', ');
  return <>
    <Text style={styles.small}>Nothing is saved until you tap {existing?'Save':'Create'}.</Text>
    <Text style={styles.groupLabel}>{existing?'WHOLE-PROJECT TARGET':'NEW WHOLE-PROJECT TARGET (1)'}</Text>
    <View style={styles.card}><Text style={styles.title}>{preview.name} · whole project</Text>
      <Row label="Total type" value={preview.totalMode==='set'?'Set and divide':'Add up sub-projects'}/><Row label="Total quantity" value={`${contractAmount(preview.total)} ${unit}`}/>
      {linked?<Row label="Sub-projects linked" value={linked}/>:null}
      {preview.unassigned>0?<Row label="Unassigned" value={`${contractAmount(preview.unassigned)} ${unit}, no price`}/>:null}
      {preview.overAssigned>0?<Note tone="amber">The sub-projects add up to {contractAmount(preview.overAssigned)} {unit} more than the total.</Note>:null}
    </View>
    {preview.creates.length?<Text style={styles.groupLabel}>NEW SUB-PROJECT TARGETS ({preview.creates.length})</Text>:null}
    {preview.creates.map(value=><View key={value.subProjectId} style={styles.card}><Text style={styles.title}>{value.subProjectName} · {value.name}</Text>
      <Row label="Unit" value={value.unitSymbol}/><Row label="Quantity" value={`${contractAmount(value.quantity)} ${value.unitSymbol}`}/><Row label="Materials" value={value.materialNames.join(', ')||'None'}/>
      <Row label="Tracking" value={contractTrackingLabel(value.trackingMode)}/><Row label="Price" value={value.unitPriceUsd===null?'Unpriced':`${contractUsd(value.unitPriceUsd)} / ${value.unitSymbol}`}/>
    </View>)}
    {preview.changes.length?<Text style={styles.groupLabel}>CHANGES TO EXISTING TARGETS ({preview.changes.length})</Text>:null}
    {preview.changes.map(value=><View key={value.itemId} style={styles.card}><Text style={styles.title}>{value.subProjectName} · {value.name}</Text>
      <Row label="Quantity" value={value.quantity.from===value.quantity.to?`${contractAmount(value.quantity.to)} ${unit} (no change)`:`${contractAmount(value.quantity.from)} → ${contractAmount(value.quantity.to)} ${unit}`}/>
      <Row label="Price" value={value.unitPriceUsd.from===value.unitPriceUsd.to?`${priceText(value.unitPriceUsd.to)} (no change)`:`${priceText(value.unitPriceUsd.from)} → ${priceText(value.unitPriceUsd.to)}`}/>
      <Row label="Used so far" value={`${contractAmount(value.used)} ${unit} (no change)`}/>
      {value.reason?<Text style={styles.small}>Reason: {value.reason}</Text>:null}
    </View>)}
  </>;
}
