import {useCallback,useEffect,useMemo,useState} from 'react';
import {ActivityIndicator,StyleSheet,Text,TouchableOpacity,View} from 'react-native';

import type {ContractItemDetail,ContractLoadDetail,ContractQuantitiesRepository} from '../../data/repositories/ContractQuantitiesRepository';
import {contractDeliveredLines,contractOverHelp,contractTrackingMode,contractWarningHelp,groupContractLoadsByDay,groupDeliveredRecordsByDay,hasQuantity,type ContractUnitTotal} from '../../domain/contractQuantities';
import type {GeneralMoveLine,GeneralMoveState,TargetWholeContext,WholeTargetRepository} from '../../data/repositories/WholeTargetRepository';
import {localDateKey} from '../../domain/fuel';
import type {Project} from '../../domain/loads';
import {AppButton,AppCard,AppPage,Feedback,PageHeader} from '../components/AppPrimitives';
import {SegmentedChoice} from '../components/SegmentedChoice';
import {AdjustSheet,FinishSheet,LinkLoadsSheet,LoadSheet,MoveOrRemoveSheet,ReopenSheet,SiteEntrySheet,loadTime} from '../components/contracts/ContractItemSheets';
import {ContractBar,ContractFigures,ContractModeBadge,ContractPill,ContractWorkAndUse,contractAmount,contractDay,contractPercent,contractUsd} from '../components/contracts/ContractParts';
import {GeneralLinkSheet,UndoLinkSheet} from '../components/contracts/GeneralLinkSheets';
import {GeneralMovePanel,GeneralMoveSheet,UndoMoveSheet} from '../components/contracts/GeneralMoveSheets';
import {linkModeText,targetHistoryText} from '../components/contracts/historyText';
import {useProjectTree} from '../components/ProjectPicker';
import {colors} from '../theme';

type Sheet=null|'generalLink'|'undoLink'|'generalMove'|'undoMove'|'entry'|'adjust'|'finish'|'reopen'|'link'|'load'|'move'|'remove';
type SourceFilter='all'|'company'|'supplier';
const unitTotals=(totals:readonly ContractUnitTotal[])=>totals.map(total=>`${contractAmount(total.quantity)} ${total.unitSymbol}`).join(' · ');
const whenText=(at:string)=>`${contractDay(localDateKey(new Date(at)))} · ${new Date(at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}`;

/**
 * DEC-522 Phase D2 (mockup tabs 2, 6 and 8). One target: its state, From loads / Adjustments / Used kept apart, the Not counted
 * loads, the loads counted grouped by day (each load opens its details, Edit, Move, Remove and Open), the adjustments and the history.
 * A Linked manual target has Delivered records instead of the loads counted: the same rows, totalled per unit and never added to Used.
 * Every figure comes from the repository and the domain; this screen does no arithmetic.
 */
export function ContractItemScreen({project,contracts,contractItemId,onBack,onEdit,onEditLoad,onOpenLoad,wholeTargets,onOpenWhole}:{
  wholeTargets:WholeTargetRepository;onOpenWhole:(wholeTargetId:string)=>void;
  project:Project;contracts:ContractQuantitiesRepository;contractItemId:string;onBack:()=>void;onEdit:()=>void;
  /** Opens the existing reasoned correction of the load. */
  onEditLoad:(load:ContractLoadDetail)=>void;
  onOpenLoad:(load:ContractLoadDetail)=>void;
}){
  const[detail,setDetail]=useState<ContractItemDetail|null>(null);
  const[error,setError]=useState<string|null>(null);
  const[sheet,setSheet]=useState<Sheet>(null);
  const[selected,setSelected]=useState<ContractLoadDetail|null>(null);
  const[filter,setFilter]=useState<SourceFilter>('all');
  const[openDays,setOpenDays]=useState<Set<string>|null>(null);
  const[showCancelled,setShowCancelled]=useState(false);
  const[message,setMessage]=useState<string|null>(null);
  const[context,setContext]=useState<TargetWholeContext|null>(null);const[moveState,setMoveState]=useState<GeneralMoveState|null>(null);const[undoMove,setUndoMove]=useState<GeneralMoveLine|null>(null);const[undoId,setUndoId]=useState('');const{nameOf}=useProjectTree();
  const load=useCallback(()=>{setError(null);Promise.all([contracts.getItem(contractItemId),wholeTargets.targetContext(contractItemId),wholeTargets.generalMoveState(contractItemId)]).then(([item,next,moves])=>{setDetail(item);setContext(next);setMoveState(moves);}).catch(cause=>setError(cause instanceof Error?cause.message:'Could not open the target.'));},[contracts,contractItemId,wholeTargets]);
  useEffect(load,[load]);
  const done=(text:string)=>{setSheet(null);setSelected(null);setMessage(text);load();};

  const linked=useMemo(()=>detail?[...detail.loadsByDay.days.flatMap(day=>day.loads.map(entry=>entry.load)),...detail.loadsByDay.cancelled]:[],[detail]);
  const shownLoads=useMemo(()=>filter==='all'?linked:linked.filter(value=>value.source===filter),[linked,filter]);
  const grouped=useMemo(()=>detail?groupContractLoadsByDay(detail.item,shownLoads):null,[detail,shownLoads]);
  // The card's count and overall total cover every linked load; the tabs filter only the days and their totals.
  const records=useMemo(()=>detail?groupDeliveredRecordsByDay(detail.item,linked):null,[detail,linked]);
  const shown=useMemo(()=>detail?groupDeliveredRecordsByDay(detail.item,shownLoads):null,[detail,shownLoads]);
  const firstDay=grouped?.days[0]?.day;
  const isOpen=(day:string)=>openDays?openDays.has(day):day===firstDay;
  const toggleDay=(day:string)=>setOpenDays(current=>{const next=new Set(current??(firstDay?[firstDay]:[]));if(next.has(day))next.delete(day);else next.add(day);return next;});

  if(error)return <AppPage><PageHeader eyebrow="Target" title="Target" onBack={onBack}/><Feedback kind="error">{error}</Feedback><AppButton label="Try again" tone="secondary" onPress={load}/></AppPage>;
  if(!detail||!grouped||!records||!shown)return <AppPage><PageHeader eyebrow="Target" title="Target" onBack={onBack}/><View style={styles.center}><ActivityIndicator size="large" color={colors.brand}/></View></AppPage>;
  const {item,usage}=detail,unit=item.unitSymbol,cancelled=Boolean(item.cancelledAt),complete=item.status==='complete';
  const mode=contractTrackingMode(item),byHand=mode!=='automatic',merged=context?.generalState==='merged';
  // DEC-588. A General target of a project with sub-projects has no limit: only what it used, and its moves.
  const usedOnly=Boolean(moveState?.usedOnly);
  const materialName=(id:string)=>detail.materials.find(material=>material.id===id)?.name??'Material';
  const loadActions=(value:ContractLoadDetail)=>({onOpen:()=>{setSelected(value);setSheet('load');},onEdit:()=>onEditLoad(value),onMove:()=>{setSelected(value);setSheet('move');}});

  return <AppPage>
    <PageHeader eyebrow="Target" title={item.name} onBack={onBack}/>
    {message?<Feedback kind="success">{message}</Feedback>:null}
    {cancelled?<Feedback kind="warning">This target was cancelled. It stays in the history with its loads listed, and is left out of the project totals.</Feedback>:null}

    {usedOnly&&moveState?<GeneralMovePanel state={moveState} onMove={()=>setSheet('generalMove')} onUndo={move=>{setUndoMove(move);setSheet('undoMove');}}/>:null}

    <View style={[styles.card,!usedOnly&&(usage.warning==='over'&&!complete?styles.cardOver:usage.warning!=='none'&&!complete?styles.cardNear:complete?styles.cardDone:null)]}>
      {usedOnly?<View style={styles.titleRow}><Text style={styles.allowed}>Counted in General</Text><ContractModeBadge mode={mode}/></View>:<View style={styles.head}>
        <View style={styles.flex}><View style={styles.titleRow}><Text style={styles.allowed}>{contractAmount(usage.allowed)} {unit} allowed</Text><ContractModeBadge mode={mode}/></View><Text style={styles.helper}>{item.unitPriceUsd!==null?`${contractUsd(item.unitPriceUsd)} / ${unit} · target value ${contractUsd(usage.contractValueUsd!)}`:'No target price'}</Text></View>
        <ContractPill item={item} usage={usage}/>
      </View>}
      {context?.whole?<TouchableOpacity style={styles.wholeLine} onPress={()=>onOpenWhole(context.whole!.id)} accessibilityRole="button"><Text style={[styles.wholeText,styles.flex]}>Part of whole-project target: <Text style={styles.bold}>{context.whole.name}</Text></Text><Text style={styles.wholeText}>›</Text></TouchableOpacity>:null}
      {merged&&context?.mergedInto?<View style={styles.wholeLine}><Text style={[styles.wholeText,styles.flex]}>This General target is counted in {nameOf(context.mergedInto.projectId,context.mergedInto.name)} · {context.mergedInto.name}. It is locked until that link is undone.</Text></View>:null}
      {usage.fromGeneral>0&&!usedOnly?<View style={styles.wholeLine}><Text style={[styles.wholeText,styles.flex]}><Text style={styles.bold}>{contractAmount(usage.fromGeneral)} {unit} from General</Text>{item.unitPriceUsd!==null?`\nPriced here: ${contractAmount(usage.fromGeneral)} ${unit} × ${contractUsd(item.unitPriceUsd)} = ${contractUsd(Math.round(usage.fromGeneral*item.unitPriceUsd*100)/100)}`:'\nNo price here, so no money value.'}</Text></View>:null}
      {usedOnly?null:<>
      <ContractBar item={item} usage={usage}/>
      <ContractWorkAndUse item={item} usage={usage}/>
      <ContractFigures item={item} usage={usage}/>
      </>}
      {!usedOnly&&!complete&&usage.warning==='near'?<Text style={styles.amber}><Text style={styles.bold}>90% of the target is used.</Text> {contractAmount(usage.remaining)} {unit} left. {contractWarningHelp(mode)}</Text>:null}
      {!usedOnly&&!complete&&usage.warning==='full'?<Text style={styles.amber}><Text style={styles.bold}>The target quantity is reached.</Text> {contractWarningHelp(mode)}</Text>:null}
      {!usedOnly&&usage.overContract?<Text style={styles.red}><Text style={styles.bold}>Over target by {contractAmount(usage.overBy)} {unit} ({contractPercent(usage)} used).</Text> {contractOverHelp(mode)}{usage.valueOverUsd!==null?` Value over target: ${contractUsd(usage.valueOverUsd)}.`:''}</Text>:null}
      {complete&&usage.lateLoads.length?<Text style={styles.amber}><Text style={styles.bold}>A load was added after this item was finished.</Text> {usage.lateLoads.map(value=>`${value.reference} · ${contractDay(value.date)} · ${contractAmount(value.quantity!)} ${unit}`).join('; ')} {usage.lateLoads.length===1?'is':'are'} counted. Reopen the item if the work continued.</Text>:null}
      {!usedOnly&&complete&&!usage.overContract?<Text style={styles.green}><Text style={styles.bold}>{usage.savingUsd!==null?`Saving: ${contractAmount(usage.leftover)} ${unit} · ${contractUsd(usage.savingUsd)}`:`Leftover: ${contractAmount(usage.leftover)} ${unit}`}</Text>{usage.savingUsd!==null?` (${contractAmount(usage.leftover)} ${unit} × ${contractUsd(item.unitPriceUsd!)}).`:'.'}{item.completedOn?` Finished on ${contractDay(item.completedOn)}.`:''}</Text>:null}
      <View style={styles.facts}>
        {byHand?<Fact label={`Site entries (${usage.siteEntries.length})`} value={`${usage.siteEntriesTotal<0?'− ':''}${contractAmount(Math.abs(usage.siteEntriesTotal))} ${unit}`}/>:<Fact label={`From loads (${usage.countedLoads.length})`} value={`${contractAmount(usage.fromLoads)} ${unit}`}/>}
        <Fact label={`Adjustments (${usage.adjustments.length})`} value={usage.adjustments.length?`${usage.adjustmentsTotal<0?'− ':'+ '}${contractAmount(Math.abs(usage.adjustmentsTotal))} ${unit}`:'none'}/>
        {usage.movedOut>0?<Fact label="Moved to sub-projects" value={`− ${contractAmount(usage.movedOut)} ${unit}`}/>:null}
        {usage.fromGeneral>0?<Fact label="From General" value={`+ ${contractAmount(usage.fromGeneral)} ${unit}`}/>:null}
        <Fact label="Used" value={`${contractAmount(usage.used)} ${unit}`} strong/>
        {usedOnly?(usage.valueUsedUsd!==null?<Fact label="Value used" value={contractUsd(usage.valueUsedUsd)}/>:null):usage.valueUsedUsd!==null&&usage.valueRemainingUsd!==null?<Fact label="Value used · remaining" value={`${contractUsd(usage.valueUsedUsd)} · ${contractUsd(usage.valueRemainingUsd)}`}/>:null}
      </View>
      {mode==='linked_manual'&&usage.deliveredFromLoads.length?<View style={styles.delivered}>
        <Text style={styles.deliveredLabel}>FROM LOADS</Text>
        {contractDeliveredLines(usage,materialName).map(line=><Text key={line} style={styles.deliveredText}>{line}</Text>)}
      </View>:null}
      {!usedOnly&&context?.canLinkToSubProject&&context.generalState==='general'?<AppButton label="Link to a sub-project" tone="secondary" disabled={Boolean(context.linkBlockedReason)} hint={context.linkBlockedReason??undefined} onPress={()=>setSheet('generalLink')}/>:null}
      {byHand&&!cancelled&&!merged?<AppButton label="+ Log used quantity" onPress={()=>setSheet('entry')}/>:null}
      {!cancelled&&!merged?<View style={styles.actions}>
        <View style={styles.flex}><AppButton label="Adjust" tone="secondary" onPress={()=>setSheet('adjust')}/></View>
        <View style={styles.flex}>{complete?<AppButton label="Reopen" tone="secondary" onPress={()=>setSheet('reopen')}/>:<AppButton label="Finish" tone="navy" onPress={()=>setSheet('finish')}/>}</View>
      </View>:null}
      {merged?null:<AppButton label={cancelled?'Open item details':'Edit item'} tone="secondary" onPress={onEdit}/>}
    </View>

    {byHand?<AppCard title={`Site entries (${usage.siteEntries.length})`} hint="Dated amounts in this target's unit. Never edited or deleted; a mistake is fixed by a later minus entry with a note.">
      {usage.siteEntries.length?[...usage.siteEntries].reverse().map(entry=><View key={entry.id} style={styles.history}>
        <View style={styles.row}><Text style={styles.historyTitle}>{contractDay(entry.entryDate)}{entry.kind==='opening'?' · Opening value':''}</Text><Text style={[styles.amount,entry.amount<0&&styles.negative]}>{entry.amount<0?'− ':'+ '}{contractAmount(Math.abs(entry.amount))} {unit}</Text></View>
        {entry.note?<Text style={styles.helper}>{entry.note}</Text>:null}
      </View>):<Text style={styles.helper}>No entries yet. Tap + Log used quantity to record what was done.</Text>}
    </AppCard>:null}

    {mode==='linked_manual'&&(detail.materials.length||records.recordCount||records.cancelled.length)?<AppCard title={`Delivered records (${records.recordCount})`} hint="What the linked loads brought, each in its own unit. Never added to Used.">
      {records.totals.length?<View style={styles.total}><Text style={styles.totalLabel}>Total delivered</Text><Text style={styles.totalValue}>{unitTotals(records.totals)}</Text></View>:null}
      <SegmentedChoice mode="tabs" options={[{id:'all' as const,label:'All'},{id:'company' as const,label:'Company'},{id:'supplier' as const,label:'Supplier'}]} selectedId={filter} onSelect={setFilter}/>
      {!shown.days.length?<Text style={styles.helper}>{filter==='all'?'No loads are linked to this target yet.':`No ${filter} loads are linked to this target yet.`}</Text>:null}
      {shown.days.map(day=>{const open=isOpen(day.day);return <View key={day.day} style={styles.day}>
        <TouchableOpacity style={styles.dayHead} onPress={()=>toggleDay(day.day)} accessibilityRole="button" accessibilityState={{expanded:open}}>
          <View style={styles.flex}><Text style={styles.dayTitle}>{contractDay(day.day)}</Text><Text style={styles.helper}>{day.loads.length} load{day.loads.length===1?'':'s'}{day.noQuantityCount?` · ${day.noQuantityCount} with no quantity`:''}</Text></View>
          <Text style={[styles.dayTotal,styles.dayTotals]}>{day.totals.length?unitTotals(day.totals):'—'}</Text><Text style={styles.mark}>{open?'×':'+'}</Text>
        </TouchableOpacity>
        {open?day.loads.map(value=><LoadRow delivered key={value.id} load={value} itemUnit={unit} {...loadActions(value)}/>):null}
      </View>;})}
      {shown.cancelled.length?<View style={styles.day}>
        <TouchableOpacity style={styles.dayHead} onPress={()=>setShowCancelled(value=>!value)} accessibilityRole="button" accessibilityState={{expanded:showCancelled}}>
          <View style={styles.flex}><Text style={styles.dayTitle}>Cancelled loads</Text><Text style={styles.helper}>{shown.cancelled.length} · not in the totals</Text></View><Text style={styles.mark}>{showCancelled?'×':'+'}</Text>
        </TouchableOpacity>
        {showCancelled?shown.cancelled.map(value=><LoadRow delivered key={value.id} load={value} itemUnit={unit} {...loadActions(value)}/>):null}
      </View>:null}
      {!cancelled&&!merged?<AppButton label="Link older loads" tone="secondary" onPress={()=>setSheet('link')}/>:null}
    </AppCard>:null}

    {!byHand&&usage.notCounted.length?<AppCard title={`Not counted (${usage.notCounted.length})`} hint="Linked to this item but left out of Used. Never converted or guessed.">
      {usage.notCounted.map(entry=><View key={entry.load.id} style={styles.row}><Text style={styles.rowText}>{entry.load.reference} · {contractDay(entry.load.date)} · {entry.load.quantity===null?'no quantity':`${contractAmount(entry.load.quantity)} ${entry.load.unitSymbol}`}</Text><Text style={[styles.unit,styles.unitBad]}>{entry.reason==='unit_differs'?`unit differs: ${entry.load.unitSymbol} ≠ ${unit}`:'no quantity'}</Text></View>)}
    </AppCard>:null}

    {!byHand?<AppCard title="Loads counted" hint={`${usage.countedLoads.length} load${usage.countedLoads.length===1?'':'s'} · ${contractAmount(usage.fromLoads)} ${unit} from loads. Adjustments are listed below.`}>
      <SegmentedChoice mode="tabs" options={[{id:'all' as const,label:'All'},{id:'company' as const,label:'Company'},{id:'supplier' as const,label:'Supplier'}]} selectedId={filter} onSelect={setFilter}/>
      {!grouped.days.length?<Text style={styles.helper}>{filter==='all'?'No loads count toward this item yet.':`No ${filter} loads count toward this item.`}</Text>:null}
      {grouped.days.map(day=>{const open=isOpen(day.day);return <View key={day.day} style={styles.day}>
        <TouchableOpacity style={styles.dayHead} onPress={()=>toggleDay(day.day)} accessibilityRole="button" accessibilityState={{expanded:open}}>
          <View style={styles.flex}><Text style={styles.dayTitle}>{contractDay(day.day)}</Text><Text style={styles.helper}>{day.loads.length} load{day.loads.length===1?'':'s'}{day.notCountedCount?` · ${day.notCountedCount} not counted`:''}</Text></View>
          <Text style={styles.dayTotal}>{contractAmount(day.countedQuantity)} {unit}</Text><Text style={styles.mark}>{open?'×':'+'}</Text>
        </TouchableOpacity>
        {open?day.loads.map(({load:value,notCountedReason})=><LoadRow key={value.id} load={value} notCounted={notCountedReason!==null} itemUnit={unit} onOpen={()=>{setSelected(value);setSheet('load');}} onEdit={()=>onEditLoad(value)} onMove={()=>{setSelected(value);setSheet('move');}}/>):null}
      </View>;})}
      {grouped.cancelled.length?<View style={styles.day}>
        <TouchableOpacity style={styles.dayHead} onPress={()=>setShowCancelled(value=>!value)} accessibilityRole="button" accessibilityState={{expanded:showCancelled}}>
          <View style={styles.flex}><Text style={styles.dayTitle}>Cancelled loads</Text><Text style={styles.helper}>{grouped.cancelled.length} · left out of Used</Text></View><Text style={styles.mark}>{showCancelled?'×':'+'}</Text>
        </TouchableOpacity>
        {showCancelled?grouped.cancelled.map(value=><LoadRow key={value.id} load={value} notCounted itemUnit={unit} onOpen={()=>{setSelected(value);setSheet('load');}} onEdit={()=>onEditLoad(value)} onMove={()=>{setSelected(value);setSheet('move');}}/>):null}
      </View>:null}
      {!cancelled&&!merged?<AppButton label="Link older loads" tone="secondary" onPress={()=>setSheet('link')}/>:null}
    </AppCard>:null}

    <AppCard title="Adjustments">
      {usage.adjustments.length?usage.adjustments.map(value=><View key={value.id} style={styles.history}>
        <View style={styles.row}><Text style={styles.historyTitle}>{whenText(value.createdAt)}</Text><Text style={styles.amount}>{value.amount<0?'− ':'+ '}{contractAmount(Math.abs(value.amount))} {unit}</Text></View>
        <Text style={styles.helper}>Reason: {value.reason}</Text>
      </View>):<Text style={styles.helper}>{byHand?'No adjustments. Used is exactly the site entries.':'No adjustments. Used is exactly the loads counted.'}</Text>}
    </AppCard>

    <AppCard title="History">
      {context?.links.map(link=><View key={link.generalItemId} style={styles.history}>
        <Text style={styles.historyTitle}>{whenText(link.linkedAt)} · General target linked</Text>
        <Text style={styles.helper}>{link.name} · {linkModeText(link.mode,link.quantity,unit)}</Text>
        {link.blockedReason?<Text style={styles.helper}>{link.blockedReason}</Text>:<TouchableOpacity style={styles.link} onPress={()=>{setUndoId(link.generalItemId);setSheet('undoLink');}} accessibilityRole="button"><Text style={styles.linkText}>Undo link</Text></TouchableOpacity>}
      </View>)}
      {detail.history.map(line=>{const text=targetHistoryText(line,unit);return <View key={line.id} style={styles.history}><Text style={styles.historyTitle}>{whenText(line.createdAt)} · {text.title}</Text>{text.detail?<Text style={styles.helper}>{text.detail}</Text>:null}{line.reason?<Text style={styles.helper}>{line.reason}</Text>:null}</View>;})}
    </AppCard>
    <Text style={styles.helper}>{nameOf(item.projectId,project.name)}</Text>
    <GeneralLinkSheet repository={wholeTargets} generalItemId={item.id} name={item.name} visible={sheet==='generalLink'} onClose={()=>setSheet(null)} onDone={done}/>
    {usedOnly?<GeneralMoveSheet repository={wholeTargets} generalItemId={item.id} name={item.name} unit={unit} visible={sheet==='generalMove'} onClose={()=>setSheet(null)} onDone={done}/>:null}
    <UndoMoveSheet repository={wholeTargets} move={undoMove} name={item.name} unit={unit} visible={sheet==='undoMove'} onClose={()=>{setSheet(null);setUndoMove(null);}} onDone={done}/>
    {undoId?<UndoLinkSheet repository={wholeTargets} generalItemId={undoId} name={item.name} unit={unit} visible={sheet==='undoLink'} onClose={()=>setSheet(null)} onDone={done}/>:null}

    <SiteEntrySheet detail={detail} contracts={contracts} visible={sheet==='entry'} onClose={()=>setSheet(null)} onDone={()=>done('Entry saved. It is listed below and counts on its own date.')}/>
    <AdjustSheet detail={detail} contracts={contracts} visible={sheet==='adjust'} onClose={()=>setSheet(null)} onDone={()=>done('Adjustment saved. It is listed below with its reason.')}/>
    <FinishSheet detail={detail} contracts={contracts} visible={sheet==='finish'} onClose={()=>setSheet(null)} onDone={()=>done('Item finished. The quantity used did not change.')}/>
    <ReopenSheet detail={detail} contracts={contracts} visible={sheet==='reopen'} onClose={()=>setSheet(null)} onDone={()=>done('Item reopened. The finish stays in the history.')}/>
    <LinkLoadsSheet detail={detail} contracts={contracts} visible={sheet==='link'} onClose={()=>setSheet(null)} onDone={()=>done(mode==='linked_manual'?'Loads linked. They are listed under Delivered records. Used did not change.':'Loads linked. They now count toward this item.')}/>
    <LoadSheet load={selected} item={item} visible={sheet==='load'} onClose={()=>{setSheet(null);setSelected(null);}} onEdit={()=>{if(selected){setSheet(null);onEditLoad(selected);}}} onOpen={()=>{if(selected){setSheet(null);onOpenLoad(selected);}}} onMove={()=>setSheet('move')} onRemove={()=>setSheet('remove')}/>
    <MoveOrRemoveSheet mode={sheet==='remove'?'remove':'move'} load={selected} item={item} projectId={item.projectId} contracts={contracts} visible={sheet==='move'||sheet==='remove'} onClose={()=>{setSheet(null);setSelected(null);}} onDone={()=>done(sheet==='remove'?(mode==='linked_manual'?'Load removed from Delivered records. Used did not change.':'Load removed from this item.'):(mode==='linked_manual'?'Load moved to the other target. Used here did not change.':'Load moved to the other item.'))}/>
  </AppPage>;
}

/** `delivered` is a Linked manual record: never struck through, tinted or red; a row outside the totals says so in plain muted text. */
function LoadRow({load,notCounted=false,delivered=false,itemUnit,onOpen,onEdit,onMove}:{load:ContractLoadDetail;notCounted?:boolean;delivered?:boolean;itemUnit:string;onOpen:()=>void;onEdit:()=>void;onMove:()=>void}){
  const company=load.source==='company';
  const noQuantity=delivered&&!hasQuantity(load);
  const outside=!delivered?null:load.status==='Cancelled'?'Cancelled · not in the totals':noQuantity?'No quantity · not in the totals':null;
  return <View style={[styles.load,notCounted&&styles.loadNotCounted]}>
    <TouchableOpacity onPress={onOpen} accessibilityRole="button" accessibilityLabel={`${load.reference}, open details`}>
      <View style={styles.loadTop}><Text style={styles.loadRef}>{load.reference}</Text><Text style={[styles.source,company?styles.sourceCompany:styles.sourceSupplier]}>{company?'COMPANY':'SUPPLIER'}</Text><Text style={styles.helper}>{loadTime(load)}</Text>
        <Text style={[styles.loadQty,notCounted&&styles.struck,outside!==null&&styles.quietQty]}>{noQuantity?'—':`${load.quantity===null?'—':contractAmount(load.quantity)} ${load.unitSymbol}`}</Text></View>
      <Text style={styles.loadLine}>{[load.materialName,load.truckPlate,load.driverName].filter(Boolean).join(' · ')}</Text>
      <Text style={styles.loadLine}>{company?`Customer: ${load.partyName||'not recorded'}`:`${load.partyName}${load.ticketNumber?` · Ticket ${load.ticketNumber}`:''}`}</Text>
      {delivered?(outside?<Text style={styles.outside}>{outside}</Text>:null):load.status==='Cancelled'?<Text style={styles.notCounted}>Cancelled · left out of Used</Text>:notCounted?<Text style={styles.notCounted}>Not counted: load {load.unitSymbol} · item {itemUnit}</Text>:null}
    </TouchableOpacity>
    <View style={styles.loadActions}>
      <TouchableOpacity style={styles.link} onPress={onEdit} accessibilityRole="button" accessibilityLabel={`Edit ${load.reference}`}><Text style={styles.linkText}>Edit</Text></TouchableOpacity>
      <TouchableOpacity style={styles.link} onPress={onMove} accessibilityRole="button" accessibilityLabel={`Move ${load.reference}`}><Text style={styles.linkText}>Move</Text></TouchableOpacity>
    </View>
  </View>;
}

function Fact({label,value,strong=false}:{label:string;value:string;strong?:boolean}){return <View style={[styles.fact,strong&&styles.factStrong]}><Text style={[styles.factLabel,strong&&styles.factLabelStrong]}>{label}</Text><Text style={styles.factValue}>{value}</Text></View>;}

const styles=StyleSheet.create({
  center:{alignItems:'center',paddingVertical:30},
  wholeLine:{flexDirection:'row',alignItems:'center',gap:8,minHeight:44,backgroundColor:'#EEF2F6',borderColor:'#D3DDE7',borderWidth:1,borderRadius:12,padding:10},
  wholeText:{color:'#24384D',fontSize:13,lineHeight:19},
  flex:{flex:1,minWidth:0},
  helper:{color:colors.muted,fontSize:13,lineHeight:19},
  bold:{fontWeight:'800'},
  card:{backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:16,padding:14,gap:10},
  cardNear:{borderColor:'#EFC979'},cardOver:{borderColor:'#F0ABA4'},cardDone:{borderColor:'#A9D8B8'},
  head:{flexDirection:'row',alignItems:'flex-start',gap:10},
  allowed:{color:colors.ink,fontSize:17,fontWeight:'800'},
  amber:{backgroundColor:'#FFF4DC',borderColor:'#EFC979',borderWidth:1,borderRadius:12,padding:10,color:'#5E3A00',fontSize:13,lineHeight:19,overflow:'hidden'},
  red:{backgroundColor:'#FDECEA',borderColor:'#F0ABA4',borderWidth:1,borderRadius:12,padding:10,color:'#6E120B',fontSize:13,lineHeight:19,overflow:'hidden'},
  green:{backgroundColor:'#E6F4EA',borderColor:'#A9D8B8',borderWidth:1,borderRadius:12,padding:10,color:'#0F4627',fontSize:13,lineHeight:19,overflow:'hidden'},
  facts:{borderTopWidth:1,borderTopColor:'#EEE9DF',paddingTop:6},
  fact:{flexDirection:'row',justifyContent:'space-between',gap:10,paddingVertical:4},
  factStrong:{borderTopWidth:1,borderTopColor:'#EEE9DF',marginTop:2,paddingTop:6},
  factLabel:{color:colors.muted,fontSize:13},
  factLabelStrong:{color:colors.ink,fontWeight:'800'},
  factValue:{color:colors.ink,fontSize:14,fontWeight:'800'},
  actions:{flexDirection:'row',gap:8},
  row:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:10},
  rowText:{flex:1,color:colors.ink,fontSize:13},
  unit:{color:colors.navy,backgroundColor:'#E8EDF3',fontSize:12,fontWeight:'800',borderRadius:8,paddingHorizontal:8,paddingVertical:3,overflow:'hidden'},
  unitBad:{color:colors.danger,backgroundColor:'#FDECEA'},
  day:{borderWidth:1,borderColor:colors.line,borderRadius:14,overflow:'hidden'},
  dayHead:{minHeight:56,flexDirection:'row',alignItems:'center',gap:10,paddingHorizontal:12,paddingVertical:8,backgroundColor:'#F2EEE6'},
  dayTitle:{color:colors.ink,fontSize:14,fontWeight:'800'},
  dayTotal:{color:colors.navy,fontSize:16,fontWeight:'800'},
  dayTotals:{flexShrink:1,textAlign:'right'},
  total:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',gap:10,backgroundColor:colors.background,borderRadius:10,paddingHorizontal:12,paddingVertical:10},
  totalLabel:{color:colors.ink,fontSize:13,fontWeight:'800'},
  totalValue:{flexShrink:1,textAlign:'right',color:colors.navy,fontSize:16,fontWeight:'800'},
  quietQty:{color:colors.muted},
  outside:{color:colors.muted,fontSize:12,fontWeight:'700'},
  mark:{color:colors.navy,fontSize:22,fontWeight:'800',width:24,textAlign:'center'},
  load:{paddingHorizontal:12,paddingTop:10,borderTopWidth:1,borderTopColor:'#EEE9DF',gap:2},
  loadNotCounted:{backgroundColor:'#FFFAF2'},
  loadTop:{flexDirection:'row',alignItems:'center',gap:8},
  loadRef:{color:colors.ink,fontSize:14,fontWeight:'800'},
  source:{fontSize:10,fontWeight:'800',borderRadius:6,paddingHorizontal:7,paddingVertical:2,overflow:'hidden',letterSpacing:.3},
  sourceCompany:{backgroundColor:'#FBE6DF',color:colors.brandDark},
  sourceSupplier:{backgroundColor:'#E8EDF3',color:colors.navy},
  loadQty:{marginLeft:'auto',color:colors.ink,fontSize:16,fontWeight:'800'},
  struck:{textDecorationLine:'line-through',color:colors.muted},
  loadLine:{color:'#3C4854',fontSize:12.5},
  notCounted:{color:colors.danger,fontSize:12,fontWeight:'700'},
  loadActions:{flexDirection:'row',gap:18},
  link:{minHeight:44,justifyContent:'center'},
  linkText:{color:colors.brand,fontSize:14,fontWeight:'800'},
  history:{paddingVertical:8,borderTopWidth:1,borderTopColor:'#EEE9DF',gap:2},
  historyTitle:{color:colors.ink,fontSize:14,fontWeight:'800'},
  amount:{color:colors.navy,fontSize:14,fontWeight:'800'},
  negative:{color:colors.danger},
  titleRow:{flexDirection:'row',alignItems:'center',flexWrap:'wrap',gap:8},
  delivered:{backgroundColor:'#FFF4DC',borderColor:'#EFC979',borderWidth:1,borderRadius:12,padding:10,gap:3},
  deliveredLabel:{color:'#8A5300',fontSize:10.5,fontWeight:'900',letterSpacing:.5},
  deliveredText:{color:'#5E3A00',fontSize:14,fontWeight:'800'},
});
