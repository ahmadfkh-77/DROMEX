import type {SQLiteDatabase} from 'expo-sqlite';

import {
  applyContractItemEdit,cancelContractItem,contractTrackingMode,planTrackingModeChange,validateSiteEntry,candidateContractItems,contractRemovedMaterialMessage,computeContractUsage,contractTotalsTargets,dailyContractProgress,dailyContractTargetTable,finalContractReport,finishContractItem,groupContractLoadsByDay,
  contractUsageAsOf,extraLimitAsOf,movedAsOf,reopenContractItem,summarizeContractProject,validateContractAdjustment,validateContractItemDraft,validateContractReason,
  type ContractAdjustment,type ContractMoveEntry,type ContractModeChange,type ContractModePlan,type ContractTrackingMode,type ContractSiteEntry,type ContractDayEntry,type ContractDayReport,type ContractFinalReport,type ContractHistoryKind,type ContractTotalsTarget,type ContractTargetRow,type ContractItem,type ContractItemDraft,type ContractItemValues,
} from '../../domain/contractQuantities';
import {localDateKey} from '../../domain/fuel';
import type {
  ContractFormSetup,ContractHistoryLine,ContractItemDetail,ContractLoadDetail,ContractLoadRef,ContractMaterial,ContractQuantitiesRepository,ContractRowView,
} from './ContractQuantitiesRepository';
import {contractLoadTable,insertContractHistory} from './contractLinks';
import {resolveRecordProject} from './projectPlace';

type ItemRow={tracking_mode:ContractItem['trackingMode'];entries_segment:number;id:string;project_id:string;name:string;unit_id:string;unit_symbol:string;quantity:number;unit_price_usd_cents:number|null;status:'in_progress'|'complete';completed_on:string|null;cancelled_at:string|null;whole_target_id?:string|null;general_project_id?:string|null;merged_into_id?:string|null};
type LoadRow={id:string;source:'company'|'supplier';reference:string;confirmed_at:string;item_id:string;item_name:string;unit_id:string|null;unit_symbol:string|null;quantity:number|null;status:string|null;contract_item_id:string|null;truck_plate:string|null;driver_name:string|null;party_name:string|null;ticket:string|null};

const makeId=(prefix:string)=>`${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,9)}`;
/** A Linked manual target only lists its loads, so it says linked, never counts. */
const alreadyHere=(item:ContractItem)=>contractTrackingMode(item)==='linked_manual'?'This load is already linked to this target.':'This load already counts toward this target.';

/** The unit a company load is billed in, as Project Totals reads it (DEC-481): the direct unit, or the conversion's output unit. */
const COMPANY_UNIT="CASE WHEN l.quantity_method = 'direct' AND COALESCE(l.conversion_rule,'Entered directly') = 'Entered directly' THEN l.direct_unit_id ELSE c.output_unit_id END";
const COMPANY_LOADS=`SELECT l.id,'company' source,COALESCE(l.load_number,l.transaction_number) reference,l.confirmed_at,l.item_id,l.item_name,${COMPANY_UNIT} unit_id,l.output_unit_symbol unit_symbol,
  l.billed_quantity quantity,COALESCE(l.status,'Active') status,l.contract_item_id,l.truck_plate,l.driver_name,l.customer_name party_name,NULL ticket
  FROM loads l LEFT JOIN conversion_options c ON c.id=l.conversion_id`;
const SUPPLIER_LOADS=`SELECT q.id,'supplier' source,q.purchase_number reference,q.confirmed_at,q.item_id,q.item_name,q.unit_id,COALESCE(q.unit_symbol,'m³') unit_symbol,
  q.quantity_cubic_metres quantity,COALESCE(q.status,'Active') status,q.contract_item_id,q.truck_plate,q.driver_name,q.supplier_name party_name,q.supplier_ticket_number ticket
  FROM quarry_purchases q`;

const itemFromRow=(row:ItemRow,materialIds:string[]):ContractItem=>({
  trackingMode:row.tracking_mode??'automatic',id:row.id,projectId:row.project_id,name:row.name,unitId:row.unit_id,unitSymbol:row.unit_symbol,quantity:row.quantity,
  unitPriceUsd:row.unit_price_usd_cents==null?null:row.unit_price_usd_cents/100,materialIds,status:row.status,completedOn:row.completed_on,cancelledAt:row.cancelled_at,
  ...(row.whole_target_id?{wholeTargetId:row.whole_target_id}:{}),...(row.general_project_id?{generalProjectId:row.general_project_id}:{}),...(row.merged_into_id?{mergedIntoId:row.merged_into_id}:{}),
});
const assertNotMerged=(item:ContractItem)=>{if(item.mergedIntoId)throw new Error('This General target is counted in a sub-project. Undo that link first.');};
const loadFromRow=(row:LoadRow):ContractLoadDetail=>({
  id:row.id,source:row.source,reference:row.reference,materialId:row.item_id,
  // A legacy row without a unit id keeps its symbol as the key, so it can never match a real unit by accident.
  unitId:row.unit_id??`symbol:${row.unit_symbol??''}`,unitSymbol:row.unit_symbol??'',
  quantity:row.quantity,date:localDateKey(new Date(row.confirmed_at)),status:row.status==='Cancelled'?'Cancelled':'Active',contractItemId:row.contract_item_id,
  confirmedAt:row.confirmed_at,materialName:row.item_name,truckPlate:row.truck_plate??'',driverName:row.driver_name??'',partyName:row.party_name??'',ticketNumber:row.ticket,
});

/**
 * Quantity Targets on SQLite (DEC-522). Used is never stored: it is read from the loads that point at an item every time, so a
 * correction or a cancellation shows at once. Every change writes its history line and a sync_outbox entry in the same transaction.
 */
export class SqliteContractQuantitiesRepository implements ContractQuantitiesRepository{
  constructor(private readonly db:SQLiteDatabase){}

  async getSetup():Promise<ContractFormSetup>{
    const[materials,units]=await Promise.all([
      this.db.getAllAsync<{id:string;name:string;category_name:string;unit_id:string|null;symbol:string|null}>(`SELECT i.id,i.name,c.name category_name,i.default_unit_id unit_id,u.symbol FROM catalog_items i JOIN categories c ON c.id=i.category_id
        LEFT JOIN measurement_units u ON u.id=i.default_unit_id WHERE i.is_active=1 ORDER BY c.name COLLATE NOCASE,i.name COLLATE NOCASE`),
      this.db.getAllAsync<{id:string;name:string;symbol:string}>('SELECT id,name,symbol FROM measurement_units WHERE is_active=1 ORDER BY name COLLATE NOCASE'),
    ]);
    return{materials:materials.map(row=>({id:row.id,name:row.name,categoryName:row.category_name,unitId:row.unit_id,unitSymbol:row.symbol})),units};
  }

  async getCompanyIdentity():Promise<{name:string;logoUri:string|null;contactLine:string|null}>{
    const row=await this.db.getFirstAsync<{company_name:string|null;logo_uri:string|null;address:string|null;phone:string|null;email:string|null}>("SELECT company_name,logo_uri,address,phone,email FROM company_settings WHERE id='company'");
    const contact=[row?.address,row?.phone,row?.email].map(value=>value?.trim()).filter(Boolean).join(' · ');
    return{name:row?.company_name?.trim()||'DROMEX',logoUri:row?.logo_uri?.trim()||null,contactLine:contact||null};
  }

  /** Not private: the whole-project repository writes through the same helpers. */
  async enqueue(entityType:'contractGeneralMove'|'contractWholeTarget'|'contractItem'|'contractAdjustment'|'contractLink'|'contractSiteEntry',entityId:string,payload:unknown,now:string){
    await this.db.runAsync("INSERT INTO sync_outbox (entity_type,entity_id,operation,payload_json,created_at) VALUES (?,?,'upsert',?,?)",entityType,entityId,JSON.stringify(payload),now);
  }

  private async materialIds(itemId:string):Promise<string[]>{
    const rows=await this.db.getAllAsync<{item_id:string}>('SELECT item_id FROM contract_item_materials WHERE contract_item_id=? AND removed_at IS NULL ORDER BY item_id',itemId);
    return rows.map(row=>row.item_id);
  }

  async item(itemId:string):Promise<ContractItem>{
    const row=await this.db.getFirstAsync<ItemRow>('SELECT * FROM contract_items WHERE id=?',itemId);
    if(!row)throw new Error('The target was not found.');
    return itemFromRow(row,await this.materialIds(itemId));
  }

  private async materials(itemId:string):Promise<ContractMaterial[]>{
    const rows=await this.db.getAllAsync<{id:string;name:string;unit_id:string|null;symbol:string|null}>(`SELECT m.item_id id,COALESCE(i.name,m.item_name) name,i.default_unit_id unit_id,u.symbol
      FROM contract_item_materials m LEFT JOIN catalog_items i ON i.id=m.item_id LEFT JOIN measurement_units u ON u.id=i.default_unit_id
      WHERE m.contract_item_id=? AND m.removed_at IS NULL ORDER BY m.item_id`,itemId);
    return rows.map(row=>({id:row.id,name:row.name,unitId:row.unit_id,unitSymbol:row.symbol}));
  }

  private async linkedLoads(itemId:string):Promise<ContractLoadDetail[]>{
    const rows=await this.db.getAllAsync<LoadRow>(`SELECT * FROM (${COMPANY_LOADS} WHERE l.contract_item_id=? UNION ALL ${SUPPLIER_LOADS} WHERE q.contract_item_id=?) ORDER BY confirmed_at DESC`,itemId,itemId);
    return rows.map(loadFromRow);
  }

  private async adjustments(itemId:string):Promise<ContractAdjustment[]>{
    const rows=await this.db.getAllAsync<{id:string;amount:number;reason:string;created_at:string}>('SELECT id,amount,reason,created_at FROM contract_item_adjustments WHERE contract_item_id=? ORDER BY created_at,rowid',itemId);
    return rows.map(row=>({id:row.id,contractItemId:itemId,amount:row.amount,reason:row.reason,createdAt:row.created_at}));
  }

  /** The site entries that count now: those of the target's current segment, oldest first. Earlier segments stay in the table as history. */
  private async siteEntries(itemId:string,allSegments=false):Promise<ContractSiteEntry[]>{
    const rows=await this.db.getAllAsync<{id:string;kind:'entry'|'opening';entries_segment:number;entry_date:string;amount:number;note:string|null;created_at:string}>(
      `SELECT id,kind,entries_segment,entry_date,amount,note,created_at FROM contract_item_site_entries WHERE contract_item_id=? ${allSegments?'':'AND entries_segment=(SELECT entries_segment FROM contract_items WHERE id=?)'} ORDER BY entry_date,created_at,rowid`,
      ...(allSegments?[itemId]:[itemId,itemId]));
    return rows.map(row=>({id:row.id,contractItemId:itemId,segment:row.entries_segment,kind:row.kind,entryDate:row.entry_date,amount:row.amount,note:row.note,createdAt:row.created_at}));
  }

  /** Every change of tracking mode with its day, oldest first, read from the audited history (never stored twice). */
  private async modeChanges(itemId:string):Promise<ContractModeChange[]>{
    const rows=await this.db.getAllAsync<{details_json:string;created_at:string}>("SELECT details_json,created_at FROM contract_item_history WHERE contract_item_id=? AND kind='edited' ORDER BY created_at,rowid",itemId);
    const changes:ContractModeChange[]=[];
    for(const row of rows){
      try{
        const change=(JSON.parse(row.details_json) as {changes?:{trackingMode?:{from?:ContractModeChange['from'];to?:ContractModeChange['to']}}}).changes?.trackingMode;
        if(change?.from&&change.to)changes.push({day:localDateKey(new Date(row.created_at)),from:change.from,to:change.to});
      }catch{/* an unreadable line is not a mode change */}
    }
    return changes;
  }

  private async modePlan(contractItemId:string,to:ContractTrackingMode){
    const {item,usage,loads}=await this.row(await this.item(contractItemId));
    assertNotMerged(item);
    const adjustments=await this.adjustments(contractItemId);
    const calculated=to==='automatic'?computeContractUsage({...item,trackingMode:'automatic'},loads,adjustments).fromLoads:null;
    const plan=planTrackingModeChange(item,usage,to,{today:localDateKey(new Date()),calculatedFromLoads:calculated});
    // DEC-588 R1. A switch that would leave General's unmoved amount below zero is refused; the move is never undone for the Owner.
    const refusal=usage.movedOut>0?await this.moveToUndoFirst(item.id,plan.usedAfter):null;
    if(refusal)throw new Error(refusal);
    return{item,usage,plan};
  }

  /**
   * DEC-588 R1. When `usedAfter` would take a General target's unmoved amount below zero while moves from it stand, the refusal that names
   * the move to undo first (the newest standing move that alone covers the shortfall, else the newest); null when nothing is refused.
   */
  private async moveToUndoFirst(generalItemId:string,usedAfter:number,day:string|null=null):Promise<string|null>{
    if(usedAfter>=-1e-6)return null;
    const rows=await this.db.getAllAsync<{amount:number;moved_on:string;undone_at:string|null;sub_name:string;unit_symbol:string;name:string}>(`SELECT m.amount,m.moved_on,m.undone_at,p.name sub_name,i.unit_symbol,i.name FROM contract_general_moves m
      JOIN projects p ON p.id=m.sub_project_id JOIN contract_items i ON i.id=m.general_item_id WHERE m.general_item_id=? ORDER BY m.created_at DESC,m.rowid DESC`,generalItemId);
    const undoneDay=(value:{undone_at:string|null})=>value.undone_at?localDateKey(new Date(value.undone_at)):null;
    // The moves that count on that day (or now): made on or before it and not undone by then.
    const standing=rows.filter(value=>day===null?value.undone_at===null:value.moved_on<=day&&(value.undone_at===null||undoneDay(value)!>day));
    if(!standing.length)return null;
    const today=localDateKey(new Date()),open=standing.filter(value=>value.undone_at===null),amount=(value:number)=>String(Number(value.toFixed(3)));
    const pick=(list:typeof rows)=>list.find(value=>value.amount>=-usedAfter-1e-6)??list[0]!;
    const on=day===null?'':` on ${day}`,first=standing[0]!;
    const lead=`This would leave ${amount(usedAfter)} ${first.unit_symbol} of ${first.name} unmoved in General${on}, below zero, because part of it was moved to a sub-project.`;
    // Undoing a move stops it counting from the undo day only, so only a move standing today or later can be named as the fix.
    if(open.length&&(day===null||day>=today)){const move=pick(open);return `${lead} Undo the move of ${amount(move.amount)} ${move.unit_symbol} to ${move.sub_name} on ${move.moved_on} first. Nothing was changed.`;}
    const move=pick(standing);
    return `${lead} The move of ${amount(move.amount)} ${move.unit_symbol} to ${move.sub_name} on ${move.moved_on} counted on that day${move.undone_at?` (it was undone on ${undoneDay(move)})`:''}, and a past day can never go below zero, so this change is refused. Nothing was changed.`;
  }

  /**
   * DEC-588 R1 (rule 1, 2026-12-15). The days on or after `fromDay` (every day when null), oldest first, on which this General target's used minus moved
   * would be below zero, with that amount; `day` null is the figure as of now. Empty when every day is zero or more.
   * Used changes only on the days of its own records, moves and undos, so those days (and now) are the ones read.
   */
  private async negativeDays(itemId:string,fromDay:string|null):Promise<{day:string|null;used:number}[]>{
    const entry=await this.dayEntry(itemId,null),days=new Set<string>();
    const collect=(value:ContractDayEntry)=>{
      for(const load of value.loads)days.add(load.date);
      for(const adjustment of value.adjustments)days.add(localDateKey(new Date(adjustment.createdAt)));
      for(const site of value.siteEntries??[])days.add(site.entryDate);
      for(const change of value.modeChanges??[])days.add(change.day);
      for(const move of value.moves??[]){days.add(move.day);if(move.undoneDay)days.add(move.undoneDay);}
      for(const carried of value.carried??[])collect(carried);
    };
    collect(entry);
    if(fromDay)days.add(fromDay);
    const found:{day:string|null;used:number}[]=[];
    for(const day of [...days].filter(value=>!fromDay||value>=fromDay).sort()){
      const used=contractUsageAsOf(entry,day).usage.used;
      if(used<-1e-6)found.push({day,used});
    }
    const now=contractUsageAsOf(entry,null).usage.used;
    if(now<-1e-6)found.push({day:null,used:now});
    return found;
  }

  /**
   * DEC-588 R1. Throws, naming the move to undo first, when a General target that has moves would count less than it moved out on any day from
   * `fromDay` (the earliest day the change touches; every day when absent) onward. Call inside the change's transaction, after the change, so
   * the refusal rolls it back. Nothing is ever undone for the Owner.
   */
  async assertMovesCovered(itemId:string|null|undefined,fromDay?:string|null):Promise<void>{
    if(!itemId||!await this.db.getFirstAsync('SELECT 1 one FROM contract_general_moves WHERE general_item_id=?',itemId))return;
    for(const negative of await this.negativeDays(itemId,fromDay??null)){
      const refusal=await this.moveToUndoFirst(itemId,negative.used,negative.day);
      if(refusal)throw new Error(refusal);
    }
  }

  /** What changing how used is tracked would do, before anything is saved: the value carried over, or the entries that would stop counting. */
  async previewModeChange(contractItemId:string,to:ContractTrackingMode):Promise<ContractModePlan>{
    return (await this.modePlan(contractItemId,to)).plan;
  }

  /**
   * Changes how a target's used quantity is tracked, as an audited edit. Automatic to a manual mode saves the quantity counted from loads as
   * an opening entry, so used never resets to zero. A manual mode back to Automatic needs `confirmed`: the site entries then stop counting
   * (they stay in the database, in their own stretch) and used is calculated from the loads again. No load, stock or batch is touched.
   */
  async changeTrackingMode(contractItemId:string,to:ContractTrackingMode,input:{reason:string;confirmed?:boolean}):Promise<ContractItem>{
    const {plan}=await this.modePlan(contractItemId,to);
    if(plan.needsConfirm&&!input.confirmed)throw new Error(`Confirm to continue: ${plan.discards!.count} site ${plan.discards!.count===1?'entry stops':'entries stop'} counting and used changes from ${plan.usedBefore} to ${plan.usedAfter}.`);
    const hasHistory=await this.editNeedsReason(contractItemId);
    const reason=hasHistory?validateContractReason(input.reason,'changing how used is tracked for'):input.reason.trim().replace(/\s+/g,' ')||null;
    const now=new Date().toISOString();
    const details:Record<string,unknown>={changes:{trackingMode:{from:plan.from,to:plan.to}},usedBefore:plan.usedBefore,usedAfter:plan.usedAfter,
      ...(plan.opening?{opening:{amount:plan.opening.amount,date:plan.opening.date}}:{}),...(plan.discards?{stoppedCounting:plan.discards}:{})};
    await this.db.withTransactionAsync(async()=>{
      await this.db.runAsync('UPDATE contract_items SET tracking_mode=?,entries_segment=entries_segment+?,updated_at=? WHERE id=?',plan.to,plan.startsNewSegment?1:0,now,contractItemId);
      if(plan.opening){
        const id=makeId('contract_site_entry');
        await this.db.runAsync("INSERT INTO contract_item_site_entries (id,contract_item_id,entries_segment,kind,entry_date,amount,note,created_at) VALUES (?,?,(SELECT entries_segment FROM contract_items WHERE id=?),'opening',?,?,?,?)",
          id,contractItemId,contractItemId,plan.opening.date,plan.opening.amount,plan.opening.note,now);
        await this.enqueue('contractSiteEntry',id,{id,contractItemId,kind:'opening',entryDate:plan.opening.date,amount:plan.opening.amount,note:plan.opening.note},now);
      }
      await insertContractHistory(this.db,{contractItemId,kind:'edited',reason,details,createdAt:now});
      await this.enqueue('contractItem',contractItemId,{id:contractItemId,change:'tracking_mode_changed',reason,...details},now);
      // DEC-588 rule 1. Checked again after the write, on every day from today on, so the switch rolls back if any day would go below zero.
      await this.assertMovesCovered(contractItemId,localDateKey(new Date(now)));
    });
    return this.item(contractItemId);
  }

  /**
   * A target with its usage as it stands now. Extra-work moves into it raise its allowed quantity (never the stored one, DEC-588 R2).
   * `usedOnly` reads a General target after the split with no limit (DEC-588), as lists and reports show it.
   */
  async row(item:ContractItem,usedOnly=false):Promise<ContractRowView&{loads:ContractLoadDetail[]}>{
    const[loads,adjustments,materials,siteEntries]=await Promise.all([this.linkedLoads(item.id),this.adjustments(item.id),this.materials(item.id),this.siteEntries(item.id)]);
    let fromGeneral=0;
    for(const id of await this.mergedIds(item.id))fromGeneral+=(await this.row(await this.item(id))).usage.used;
    const moves=await this.moveEntries(item.id);
    fromGeneral+=movedAsOf(moves,'in',null);
    return{item,usage:computeContractUsage(item,loads,adjustments,siteEntries,Math.round(fromGeneral*1e6)/1e6,movedAsOf(moves,'out',null),{extra:extraLimitAsOf(moves,null),usedOnly}),materials,loads};
  }

  /**
   * DEC-588. The moves from General into this target ('in') or out of this General target ('out'), with their days and modes, plus (rule 2,
   * 2026-12-15) the Extra work an older link (DEC-586) added to this target's limit: limit-only entries, from the link day until its undo day.
   */
  async moveEntries(itemId:string):Promise<ContractMoveEntry[]>{
    const rows=await this.db.getAllAsync<{general_item_id:string;amount:number;mode:'included'|'extra';moved_on:string;undone_at:string|null}>('SELECT general_item_id,amount,mode,moved_on,undone_at FROM contract_general_moves WHERE general_item_id=? OR target_item_id=? ORDER BY created_at,rowid',itemId,itemId);
    const moves:ContractMoveEntry[]=rows.map(row=>({direction:row.general_item_id===itemId?'out':'in',amount:row.amount,day:row.moved_on,undoneDay:row.undone_at?localDateKey(new Date(row.undone_at)):null,mode:row.mode}));
    return[...moves,...await this.linkLimitEntries(itemId)];
  }

  /** DEC-588 rule 2. The dated Extra-work entries older links wrote on this target. Links saved before the rule changed the stored limit instead (no `datedLimit`). */
  private async linkLimitEntries(itemId:string):Promise<ContractMoveEntry[]>{
    const rows=await this.db.getAllAsync<{details_json:string;created_at:string}>("SELECT details_json,created_at FROM contract_item_history WHERE contract_item_id=? AND kind='edited' AND details_json LIKE '%\"generalLink\"%' ORDER BY created_at,rowid",itemId);
    const open=new Map<string,ContractMoveEntry&{undoneDay:string|null}>(),entries:ContractMoveEntry[]=[];
    for(const row of rows){
      let link:{action?:string;generalItemId?:string;targetItemId?:string|null;addedQuantity?:number;datedLimit?:boolean}|undefined;
      try{link=(JSON.parse(row.details_json) as {generalLink?:typeof link}).generalLink;}catch{link=undefined;}
      if(!link?.generalItemId||link.targetItemId!==itemId||!link.datedLimit||!(link.addedQuantity! > 0))continue;
      const day=localDateKey(new Date(row.created_at));
      if(link.action==='linked'){const entry={direction:'in' as const,amount:link.addedQuantity!,day,undoneDay:null,mode:'extra' as const,limitOnly:true as const};open.set(link.generalItemId,entry);entries.push(entry);}
      else if(link.action==='undone'){const entry=open.get(link.generalItemId);if(entry){entry.undoneDay=day;open.delete(link.generalItemId);}}
    }
    return entries;
  }

  /**
   * DEC-588. When `item` is (or was, before an older link, DEC-586) a General target of a main project with sub-projects: the local day the
   * project was split (its first sub-project was made), and for one that became a sub-project's own target the link day, from which it has its
   * limit again (rule 6). Null otherwise.
   */
  async splitWindow(item:ContractItem):Promise<{splitDay:string;splitUntil:string|null}|null>{
    const row=await this.db.getFirstAsync<{parent:string|null;first:string|null}>('SELECT p.parent_project_id parent,(SELECT MIN(created_at) FROM projects s WHERE s.parent_project_id=p.id) first FROM projects p WHERE p.id=?',item.generalProjectId??item.projectId);
    if(!row||row.parent||!row.first)return null;
    const splitDay=localDateKey(new Date(row.first));
    if(!item.generalProjectId)return{splitDay,splitUntil:null};
    const until=await this.generalLinkDay(item.id);
    return until?{splitDay,splitUntil:until}:null;
  }

  /** DEC-588. The split day when `item` has no limit now (a General target after the split, never one that became a sub-project's target); null otherwise. The same day generalMoveState shows as splitOn. */
  async splitDay(item:ContractItem):Promise<string|null>{
    const window=await this.splitWindow(item);
    return window&&!window.splitUntil?window.splitDay:null;
  }

  /** DEC-588. True while a move from or into this target stands. */
  private async hasActiveMoves(itemId:string):Promise<boolean>{
    return !!await this.db.getFirstAsync('SELECT 1 one FROM contract_general_moves WHERE (general_item_id=? OR target_item_id=?) AND undone_at IS NULL',itemId,itemId);
  }

  /** DEC-586. The General targets counted inside this one. */
  async mergedIds(itemId:string):Promise<string[]>{
    const rows=await this.db.getAllAsync<{id:string}>('SELECT id FROM contract_items WHERE merged_into_id=? AND cancelled_at IS NULL ORDER BY created_at,rowid',itemId);
    return rows.map(row=>row.id);
  }

  /** The site entries of a target, newest first, for the Site entries list. */
  async listSiteEntries(contractItemId:string):Promise<ContractSiteEntry[]>{
    await this.item(contractItemId);
    return (await this.siteEntries(contractItemId)).reverse();
  }

  /**
   * Adds one dated site entry to a linked manual or manual target. The entry is its own record (never edited or deleted); a mistake is fixed by
   * a later negative entry with a reason. It never changes a load, stock or a batch, and it never blocks on the target quantity.
   */
  async addSiteEntry(contractItemId:string,input:{date:string;amount:string;note:string}):Promise<void>{
    const {item,usage}=await this.row(await this.item(contractItemId));
    if(item.cancelledAt)throw new Error('A cancelled target cannot take site entries.');
    assertNotMerged(item);
    if(contractTrackingMode(item)==='automatic')throw new Error('This target is calculated from loads. Change how used is tracked to enter it by hand.');
    // A target that came from General may still log work done before its sub-project began.
    const project=await this.db.getFirstAsync<{start_date:string|null}>('SELECT start_date FROM projects WHERE id=?',item.generalProjectId??item.projectId);
    const entry=validateSiteEntry(input,{today:localDateKey(new Date()),earliest:project?.start_date??null,used:usage.used-usage.fromGeneral});
    const id=makeId('contract_site_entry'),now=new Date().toISOString();
    await this.db.withTransactionAsync(async()=>{
      await this.db.runAsync("INSERT INTO contract_item_site_entries (id,contract_item_id,entries_segment,kind,entry_date,amount,note,created_at) VALUES (?,?,(SELECT entries_segment FROM contract_items WHERE id=?),'entry',?,?,?,?)",
        id,contractItemId,contractItemId,entry.date,entry.amount,entry.note,now);
      await this.enqueue('contractSiteEntry',id,{id,contractItemId,entryDate:entry.date,amount:entry.amount,note:entry.note},now);
      // DEC-588 rule 1 (amendment 2026-12-15). A back-dated negative entry must not leave General below zero on any day from its date on;
      // checked after the write, the same way the load paths do, so a refusal rolls the entry and its outbox line back.
      await this.assertMovesCovered(contractItemId,entry.date);
    });
  }

  async listProject(projectId:string){
    const rows=await this.db.getAllAsync<{id:string}>('SELECT id FROM contract_items WHERE project_id=? AND merged_into_id IS NULL ORDER BY created_at,rowid',projectId);
    const views:ContractRowView[]=[];
    for(const {id} of rows){const found=await this.item(id),{item,usage,materials}=await this.row(found,await this.splitDay(found)!==null);views.push({item,usage,materials});}
    return{rows:views,summary:summarizeContractProject(views)};
  }

  /**
   * DEC-537. The Daily Report's target progress for one project and work date. A target is part of it when it existed on that date or
   * already had a load or adjustment dated on or before it (past-date entry can link older loads to a target created later); a target
   * with neither would only pull the whole-project percent down. The rules (as-of cut-off, used today, whole-project percent) live in
   * dailyContractProgress, not here.
   */
  async progressOn(projectId:string,workDate:string):Promise<ContractDayReport>{
    return dailyContractProgress(await this.entriesAsOf(projectId,workDate),workDate);
  }

  /** Company Daily Report: every live target as of the end of `workDate`, split into before today and today. Read-only. */
  async targetTableOn(projectId:string,workDate:string):Promise<ContractTargetRow[]>{
    return dailyContractTargetTable(await this.entriesAsOf(projectId,workDate),workDate);
  }

  /** DEC-539. The project's live targets with their own figures as of `asOfDate` (the Totals To date), or as they are now when null. */
  async totalsTargets(projectId:string,asOfDate:string|null):Promise<ContractTotalsTarget[]>{
    return contractTotalsTargets(await this.entriesAsOf(projectId,asOfDate),asOfDate);
  }

  /** DEC-540. Final figures of every live target, for the Completed Project Report. */
  async finalReport(projectId:string):Promise<ContractFinalReport>{
    return finalContractReport(await this.entriesAsOf(projectId,null));
  }

  /** The project's targets with their loads and adjustments; with a date, only those that existed or already had records on or before it. */
  private async entriesAsOf(projectId:string,asOf:string|null):Promise<ContractDayEntry[]>{
    // DEC-586. A General target linked to a sub-project is read where it was on each date: before the day of the link it stays on the main
    // project's reports (and is not carried by the sub-project), so a past report never changes when a General target is linked later.
    const rows=asOf===null
      ?await this.db.getAllAsync<{id:string;created_at:string;project_id:string;general_project_id:string|null;merged_into_id:string|null}>('SELECT id,created_at,project_id,general_project_id,merged_into_id FROM contract_items WHERE project_id=? AND merged_into_id IS NULL ORDER BY created_at,rowid',projectId)
      :await this.db.getAllAsync<{id:string;created_at:string;project_id:string;general_project_id:string|null;merged_into_id:string|null}>('SELECT id,created_at,project_id,general_project_id,merged_into_id FROM contract_items WHERE project_id=? OR general_project_id=? ORDER BY created_at,rowid',projectId,projectId);
    const entries:ContractDayEntry[]=[];
    for(const {id,created_at,project_id,general_project_id,merged_into_id} of rows){
      if(asOf!==null&&(general_project_id||merged_into_id)){
        const linkedBefore=(await this.generalLinkDay(id)??'')<=asOf;
        // Linked away from this project (moved out or merged): listed here only before the link day. Moved into this one: only from it.
        const awayFromHere=merged_into_id!==null||general_project_id===projectId;
        if(awayFromHere===linkedBefore)continue;
      }
      const entry=await this.dayEntry(id,asOf);
      if(asOf!==null&&(project_id===projectId?merged_into_id!==null:general_project_id===projectId)){
        // Read as the General target it was on that date.
        const {mergedIntoId:_merged,generalProjectId:_general,...item}=entry.item;
        entry.item={...item,projectId};
      }
      if(asOf!==null){
        const existed=localDateKey(new Date(created_at))<=asOf;
        if(!existed&&!entry.loads.some(load=>load.date<=asOf)&&!entry.adjustments.some(value=>localDateKey(new Date(value.createdAt))<=asOf)&&!entry.siteEntries!.some(value=>value.entryDate<=asOf))continue;
      }
      entries.push(entry);
    }
    return entries;
  }

  private async dayEntry(id:string,asOf:string|null):Promise<ContractDayEntry>{
    const loads=await this.linkedLoads(id),adjustments=await this.adjustments(id),modeChanges=await this.modeChanges(id);
    // A target that never switched reads its current entries as before; one that did needs every stretch, so each date reads its own.
    const siteEntries=await this.siteEntries(id,modeChanges.length>0);
    const carried:ContractDayEntry[]=[];
    // A merged General target is carried only from the day of its link (DEC-586); before it, it is still on the main project's reports.
    for(const merged of await this.mergedIds(id))if(asOf===null||(await this.generalLinkDay(merged)??'')<=asOf)carried.push(await this.dayEntry(merged,asOf));
    const moves=await this.moveEntries(id),item=await this.item(id);
    // DEC-588. A General target reads with no limit from the split day on; a report dated before it keeps the stored limit. One linked the older
    // way reads the same way until its link day (rule 6).
    const window=await this.splitWindow(item);
    return{item,loads,adjustments,siteEntries,modeChanges,...(carried.length?{carried}:{}),...(moves.length?{moves}:{}),...(window?{splitDay:window.splitDay,...(window.splitUntil?{splitUntil:window.splitUntil}:{})}:{})};
  }

  /** DEC-586. The local day a General target was last linked to a sub-project, from its own audited history; null when it never was. */
  private async generalLinkDay(itemId:string):Promise<string|null>{
    const rows=await this.db.getAllAsync<{details_json:string;created_at:string}>("SELECT details_json,created_at FROM contract_item_history WHERE contract_item_id=? AND kind='edited' AND details_json LIKE '%\"generalLink\"%' ORDER BY created_at DESC,rowid DESC",itemId);
    for(const row of rows){
      const record=(JSON.parse(row.details_json) as {generalLink?:{action?:string;generalItemId?:string}}).generalLink;
      if(record?.action==='linked'&&record.generalItemId===itemId)return localDateKey(new Date(row.created_at));
    }
    return null;
  }

  async editNeedsReason(contractItemId:string):Promise<boolean>{
    const counted=await this.db.getFirstAsync<{n:number}>('SELECT (SELECT COUNT(*) FROM loads WHERE contract_item_id=?)+(SELECT COUNT(*) FROM quarry_purchases WHERE contract_item_id=?)+(SELECT COUNT(*) FROM contract_item_adjustments WHERE contract_item_id=?)+(SELECT COUNT(*) FROM contract_item_site_entries WHERE contract_item_id=?)+(SELECT COUNT(*) FROM contract_items WHERE merged_into_id=?)+(SELECT COUNT(*) FROM contract_general_moves WHERE general_item_id=? OR target_item_id=?) n',contractItemId,contractItemId,contractItemId,contractItemId,contractItemId,contractItemId,contractItemId);
    return (counted?.n??0)>0;
  }

  async getItem(contractItemId:string):Promise<ContractItemDetail>{
    const {item,usage,materials,loads}=await this.row(await this.item(contractItemId));
    const history=await this.db.getAllAsync<{id:string;kind:ContractHistoryKind;reason:string|null;details_json:string;created_at:string}>('SELECT id,kind,reason,details_json,created_at FROM contract_item_history WHERE contract_item_id=? ORDER BY created_at DESC,rowid DESC',contractItemId);
    const lines:ContractHistoryLine[]=history.map(line=>{let details:Record<string,unknown>={};try{details=JSON.parse(line.details_json) as Record<string,unknown>;}catch{details={};}return{id:line.id,kind:line.kind,reason:line.reason,details,createdAt:line.created_at};});
    return{item,usage,materials,editNeedsReason:await this.editNeedsReason(contractItemId),history:lines,loadsByDay:groupContractLoadsByDay(item,loads)};
  }

  async checkedValues(draft:ContractItemDraft):Promise<ContractItemValues&{unitSymbol:string;materialNames:Map<string,string>}>{
    const result=validateContractItemDraft({...draft,materialIds:[...draft.materialIds].sort()});
    if(!result.ok)throw new Error(result.errors.join(' '));
    const unit=await this.db.getFirstAsync<{symbol:string}>('SELECT symbol FROM measurement_units WHERE id=?',result.value.unitId);
    if(!unit)throw new Error('Choose a unit that exists.');
    const materialNames=new Map<string,string>();
    for(const id of result.value.materialIds){
      const material=await this.db.getFirstAsync<{name:string}>('SELECT name FROM catalog_items WHERE id=?',id);
      if(!material)throw new Error('A linked material was not found in the Catalog.');
      materialNames.set(id,material.name);
    }
    return{...result.value,unitSymbol:unit.symbol,materialNames};
  }

  async createItem(projectId:string,draft:ContractItemDraft):Promise<ContractItem>{
    if(!await this.db.getFirstAsync('SELECT 1 one FROM projects WHERE id=?',projectId))throw new Error('Select a project that exists.');
    await resolveRecordProject(this.db,projectId);
    const values=await this.checkedValues(draft);
    const id=makeId('contract_item'),now=new Date().toISOString();
    await this.db.withTransactionAsync(async()=>{await this.insertItem(id,projectId,values,now);});
    return this.item(id);
  }

  /** The rows of a new target, inside the caller's transaction. */
  async insertItem(id:string,projectId:string,values:ContractItemValues&{unitSymbol:string;materialNames:Map<string,string>},now:string):Promise<void>{
      await this.db.runAsync('INSERT INTO contract_items (id,project_id,name,unit_id,unit_symbol,quantity,unit_price_usd_cents,status,tracking_mode,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        id,projectId,values.name,values.unitId,values.unitSymbol,values.quantity,values.unitPriceUsd==null?null:Math.round(values.unitPriceUsd*100),'in_progress',values.trackingMode,now,now);
      for(const materialId of values.materialIds)await this.db.runAsync('INSERT INTO contract_item_materials (contract_item_id,item_id,item_name,added_at) VALUES (?,?,?,?)',id,materialId,values.materialNames.get(materialId)!,now);
      const details={name:values.name,quantity:values.quantity,unitSymbol:values.unitSymbol,unitPriceUsd:values.unitPriceUsd,materialIds:values.materialIds,trackingMode:values.trackingMode};
      await insertContractHistory(this.db,{contractItemId:id,kind:'created',reason:null,details,createdAt:now});
      await this.enqueue('contractItem',id,{id,projectId,...details,change:'created'},now);
  }

  async editItem(contractItemId:string,draft:ContractItemDraft,reason:string):Promise<ContractItem>{
    const current=await this.item(contractItemId);
    if(current.cancelledAt)throw new Error('A cancelled target cannot be edited.');
    assertNotMerged(current);
    if(draft.unitId!==current.unitId&&(current.wholeTargetId||(await this.mergedIds(contractItemId)).length||await this.hasActiveMoves(contractItemId)))throw new Error('The unit cannot change while this target is part of a whole-project total or counts a General target.');
    // How used is tracked changes only through changeTrackingMode (freeze / confirm); a normal edit keeps the mode.
    const mode=contractTrackingMode(current);
    if(draft.trackingMode!==undefined&&draft.trackingMode!==mode)throw new Error('Change how used is tracked with its own change, not in this edit.');
    const values=await this.checkedValues({...draft,trackingMode:mode});
    const removed=current.materialIds.filter(id=>!values.materialIds.includes(id));
    for(const materialId of removed){
      const used=await this.db.getFirstAsync<{name:string}>(`SELECT item_name name FROM (${COMPANY_LOADS} WHERE l.contract_item_id=? AND l.item_id=? UNION ALL ${SUPPLIER_LOADS} WHERE q.contract_item_id=? AND q.item_id=?) LIMIT 1`,contractItemId,materialId,contractItemId,materialId);
      if(used)throw new Error(contractRemovedMaterialMessage(mode,used.name));
    }
    const now=new Date();
    const {item,entry}=applyContractItemEdit(current,{name:values.name,unitId:values.unitId,unitSymbol:values.unitSymbol,quantity:values.quantity,unitPriceUsd:values.unitPriceUsd,materialIds:values.materialIds},{hasHistory:await this.editNeedsReason(contractItemId),reason,now});
    const stamp=now.toISOString();
    await this.db.withTransactionAsync(async()=>{
      await this.db.runAsync('UPDATE contract_items SET name=?,unit_id=?,unit_symbol=?,quantity=?,unit_price_usd_cents=?,updated_at=? WHERE id=?',
        item.name,item.unitId,item.unitSymbol,item.quantity,item.unitPriceUsd==null?null:Math.round(item.unitPriceUsd*100),stamp,contractItemId);
      for(const materialId of removed)await this.db.runAsync('UPDATE contract_item_materials SET removed_at=? WHERE contract_item_id=? AND item_id=?',stamp,contractItemId,materialId);
      for(const materialId of values.materialIds.filter(id=>!current.materialIds.includes(id))){
        const existing=await this.db.getFirstAsync('SELECT 1 one FROM contract_item_materials WHERE contract_item_id=? AND item_id=?',contractItemId,materialId);
        if(existing)await this.db.runAsync('UPDATE contract_item_materials SET removed_at=NULL,item_name=? WHERE contract_item_id=? AND item_id=?',values.materialNames.get(materialId)!,contractItemId,materialId);
        else await this.db.runAsync('INSERT INTO contract_item_materials (contract_item_id,item_id,item_name,added_at) VALUES (?,?,?,?)',contractItemId,materialId,values.materialNames.get(materialId)!,stamp);
      }
      await insertContractHistory(this.db,{contractItemId,kind:entry.kind,reason:entry.reason,details:entry.details,createdAt:stamp});
      await this.enqueue('contractItem',contractItemId,{id:contractItemId,change:'edited',reason:entry.reason,...entry.details},stamp);
    });
    return this.item(contractItemId);
  }

  async cancelItem(contractItemId:string,reason:string):Promise<ContractItem>{
    const now=new Date();
    const current=await this.item(contractItemId);
    assertNotMerged(current);
    if((await this.mergedIds(contractItemId)).length)throw new Error('A General target is counted in this one. Undo that link first.');
    if(await this.hasActiveMoves(contractItemId))throw new Error('An amount moved from General counts here. Undo that move first.');
    const {item,entry}=cancelContractItem(current,reason,now);
    await this.db.withTransactionAsync(async()=>{
      await this.db.runAsync('UPDATE contract_items SET cancelled_at=?,cancellation_reason=?,updated_at=? WHERE id=?',item.cancelledAt,entry.reason,item.cancelledAt,contractItemId);
      await insertContractHistory(this.db,{contractItemId,kind:entry.kind,reason:entry.reason,details:entry.details,createdAt:entry.createdAt});
      await this.enqueue('contractItem',contractItemId,{id:contractItemId,change:'cancelled',reason:entry.reason},entry.createdAt);
    });
    return this.item(contractItemId);
  }

  async finishItem(contractItemId:string,completedOn:string):Promise<ContractItem>{
    const now=new Date();
    if(/^\d{4}-\d{2}-\d{2}$/.test(completedOn)&&completedOn>localDateKey(now))throw new Error('Choose today or a past day for the finish.');
    const {item:current,usage}=await this.row(await this.item(contractItemId));
    assertNotMerged(current);
    const {item,entry}=finishContractItem(current,usage,completedOn,now);
    await this.db.withTransactionAsync(async()=>{
      await this.db.runAsync("UPDATE contract_items SET status='complete',completed_on=?,updated_at=? WHERE id=?",item.completedOn,entry.createdAt,contractItemId);
      await insertContractHistory(this.db,{contractItemId,kind:entry.kind,reason:entry.reason,details:entry.details,createdAt:entry.createdAt});
      await this.enqueue('contractItem',contractItemId,{id:contractItemId,change:'finished',...entry.details},entry.createdAt);
    });
    return this.item(contractItemId);
  }

  async reopenItem(contractItemId:string,reason:string):Promise<ContractItem>{
    const current=await this.item(contractItemId);
    assertNotMerged(current);
    const {item,entry}=reopenContractItem(current,reason,new Date());
    await this.db.withTransactionAsync(async()=>{
      await this.db.runAsync("UPDATE contract_items SET status='in_progress',completed_on=NULL,updated_at=? WHERE id=?",entry.createdAt,contractItemId);
      await insertContractHistory(this.db,{contractItemId,kind:entry.kind,reason:entry.reason,details:entry.details,createdAt:entry.createdAt});
      await this.enqueue('contractItem',contractItemId,{id:contractItemId,change:'reopened',reason:entry.reason},entry.createdAt);
    });
    return item;
  }

  async addAdjustment(contractItemId:string,input:{amount:string;reason:string}):Promise<void>{
    const {item,usage}=await this.row(await this.item(contractItemId));
    if(item.cancelledAt)throw new Error('A cancelled target cannot be adjusted.');
    assertNotMerged(item);
    const {amount,reason}=validateContractAdjustment(input,{used:usage.used-usage.fromGeneral});
    const id=makeId('contract_adjustment'),now=new Date().toISOString();
    await this.db.withTransactionAsync(async()=>{
      await this.db.runAsync('INSERT INTO contract_item_adjustments (id,contract_item_id,amount,reason,created_at) VALUES (?,?,?,?,?)',id,contractItemId,amount,reason,now);
      await insertContractHistory(this.db,{contractItemId,kind:'adjusted',reason,details:{adjustmentId:id,amount,usedBefore:usage.used,usedAfter:Math.round((usage.used+amount)*1e6)/1e6},createdAt:now});
      await this.enqueue('contractAdjustment',id,{id,contractItemId,amount,reason},now);
    });
  }

  private async loadRow(ref:ContractLoadRef):Promise<LoadRow&{project_id:string|null}>{
    const sql=ref.source==='company'?`SELECT x.*,p.project_id FROM (${COMPANY_LOADS} WHERE l.id=?) x JOIN loads p ON p.id=x.id`:`SELECT x.*,p.project_id FROM (${SUPPLIER_LOADS} WHERE q.id=?) x JOIN quarry_purchases p ON p.id=x.id`;
    const row=await this.db.getFirstAsync<LoadRow&{project_id:string|null}>(sql,ref.loadId);
    if(!row)throw new Error('The load was not found.');
    return row;
  }

  /** The checks a load must pass to count toward an item: an open item of the load's own project that lists the load's material. */
  private async assertCanCount(item:ContractItem,load:LoadRow&{project_id:string|null}){
    if(item.cancelledAt)throw new Error('This target is cancelled.');
    assertNotMerged(item);
    if(load.status==='Cancelled')throw new Error('A cancelled load cannot be linked.');
    if(load.project_id!==item.projectId&&(load.project_id===null||load.project_id!==item.generalProjectId))throw new Error('This load belongs to another project.');
    if(!item.materialIds.includes(load.item_id))throw new Error(`${load.item_name} is not one of the materials of this target.`);
  }

  async linkLoad(contractItemId:string,ref:ContractLoadRef,reason:string):Promise<void>{
    await this.linkLoads(contractItemId,[ref],reason);
  }

  async linkLoads(contractItemId:string,refs:ContractLoadRef[],reason:string):Promise<void>{
    if(!refs.length)throw new Error('Tick at least one load.');
    const item=await this.item(contractItemId),rows:{ref:ContractLoadRef;load:LoadRow&{project_id:string|null}}[]=[];
    for(const ref of refs){
      const load=await this.loadRow(ref);
      await this.assertCanCount(item,load);
      if(load.contract_item_id===contractItemId)throw new Error(alreadyHere(item));
      if(load.contract_item_id)throw new Error(`${load.reference} ${contractTrackingMode(item)==='linked_manual'?'is already linked to':'already counts toward'} another target. Move it instead.`);
      rows.push({ref,load});
    }
    const clean=validateContractReason(reason,'linking a load to'),now=new Date().toISOString();
    await this.db.withTransactionAsync(async()=>{
      for(const {ref,load} of rows){
        await this.db.runAsync(`UPDATE ${contractLoadTable(ref.source)} SET contract_item_id=? WHERE id=?`,contractItemId,ref.loadId);
        await insertContractHistory(this.db,{contractItemId,kind:'load_linked',reason:clean,details:{source:ref.source,loadId:ref.loadId,reference:load.reference},createdAt:now});
        await this.enqueue('contractLink',ref.loadId,{source:ref.source,loadId:ref.loadId,contractItemId,reason:clean},now);
      }
    });
  }

  async moveLoad(ref:ContractLoadRef,toContractItemId:string,reason:string):Promise<void>{
    const load=await this.loadRow(ref);
    if(!load.contract_item_id)throw new Error('This load is not linked to a target.');
    const target=await this.item(toContractItemId);
    if(load.contract_item_id===toContractItemId)throw new Error(alreadyHere(target));
    await this.assertCanCount(target,load);
    const from=load.contract_item_id,clean=validateContractReason(reason,'moving a load to'),now=new Date().toISOString();
    await this.db.withTransactionAsync(async()=>{
      await this.db.runAsync(`UPDATE ${contractLoadTable(ref.source)} SET contract_item_id=? WHERE id=?`,toContractItemId,ref.loadId);
      const details={source:ref.source,loadId:ref.loadId,reference:load.reference,fromContractItemId:from,toContractItemId};
      await insertContractHistory(this.db,{contractItemId:from,kind:'load_moved',reason:clean,details,createdAt:now});
      await insertContractHistory(this.db,{contractItemId:toContractItemId,kind:'load_moved',reason:clean,details,createdAt:now});
      await this.enqueue('contractLink',ref.loadId,{source:ref.source,loadId:ref.loadId,contractItemId:toContractItemId,from,reason:clean},now);
      await this.assertMovesCovered(from,localDateKey(new Date(load.confirmed_at)));
    });
  }

  async unlinkLoad(ref:ContractLoadRef,reason:string):Promise<void>{
    const load=await this.loadRow(ref);
    if(!load.contract_item_id)throw new Error('This load is not linked to a target.');
    const from=load.contract_item_id,clean=validateContractReason(reason,'removing a load from'),now=new Date().toISOString();
    await this.db.withTransactionAsync(async()=>{
      await this.db.runAsync(`UPDATE ${contractLoadTable(ref.source)} SET contract_item_id=NULL WHERE id=?`,ref.loadId);
      await insertContractHistory(this.db,{contractItemId:from,kind:'load_unlinked',reason:clean,details:{source:ref.source,loadId:ref.loadId,reference:load.reference},createdAt:now});
      await this.enqueue('contractLink',ref.loadId,{source:ref.source,loadId:ref.loadId,contractItemId:null,from,reason:clean},now);
      await this.assertMovesCovered(from,localDateKey(new Date(load.confirmed_at)));
    });
  }

  async linkableLoads(contractItemId:string):Promise<ContractLoadDetail[]>{
    const item=await this.item(contractItemId);
    if(item.cancelledAt||item.mergedIntoId||!item.materialIds.length)return [];
    const own=item.generalProjectId??item.projectId;
    const marks=item.materialIds.map(()=>'?').join(',');
    const rows=await this.db.getAllAsync<LoadRow>(`SELECT * FROM (
        ${COMPANY_LOADS} WHERE l.contract_item_id IS NULL AND l.project_id IN (?,?) AND COALESCE(l.is_archived,0)=0 AND COALESCE(l.status,'Active')='Active' AND l.item_id IN (${marks})
        UNION ALL ${SUPPLIER_LOADS} WHERE q.contract_item_id IS NULL AND q.project_id IN (?,?) AND COALESCE(q.status,'Active')='Active' AND q.item_id IN (${marks})
      ) ORDER BY confirmed_at DESC`,item.projectId,own,...item.materialIds,item.projectId,own,...item.materialIds);
    return rows.map(loadFromRow);
  }

  async candidatesFor(projectId:string|null,materialId:string):Promise<{candidates:ContractItem[];preselectedId:string|null;usedOnly?:Record<string,number>;allowed?:Record<string,number>}>{
    if(!projectId)return{candidates:[],preselectedId:null};
    const rows=await this.db.getAllAsync<{id:string}>('SELECT id FROM contract_items WHERE project_id=? AND cancelled_at IS NULL AND merged_into_id IS NULL ORDER BY created_at,rowid',projectId);
    const items:ContractItem[]=[];for(const {id} of rows)items.push(await this.item(id));
    const found=candidateContractItems(items,projectId,materialId);
    // DEC-588 rule 5. A General target after the split is offered with what it used only: no limit, no percent, never "over target".
    // Every other target is offered with its allowed limit, Extra work included (DEC-588 amendment 2026-12-15).
    const usedOnly:Record<string,number>={},allowed:Record<string,number>={};
    for(const item of found.candidates){
      if(await this.splitDay(item)!==null)usedOnly[item.id]=(await this.row(item,true)).usage.used;
      else allowed[item.id]=(await this.row(item)).usage.allowed;
    }
    return{...found,...(Object.keys(usedOnly).length?{usedOnly}:{}),...(Object.keys(allowed).length?{allowed}:{})};
  }
}

/**
 * DEC-588 R1, for the load flows (cancel, correction): inside the load's own transaction, after the change, refuses it (rolling it back) when
 * a General target the load counted toward would be left below zero by its moves on any day from `fromDay` (the earliest day the change
 * touches: the load's date, or the older of its old and new dates for a re-date) onward. The refusal names the move to undo first.
 */
export async function assertGeneralMovesCovered(db:SQLiteDatabase,itemIds:readonly (string|null|undefined)[],fromDay?:string|null):Promise<void>{
  const contracts=new SqliteContractQuantitiesRepository(db);
  for(const id of new Set(itemIds))await contracts.assertMovesCovered(id,fromDay);
}
