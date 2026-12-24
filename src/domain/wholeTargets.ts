/**
 * Whole-project Quantity Targets for a project with sub-projects (DEC-586). Rules and calculations only.
 *
 * A whole-project target groups at most one target from each sub-project. Units must be the same and are never converted. Its total is
 * either the sum of the members or a typed total divided among them. Each member keeps its own price; the unassigned part has none. A
 * cancelled member is left out, so nothing is counted twice.
 */

import {CONTRACT_NEAR_RATIO,type ContractItemStatus,type ContractTrackingMode,type ContractWarning} from './contractQuantities';

export type WholeTotalMode='sum'|'set';

export type WholeTarget={
  id:string;projectId:string;name:string;unitId:string;unitSymbol:string;
  totalMode:WholeTotalMode;/** The typed total of a 'set' target; null for 'sum'. */setQuantity:number|null;
  status:ContractItemStatus;completedOn:string|null;cancelledAt:string|null;
};

export type WholeMemberInput={
  itemId:string;/** The sub-project. */projectId:string;
  /** The sub-project name. */label:string;name:string;
  unitId:string;quantity:number;used:number;unitPriceUsd:number|null;
  status:ContractItemStatus;completedOn:string|null;tracking:ContractTrackingMode;cancelled?:boolean;
};

export type WholeMember=Omit<WholeMemberInput,'cancelled'>&{
  remaining:number;percentUsed:number;warning:ContractWarning;overBy:number;
  /** used × price and quantity × price; null when the member is Unpriced. */
  valueUsedUsd:number|null;valueUsd:number|null;
};

export type WholeFigures={
  allowed:number;used:number;remaining:number;percentUsed:number;warning:ContractWarning;overBy:number;
  /** The sum of the members' quantities. */assigned:number;
  /** 'set' only: the part of the typed total no member has (never below zero), and by how much the members exceed it. Zero for 'sum'. */
  unassigned:number;overAssigned:number;
  members:WholeMember[];
  /** Members that are near, full or over: a warning at one sub-project marks the whole-project card. */
  attention:{itemId:string;label:string;warning:Exclude<ContractWarning,'none'>}[];
  /** Priced members only; null when none has a price. Unpriced members are named so their quantities are not read as money. */
  money:{valueUsedUsd:number;valueUsd:number;unpriced:{itemId:string;label:string;used:number;quantity:number}[]}|null;
};

const round6=(value:number)=>Math.round(value*1e6)/1e6;
const roundMoney=(value:number)=>Math.round(value*100)/100;
const EPSILON=1e-9;

/** The 90% and 100% rule from the true ratio, the same as a single target's. A zero total has no percent and no warning. */
function share(used:number,allowed:number):{remaining:number;percentUsed:number;warning:ContractWarning;overBy:number}{
  if(!(allowed>0))return{remaining:0,percentUsed:0,warning:'none',overBy:0};
  const ratio=used/allowed,over=used>allowed+EPSILON;
  return{remaining:Math.max(0,round6(allowed-used)),percentUsed:Math.round(ratio*1000)/10,
    warning:over?'over':Math.abs(used-allowed)<=EPSILON?'full':ratio>=CONTRACT_NEAR_RATIO-EPSILON?'near':'none',overBy:over?round6(used-allowed):0};
}

export function computeWholeTarget(whole:Pick<WholeTarget,'unitId'|'totalMode'|'setQuantity'>,inputs:readonly WholeMemberInput[]):WholeFigures{
  const live=inputs.filter(value=>!value.cancelled);
  const items=new Set<string>(),slots=new Set<string>();
  for(const member of live){
    if(member.unitId!==whole.unitId)throw new Error(`${member.label} · ${member.name} is in another unit. Units are never converted.`);
    if(items.has(member.itemId))throw new Error('A target cannot be counted twice in one whole-project total.');
    if(slots.has(member.projectId))throw new Error(`Only one target from ${member.label} can be in a whole-project total.`);
    items.add(member.itemId);slots.add(member.projectId);
  }
  const members:WholeMember[]=live.map(({cancelled:_cancelled,...member})=>({
    ...member,...share(member.used,member.quantity),
    valueUsedUsd:member.unitPriceUsd===null?null:roundMoney(member.used*member.unitPriceUsd),
    valueUsd:member.unitPriceUsd===null?null:roundMoney(member.quantity*member.unitPriceUsd),
  }));
  const assigned=round6(members.reduce((sum,value)=>sum+value.quantity,0));
  const used=round6(members.reduce((sum,value)=>sum+value.used,0));
  const set=whole.totalMode==='set';
  const allowed=set?whole.setQuantity??0:assigned;
  const priced=members.filter(value=>value.unitPriceUsd!==null);
  return{
    allowed,used,...share(used,allowed),assigned,
    unassigned:set?Math.max(0,round6(allowed-assigned)):0,overAssigned:set?Math.max(0,round6(assigned-allowed)):0,
    members,
    attention:members.flatMap(value=>value.warning==='none'?[]:[{itemId:value.itemId,label:value.label,warning:value.warning}]),
    money:priced.length?{
      valueUsedUsd:roundMoney(priced.reduce((sum,value)=>sum+value.valueUsedUsd!,0)),valueUsd:roundMoney(priced.reduce((sum,value)=>sum+value.valueUsd!,0)),
      unpriced:members.filter(value=>value.unitPriceUsd===null).map(({itemId,label,used:own,quantity})=>({itemId,label,used:own,quantity})),
    }:null,
  };
}

/** What a sub-project target "matching" a whole-project target means: the same name (ignoring case and spacing) and the same unit. */
export const sameTargetName=(a:string,b:string)=>a.trim().replace(/\s+/g,' ').toLowerCase()===b.trim().replace(/\s+/g,' ').toLowerCase();

/** A finished whole-project target takes nothing new (Owner, 2026-12-14). */
export const REOPEN_WHOLE_FIRST='Reopen the whole-project target first.';

/** DEC-590 (F). A target's material and unit, "Sub base, t"; just the unit when it has no material. */
export const targetDetail=(materialNames:readonly string[],unitSymbol:string)=>materialNames.length?`${materialNames.join(', ')}, ${unitSymbol}`:unitSymbol;
/** DEC-590 (F). A target by name first, then material and unit: "Sub base - road - Sub base, t". */
export const targetLabel=(name:string,materialNames:readonly string[],unitSymbol:string)=>`${name} - ${targetDetail(materialNames,unitSymbol)}`;
/** DEC-590 (E). The refusal for a target that is already in another whole-project total. */
export const alreadyInTotal=(wholeName:string)=>`This target is already in ${wholeName} total.`;

/**
 * DEC-590 (A). What the Quantity Targets page shows. The project's own targets are always shown, with + Add target and Export, as before
 * sub-projects; a main project with sub-projects shows them in a fold above the whole-project section. A sub-project has no sub-projects,
 * so its page shows only its own targets.
 */
export function quantityTargetSections(hasSubProjects:boolean):{ownTargets:true;ownTargetsFolded:boolean;wholeProjectSection:boolean}{
  return{ownTargets:true,ownTargetsFolded:hasSubProjects,wholeProjectSection:hasSubProjects};
}

/** DEC-590 (C, D). Same name first, then the rest in their own order; never filters anything out. */
export function sameNameFirst<T>(rows:readonly T[],nameOf:(row:T)=>string,name:string):T[]{
  return[...rows.filter(row=>sameTargetName(nameOf(row),name)),...rows.filter(row=>!sameTargetName(nameOf(row),name))];
}

/** DEC-590. A preview is shown only for the choice it was made for: after a new choice, nothing until its own preview arrives. */
export function previewForChoice<T>(held:{key:string;value:T}|null,key:string):T|null{
  return held&&held.key===key?held.value:null;
}

/**
 * DEC-590 (amendment, review fixes 1). The "Now" and "with this target" figures of one "Link it when I save" card. "Now" is the saved
 * total the repository gives (null for a whole-project target not saved yet), never the form's running total, so another ticked card is
 * never counted in it.
 */
export function linkCardTotals(saved:Pick<WholeFigures,'allowed'|'used'|'assigned'>|null,target:{quantity:number;used:number},totalMode:WholeTotalMode,setTotal:number|null){
  const set=totalMode==='set',assigned=saved?.assigned??0,used=saved?.used??0;
  const allowed=set?setTotal??0:saved?.allowed??0;
  const withAssigned=round6(assigned+target.quantity);
  return{
    now:{allowed,used,unassigned:set?Math.max(0,round6(allowed-assigned)):0},
    with:{allowed:set?allowed:round6(allowed+target.quantity),used:round6(used+target.used),unassigned:set?Math.max(0,round6(allowed-withAssigned)):0},
  };
}

/** DEC-590 (amendment, review fixes 3). "A", "A and B", "A, B and C". */
export function namesList(names:readonly string[]):string{
  return names.length<2?names.join(''):`${names.slice(0,-1).join(', ')} and ${names[names.length-1]}`;
}

/** DEC-590 (amendment, review fixes 3). The line under "Will be linked" in the form's check, right for one sub-project or several. */
export function willLinkNote(subProjectNames:readonly string[]):string{
  if(subProjectNames.length<2)return `Nothing is created. ${subProjectNames[0]??'The sub-project'}'s target will be linked when you save. It and its loads stay as they are; it can be unlinked later with a reason.`;
  return `Nothing is created. ${namesList(subProjectNames)}: their targets will be linked when you save. They and their loads stay as they are; each can be unlinked later with a reason.`;
}

/** A positive quantity as typed, comma or point; null when it is not one. */
export function typedQuantity(text:string):number|null{
  const value=text.trim().replace(',','.');
  if(!/^(\d+\.?\d*|\.\d+)$/.test(value))return null;
  const parsed=Number(value);
  return Number.isFinite(parsed)&&parsed>0?round6(parsed):null;
}

/** One sub-project on the whole-project form. An omitted field keeps the existing target as it is. */
export type WholeLocationDraft={
  subProjectId:string;
  /** Blank keeps an existing target's quantity; for a sub-project without one, blank creates nothing. */
  quantity?:string;
  /** '' means Unpriced; omitted keeps the existing price. */
  unitPriceUsd?:string;
  /** Required when an existing target that already has records is changed. */
  reason?:string;
  /**
   * Set only when the Owner ticks "Link it when I save" for the sub-project's same-name target that is in no total yet. Without it
   * that target is never linked by the form, and nothing is created in its place.
   */
  itemId?:string;
};
/** What the whole-project form knows about one sub-project: its same-name target, if any, and whether it is in this total already. */
export type WholeFormSlot={subProjectId:string;match:{itemId:string;linked:boolean}|null;otherTargets:number;taken:unknown|null};
/** A same-name target in no total yet: shown with "Link it when I save". */
export const linkOffered=(slot:WholeFormSlot)=>slot.match!==null&&!slot.match.linked;
/**
 * The draft line for one sub-project. `linkIds` holds the targets ticked "Link it when I save"; it starts empty every time the form
 * opens, so nothing is linked unless ticked. Nothing is typed for a sub-project that already has a target in the unit it is not
 * linked to, so the form never creates a duplicate there.
 */
export function wholeLocationDraft(slot:WholeFormSlot,typed:Omit<WholeLocationDraft,'subProjectId'|'itemId'>|undefined,linkIds:ReadonlySet<string>,finished:boolean):WholeLocationDraft{
  if(linkOffered(slot))return !finished&&linkIds.has(slot.match!.itemId)?{subProjectId:slot.subProjectId,itemId:slot.match!.itemId}:{subProjectId:slot.subProjectId};
  if(!slot.match&&(slot.otherTargets>0||slot.taken!==null))return{subProjectId:slot.subProjectId};
  return{subProjectId:slot.subProjectId,...typed};
}
export type WholeTargetDraft={
  name:string;unitId:string;totalMode:WholeTotalMode;/** 'set' only. */setQuantity?:string;
  locations:WholeLocationDraft[];
  /** Chosen once, for every sub-project target this form creates. */
  newTargets?:{trackingMode:ContractTrackingMode;materialIds:string[]};
  /** Editing only: why the name or total changes, required once something is used. */
  reason?:string;
};

export type WholeHistoryKind='created'|'edited'|'linked'|'unlinked'|'total_mode'|'finished'|'reopened'|'cancelled';
