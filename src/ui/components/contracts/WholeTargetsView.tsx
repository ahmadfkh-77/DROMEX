import {useState} from 'react';
import {Text,View} from 'react-native';

import type {ContractRowView} from '../../../data/repositories/ContractQuantitiesRepository';
import type {WholeCard,WholeTargetRow,WholeView} from '../../../data/repositories/WholeTargetRepository';
import {AppButton,EmptyState} from '../AppPrimitives';
import {contractAmount,contractPercent,contractPillText} from './ContractParts';
import {attentionWords,Bar,CardFold,Figures,Fold,MemberLine,MoneyBlock,needsLook,Note,percentText,Row,styles,targetFigures,wholePill} from './WholeParts';

const plural=(count:number,word:string)=>`${count} ${word}${count===1?'':'s'}`;

/** DEC-586, mockup screen 1. The main project's targets when it has sub-projects. Every section and card starts closed. */
export function WholeTargetsView({view,onNew,onOpenWhole,onOpenItem,onOpenSubTargets}:{view:WholeView;onNew:()=>void;onOpenWhole:(id:string)=>void;onOpenItem:(id:string)=>void;onOpenSubTargets:(projectId:string)=>void}){
  const[open,setOpen]=useState<Set<string>>(new Set());
  const toggle=(key:string)=>setOpen(current=>{const next=new Set(current);if(next.has(key))next.delete(key);else next.add(key);return next;});
  const is=(key:string)=>open.has(key);
  const lines=(rows:ContractRowView[])=>rows.filter(row=>!row.item.cancelledAt&&!row.item.mergedIntoId);
  const general=view.general.filter(row=>!row.item.cancelledAt&&!row.item.mergedIntoId);
  const loose=view.notGrouped.filter(row=>!row.item.mergedIntoId);
  const cancelledRows=[...view.general,...view.subProjects.flatMap(sub=>sub.rows)].filter(row=>row.item.cancelledAt);
  const lookText=(cards:WholeCard[])=>{const count=cards.filter(card=>card.whole.status!=='complete'&&needsLook(card.figures)).length;return count?` · ${count} need${count===1?'s':''} a look`:'';};
  const unassigned=view.set.filter(card=>card.figures.unassigned>0).map(card=>`${contractAmount(card.figures.unassigned)} ${card.whole.unitSymbol} unassigned`).join(', ');

  const wholeCard=(card:WholeCard)=>{
    const{whole,figures}=card,unit=whole.unitSymbol,set=whole.totalMode==='set',done=whole.status==='complete',key=whole.id;
    const locations=figures.members.filter(member=>!member.isGeneral).length;
    const closedHint=[`${contractAmount(figures.used)} of ${contractAmount(figures.allowed)} ${unit}`,set&&figures.unassigned>0?`unassigned ${contractAmount(figures.unassigned)} ${unit}`:attentionWords(figures)].filter(Boolean).join(' · ');
    return <CardFold key={key} title={whole.name} hint={is(key)?(set?'Total set, then divided':`Added up from ${plural(locations,'sub-project')}`):closedHint} pill={wholePill(card)} warn={!done&&needsLook(figures)} open={is(key)} onToggle={()=>toggle(key)}>
      <Bar percent={figures.percentUsed} near={!done&&figures.warning!=='none'}/>
      <Figures items={targetFigures(figures.allowed,figures.used,unit,figures.overBy)}/>
      {!done&&figures.warning==='near'?<Note tone="amber">90% of the target is used. {contractAmount(figures.remaining)} {unit} left across the whole project. Loads can still be recorded; going over is allowed and will be shown as over target.</Note>:null}
      {!done&&figures.warning==='full'?<Note tone="amber">The target quantity is reached across the whole project.</Note>:null}
      {!done&&figures.warning==='over'?<Note tone="red">Over target by {contractAmount(figures.overBy)} {unit} ({percentText(figures.percentUsed)} used).</Note>:null}
      {figures.members.map(member=><MemberLine key={member.itemId} member={member} unit={unit}/>)}
      {set?<View style={styles.loc}>{figures.overAssigned>0?<Note tone="amber">The sub-projects add up to {contractAmount(figures.overAssigned)} {unit} more than the total.</Note>:<><Row label="Unassigned" strong value={`${contractAmount(figures.unassigned)} ${unit}`}/><Text style={styles.small}>No sub-project and no price.</Text></>}</View>:null}
      <MoneyBlock figures={figures} unit={unit}/>
      <AppButton label="Open target" tone="secondary" onPress={()=>onOpenWhole(whole.id)}/>
    </CardFold>;
  };

  const rowCard=(row:WholeTargetRow,title:string,hint:string)=>{
    const{item,usage}=row,key=item.id,warn=item.status!=='complete'&&usage.warning!=='none';
    return <CardFold key={key} title={title} hint={is(key)?hint:`${contractAmount(usage.used)} of ${contractAmount(usage.allowed)} ${item.unitSymbol}`} pill={contractPillText(item,usage)} warn={warn} open={is(key)} onToggle={()=>toggle(key)}>
      <Bar percent={usage.percentUsed} near={warn}/>
      <Figures items={targetFigures(usage.allowed,usage.used,item.unitSymbol,usage.overBy)}/>
      <AppButton label="Open target" tone="secondary" onPress={()=>onOpenItem(item.id)}/>
    </CardFold>;
  };

  return <>
    <AppButton label="+ New whole-project target" onPress={onNew}/>
    {!view.sum.length&&!view.set.length?<EmptyState title="No whole-project targets yet" body="Add one to see a quantity for the whole project, divided between its sub-projects."/>:null}
    {view.sum.length?<><Fold title="Whole-project targets added up" hint={`${plural(view.sum.length,'target')}${lookText(view.sum)}`} open={is('sum')} onToggle={()=>toggle('sum')}/>{is('sum')?view.sum.map(wholeCard):null}</>:null}
    {view.set.length?<><Fold title="Whole-project targets set and divided" hint={`${plural(view.set.length,'target')}${unassigned?` · ${unassigned}`:''}${lookText(view.set)}`} open={is('set')} onToggle={()=>toggle('set')}/>{is('set')?view.set.map(wholeCard):null}</>:null}
    <Fold title="Sub-projects" hint={view.subProjects.map(sub=>sub.name).join(', ')} open={is('subs')} onToggle={()=>toggle('subs')}/>
    {is('subs')?view.subProjects.map(sub=>{const rows=lines(sub.rows),key=sub.projectId;return <CardFold key={key} title={sub.name} hint={plural(rows.length,'target')} open={is(key)} onToggle={()=>toggle(key)}>
      <View style={styles.loc}>{rows.map(row=><Row key={row.item.id} label={row.item.name} value={`${contractAmount(row.usage.used)} of ${contractAmount(row.usage.allowed)} ${row.item.unitSymbol}`}/>)}{rows.length?null:<Text style={styles.small}>No targets yet.</Text>}</View>
      <AppButton label={`Open ${sub.name} targets`} tone="secondary" onPress={()=>onOpenSubTargets(sub.projectId)}/>
    </CardFold>;}):null}
    {general.length?<><Fold title="General (before sub-projects)" hint={plural(general.length,'target')} open={is('general')} onToggle={()=>toggle('general')}/>{is('general')?general.map(row=>rowCard(row,`${row.item.name} · General`,row.wholeTargetId?'Counted in a whole-project total':'Not in a whole-project total')):null}</>:null}
    {loose.length?<><Fold title="Not in a whole-project total" hint={plural(loose.length,'sub-project target')} open={is('loose')} onToggle={()=>toggle('loose')}/>{is('loose')?loose.map(row=>rowCard(row,`${row.item.name} · ${row.subProjectName}`,`Only in ${row.subProjectName}`)):null}</>:null}
    {view.cancelled.length||cancelledRows.length?<><Fold title="Cancelled" hint={plural(view.cancelled.length+cancelledRows.length,'target')} open={is('cancelled')} onToggle={()=>toggle('cancelled')}/>
      {is('cancelled')?<>{view.cancelled.map(whole=><AppButton key={whole.id} label={`${whole.name} · whole project · ${whole.unitSymbol}`} tone="secondary" onPress={()=>onOpenWhole(whole.id)}/>)}
      {cancelledRows.map(row=><AppButton key={row.item.id} label={`${row.item.name} · ${row.subProjectName??'General'} · ${contractPercent(row.usage)}`} tone="secondary" onPress={()=>onOpenItem(row.item.id)}/>)}</>:null}</>:null}
  </>;
}
