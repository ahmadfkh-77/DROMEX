/**
 * Quantity Targets (DEC-522, Phase A: rules and calculations only).
 *
 * A project is bid on quantities from the tender. A target holds one allowed quantity in one unit, linked to one or more Catalog
 * materials. This module works out what has been used, what is left and which warning applies. Honesty rule: the used quantity is always
 * the real one -- active loads linked to the item plus visible, reasoned adjustments -- and the status "Complete" never changes it.
 * Units are never converted: a load in another unit is listed as not counted. Nothing here blocks a load.
 */

import {localDateKey} from './fuel';

export type ContractItemStatus='in_progress'|'complete';

/**
 * How a target's used quantity is tracked, chosen per target and stored on it:
 * - automatic: calculated from the loads linked to it (the original behaviour);
 * - linked_manual: materials stay linked for reference, but used is the sum of the site entries (the unit tracked on site differs from the delivered one);
 * - manual: no material at all, used is the sum of the site entries.
 */
export type ContractTrackingMode='automatic'|'linked_manual'|'manual';
export const CONTRACT_TRACKING_MODES:readonly ContractTrackingMode[]=['automatic','linked_manual','manual'];
/** A target saved before tracking modes existed (or built without one) is automatic. */
export const contractTrackingMode=(item:{trackingMode?:ContractTrackingMode}):ContractTrackingMode=>item.trackingMode??'automatic';

export type ContractItem={
  id:string;projectId:string;name:string;
  /** Absent means automatic. The repository always sets it. */
  trackingMode?:ContractTrackingMode;
  unitId:string;unitSymbol:string;
  /** The allowed target quantity, above zero. */
  quantity:number;
  /** Optional target price per unit, in USD. */
  unitPriceUsd:number|null;
  /** Catalog materials this item may count. Links that are never used are kept. */
  materialIds:string[];
  status:ContractItemStatus;
  /** The day the item was finished (YYYY-MM-DD); null while in progress. */
  completedOn:string|null;
  cancelledAt:string|null;
  /** DEC-586. The whole-project target this one is part of. Absent when none. */
  wholeTargetId?:string;
  /** DEC-586. Set on a General target that became this sub-project's target: the main project its earlier loads stay recorded on. */
  generalProjectId?:string;
  /** DEC-586. Set on a General target counted inside a sub-project's existing target. It is then locked and listed nowhere by itself. */
  mergedIntoId?:string;
};

/** A load as the contract rules see it: a company load or a supplier load, in its own unit. */
export type ContractLoad={
  id:string;source:'company'|'supplier';reference:string;
  materialId:string;unitId:string;unitSymbol:string;
  /** Null when the load has no quantity; such a load is listed as not counted. */
  quantity:number|null;
  /** The day the load was delivered (YYYY-MM-DD). */
  date:string;
  status:'Active'|'Cancelled';
  /** The target the Owner chose for this load, or null when it is not linked to one. */
  contractItemId:string|null;
};

/** A hand adjustment of the used quantity: its own line, plus or minus, with a reason. It never changes a load. */
export type ContractAdjustment={id:string;contractItemId:string;amount:number;reason:string;createdAt:string};

/**
 * One site entry: a dated amount in the target's own unit, logged by hand for a linked manual or manual target. It is its own record, never
 * edited or deleted; a mistake is fixed by a later negative entry with a reason. An `opening` entry is the calculated value carried over when
 * a target is switched from automatic, so it stays the starting point instead of resetting to zero.
 */
export type ContractSiteEntry={id:string;contractItemId:string;/** One stretch of manual tracking; absent means 1. A return to Automatic starts a new one, so earlier entries stop counting. */segment?:number;kind:'entry'|'opening';entryDate:string;amount:number;note:string|null;createdAt:string};

/** What the linked loads delivered, per material and unit, in the material's own unit. A reference for a linked manual target; never part of used. */
export type ContractDeliveredRow={materialId:string;unitId:string;unitSymbol:string;quantity:number;loadCount:number};

export type ContractNotCountedReason='unit_differs'|'no_quantity';
export type ContractWarning='none'|'near'|'full'|'over';

export type ContractUsage={
  tracking:ContractTrackingMode;
  allowed:number;
  fromLoads:number;
  /** The site entries of a linked manual or manual target, oldest first, and their total. Empty and zero for an automatic target. */
  siteEntries:ContractSiteEntry[];
  siteEntriesTotal:number;
  /** Linked manual only: what the linked loads delivered in each material's own unit. Shown beside used, never added to it. */
  deliveredFromLoads:ContractDeliveredRow[];
  adjustments:ContractAdjustment[];
  adjustmentsTotal:number;
  /** DEC-586. Used carried from General targets linked into this one, and (DEC-588) amounts moved into it from General. Part of used; zero otherwise. */
  fromGeneral:number;
  /** DEC-588. On a General target: the part of its used amount moved to sub-projects, taken off used. Zero otherwise. */
  movedOut:number;
  /**
   * DEC-588. Set on a General target of a project with sub-projects, on and after the split day: it has no limit, so allowed, remaining,
   * percent, warning, leftover and the limit's values are zero or null and only used (and its value) is shown. Absent otherwise.
   */
  usedOnly?:true;
  used:number;
  remaining:number;
  /** One decimal, for display. The warning below uses the true ratio, not this rounded number. */
  percentUsed:number;
  overContract:boolean;
  overBy:number;
  warning:ContractWarning;
  valueUsedUsd:number|null;
  valueRemainingUsd:number|null;
  /** target quantity × target price, and the over-target quantity × price; null without a price. */
  contractValueUsd:number|null;
  valueOverUsd:number|null;
  countedLoads:ContractLoad[];
  notCounted:{load:ContractLoad;reason:ContractNotCountedReason}[];
  /** What is left of the allowed quantity (never below zero). For a finished item this is the recorded leftover. */
  leftover:number;
  /** leftover × target price; null without a price. */
  savingUsd:number|null;
  /** True while the item is still in progress: the saving is then an estimate, not a result. */
  savingIsEstimate:boolean;
  /** Counted loads dated after the item was finished. They still count; the item is flagged. */
  lateLoads:ContractLoad[];
};

export const CONTRACT_NEAR_RATIO=0.9;
const EPSILON=1e-9;
const round6=(value:number)=>Math.round(value*1e6)/1e6;
const round1=(value:number)=>Math.round(value*1000)/10;
const roundMoney=(value:number)=>Math.round(value*100)/100;

/** Why an active load linked to the item is left out of Used, or null when it counts. */
export function notCountedReason(item:Pick<ContractItem,'unitId'>,load:ContractLoad):ContractNotCountedReason|null{
  if(load.unitId!==item.unitId)return 'unit_differs';
  if(load.quantity===null||!Number.isFinite(load.quantity)||load.quantity<=0)return 'no_quantity';
  return null;
}

/** The active loads linked to a target, grouped by material and unit, in the material's own unit. Loads without a quantity are left out. */
export function deliveredFromLoads(item:Pick<ContractItem,'id'>,loads:readonly ContractLoad[]):ContractDeliveredRow[]{
  const rows=new Map<string,ContractDeliveredRow>();
  for(const load of loads){
    if(load.contractItemId!==item.id||load.status!=='Active')continue;
    if(load.quantity===null||!Number.isFinite(load.quantity)||load.quantity<=0)continue;
    const key=`${load.materialId}\u0000${load.unitId}`;
    const row=rows.get(key)??{materialId:load.materialId,unitId:load.unitId,unitSymbol:load.unitSymbol,quantity:0,loadCount:0};
    row.quantity=round6(row.quantity+load.quantity);row.loadCount+=1;
    rows.set(key,row);
  }
  return [...rows.values()];
}

/**
 * Used depends on how the target is tracked. Automatic: the linked loads that count, plus adjustments (unchanged). Linked manual and manual:
 * the site entries, plus adjustments; their linked loads are never counted and are not listed as "not counted", because counting them is not
 * what that mode does. Everything after used (percent, warning, value, leftover) is the same for every mode.
 */
export function computeContractUsage(item:ContractItem,loads:readonly ContractLoad[],adjustments:readonly ContractAdjustment[],siteEntries:readonly ContractSiteEntry[]=[],fromGeneral=0,movedOut=0,
  /** DEC-588. `extra`: Extra-work moves that count on the date read, added to the stored limit. `usedOnly`: a General target after the split. */
  limit:{extra?:number;usedOnly?:boolean}={}):ContractUsage{
  const tracking=contractTrackingMode(item);
  const countedLoads:ContractLoad[]=[],notCounted:ContractUsage['notCounted']=[];
  if(tracking==='automatic'){
    for(const load of loads){
      if(load.contractItemId!==item.id||load.status!=='Active')continue;
      const reason=notCountedReason(item,load);
      if(reason)notCounted.push({load,reason});else countedLoads.push(load);
    }
  }
  const own=adjustments.filter(value=>value.contractItemId===item.id);
  const entries=tracking==='automatic'?[]:siteEntries.filter(value=>value.contractItemId===item.id);
  const fromLoads=round6(countedLoads.reduce((sum,load)=>sum+load.quantity!,0));
  const siteEntriesTotal=round6(entries.reduce((sum,value)=>sum+value.amount,0));
  const adjustmentsTotal=round6(own.reduce((sum,value)=>sum+value.amount,0));
  const used=round6(fromLoads+siteEntriesTotal+adjustmentsTotal+fromGeneral-movedOut);
  const usedOnly=limit.usedOnly===true;
  // The limit on the date read: the stored quantity plus the Extra-work moves counted by then (DEC-588 R2). A General target after the split has none.
  const allowed=usedOnly?0:round6(item.quantity+(limit.extra??0));
  const ratio=usedOnly?0:used/allowed;
  const overContract=!usedOnly&&used>allowed+EPSILON;
  const warning:ContractWarning=usedOnly?'none':overContract?'over':Math.abs(used-allowed)<=EPSILON?'full':ratio>=CONTRACT_NEAR_RATIO-EPSILON?'near':'none';
  const remaining=usedOnly?0:Math.max(0,round6(allowed-used));
  const leftover=remaining;
  const price=item.unitPriceUsd;
  const complete=item.status==='complete';
  return{
    tracking,siteEntries:[...entries],siteEntriesTotal,deliveredFromLoads:tracking==='linked_manual'?deliveredFromLoads(item,loads):[],
    allowed,fromLoads,adjustments:[...own],adjustmentsTotal,fromGeneral,movedOut,...(usedOnly?{usedOnly:true as const}:{}),used,remaining,percentUsed:round1(ratio),
    overContract,overBy:overContract?round6(used-allowed):0,warning,
    valueUsedUsd:price===null?null:roundMoney(used*price),valueRemainingUsd:price===null||usedOnly?null:roundMoney(remaining*price),
    contractValueUsd:price===null||usedOnly?null:roundMoney(allowed*price),valueOverUsd:price===null||usedOnly?null:roundMoney((overContract?used-allowed:0)*price),
    countedLoads,notCounted,leftover,savingUsd:price===null||usedOnly?null:roundMoney(leftover*price),savingIsEstimate:!complete,
    lateLoads:complete&&item.completedOn?countedLoads.filter(load=>load.date>item.completedOn!):[],
  };
}

/* ── Validation ─────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

export function validateContractReason(reason:string,what:string):string{
  const value=reason.trim().replace(/\s+/g,' ');
  if(!value)throw new Error(`Enter the reason for ${what} this target.`);
  return value;
}

const typedNumber=(value:string):number|null=>{const text=value.trim().replace(',','.');if(!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(text))return null;const parsed=Number(text);return Number.isFinite(parsed)?parsed:null;};

/** `trackingMode` is optional so every existing caller keeps meaning automatic. */
export type ContractItemDraft={name:string;unitId:string;quantity:string;unitPriceUsd:string;materialIds:string[];trackingMode?:ContractTrackingMode};
export type ContractItemValues={name:string;unitId:string;quantity:number;unitPriceUsd:number|null;materialIds:string[];trackingMode:ContractTrackingMode};

export function validateContractItemDraft(draft:ContractItemDraft):{ok:true;value:ContractItemValues}|{ok:false;errors:string[]}{
  const errors:string[]=[];
  const name=draft.name.trim().replace(/\s+/g,' ');
  if(!name)errors.push('Enter the target name.');
  if(!draft.unitId)errors.push('Choose the unit.');
  const quantity=typedNumber(draft.quantity);
  if(quantity===null||quantity<=0)errors.push('The target quantity must be greater than zero.');
  let unitPriceUsd:number|null=null;
  if(draft.unitPriceUsd.trim()){const price=typedNumber(draft.unitPriceUsd);if(price===null||price<0)errors.push('Enter the target price as a number, zero or more.');else unitPriceUsd=price;}
  const materialIds=[...new Set(draft.materialIds)];
  const trackingMode=contractTrackingMode(draft);
  if(!CONTRACT_TRACKING_MODES.includes(trackingMode))errors.push('Choose how used is tracked.');
  // Automatic needs a material to count from; linked manual may have none; manual has none by definition.
  if(trackingMode==='automatic'&&!materialIds.length)errors.push('Link at least one material.');
  if(trackingMode==='manual'&&materialIds.length)errors.push('A Manual target has no material. Choose Linked manual to keep one for reference.');
  return errors.length?{ok:false,errors}:{ok:true,value:{name,unitId:draft.unitId,quantity:quantity!,unitPriceUsd,materialIds,trackingMode}};
}

/**
 * A site entry: a dated amount in the target's own unit with an optional note. A negative amount is a correction and needs a reason (the note),
 * like an adjustment; it can never take the used quantity below zero. The day is today or a past day and not before the project began.
 * Nothing here blocks on the target quantity: going over is allowed and shown.
 */
export function validateSiteEntry(input:{date:string;amount:string;note:string},context:{today:string;earliest:string|null;used:number}):{date:string;amount:number;note:string|null}{
  const date=input.date.trim();
  if(!validDay(date))throw new Error('Choose a valid day.');
  if(date>context.today)throw new Error('Choose today or a past day.');
  if(context.earliest&&date<context.earliest)throw new Error(`The day is before the project began (${context.earliest}).`);
  const amount=typedNumber(input.amount);
  if(amount===null||amount===0)throw new Error('Enter an amount other than zero (plus or minus).');
  const note=input.note.trim().replace(/\s+/g,' ')||null;
  if(amount<0){
    validateContractReason(note??'','correcting');
    if(round6(context.used+amount)<0)throw new Error('A site entry cannot take the used quantity below zero.');
  }
  return{date,amount:round6(amount),note};
}

/** A plus or minus amount with a reason. The used quantity can never be taken below zero: that would state a false number. */
export function validateContractAdjustment(input:{amount:string;reason:string},usage:Pick<ContractUsage,'used'>):{amount:number;reason:string}{
  const amount=typedNumber(input.amount);
  if(amount===null||amount===0)throw new Error('Enter an amount other than zero (plus or minus).');
  const reason=validateContractReason(input.reason,'adjusting');
  if(round6(usage.used+amount)<0)throw new Error('An adjustment cannot take the used quantity below zero.');
  return{amount:round6(amount),reason};
}

/* ── Audited changes: every change is a history entry, never an overwrite ───────────────────────────────────────────────────── */

export type ContractHistoryKind='created'|'edited'|'finished'|'reopened'|'cancelled'|'adjusted'|'load_linked'|'load_moved'|'load_unlinked';
export type ContractHistoryEntry={kind:ContractHistoryKind;contractItemId:string;reason:string|null;createdAt:string;details:Record<string,unknown>};

function validDay(day:string):boolean{
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day))return false;
  const[year,month,date]=day.split('-').map(Number) as [number,number,number];
  const value=new Date(year,month-1,date);
  return value.getFullYear()===year&&value.getMonth()===month-1&&value.getDate()===date;
}

export function finishContractItem(item:ContractItem,usage:Pick<ContractUsage,'used'|'leftover'|'savingUsd'>,completedOn:string,now:Date=new Date()):{item:ContractItem;entry:ContractHistoryEntry}{
  if(item.cancelledAt)throw new Error('A cancelled target cannot be finished.');
  if(item.status==='complete')throw new Error('This target is already finished.');
  if(!validDay(completedOn))throw new Error('Choose a valid day.');
  return{
    item:{...item,status:'complete',completedOn},
    entry:{kind:'finished',contractItemId:item.id,reason:null,createdAt:now.toISOString(),details:{completedOn,used:usage.used,leftover:usage.leftover,savingUsd:usage.savingUsd}},
  };
}

export function reopenContractItem(item:ContractItem,reason:string,now:Date=new Date()):{item:ContractItem;entry:ContractHistoryEntry}{
  if(item.status!=='complete')throw new Error('This target is not finished.');
  const clean=validateContractReason(reason,'reopening');
  return{
    item:{...item,status:'in_progress',completedOn:null},
    entry:{kind:'reopened',contractItemId:item.id,reason:clean,createdAt:now.toISOString(),details:{previousCompletedOn:item.completedOn}},
  };
}

export function cancelContractItem(item:ContractItem,reason:string,now:Date=new Date()):{item:ContractItem;entry:ContractHistoryEntry}{
  if(item.cancelledAt)throw new Error('This target is already cancelled.');
  const clean=validateContractReason(reason,'cancelling');
  return{item:{...item,cancelledAt:now.toISOString()},entry:{kind:'cancelled',contractItemId:item.id,reason:clean,createdAt:now.toISOString(),details:{}}};
}

export type ContractItemChanges=Partial<Pick<ContractItem,'name'|'unitId'|'unitSymbol'|'quantity'|'unitPriceUsd'|'materialIds'>>;
const EDITABLE:(keyof ContractItemChanges)[]=['name','unitId','unitSymbol','quantity','unitPriceUsd','materialIds'];
const sameValue=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);

/**
 * Edits an item as a new audited change. Once the item has counted loads or adjustments (`hasHistory`), a reason is required; the old
 * and new values of every changed field are kept in the entry. A change that alters nothing is refused.
 */
export function applyContractItemEdit(item:ContractItem,changes:ContractItemChanges,context:{hasHistory:boolean;reason:string;now?:Date}):{item:ContractItem;entry:ContractHistoryEntry}{
  const now=context.now??new Date();
  const diff:Record<string,{from:unknown;to:unknown}>={};
  for(const key of EDITABLE){if(changes[key]!==undefined&&!sameValue(changes[key],item[key]))diff[key]={from:item[key],to:changes[key]};}
  if(!Object.keys(diff).length)throw new Error('There is nothing to change.');
  const next={...item,...Object.fromEntries(Object.entries(diff).map(([key,value])=>[key,value.to]))} as ContractItem;
  const check=validateContractItemDraft({name:next.name,unitId:next.unitId,quantity:String(next.quantity),unitPriceUsd:next.unitPriceUsd===null?'':String(next.unitPriceUsd),materialIds:next.materialIds,trackingMode:contractTrackingMode(next)});
  if(!check.ok)throw new Error(check.errors[0]);
  const reason=context.hasHistory?validateContractReason(context.reason,'changing'):context.reason.trim().replace(/\s+/g,' ')||null;
  return{item:{...next,name:check.value.name},entry:{kind:'edited',contractItemId:item.id,reason,createdAt:now.toISOString(),details:{changes:diff}}};
}

/* ── Choosing the target for a load ──────────────────────────────────────────────────────────────────────────────────── */

/**
 * The targets of a project a load of this material could count toward. Exactly one candidate is preselected (visible and
 * changeable); with several the Owner picks; with none the load is saved as not linked. A finished item stays selectable, because a
 * load after Finish still counts as used; a cancelled one does not.
 */
export function candidateContractItems(items:readonly ContractItem[],projectId:string|null,materialId:string):{candidates:ContractItem[];preselectedId:string|null}{
  if(!projectId)return{candidates:[],preselectedId:null};
  const candidates=items.filter(value=>value.projectId===projectId&&!value.cancelledAt&&value.materialIds.includes(materialId));
  return{candidates,preselectedId:candidates.length===1?candidates[0]!.id:null};
}

/* ── Loads counted, grouped by day ──────────────────────────────────────────────────────────────────────────────────────────── */

export type ContractLoadDay<T extends ContractLoad>={
  day:string;
  loads:{load:T;notCountedReason:ContractNotCountedReason|null}[];
  /** The total of the loads that count, in the item's unit. Not-counted loads are listed but never added. */
  countedQuantity:number;countedCount:number;notCountedCount:number;
};

/**
 * The active loads linked to an item, one group per delivery day, newest day first; within a day the input order is kept. Cancelled
 * loads are returned apart, because they are left out of Used.
 */
export function groupContractLoadsByDay<T extends ContractLoad>(item:Pick<ContractItem,'id'|'unitId'>,loads:readonly T[]):{days:ContractLoadDay<T>[];cancelled:T[]}{
  const byDay=new Map<string,ContractLoadDay<T>>(),cancelled:T[]=[];
  for(const load of loads){
    if(load.contractItemId!==item.id)continue;
    if(load.status!=='Active'){cancelled.push(load);continue;}
    const reason=notCountedReason(item,load);
    const day=byDay.get(load.date)??{day:load.date,loads:[],countedQuantity:0,countedCount:0,notCountedCount:0};
    day.loads.push({load,notCountedReason:reason});
    if(reason)day.notCountedCount+=1;else{day.countedCount+=1;day.countedQuantity=round6(day.countedQuantity+load.quantity!);}
    byDay.set(load.date,day);
  }
  return{days:[...byDay.values()].sort((a,b)=>b.day.localeCompare(a.day)),cancelled};
}

/* ── Delivered records of a Linked manual target ────────────────────────────────────────────────────────────────────────────── */

/** A total of one unit only: units are never mixed or converted. */
export type ContractUnitTotal={unitId:string;unitSymbol:string;quantity:number};
export type ContractDeliveredDay<T extends ContractLoad>={day:string;loads:T[];totals:ContractUnitTotal[];noQuantityCount:number};
export type ContractDeliveredRecords<T extends ContractLoad>={days:ContractDeliveredDay<T>[];totals:ContractUnitTotal[];/** The active linked loads, with or without a quantity. */recordCount:number;cancelled:T[]};

export const hasQuantity=(load:Pick<ContractLoad,'quantity'>)=>load.quantity!==null&&Number.isFinite(load.quantity)&&load.quantity>0;

/**
 * The loads linked to a target as records of what arrived: one group per delivery day, newest first, with a total per unit for the day and
 * overall. Nothing is judged against the target's unit and nothing here reaches Used. Cancelled loads are returned apart; they and loads with
 * no quantity are in no total. `loads` arrive newest first: that order is kept within a day, and units are listed oldest delivery first.
 */
export function groupDeliveredRecordsByDay<T extends ContractLoad>(item:Pick<ContractItem,'id'>,loads:readonly T[]):ContractDeliveredRecords<T>{
  const active:T[]=[],cancelled:T[]=[];
  for(const load of loads)if(load.contractItemId===item.id)(load.status==='Active'?active:cancelled).push(load);
  const units=new Map<string,string>();
  for(const load of [...active].reverse())if(hasQuantity(load))units.set(load.unitId,load.unitSymbol);
  const totalsOf=(rows:readonly T[]):ContractUnitTotal[]=>[...units].flatMap(([unitId,unitSymbol])=>{
    const own=rows.filter(load=>load.unitId===unitId&&hasQuantity(load));
    return own.length?[{unitId,unitSymbol,quantity:round6(own.reduce((sum,load)=>sum+load.quantity!,0))}]:[];
  });
  const byDay=new Map<string,T[]>();
  for(const load of active)byDay.set(load.date,[...(byDay.get(load.date)??[]),load]);
  const days=[...byDay].sort(([a],[b])=>b.localeCompare(a)).map(([day,rows])=>({day,loads:rows,totals:totalsOf(rows),noQuantityCount:rows.filter(load=>!hasQuantity(load)).length}));
  return{days,totals:totalsOf(active),recordCount:active.length,cancelled};
}

/** The Status line of a load's details, in the words of how its target is tracked. */
export function contractLoadStatus(item:Pick<ContractItem,'unitId'|'unitSymbol'|'trackingMode'>,load:ContractLoad):string{
  if(contractTrackingMode(item)==='linked_manual'){
    if(load.status==='Cancelled')return 'Cancelled · not in the totals';
    return hasQuantity(load)?'Active · delivered record, not added to Used':'Active · no quantity, not in the delivered totals';
  }
  if(load.status==='Cancelled')return 'Cancelled · left out of Used';
  return load.unitId!==item.unitId?`Active · not counted, unit differs (${load.unitSymbol} ≠ ${item.unitSymbol})`:'Active · counted';
}

type NamedTarget=Pick<ContractItem,'name'|'trackingMode'>;

/** The sentence above the Move choices. `destination` is the chosen target, or null before one is chosen. */
export function contractMoveHelper(from:NamedTarget,destination:NamedTarget|null):string{
  if(contractTrackingMode(from)==='linked_manual')return `This delivered record moves to the target you choose. Used on ${from.name} does not change. An Automatic target counts the load if its unit matches. Both histories keep the reason.`;
  if(destination&&contractTrackingMode(destination)==='linked_manual')return `The load stops counting in ${from.name} and becomes a delivered record on ${destination.name}. It is not added to Used there. Both histories keep the reason.`;
  return `The load stops counting in ${from.name} and counts in the item you choose. Both histories keep the reason.`;
}

/** Move, before a destination is picked, from an Automatic target when a choice is Linked manual; null keeps contractMoveHelper's words. */
export function contractMovePendingHelper(from:NamedTarget,choices:readonly NamedTarget[]):string|null{
  if(contractTrackingMode(from)!=='automatic'||!choices.some(isLinkedManual))return null;
  return `The load stops counting in ${from.name} and moves to the target you choose. Both histories keep the reason.`;
}

export function contractRemoveHelper(from:NamedTarget):string{
  return contractTrackingMode(from)==='linked_manual'
    ?`The load leaves Delivered records on ${from.name} and becomes not linked. Used does not change. The load itself is not changed.`
    :`The load stops counting in ${from.name} and becomes not linked. The load itself is not changed.`;
}

/* ── Project summary ────────────────────────────────────────────────────────────────────────────────────────────────────────── */

export type ContractRow={item:ContractItem;usage:ContractUsage};
export type ContractProjectSummary={
  itemCount:number;
  /** Items whose work is marked Complete (a status; it says nothing about the quantity used). */
  completeCount:number;
  /** The average percent used, or null with no items. Weighted by target value when every item has a price, otherwise by item. */
  overallPercentUsed:number|null;
  overallBasis:'value'|'items';
  /** The saving of finished items only: a result, never an estimate. */
  totalSavingUsd:number;
  /** What the items still in progress would save if finished now. Shown as an estimate. */
  estimatedSavingUsd:number;
  savings:{itemId:string;name:string;unitSymbol:string;leftover:number;savingUsd:number}[];
  overruns:{itemId:string;name:string;unitSymbol:string;overBy:number;percentUsed:number}[];
};

export function summarizeContractProject(rows:readonly ContractRow[]):ContractProjectSummary{
  const live=rows.filter(row=>!row.item.cancelledAt);
  // DEC-588. A General target with no limit (used only) has no percent, so it is left out of the whole-project percent.
  const limited=live.filter(row=>!row.usage.usedOnly);
  const priced=limited.length>0&&limited.every(row=>row.item.unitPriceUsd!==null);
  let overallPercentUsed:number|null=null;
  if(limited.length){
    overallPercentUsed=priced
      ?round1(limited.reduce((sum,row)=>sum+row.usage.used*row.item.unitPriceUsd!,0)/limited.reduce((sum,row)=>sum+row.usage.allowed*row.item.unitPriceUsd!,0))
      :round1(limited.reduce((sum,row)=>sum+row.usage.used/row.usage.allowed,0)/limited.length);
  }
  const finished=live.filter(row=>row.item.status==='complete');
  const savings=finished.filter(row=>(row.usage.savingUsd??0)>0)
    .map(row=>({itemId:row.item.id,name:row.item.name,unitSymbol:row.item.unitSymbol,leftover:row.usage.leftover,savingUsd:row.usage.savingUsd!}))
    .sort((a,b)=>b.savingUsd-a.savingUsd);
  const overruns=live.filter(row=>row.usage.overContract)
    .map(row=>({itemId:row.item.id,name:row.item.name,unitSymbol:row.item.unitSymbol,overBy:row.usage.overBy,percentUsed:row.usage.percentUsed}))
    .sort((a,b)=>b.percentUsed-a.percentUsed);
  return{
    itemCount:live.length,completeCount:finished.length,overallPercentUsed,overallBasis:priced?'value':'items',
    totalSavingUsd:roundMoney(finished.reduce((sum,row)=>sum+(row.usage.savingUsd??0),0)),
    estimatedSavingUsd:roundMoney(live.filter(row=>row.item.status==='in_progress').reduce((sum,row)=>sum+(row.usage.savingUsd??0),0)),
    savings,overruns,
  };
}

/** Everything the Daily Report needs to know about one target: the item with the loads and adjustments that point at it. */
/** A change of how a target is tracked, on the day it was made (from the target's audited history). */
export type ContractModeChange={day:string;from:ContractTrackingMode;to:ContractTrackingMode};
const modeAt=(item:ContractItem,changes:readonly ContractModeChange[],asOf:string|null):ContractTrackingMode=>{
  if(!changes.length)return contractTrackingMode(item);
  const applied=changes.filter(change=>asOf===null||change.day<=asOf);
  return applied.length?applied[applied.length-1]!.to:changes[0]!.from;
};
const segmentAt=(changes:readonly ContractModeChange[],asOf:string|null)=>1+changes.filter(change=>change.from!=='automatic'&&change.to==='automatic'&&(asOf===null||change.day<=asOf)).length;

export type ContractDayEntry={item:ContractItem;loads:readonly ContractLoad[];adjustments:readonly ContractAdjustment[];/** The live site entries of a linked manual or manual target. Absent means none. */siteEntries?:readonly ContractSiteEntry[];/** Every change of tracking mode with the day it was made, oldest first. Absent or empty means the target never switched. */modeChanges?:readonly ContractModeChange[];/** DEC-586. General targets linked into this one; their used is added, each read as of the same day. */carried?:readonly ContractDayEntry[];/** DEC-588. Amounts moved from General: 'in' adds to used, 'out' takes off, from the day of the move until the day it was undone. */moves?:readonly ContractMoveEntry[];/** DEC-588. On a General target of a project with sub-projects: the day the first sub-project was made. From it on, the target has no limit. */splitDay?:string|null;/** DEC-588 (2026-12-15, rule 6). On a General target that later became a sub-project's own target (the older link): the link day, from which it has its limit again. */splitUntil?:string|null};
/** DEC-588. One move of a General target's used amount, as a dated report reads it. */
export type ContractMoveEntry={direction:'in'|'out';amount:number;day:string;/** The local day it was undone; null while it stands. */undoneDay:string|null;/** Extra work also raises the destination's limit, from the move day only (R2). Absent means Already included. */mode?:'included'|'extra';/** DEC-588 (2026-12-15, rule 2). An older link (DEC-586) that added Extra work: it raises the limit from the link day only and adds nothing to used. */limitOnly?:true};
/** DEC-588 (R2). What Extra-work moves into a target add to its limit on `asOf` (or now when null), by the same date rule as movedAsOf. */
export function extraLimitAsOf(moves:readonly ContractMoveEntry[]|undefined,asOf:string|null):number{
  return round6((moves??[]).filter(move=>move.mode==='extra'&&standsOn(move,'in',asOf)).reduce((sum,move)=>sum+move.amount,0));
}
/**
 * DEC-588. True when a General target has no limit on `asOf`: the split day is known and on or before it (always, when read as of now). A General
 * target that became a sub-project's own target through the older link (`until`, its link day) has its limit again from that day (rule 6).
 */
export const usedOnlyAsOf=(splitDay:string|null|undefined,asOf:string|null,until?:string|null):boolean=>!!splitDay&&(asOf===null?!until:splitDay<=asOf&&(!until||asOf<until));
const standsOn=(move:ContractMoveEntry,direction:'in'|'out',asOf:string|null)=>move.direction===direction&&(asOf===null?move.undoneDay===null:move.day<=asOf&&(move.undoneDay===null||move.undoneDay>asOf));
/** The moved total that counts on `asOf` (or now when null): moves made on or before it and not undone by then. A limit-only entry moves nothing. */
export function movedAsOf(moves:readonly ContractMoveEntry[]|undefined,direction:'in'|'out',asOf:string|null):number{
  return round6((moves??[]).filter(move=>!move.limitOnly&&standsOn(move,direction,asOf)).reduce((sum,move)=>sum+move.amount,0));
}
/** One target on a Daily Report: `usage` is as of the work date, `usedToday` is what that day added (counted loads plus adjustments dated that day). */
export type ContractDayProgress={item:ContractItem;usage:ContractUsage;usedToday:number;notCountedToday:number};
export type ContractDayReport={
  /** Targets that received a load or an adjustment on the work date, in the order given. */
  targets:ContractDayProgress[];
  /** All live targets as of the work date, so the whole-project percent never depends on which targets moved that day. */
  summary:ContractProjectSummary;
  /** Set only when a live target is Linked manual on the work date, so the section's words can say so. */
  hasLinkedManual?:boolean;
};

/**
 * One target as of the end of `asOf` (YYYY-MM-DD), or as it is now when `asOf` is null: later loads and adjustments are ignored and a target
 * finished after that day was still in progress then. The one place the as-of rule lives, for the Daily Report and the Totals PDF.
 */
export function contractUsageAsOf(entry:ContractDayEntry,asOf:string|null):{item:ContractItem;adjustments:ContractAdjustment[];siteEntries:ContractSiteEntry[];usage:ContractUsage}{
  // A target that switched how it is tracked is read, for each date, the way it was tracked then: before a switch day its loads, after it its
  // site entries of that stretch (a return to Automatic starts a new stretch, so the earlier entries never count again).
  const changes=entry.modeChanges??[];
  const entries=changes.length?(entry.siteEntries??[]).filter(value=>(value.segment??1)===segmentAt(changes,asOf)):(entry.siteEntries??[]);
  const base:ContractItem=changes.length?{...entry.item,trackingMode:modeAt(entry.item,changes,asOf)}:entry.item;
  const fromGeneral=round6((entry.carried??[]).reduce((sum,value)=>sum+contractUsageAsOf(value,asOf).usage.used,0)+movedAsOf(entry.moves,'in',asOf));
  const movedOut=movedAsOf(entry.moves,'out',asOf);
  const limit={extra:extraLimitAsOf(entry.moves,asOf),usedOnly:usedOnlyAsOf(entry.splitDay,asOf,entry.splitUntil)};
  // A site entry counts on its own day (the day the work was done), not the day it was typed.
  if(asOf===null)return{item:base,adjustments:[...entry.adjustments],siteEntries:[...entries],usage:computeContractUsage(base,entry.loads,entry.adjustments,entries,fromGeneral,movedOut,limit)};
  const item:ContractItem=base.status==='complete'&&base.completedOn&&base.completedOn>asOf
    ?{...base,status:'in_progress',completedOn:null}:base;
  const adjustments=entry.adjustments.filter(value=>localDateKey(new Date(value.createdAt))<=asOf);
  const siteEntries=entries.filter(value=>value.entryDate<=asOf);
  return{item,adjustments,siteEntries,usage:computeContractUsage(item,entry.loads.filter(load=>load.date<=asOf),adjustments,siteEntries,fromGeneral,movedOut,limit)};
}

/** What a day added through site entries: the entries dated that day. An opening entry is a carried value, never "used today". */
const siteEntriesOn=(entries:readonly ContractSiteEntry[],day:string)=>entries.filter(value=>value.kind==='entry'&&value.entryDate===day);

/** A target as the Project Totals PDF prints it (DEC-539): its own figures, as of the To date or today. */
export type ContractTotalsTarget={
  id:string;name:string;unitSymbol:string;materialIds:string[];
  /** How its used quantity is tracked on the date asked for (DEC-556). Absent means automatic. */
  tracking?:ContractTrackingMode;
  quantity:number;/** What counts toward the target: loads linked to it plus adjustments, never the material's Delivered figure. */counted:number;
  percentUsed:number;warning:ContractWarning;overBy:number;
  /** DEC-588. A General target with no limit on that date: quantity, percent and warning are then zero and none. Absent otherwise. */
  usedOnly?:true;
};

/** Live targets for the Totals PDF, each with its own figures; cancelled targets are left out. */
export function contractTotalsTargets(entries:readonly ContractDayEntry[],asOf:string|null):ContractTotalsTarget[]{
  return entries.filter(entry=>!entry.item.cancelledAt).map(entry=>{
    const {item,usage}=contractUsageAsOf(entry,asOf);
    return{id:item.id,name:item.name,unitSymbol:item.unitSymbol,materialIds:[...item.materialIds],tracking:usage.tracking,quantity:usage.allowed,counted:usage.used,percentUsed:usage.percentUsed,warning:usage.warning,overBy:usage.overBy,...(usage.usedOnly?{usedOnly:true as const}:{})};
  });
}

/**
 * Daily Report progress (DEC-537). Everything is read as of the end of `workDate`: later loads and adjustments are ignored, so an issued
 * report keeps the percent it had that day. A target finished after that day was still in progress then. Cancelled targets are left out.
 */
export function dailyContractProgress(entries:readonly ContractDayEntry[],workDate:string):ContractDayReport{
  const rows:ContractRow[]=[],targets:ContractDayProgress[]=[];
  for(const entry of entries){
    if(entry.item.cancelledAt)continue;
    const {item,adjustments,siteEntries,usage}=contractUsageAsOf(entry,workDate);
    rows.push({item,usage});
    const adjustedToday=adjustments.filter(value=>value.contractItemId===item.id&&localDateKey(new Date(value.createdAt))===workDate);
    const countedToday=usage.countedLoads.filter(load=>load.date===workDate);
    const notCountedToday=usage.notCounted.filter(value=>value.load.date===workDate).length;
    const enteredToday=siteEntriesOn(siteEntries.filter(value=>value.contractItemId===item.id),workDate);
    if(!countedToday.length&&!adjustedToday.length&&!notCountedToday&&!enteredToday.length)continue;
    const usedToday=round6(countedToday.reduce((sum,load)=>sum+load.quantity!,0)+adjustedToday.reduce((sum,value)=>sum+value.amount,0)+enteredToday.reduce((sum,value)=>sum+value.amount,0));
    targets.push({item,usage,usedToday,notCountedToday});
  }
  return{targets,summary:summarizeContractProject(rows),...(rows.some(row=>row.usage.tracking==='linked_manual')?{hasLinkedManual:true}:{})};
}

/** One live target as the Company Daily Report prints it, as of the end of the work date: the same usage rules as the Daily Report (DEC-537). */
export type ContractTargetRow={itemId:string;name:string;/** DEC-556: how its used quantity is tracked on that date. Absent means automatic. */tracking?:ContractTrackingMode;unitSymbol:string;quantity:number;usedBefore:number;usedToday:number;used:number;percentUsed:number;left:number;overBy:number;warning:ContractWarning;/** DEC-588. A General target with no limit on that date. Absent otherwise. */usedOnly?:true};

/**
 * Every live target of one project as of the end of `workDate`, whether or not it moved that day (the Daily Report lists only the ones that moved).
 * Used = counted loads plus reasoned adjustments; loads in another unit are not counted and never converted. Nothing is computed here that
 * the Contract Quantities rules do not already compute: this only splits `used` into before today and today.
 */
export function dailyContractTargetTable(entries:readonly ContractDayEntry[],workDate:string):ContractTargetRow[]{
  const rows:ContractTargetRow[]=[];
  for(const entry of entries){
    if(entry.item.cancelledAt)continue;
    const {item,adjustments,siteEntries,usage}=contractUsageAsOf(entry,workDate);
    const adjustedToday=adjustments.filter(value=>value.contractItemId===item.id&&localDateKey(new Date(value.createdAt))===workDate);
    const enteredToday=siteEntriesOn(siteEntries.filter(value=>value.contractItemId===item.id),workDate);
    const usedToday=round6(usage.countedLoads.filter(load=>load.date===workDate).reduce((sum,load)=>sum+load.quantity!,0)+adjustedToday.reduce((sum,value)=>sum+value.amount,0)+enteredToday.reduce((sum,value)=>sum+value.amount,0));
    rows.push({itemId:item.id,name:item.name,tracking:usage.tracking,unitSymbol:item.unitSymbol,quantity:usage.allowed,usedBefore:round6(usage.used-usedToday),usedToday,used:usage.used,percentUsed:usage.percentUsed,left:usage.leftover,overBy:usage.overBy,warning:usage.warning,...(usage.usedOnly?{usedOnly:true as const}:{})});
  }
  return rows;
}

/** DEC-540. Every live target with its final figures, plus the whole-project percent: what the Completed Project Report prints. */
export type ContractFinalReport={targets:{item:ContractItem;usage:ContractUsage}[];summary:ContractProjectSummary};

/** Final figures as they stand now (the project is completed, so no later load can arrive); cancelled targets are left out. */
export function finalContractReport(entries:readonly ContractDayEntry[]):ContractFinalReport{
  const rows:ContractRow[]=entries.filter(entry=>!entry.item.cancelledAt).map(entry=>{const {item,usage}=contractUsageAsOf(entry,null);return{item,usage};});
  return{targets:rows,summary:summarizeContractProject(rows)};
}

/**
 * The one check the load flows make (DEC-522 Phase C): with several fitting items the Owner must pick one, or Not linked (''); with one it is
 * preselected and with none the load saves unlinked, so neither asks anything. Returns the message, or null when the load can be saved.
 */
export function contractChoiceIssue(candidates:readonly ContractItem[],value:string|undefined):string|null{
  if(candidates.length<2||value!==undefined)return null;
  return candidates.some(isLinkedManual)?'Choose the target to link this load to, or Not linked.':'Choose the target this load counts toward, or Not linked.';
}

/* ── Words around linking a load (Linked manual never says a load counts) ────────────────────── */

type ModeOnly={trackingMode?:ContractTrackingMode};
const isLinkedManual=(item:ModeOnly|null|undefined)=>!!item&&contractTrackingMode(item)==='linked_manual';
const plain=(value:number)=>String(Number(value.toFixed(3)));
const DELIVERED_ONLY='This load will be listed under Delivered records. Used does not change.';

/** The heading of the target block on Make Receipt (`open`, capitals) and its card form. `chosen` is null before a choice and for Not linked. */
export function contractChoiceHeading(chosen:ModeOnly|null,open:boolean):string{
  if(isLinkedManual(chosen))return open?'LINKED TO TARGET':'Linked to target';
  return open?'TARGET':'Counts toward target';
}

/**
 * The line under a target's name in the list ("over target" replaces the percent there) and on the chosen target. A General target after the
 * split (`usedOnly`, DEC-588 rule 5) shows what it used only: no limit, no percent and never "over target".
 */
export function contractChoiceDetail(item:ContractItem,usage:Pick<ContractUsage,'used'|'allowed'|'overContract'|'usedOnly'>,place:'option'|'chosen'):string{
  if(usage.usedOnly)return `${plain(usage.used)} ${item.unitSymbol} ${isLinkedManual(item)?'logged by hand':'used'}${item.status==='complete'?' · Complete':''}`;
  // DEC-588 amendment 2026-12-15: the limit is the allowed quantity (stored limit plus Extra work and a dated link), never the stored one alone.
  const share=place==='option'&&usage.overContract?'over target':`${(Math.round((usage.used/usage.allowed)*1000)/10).toFixed(1)}%`;
  return `${plain(usage.used)} of ${plain(usage.allowed)} ${item.unitSymbol} ${isLinkedManual(item)?'logged by hand':'used'} · ${share}${item.status==='complete'?' · Complete':''}`;
}

export type ContractPreviewNote={tone:'amber'|'red'|'quiet';text:string};
/**
 * What the chosen target shows under it: whether the load's unit chip is red, the words after the two chips and the notes. A Linked manual
 * target gets one grey sentence and no preview of Used, whatever the unit; an Automatic one warns about units, 90% and over target.
 */
export function contractLoadPreview(item:ContractItem,usage:Pick<ContractUsage,'used'|'allowed'|'overContract'|'usedOnly'>,{loadUnitId,loadUnitSymbol,loadQuantity}:{loadUnitId:string|null;loadUnitSymbol:string;loadQuantity:number|null}):{unitBad:boolean;countedSuffix:string|null;notes:ContractPreviewNote[]}{
  if(isLinkedManual(item))return{unitBad:false,countedSuffix:null,notes:[{tone:'quiet',text:item.status==='complete'?`This target is marked Complete. ${DELIVERED_ONLY}`:DELIVERED_ONLY}]};
  const same=loadUnitId!==null&&loadUnitId===item.unitId;
  const notes:ContractPreviewNote[]=[];
  if(loadUnitId&&!same)notes.push({tone:'amber',text:`Unit differs. This load is in ${loadUnitSymbol||'another unit'} and the item counts ${item.unitSymbol}. The load is saved but not counted; it is listed under Not counted, unit differs. Nothing is converted.`});
  if(item.status==='complete')notes.push({tone:'amber',text:'This item is finished. The load will still count as used, and the item will be flagged.'});
  // DEC-588 rule 5. A General target after the split has no limit: the preview shows used only, never a percent or "over target".
  if(same&&loadQuantity!==null&&loadQuantity>0&&usage.usedOnly)notes.push({tone:'quiet',text:`After this load: ${plain(usage.used+loadQuantity)} ${item.unitSymbol} used.`});
  else if(same&&loadQuantity!==null&&loadQuantity>0){
    // The allowed quantity includes Extra work (DEC-588 amendment 2026-12-15).
    const limit=usage.allowed,after=usage.used+loadQuantity,line=`${plain(after)} of ${plain(limit)} ${item.unitSymbol} · ${(Math.round((after/limit)*1000)/10).toFixed(1)}%`;
    if(usage.overContract)notes.push({tone:'red',text:`${item.name} is already over target. This load will add ${plain(loadQuantity)} ${item.unitSymbol} (now ${line}). You can still confirm.`});
    else if(after>limit+1e-9)notes.push({tone:'red',text:`This load takes ${item.name} over target: ${line}. You can still confirm.`});
    else if(after/limit>=CONTRACT_NEAR_RATIO-1e-9)notes.push({tone:'amber',text:`After this load: ${line}. You can still confirm.`});
    else notes.push({tone:'quiet',text:`After this load: ${line}.`});
  }
  return{unitBad:!same,countedSuffix:same?'· same unit, counted':null,notes};
}

/** The chosen target as the review line before Confirm writes it. */
export const contractChoiceSummary=(item:Pick<ContractItem,'name'|'trackingMode'>):string=>isLinkedManual(item)?`${item.name} · delivered record`:item.name;

/* ── Words for the screens ──────────────────────────────────────────────────────────────────────────────────────────────────── */

const historyLabels:Record<ContractHistoryKind,string>={created:'Created',edited:'Edited',finished:'Finished',reopened:'Reopened',cancelled:'Cancelled',adjusted:'Adjusted',load_linked:'Load linked',load_moved:'Load moved',load_unlinked:'Load removed'};
export const contractHistoryLabel=(kind:ContractHistoryKind)=>historyLabels[kind];

const usd=(value:number|null)=>value===null?'not set':`$${value.toFixed(2)}`;
const num=(value:number)=>String(Number(value.toFixed(3)));

/** The lines shown before an edit is saved ("Target quantity 500 → 550 m³"), so the Owner sees exactly what changes. */
export function contractChangeLines(item:ContractItem,next:Pick<ContractItem,'name'|'unitId'|'unitSymbol'|'quantity'|'unitPriceUsd'|'materialIds'>,materialNames:Record<string,string>):string[]{
  const lines:string[]=[];
  if(next.name!==item.name)lines.push(`Name ${item.name} → ${next.name}`);
  if(next.unitId!==item.unitId)lines.push(`Unit ${item.unitSymbol} → ${next.unitSymbol}`);
  if(next.quantity!==item.quantity)lines.push(`Target quantity ${num(item.quantity)} → ${num(next.quantity)} ${next.unitSymbol}`);
  if(next.unitPriceUsd!==item.unitPriceUsd)lines.push(`Target price ${usd(item.unitPriceUsd)} → ${usd(next.unitPriceUsd)}`);
  const name=(id:string)=>materialNames[id]??id;
  const added=next.materialIds.filter(id=>!item.materialIds.includes(id)),removed=item.materialIds.filter(id=>!next.materialIds.includes(id));
  if(added.length)lines.push(`Materials added: ${added.map(name).join(', ')}`);
  if(removed.length)lines.push(`Materials removed: ${removed.map(name).join(', ')}`);
  return lines;
}

/** The Adjust dialog preview: Used and percent after a plus (add) or minus (take) amount, or null while the amount is not a number above zero. */
export function adjustmentPreview(usage:Pick<ContractUsage,'used'|'allowed'>,direction:'add'|'take',amountText:string):{amount:string;usedAfter:number;percentAfter:number}|null{
  const value=typedNumber(amountText);
  if(value===null||value<=0)return null;
  const usedAfter=round6(usage.used+(direction==='take'?-value:value));
  return{amount:`${direction==='take'?'-':''}${amountText.trim().replace(',','.')}`,usedAfter,percentAfter:round1(usedAfter/usage.allowed)};
}

/* ── Counts toward target in a company load correction (DEC-536) ─────────────────────────────── */

/** What a correction needs to know about a target to decide whether a load may count toward it. */
/** The label of the correction line, its sheet and its field. `chosen` is null for Not linked; `choices` are the targets offered. */
export function contractLinkFieldLabel(chosen:ModeOnly|null,choices:readonly ModeOnly[]):string{
  if(isLinkedManual(chosen))return 'Linked to target';
  return !chosen&&choices.some(isLinkedManual)?'Target':'Counts toward target';
}

/**
 * `usedOnly` is what a General target used after the split (DEC-588 rule 5): it then shows used, no limit. `allowed` is the target's limit
 * with its Extra work (DEC-588 amendment 2026-12-15); the stored quantity is shown only when it is not given.
 */
export const contractLinkOptionDetail=(item:Pick<ContractItem,'quantity'|'unitSymbol'|'trackingMode'>,usedOnly?:number|null,allowed?:number|null):string=>
  usedOnly!=null?`${plain(usedOnly)} ${item.unitSymbol} used${isLinkedManual(item)?' · logged by hand':''}`:`${plain(allowed??item.quantity)} ${item.unitSymbol} target${isLinkedManual(item)?' · logged by hand':''}`;

export function contractLinkHelp(chosen:ModeOnly|null,choices:readonly ModeOnly[]):string{
  const scope='Only targets of this project that use this item are listed.';
  if(isLinkedManual(chosen))return `Optional. This load is listed under this target's Delivered records. Used does not change. ${scope}`;
  if(!chosen&&choices.some(isLinkedManual))return `Optional. The target to link this load to. ${scope}`;
  return `Optional. The project's target this load counts toward. ${scope}`;
}

/** Shown on the Item sheet while the load still has its saved link. */
export const contractLinkRemovedInfo=(linked:ModeOnly|null):string=>
  `Changing the item removes the target link. Choose it again under ${isLinkedManual(linked)?'Linked to target if it should stay listed there':'Counts toward target if the load still counts'}.`;

/** The field name a correction saves in its history for a changed link. Entries saved earlier keep their own words. */
export function contractLinkHistoryField(was:ContractTrackingMode|null|undefined,now:ContractTrackingMode|null|undefined):string{
  const modes=[was,now].filter((mode):mode is ContractTrackingMode=>!!mode);
  if(!modes.includes('linked_manual'))return 'Counts toward target';
  return modes.every(mode=>mode==='linked_manual')?'Linked to target':'Target';
}

export type ContractLinkFacts={id:string;projectId:string;cancelled:boolean;materialIds:readonly string[]};

/**
 * What a correction does to a company load's target link. A target named in the correction (an id, or ''/null for Not linked) is used as
 * given, and is refused when it is cancelled, belongs to another project, or does not list the load's material. With no target named the
 * existing link is kept, and removed automatically when the corrected project or material no longer fits it (Option 1, DEC-522).
 */
export function plannedContractLink(input:{current:string|null;requested:string|null|undefined;projectId:string|null;itemId:string;itemName?:string;targets:readonly ContractLinkFacts[]}):{final:string|null;automatic:'project'|'material'|null;problem:string|null}{
  const find=(id:string)=>input.targets.find(target=>target.id===id);
  if(input.requested!==undefined){
    const wanted=input.requested||null;
    if(!wanted)return{final:null,automatic:null,problem:null};
    const target=find(wanted);
    const problem=!target?'The chosen target was not found.'
      :target.cancelled?'The chosen target is cancelled. Choose another or Not linked.'
      :target.projectId!==input.projectId?'The chosen target belongs to another project.'
      :!target.materialIds.includes(input.itemId)?`${input.itemName??'This material'} is not one of the materials of the chosen target.`:null;
    return problem?{final:null,automatic:null,problem}:{final:wanted,automatic:null,problem:null};
  }
  if(!input.current)return{final:null,automatic:null,problem:null};
  const target=find(input.current);
  if(!target||target.projectId!==input.projectId)return{final:null,automatic:'project',problem:null};
  if(!target.materialIds.includes(input.itemId))return{final:null,automatic:'material',problem:null};
  return{final:input.current,automatic:null,problem:null};
}

/* ── Screens for the tracking modes (DEC-556, Phase 2) ───────────────────────────────────────────────────────────────────────── */

/* A target used by hand (Linked manual or Manual) is told about entries; an Automatic one about loads. */
export const contractWarningHelp=(mode:ContractTrackingMode):string=>`${mode==='automatic'?'Loads can still be recorded':'Entries can still be logged'}; going over is allowed and will be shown as over target.`;
export const contractOverHelp=(mode:ContractTrackingMode):string=>`All ${mode==='automatic'?'loads':'entries'} are kept and counted.`;
export function contractFinishHelp(mode:ContractTrackingMode):string{
  if(mode==='automatic')return 'The work for this item is done. Loads can still be added later and will be counted.';
  return `The work for this target is done. Entries can still be logged later and will be counted.${mode==='linked_manual'?' Loads added later are only listed under Delivered records.':''}`;
}
/** Why a reason is asked: `tracking` for Change how used is tracked, `edit` for Save change. */
export function contractReasonHelp(mode:ContractTrackingMode,change:'tracking'|'edit'):string{
  const why=mode!=='automatic'?'Required because this target already has linked loads, adjustments or entries.'
    :change==='tracking'?'Required because loads, adjustments or entries already count.':'Required because loads or adjustments already count.';
  return `${why} ${change==='tracking'?'It is kept in the history.':'The old values stay in the history.'}`;
}
export const contractRemovedMaterialMessage=(mode:ContractTrackingMode,materialName:string):string=>
  `${materialName} has loads ${mode==='linked_manual'?'linked to':'counted in'} this target. Move or remove those loads first.`;

/* Daily Report, Totals and exports: the Linked manual words are used only when the project has such a target. */
export const contractDailyHint=(hasLinkedManual:boolean|undefined):string=>hasLinkedManual
  ?'As of this work date. Automatic targets count their linked loads. Linked manual targets count what was logged by hand. Units are never converted.'
  :'Automatically calculated from the loads linked to each target, as of this work date. A load in another unit is never converted and is not counted.';
export const contractDailyEmpty=(hasLinkedManual:boolean|undefined):string=>hasLinkedManual?'No quantity target changed on this date.':'No quantity target received a load on this date.';
export const contractTotalsHelp=(hasLinkedManual:boolean):string=>
  `Adds, beside each material that has a target in this project, the target quantity, what counts toward it and the % complete. ${hasLinkedManual?'A Linked manual target shows what was logged by hand, not its loads.':'Counted can be lower than Delivered when some loads are not linked to the target.'}`;
export const contractCountedLabel=(tracking:ContractTrackingMode|undefined):string=>tracking==='linked_manual'?'Logged by hand':'Counted';

export const contractTrackingLabel=(mode:ContractTrackingMode):string=>mode==='linked_manual'?'LINKED MANUAL':mode==='manual'?'MANUAL':'AUTOMATIC';

/** The one line under a target's name: how its used quantity is tracked. */
export function contractTrackingLine(mode:ContractTrackingMode,materialNames:readonly string[]):string{
  if(mode==='manual')return 'Site entries · no material linked';
  if(mode==='linked_manual')return `Site entries · ${materialNames.length?`${materialNames.join(', ')} linked`:'no material linked'}`;
  return `Calculated from linked loads · ${materialNames.join(', ')}`;
}

/** The Log used quantity preview: used and percent after a signed amount, or null while the amount is not a number other than zero. */
export function siteEntryPreview(usage:Pick<ContractUsage,'used'|'allowed'>,amountText:string):{usedAfter:number;percentAfter:number}|null{
  const value=typedNumber(amountText);
  if(value===null||value===0)return null;
  const usedAfter=round6(usage.used+value);
  return{usedAfter,percentAfter:round1(usedAfter/usage.allowed)};
}

/** "340 m³ · Concrete C25 · 42 loads", one line per material and unit, for the From loads box of a Linked manual target. Never added to used. */
export function contractDeliveredLines(usage:Pick<ContractUsage,'deliveredFromLoads'>,materialName:(id:string)=>string):string[]{
  return usage.deliveredFromLoads.map(row=>`${String(Number(row.quantity.toFixed(3)))} ${row.unitSymbol} · ${materialName(row.materialId)} · ${row.loadCount} load${row.loadCount===1?'':'s'}`);
}

/* ── Switching how used is tracked (DEC-556, Phase 3) ─────────────────────────────────────────────────────────────────────────── */

export type ContractModePlan={
  from:ContractTrackingMode;to:ContractTrackingMode;
  /** Automatic to a manual mode: the quantity counted from loads, carried over as the starting point so used never resets to zero. Null when nothing was counted. */
  opening:{amount:number;date:string;note:string}|null;
  /** A manual mode back to Automatic: the site entries that stop counting (they stay in the database). Null when there are none. */
  discards:{count:number;total:number}|null;
  /** True when the site entries of the old stretch stop counting and a new stretch begins. */
  startsNewSegment:boolean;
  /** The Owner must confirm before this change is made. */
  needsConfirm:boolean;
  usedBefore:number;usedAfter:number;
};

/**
 * What changing a target's tracking mode does, worked out before anything is saved. Automatic to a manual mode freezes the quantity counted
 * from loads as an opening entry; a manual mode back to Automatic stops the site entries counting and needs the Owner's confirmation; the two
 * manual modes share their entries. `calculatedFromLoads` is what the target would count from its loads if it were Automatic (needed only
 * when going back to Automatic). Adjustments count in every mode and are never changed here.
 */
export function planTrackingModeChange(item:ContractItem,usage:ContractUsage,to:ContractTrackingMode,context:{today:string;calculatedFromLoads:number|null}):ContractModePlan{
  const from=contractTrackingMode(item);
  if(item.cancelledAt)throw new Error('A cancelled target cannot change how used is tracked.');
  if(from===to)throw new Error('This target is already tracked that way.');
  const base:ContractModePlan={from,to,opening:null,discards:null,startsNewSegment:false,needsConfirm:false,usedBefore:usage.used,usedAfter:usage.used};
  if(to==='automatic'){
    if(!item.materialIds.length)throw new Error('Link at least one material before switching to Automatic.');
    const count=usage.siteEntries.length;
    return{...base,discards:count?{count,total:usage.siteEntriesTotal}:null,startsNewSegment:true,needsConfirm:count>0,usedAfter:round6((context.calculatedFromLoads??0)+usage.adjustmentsTotal+usage.fromGeneral-usage.movedOut)};
  }
  if(to==='manual'&&item.materialIds.length)throw new Error(from==='automatic'
    ?'A Manual target has no material. Switch to Linked manual instead, which keeps the linked materials.'
    :'A Manual target has no material. Remove the linked materials first.');
  if(from==='automatic'&&usage.fromLoads>0)return{...base,opening:{amount:usage.fromLoads,date:context.today,note:'Calculated from loads when switched from Automatic'}};
  return base;
}

/* ── Words for the mode-switch screens (DEC-556, Phase 3) ──────────────────────────────────────────────────────────────────── */

const quantityText=(value:number)=>String(Number(value.toFixed(3)));

/** The headline and explanation shown before a mode change, from its plan. `tone` is red only when entries would stop counting. */
export function contractModeChangeSummary(plan:ContractModePlan,unit:string):{tone:'green'|'red'|'blue';headline:string;body:string}{
  if(plan.discards){
    const {count,total}=plan.discards;
    return{tone:'red',headline:`${count} site ${count===1?'entry':'entries'} (${quantityText(total)} ${unit}) will stop counting.`,
      body:'Used switches to the quantity calculated from the loads. The entries stay in the history and are never deleted, but they will not count again.'};
  }
  if(plan.opening)return{tone:'green',headline:'Used does not change.',
    body:`The ${quantityText(plan.opening.amount)} ${unit} counted from loads is kept as the starting point (Opening value), then you add site entries on top.`};
  if(plan.to==='automatic')return{tone:'blue',headline:'Used is calculated from the loads again.',body:'There are no site entries to stop counting.'};
  return{tone:'blue',headline:'Used does not change.',body:'Your site entries are kept.'};
}

/** The second line of a history entry that changed how used is tracked, or null for any other entry. */
export function contractHistoryDetail(kind:ContractHistoryKind,details:Record<string,unknown>):string|null{
  if(kind!=='edited')return null;
  const change=(details.changes as {trackingMode?:{from?:ContractTrackingMode;to?:ContractTrackingMode}}|undefined)?.trackingMode;
  if(!change?.from||!change.to)return null;
  const used=typeof details.usedBefore==='number'&&typeof details.usedAfter==='number'?` · Used ${quantityText(details.usedBefore)} → ${quantityText(details.usedAfter)}`:'';
  return `Tracking: ${contractTrackingLabel(change.from)} → ${contractTrackingLabel(change.to)}${used}`;
}
