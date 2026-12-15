import type {ContractHistoryLine} from '../../../data/repositories/ContractQuantitiesRepository';
import type {WholeHistoryLine} from '../../../data/repositories/WholeTargetRepository';
import {contractHistoryDetail,contractHistoryLabel} from '../../../domain/contractQuantities';
import {localDateKey} from '../../../domain/fuel';
import type {GeneralLinkMode,GeneralMoveMode} from '../../../domain/wholeTargets';
import {contractAmount,contractDay} from './ContractParts';

type LinkDetails={action:'linked'|'undone';mode:GeneralLinkMode;subProjectName:string;addedQuantity:number};
type WholeDetails={action:'linked'|'unlinked';name:string};
type MoveDetails={action:'moved'|'undone';amount:number;mode:GeneralMoveMode;subProjectName?:string;targetName?:string};
export const linkModeText=(mode:GeneralLinkMode,quantity:number,unit:string)=>mode==='move'?`Moved there, ${contractAmount(quantity)} ${unit}`:mode==='extra'?`Extra work, ${contractAmount(quantity)} ${unit}`:'Already included';
export const historyDay=(at:string)=>contractDay(localDateKey(new Date(at)));

/** DEC-586. A target's history line in words, including the whole-project and General link entries saved as `edited`. */
/** DEC-588. "40 t to Location A" and how it counts there. */
export const moveModeText=(mode:GeneralMoveMode)=>mode==='extra'?'Extra work':'Already included';
const moveText=(move:MoveDetails,unit:string)=>[`${contractAmount(move.amount)} ${unit}${move.subProjectName?` to ${move.subProjectName}`:''}`,move.targetName??null,moveModeText(move.mode)].filter(Boolean).join(' · ');

export function targetHistoryText(line:ContractHistoryLine,unit:string):{title:string;detail:string|null}{
  const{wholeTarget,generalLink,generalMove}=line.details as {wholeTarget?:WholeDetails;generalLink?:LinkDetails;generalMove?:MoveDetails};
  if(line.kind==='edited'&&generalMove)return{title:generalMove.action==='undone'?'Move from General undone':'Moved from General',detail:moveText(generalMove,unit)};
  if(line.kind==='edited'&&wholeTarget)return{title:wholeTarget.action==='linked'?'Added to a whole-project target':'Taken out of a whole-project target',detail:wholeTarget.name};
  if(line.kind==='edited'&&generalLink)return{title:generalLink.action==='undone'?'General target link undone':'General target linked',
    detail:`${generalLink.subProjectName} · ${generalLink.mode==='move'?'Became its target':generalLink.mode==='extra'?`Extra work, ${contractAmount(generalLink.addedQuantity)} ${unit}`:'Already included'}`};
  return{title:contractHistoryLabel(line.kind),detail:contractHistoryDetail(line.kind,line.details)};
}

export function wholeHistoryText(line:WholeHistoryLine,unit:string):{title:string;detail:string|null}{
  const d=line.details as {generalMove?:MoveDetails;name?:string;subProjectName?:string;totalMode?:string;from?:string;to?:string;allowedBefore?:number;allowedAfter?:number;generalLink?:LinkDetails;completedOn?:string;changes?:{name?:{from:string;to:string};setQuantity?:{from:number|null;to:number|null}}};
  const member=d.subProjectName?`${d.subProjectName} · ${d.name}`:d.name??null;
  const mode=(value?:string)=>value==='set'?'Set and divide':'Added up from sub-projects';
  if(d.generalLink)return{title:line.kind==='linked'?'General target linked':'General target link undone',detail:d.generalLink.subProjectName};
  if(d.generalMove)return{title:line.kind==='general_move_undone'?'Move from General undone':'Moved from General',detail:moveText(d.generalMove,unit)};
  switch(line.kind){
    case 'created':return{title:'Created',detail:mode(d.totalMode)};
    case 'edited':{const{name,setQuantity}=d.changes??{};return{title:'Edited',detail:[name&&name.from!==name.to?`Name ${name.from} → ${name.to}`:null,setQuantity&&setQuantity.from!==setQuantity.to?`Total ${contractAmount(setQuantity.from??0)} → ${contractAmount(setQuantity.to??0)} ${unit}`:null].filter(Boolean).join(' · ')||null};}
    case 'linked':return{title:'Sub-project target linked',detail:member};
    case 'unlinked':return{title:'Target unlinked',detail:member};
    case 'total_mode':return{title:'Total type changed',detail:`${mode(d.from)} → ${mode(d.to)} · ${contractAmount(d.allowedBefore??0)} → ${contractAmount(d.allowedAfter??0)} ${unit}`};
    case 'general_added':return{title:'General target added',detail:d.name??null};
    case 'general_removed':return{title:'General target removed',detail:d.name??null};
    case 'finished':return{title:'Finished',detail:d.completedOn?`Finished on ${contractDay(d.completedOn)}`:null};
    case 'reopened':return{title:'Reopened',detail:null};
    default:return{title:'Cancelled',detail:null};
  }
}
