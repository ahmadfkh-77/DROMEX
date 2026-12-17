import type {ContractHistoryLine} from '../../../data/repositories/ContractQuantitiesRepository';
import type {WholeHistoryLine} from '../../../data/repositories/WholeTargetRepository';
import {contractHistoryDetail,contractHistoryLabel} from '../../../domain/contractQuantities';
import {localDateKey} from '../../../domain/fuel';
import {contractAmount,contractDay} from './ContractParts';

type WholeDetails={action:'linked'|'unlinked';name:string};
export const historyDay=(at:string)=>contractDay(localDateKey(new Date(at)));

/** DEC-586. A target's history line in words, including the whole-project entries saved as `edited`. */
export function targetHistoryText(line:ContractHistoryLine,unit:string):{title:string;detail:string|null}{
  const{wholeTarget}=line.details as {wholeTarget?:WholeDetails};
  if(line.kind==='edited'&&wholeTarget)return{title:wholeTarget.action==='linked'?'Added to a whole-project target':'Taken out of a whole-project target',detail:wholeTarget.name};
  return{title:contractHistoryLabel(line.kind),detail:contractHistoryDetail(line.kind,line.details)};
}

export function wholeHistoryText(line:WholeHistoryLine,unit:string):{title:string;detail:string|null}{
  const d=line.details as {name?:string;label?:string;subProjectName?:string;totalMode?:string;from?:string;to?:string;allowedBefore?:number;allowedAfter?:number;completedOn?:string;changes?:{name?:{from:string;to:string};setQuantity?:{from:number|null;to:number|null}}};
  // DEC-590 (F). Name first, then material and unit, when the line has them (lines saved before DEC-590 have the name only).
  const shown=d.label??d.name;
  const member=d.subProjectName?`${d.subProjectName} · ${shown}`:shown??null;
  const mode=(value?:string)=>value==='set'?'Set and divide':'Added up from sub-projects';
  switch(line.kind){
    case 'created':return{title:'Created',detail:mode(d.totalMode)};
    case 'edited':{const{name,setQuantity}=d.changes??{};return{title:'Edited',detail:[name&&name.from!==name.to?`Name ${name.from} → ${name.to}`:null,setQuantity&&setQuantity.from!==setQuantity.to?`Total ${contractAmount(setQuantity.from??0)} → ${contractAmount(setQuantity.to??0)} ${unit}`:null].filter(Boolean).join(' · ')||null};}
    case 'linked':return{title:'Sub-project target linked',detail:member};
    case 'unlinked':return{title:'Target unlinked',detail:member};
    case 'total_mode':return{title:'Total type changed',detail:`${mode(d.from)} → ${mode(d.to)} · ${contractAmount(d.allowedBefore??0)} → ${contractAmount(d.allowedAfter??0)} ${unit}`};
    case 'finished':return{title:'Finished',detail:d.completedOn?`Finished on ${contractDay(d.completedOn)}`:null};
    case 'reopened':return{title:'Reopened',detail:null};
    default:return{title:'Cancelled',detail:null};
  }
}
