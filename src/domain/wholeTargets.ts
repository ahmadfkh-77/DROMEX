/**
 * Whole-project Quantity Targets for a project with sub-projects (DEC-586). Rules and calculations only.
 *
 * A whole-project target groups at most one target from each sub-project, plus at most one General target the Owner added. Units must be
 * the same and are never converted. Its total is either the sum of the members or a typed total divided among them. Each member keeps its
 * own price; the unassigned part has none. A cancelled member, and a General target counted inside another, are left out, so nothing is
 * counted twice.
 */

import {CONTRACT_NEAR_RATIO,type ContractItemStatus,type ContractTrackingMode,type ContractWarning} from './contractQuantities';

export type WholeTotalMode='sum'|'set';

export type WholeTarget={
  id:string;projectId:string;name:string;unitId:string;unitSymbol:string;
  totalMode:WholeTotalMode;/** The typed total of a 'set' target; null for 'sum'. */setQuantity:number|null;
  status:ContractItemStatus;completedOn:string|null;cancelledAt:string|null;
};

export type WholeMemberInput={
  itemId:string;/** The sub-project, or the main project for the General member. */projectId:string;
  /** The sub-project name, or "General". */label:string;isGeneral:boolean;name:string;
  unitId:string;quantity:number;used:number;unitPriceUsd:number|null;
  status:ContractItemStatus;completedOn:string|null;tracking:ContractTrackingMode;cancelled?:boolean;merged?:boolean;
  /** DEC-588. The part of `used` that came from General (moved or linked); shown as "40 t from General". Absent means none. */
  fromGeneral?:number;
};

export type WholeMember=Omit<WholeMemberInput,'cancelled'|'merged'>&{
  /** DEC-588. A General member shows only what it used: it adds nothing to the limit (quantity 0) and has no percent or warning. */
  usedOnly:boolean;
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
  const live=inputs.filter(value=>!value.cancelled&&!value.merged);
  const items=new Set<string>(),slots=new Set<string>();
  for(const member of live){
    if(member.unitId!==whole.unitId)throw new Error(`${member.label} · ${member.name} is in another unit. Units are never converted.`);
    if(items.has(member.itemId))throw new Error('A target cannot be counted twice in one whole-project total.');
    if(slots.has(member.projectId))throw new Error(`Only one target from ${member.label} can be in a whole-project total.`);
    items.add(member.itemId);slots.add(member.projectId);
  }
  // DEC-588. Once the project has sub-projects the General target has no limit: in the whole it counts only what it used (the part not
  // moved to a sub-project), never its old quantity.
  const members:WholeMember[]=live.map(({cancelled:_cancelled,merged:_merged,...input})=>{
    const member=input.isGeneral?{...input,quantity:0}:input;
    return{
      ...member,usedOnly:input.isGeneral,...share(member.used,member.quantity),
      valueUsedUsd:member.unitPriceUsd===null?null:roundMoney(member.used*member.unitPriceUsd),
      valueUsd:member.unitPriceUsd===null?null:roundMoney(member.quantity*member.unitPriceUsd),
    };
  });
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
};
export type WholeTargetDraft={
  name:string;unitId:string;totalMode:WholeTotalMode;/** 'set' only. */setQuantity?:string;
  locations:WholeLocationDraft[];
  /** Chosen once, for every sub-project target this form creates. */
  newTargets?:{trackingMode:ContractTrackingMode;materialIds:string[]};
  /** Editing only: why the name or total changes, required once something is used. */
  reason?:string;
};

export type WholeHistoryKind='created'|'edited'|'linked'|'unlinked'|'total_mode'|'general_added'|'general_removed'|'finished'|'reopened'|'cancelled'|'general_moved'|'general_move_undone';

/** How an older General target was linked to a sub-project: it became the sub-project's target, or was merged as extra or included work. */
export type GeneralLinkMode='move'|'extra'|'included';

/**
 * DEC-588. How a sub-project counts an amount moved from General: part of its limit already ('included', limit unchanged) or extra work
 * (its limit goes up by the amount).
 */
export type GeneralMoveMode='included'|'extra';

/** The amount typed for a move, checked against what General has left to move. Never more than what is left (DEC-588 (2)). */
export function checkMoveAmount(text:string,unmoved:number,unitSymbol:string):{amount:number|null;error:string|null}{
  if(!text.trim())return{amount:null,error:null};
  const amount=typedQuantity(text);
  if(amount===null)return{amount:null,error:'The amount must be greater than zero.'};
  if(amount>round6(unmoved)+EPSILON)return{amount:null,error:unmoved>0?`You can move ${round6(unmoved)} ${unitSymbol} at most.`:'Nothing is left to move.'};
  return{amount,error:null};
}

/** The limit of the destination after a move: raised by the amount for extra work, unchanged when already included. */
export const limitAfterMove=(limit:number,amount:number,mode:GeneralMoveMode)=>round6(mode==='extra'?limit+amount:limit);
