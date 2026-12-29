import type {SQLiteDatabase} from 'expo-sqlite';

import {
  applyContractItemEdit,cancelContractItem,contractTrackingMode,planTrackingModeChange,validateSiteEntry,candidateContractItems,contractRemovedMaterialMessage,computeContractUsage,contractTotalsTargets,dailyContractProgress,dailyContractTargetTable,finalContractReport,finishContractItem,groupContractLoadsByDay,
  reopenContractItem,summarizeContractProject,validateContractAdjustment,validateContractItemDraft,validateContractReason,
  type ContractAdjustment,type ContractModeChange,type ContractModePlan,type ContractTrackingMode,type ContractSiteEntry,type ContractDayEntry,type ContractDayReport,type ContractFinalReport,type ContractHistoryKind,type ContractTotalsTarget,type ContractTargetRow,type ContractItem,type ContractItemDraft,type ContractItemValues,
} from '../../domain/contractQuantities';
import {localDateKey} from '../../domain/fuel';
import {REOPEN_WHOLE_FIRST} from '../../domain/wholeTargets';
import type {
  ContractFormSetup,ContractHistoryLine,ContractItemDetail,ContractLoadDetail,ContractLoadRef,ContractMaterial,ContractQuantitiesRepository,ContractRowView,
} from './ContractQuantitiesRepository';
import {contractLoadTable,insertContractHistory} from './contractLinks';
import {loadNumberSql} from '../sharing/waitingNumbers';

type ItemRow={tracking_mode:ContractItem['trackingMode'];entries_segment:number;id:string;project_id:string;name:string;unit_id:string;unit_symbol:string;quantity:number;unit_price_usd_cents:number|null;status:'in_progress'|'complete';completed_on:string|null;cancelled_at:string|null;whole_target_id?:string|null};
type LoadRow={id:string;source:'company'|'supplier';reference:string;confirmed_at:string;item_id:string;item_name:string;unit_id:string|null;unit_symbol:string|null;quantity:number|null;status:string|null;contract_item_id:string|null;truck_plate:string|null;driver_name:string|null;party_name:string|null;ticket:string|null};

const makeId=(prefix:string)=>`${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,9)}`;
/** A Linked manual target only lists its loads, so it says linked, never counts. */
const alreadyHere=(item:ContractItem)=>contractTrackingMode(item)==='linked_manual'?'This load is already linked to this target.':'This load already counts toward this target.';

/** The unit a company load is billed in, as Project Totals reads it (DEC-481): the direct unit, or the conversion's output unit. */
const COMPANY_UNIT="CASE WHEN l.quantity_method = 'direct' AND COALESCE(l.conversion_rule,'Entered directly') = 'Entered directly' THEN l.direct_unit_id ELSE c.output_unit_id END";
const COMPANY_LOADS=`SELECT l.id,'company' source,COALESCE(${loadNumberSql('l')},l.transaction_number) reference,l.confirmed_at,l.item_id,l.item_name,${COMPANY_UNIT} unit_id,l.output_unit_symbol unit_symbol,
  l.billed_quantity quantity,COALESCE(l.status,'Active') status,l.contract_item_id,l.truck_plate,l.driver_name,l.customer_name party_name,NULL ticket
  FROM loads l LEFT JOIN conversion_options c ON c.id=l.conversion_id`;
const SUPPLIER_LOADS=`SELECT q.id,'supplier' source,q.purchase_number reference,q.confirmed_at,q.item_id,q.item_name,q.unit_id,COALESCE(q.unit_symbol,'m³') unit_symbol,
  q.quantity_cubic_metres quantity,COALESCE(q.status,'Active') status,q.contract_item_id,q.truck_plate,q.driver_name,q.supplier_name party_name,q.supplier_ticket_number ticket
  FROM quarry_purchases q`;

const itemFromRow=(row:ItemRow,materialIds:string[]):ContractItem=>({
  trackingMode:row.tracking_mode??'automatic',id:row.id,projectId:row.project_id,name:row.name,unitId:row.unit_id,unitSymbol:row.unit_symbol,quantity:row.quantity,
  unitPriceUsd:row.unit_price_usd_cents==null?null:row.unit_price_usd_cents/100,materialIds,status:row.status,completedOn:row.completed_on,cancelledAt:row.cancelled_at,
  ...(row.whole_target_id?{wholeTargetId:row.whole_target_id}:{}),
});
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
  async enqueue(entityType:'contractWholeTarget'|'contractItem'|'contractAdjustment'|'contractLink'|'contractSiteEntry',entityId:string,payload:unknown,now:string){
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
    const adjustments=await this.adjustments(contractItemId);
    const calculated=to==='automatic'?computeContractUsage({...item,trackingMode:'automatic'},loads,adjustments).fromLoads:null;
    return{item,usage,plan:planTrackingModeChange(item,usage,to,{today:localDateKey(new Date()),calculatedFromLoads:calculated})};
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
    });
    return this.item(contractItemId);
  }

  async row(item:ContractItem):Promise<ContractRowView&{loads:ContractLoadDetail[]}>{
    const[loads,adjustments,materials,siteEntries]=await Promise.all([this.linkedLoads(item.id),this.adjustments(item.id),this.materials(item.id),this.siteEntries(item.id)]);
    return{item,usage:computeContractUsage(item,loads,adjustments,siteEntries),materials,loads};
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
    if(contractTrackingMode(item)==='automatic')throw new Error('This target is calculated from loads. Change how used is tracked to enter it by hand.');
    const project=await this.db.getFirstAsync<{start_date:string|null}>('SELECT start_date FROM projects WHERE id=?',item.projectId);
    const entry=validateSiteEntry(input,{today:localDateKey(new Date()),earliest:project?.start_date??null,used:usage.used});
    const id=makeId('contract_site_entry'),now=new Date().toISOString();
    await this.db.withTransactionAsync(async()=>{
      await this.db.runAsync("INSERT INTO contract_item_site_entries (id,contract_item_id,entries_segment,kind,entry_date,amount,note,created_at) VALUES (?,?,(SELECT entries_segment FROM contract_items WHERE id=?),'entry',?,?,?,?)",
        id,contractItemId,contractItemId,entry.date,entry.amount,entry.note,now);
      await this.enqueue('contractSiteEntry',id,{id,contractItemId,entryDate:entry.date,amount:entry.amount,note:entry.note},now);
    });
  }

  async listProject(projectId:string){
    const rows=await this.db.getAllAsync<{id:string}>('SELECT id FROM contract_items WHERE project_id=? ORDER BY created_at,rowid',projectId);
    const views:ContractRowView[]=[];
    for(const {id} of rows){const {item,usage,materials}=await this.row(await this.item(id));views.push({item,usage,materials});}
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
    const rows=await this.db.getAllAsync<{id:string;created_at:string}>('SELECT id,created_at FROM contract_items WHERE project_id=? ORDER BY created_at,rowid',projectId);
    const entries:ContractDayEntry[]=[];
    for(const {id,created_at} of rows){
      const loads=await this.linkedLoads(id),adjustments=await this.adjustments(id),modeChanges=await this.modeChanges(id);
      // A target that never switched reads its current entries as before; one that did needs every stretch, so each date reads its own.
      const siteEntries=await this.siteEntries(id,modeChanges.length>0);
      if(asOf!==null){
        const existed=localDateKey(new Date(created_at))<=asOf;
        if(!existed&&!loads.some(load=>load.date<=asOf)&&!adjustments.some(value=>localDateKey(new Date(value.createdAt))<=asOf)&&!siteEntries.some(value=>value.entryDate<=asOf))continue;
      }
      entries.push({item:await this.item(id),loads,adjustments,siteEntries,modeChanges});
    }
    return entries;
  }

  async editNeedsReason(contractItemId:string):Promise<boolean>{
    const counted=await this.db.getFirstAsync<{n:number}>('SELECT (SELECT COUNT(*) FROM loads WHERE contract_item_id=?)+(SELECT COUNT(*) FROM quarry_purchases WHERE contract_item_id=?)+(SELECT COUNT(*) FROM contract_item_adjustments WHERE contract_item_id=?)+(SELECT COUNT(*) FROM contract_item_site_entries WHERE contract_item_id=?) n',contractItemId,contractItemId,contractItemId,contractItemId);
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
    // DEC-590 (A). A main project with sub-projects keeps + Add target for its own targets, as before sub-projects; loads and other
    // records on it are still refused (DEC-585), so such a target counts only loads linked to it with the existing tools.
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
    if(draft.unitId!==current.unitId&&current.wholeTargetId)throw new Error('The unit cannot change while this target is part of a whole-project total.');
    // How used is tracked changes only through changeTrackingMode (freeze / confirm); a normal edit keeps the mode.
    const mode=contractTrackingMode(current);
    if(draft.trackingMode!==undefined&&draft.trackingMode!==mode)throw new Error('Change how used is tracked with its own change, not in this edit.');
    const values=await this.checkedValues({...draft,trackingMode:mode});
    // Owner rule (DEC-590 amendment, bypass closures): a member of a finished whole-project total keeps its quantity and price.
    if((values.quantity!==current.quantity||values.unitPriceUsd!==current.unitPriceUsd)&&await this.inFinishedWhole(current))throw new Error(REOPEN_WHOLE_FIRST);
    const removed=current.materialIds.filter(id=>!values.materialIds.includes(id));
    for(const materialId of removed){
      const used=await this.db.getFirstAsync<{name:string}>(`SELECT item_name name FROM (${COMPANY_LOADS} WHERE l.contract_item_id=? AND l.item_id=? UNION ALL ${SUPPLIER_LOADS} WHERE q.contract_item_id=? AND q.item_id=?) LIMIT 1`,contractItemId,materialId,contractItemId,materialId);
      if(used)throw new Error(contractRemovedMaterialMessage(mode,used.name));
    }
    const now=new Date();
    const {item,entry}=applyContractItemEdit(current,{name:values.name,unitId:values.unitId,unitSymbol:values.unitSymbol,quantity:values.quantity,unitPriceUsd:values.unitPriceUsd,materialIds:values.materialIds},{hasHistory:await this.editNeedsReason(contractItemId),reason,now});
    const stamp=now.toISOString();
    await this.db.withTransactionAsync(async()=>{
      if((item.quantity!==current.quantity||item.unitPriceUsd!==current.unitPriceUsd)&&await this.inFinishedWhole(await this.item(contractItemId)))throw new Error(REOPEN_WHOLE_FIRST);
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
    // Owner rule (DEC-590 amendment, bypass closures): a member of a finished whole-project total is not cancelled until the total is reopened.
    if(await this.inFinishedWhole(current))throw new Error(REOPEN_WHOLE_FIRST);
    const {item,entry}=cancelContractItem(current,reason,now);
    await this.db.withTransactionAsync(async()=>{
      if(await this.inFinishedWhole(await this.item(contractItemId)))throw new Error(REOPEN_WHOLE_FIRST);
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
    const {item,entry}=finishContractItem(current,usage,completedOn,now);
    await this.db.withTransactionAsync(async()=>{
      await this.db.runAsync("UPDATE contract_items SET status='complete',completed_on=?,updated_at=? WHERE id=?",item.completedOn,entry.createdAt,contractItemId);
      await insertContractHistory(this.db,{contractItemId,kind:entry.kind,reason:entry.reason,details:entry.details,createdAt:entry.createdAt});
      await this.enqueue('contractItem',contractItemId,{id:contractItemId,change:'finished',...entry.details},entry.createdAt);
    });
    return this.item(contractItemId);
  }

  /** DEC-590 (amendment, bypass closures). Whether the target is a member of a finished, not cancelled whole-project total. */
  private async inFinishedWhole(item:ContractItem):Promise<boolean>{
    if(!item.wholeTargetId)return false;
    const row=await this.db.getFirstAsync<{one:number}>("SELECT 1 one FROM contract_whole_targets WHERE id=? AND status='complete' AND cancelled_at IS NULL",item.wholeTargetId);
    return !!row;
  }

  async reopenItem(contractItemId:string,reason:string):Promise<ContractItem>{
    const current=await this.item(contractItemId);
    // A finished total never holds an in-progress member: the Owner reopens the whole-project target first.
    if(await this.inFinishedWhole(current))throw new Error(REOPEN_WHOLE_FIRST);
    const {item,entry}=reopenContractItem(current,reason,new Date());
    await this.db.withTransactionAsync(async()=>{
      if(await this.inFinishedWhole(await this.item(contractItemId)))throw new Error(REOPEN_WHOLE_FIRST);
      await this.db.runAsync("UPDATE contract_items SET status='in_progress',completed_on=NULL,updated_at=? WHERE id=?",entry.createdAt,contractItemId);
      await insertContractHistory(this.db,{contractItemId,kind:entry.kind,reason:entry.reason,details:entry.details,createdAt:entry.createdAt});
      await this.enqueue('contractItem',contractItemId,{id:contractItemId,change:'reopened',reason:entry.reason},entry.createdAt);
    });
    return item;
  }

  async addAdjustment(contractItemId:string,input:{amount:string;reason:string}):Promise<void>{
    const {item,usage}=await this.row(await this.item(contractItemId));
    if(item.cancelledAt)throw new Error('A cancelled target cannot be adjusted.');
    const {amount,reason}=validateContractAdjustment(input,usage);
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
    if(load.status==='Cancelled')throw new Error('A cancelled load cannot be linked.');
    if(load.project_id!==item.projectId)throw new Error('This load belongs to another project.');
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
    });
  }

  async linkableLoads(contractItemId:string):Promise<ContractLoadDetail[]>{
    const item=await this.item(contractItemId);
    if(item.cancelledAt||!item.materialIds.length)return [];
    const marks=item.materialIds.map(()=>'?').join(',');
    const rows=await this.db.getAllAsync<LoadRow>(`SELECT * FROM (
        ${COMPANY_LOADS} WHERE l.contract_item_id IS NULL AND l.project_id=? AND COALESCE(l.is_archived,0)=0 AND COALESCE(l.status,'Active')='Active' AND l.item_id IN (${marks})
        UNION ALL ${SUPPLIER_LOADS} WHERE q.contract_item_id IS NULL AND q.project_id=? AND COALESCE(q.status,'Active')='Active' AND q.item_id IN (${marks})
      ) ORDER BY confirmed_at DESC`,item.projectId,...item.materialIds,item.projectId,...item.materialIds);
    return rows.map(loadFromRow);
  }

  async candidatesFor(projectId:string|null,materialId:string){
    if(!projectId)return{candidates:[],preselectedId:null};
    const rows=await this.db.getAllAsync<{id:string}>('SELECT id FROM contract_items WHERE project_id=? AND cancelled_at IS NULL ORDER BY created_at,rowid',projectId);
    const items:ContractItem[]=[];for(const {id} of rows)items.push(await this.item(id));
    return candidateContractItems(items,projectId,materialId);
  }
}
