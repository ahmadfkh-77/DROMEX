import {useEffect,useMemo,useState} from 'react';
import {ActivityIndicator,StyleSheet,Text,TouchableOpacity,View} from 'react-native';

import type {ContractFormSetup,ContractQuantitiesRepository} from '../../data/repositories/ContractQuantitiesRepository';
import type {WholeDetail,WholeFormLocation,WholePreview,WholeTargetRepository} from '../../data/repositories/WholeTargetRepository';
import {contractTrackingLabel,type ContractTrackingMode} from '../../domain/contractQuantities';
import {linkCardTotals,linkOffered,REOPEN_WHOLE_FIRST,typedQuantity,willLinkNote,wholeLocationDraft,type WholeTargetDraft,type WholeTotalMode} from '../../domain/wholeTargets';
import {AppButton,AppField,AppPage,Feedback,PageHeader} from '../components/AppPrimitives';
import {contractAmount,contractUsd} from '../components/contracts/ContractParts';
import {CardFold,Figures,Note,Row,styles} from '../components/contracts/WholeParts';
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
  // "Link it when I save": off every time the form opens; holds the ticked same-name targets that are in no total yet.
  const[linkIds,setLinkIds]=useState<Set<string>>(new Set());
  const tickLink=(itemId:string)=>{setLinkIds(current=>{const next=new Set(current);if(next.has(itemId))next.delete(itemId);else next.add(itemId);return next;});setError(null);};
  const finished=detail?.whole.status==='complete';
  // A same-name target in no total: offered with the box (never on a finished target), linked only when ticked.
  const pending=linkOffered;
  const ticked=(value:WholeFormLocation)=>pending(value)&&!finished&&linkIds.has(value.match!.itemId);
  const counted=(value:WholeFormLocation)=>value.match!==null&&(value.match.linked||ticked(value));
  // No target is created from this form where the sub-project already has one in the unit: another name, its same-name one in another
  // total, or its same-name one in no total (that one is linked with the box, or not at all).
  const blocked=(value:WholeFormLocation)=>pending(value)||(!value.match&&(value.otherTargets>0||value.taken!==null));
  const creating=locations.some(value=>!value.match&&!blocked(value)&&typed[value.subProjectId]?.quantity?.trim());
  const assigned=locations.reduce((sum,value)=>{
    if(blocked(value))return sum+(ticked(value)?value.match!.quantity:0);
    const text=typed[value.subProjectId]?.quantity?.trim();return sum+((text?typedQuantity(text):null)??value.match?.quantity??0);
  },0);
  const usedNow=locations.reduce((sum,value)=>sum+(counted(value)?value.match!.used:0),0);
  const total=typedQuantity(setQuantity);
  const needsReason=detail!==null&&detail.figures.used>0&&(name.trim()!==detail.whole.name||(totalMode==='set'&&total!==detail.whole.setQuantity));
  const draft:WholeTargetDraft={name,unitId,totalMode,setQuantity,locations:locations.map(value=>wholeLocationDraft(value,typed[value.subProjectId],linkIds,finished)),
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
      {/* Owner rule (DEC-590 amendment, review fixes 5): a finished total takes no rename and no quantity or price change until reopened. */}
      {finished?<Note tone="red">{REOPEN_WHOLE_FIRST}</Note>:null}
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
      // DEC-590 (H). A target in this unit under another name is chosen with Link, never duplicated from here.
      if(!match&&location.taken){
        const others=location.otherTargets?` It also has ${location.otherTargets} target${location.otherTargets===1?'':'s'} in ${unit} under another name; ${wholeTargetId?'use':'after saving, use'} Link on the whole-project target page to choose one.`:'';
        return <View key={id} style={styles.card}><Text style={styles.title}>{location.name}</Text><Text style={styles.small}>Its “{location.taken.name}” target is already in {location.taken.wholeName} total.{others} Nothing is created here.</Text></View>;
      }
      if(!match&&location.otherTargets)return <View key={id} style={styles.card}><Text style={styles.title}>{location.name}</Text><Text style={styles.small}>Has {location.otherTargets} target{location.otherTargets===1?'':'s'} in {unit} under another name. {wholeTargetId?'Use Link on the whole-project target page to choose one.':'After saving, use Link on the whole-project target page to choose one.'} Nothing is created here.</Text></View>;
      // Mockup output/whole-form-same-name-mockup.html: a same-name target in no total, "Link it when I save", off by default.
      if(match&&!match.linked){
        if(finished)return <View key={id} style={styles.card}><Text style={styles.title}>{location.name}</Text><Text style={styles.small}>Has {match.name} ({contractAmount(match.quantity)} {unit}), not linked yet.</Text><Note tone="red">{REOPEN_WHOLE_FIRST}</Note></View>;
        // DEC-590 (amendment, review fixes 1). "Now" is the saved total from the repository, never this form's running total, so another
        // ticked card is not counted in it; the second figure adds only this card's target.
        const on=ticked(location),card=linkCardTotals(detail?.figures??null,match,totalMode,total);
        return <View key={id} style={styles.card}>
          <View style={styles.head}><View style={styles.flex}><Text style={styles.title}>{location.name}</Text><Text style={styles.small}>Has {match.name} ({contractAmount(match.quantity)} {unit}), not linked yet</Text></View>
            <Text style={[styles.pill,!on&&styles.pillNear]}>{on?'Will link':'Not linked'}</Text></View>
          <TouchableOpacity style={styles.tick} onPress={()=>tickLink(match.itemId)} accessibilityRole="checkbox" accessibilityState={{checked:on}}>
            <View style={[styles.box,on&&styles.boxOn]}>{on?<Text style={styles.boxTick}>✓</Text>:null}</View>
            <View style={styles.flex}><Text style={styles.rowStrong}>Link it when I save</Text><Text style={styles.small}>{on?`On: its ${contractAmount(match.quantity)} ${unit} and ${contractAmount(match.used)} ${unit} used join this total.`:`Off: ${location.name} stays out of this total.`}</Text></View>
          </TouchableOpacity>
          {!on?<Text style={styles.small}>{match.label} · {contractAmount(match.quantity)} {unit} · {contractAmount(match.used)} {unit} used. Nothing is created.</Text>
            :totalMode==='sum'?<View style={local.linkTotal}>
              <Text style={styles.rowStrong}>Total, before and after</Text>
              <Figures items={[{label:'Now',value:`${contractAmount(card.now.allowed)} ${unit}`,sub:`${contractAmount(card.now.used)} used`},{label:`With ${location.name}`,value:`${contractAmount(card.with.allowed)} ${unit}`,sub:`${contractAmount(card.with.used)} used`}]}/>
              <Text style={styles.small}>Add up the sub-projects: {contractAmount(card.now.allowed)} + {contractAmount(match.quantity)} = {contractAmount(card.with.allowed)} {unit}.</Text>
            </View>
            :total!==null?<Note tone="quiet">Set a total and divide it: the total stays {contractAmount(total)} {unit}; unassigned {contractAmount(card.now.unassigned)} → {contractAmount(card.with.unassigned)} {unit} with {location.name}.</Note>:null}
        </View>;
      }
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
    {totalMode==='sum'&&locations.some(pending)&&!finished?<View style={styles.card}>
      <Text style={styles.rowStrong}>Total</Text>
      <Figures items={[{label:'Allowed',value:`${contractAmount(assigned)} ${unit}`},{label:'Used',value:`${contractAmount(usedNow)} ${unit}`}]}/>
      {locations.filter(value=>pending(value)&&!ticked(value)).map(value=><Text key={value.subProjectId} style={styles.small}>{value.name} is not counted while the box is off.</Text>)}
    </View>:null}
    {totalMode==='set'&&total!==null?(assigned>total+1e-9
      ?<Note tone="amber">The sub-projects add up to {contractAmount(assigned-total)} {unit} more than the total. Sub-projects: {contractAmount(assigned)} {unit}. Total: {contractAmount(total)} {unit}. You can still save.</Note>
      :<Note tone="quiet">{assigned>0?`Divided: ${contractAmount(assigned)} of ${contractAmount(total)} ${unit}. `:''}Unassigned: {contractAmount(total-assigned)} {unit}.</Note>):null}
    {error&&!preview?<Feedback kind="error">{error}</Feedback>:null}
    <AppButton label="Review and save" busy={busy&&!preview} onPress={()=>void review()}/>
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
    {preview.links.length?<WillLink preview={preview}/>:null}
  </>;
}

/** Mockup screen 4: the targets ticked "Link it when I save", with the total before and after. Absent when no box is ticked. */
function WillLink({preview}:{preview:WholePreview}){
  // DEC-590 (amendment, review fixes 1). "Now" is the saved total the repository gives (nothing for a new whole-project target).
  const unit=preview.unitSymbol,before=preview.before?.allowed??(preview.totalMode==='set'?preview.total:0);
  const unassignedBefore=preview.before?.unassigned??preview.total;
  return <>
    <View style={styles.card}><Text style={styles.rowStrong}>Will be linked</Text>
      {preview.links.map(value=><View key={value.itemId} style={[styles.loc,styles.head]}><View style={styles.flex}><Text style={styles.rowStrong}>{value.subProjectName}</Text>
        <Text style={styles.small}>{value.label} · {contractAmount(value.quantity)} {unit} · {contractAmount(value.used)} {unit} used</Text></View><Text style={styles.pill}>Link</Text></View>)}
    </View>
    {preview.totalMode==='sum'?<View style={styles.card}><Figures items={[{label:'Now',value:`${contractAmount(before)} ${unit}`},{label:'After',value:`${contractAmount(preview.total)} ${unit}`}]}/></View>
      :<Note tone="quiet">The total stays {contractAmount(preview.total)} {unit}; unassigned {contractAmount(unassignedBefore)} → {contractAmount(preview.unassigned)} {unit}.</Note>}
    <Text style={styles.small}>{willLinkNote(preview.links.map(value=>value.subProjectName))}</Text>
  </>;
}

const local=StyleSheet.create({linkTotal:{backgroundColor:colors.background,borderRadius:12,padding:10,gap:8}});
