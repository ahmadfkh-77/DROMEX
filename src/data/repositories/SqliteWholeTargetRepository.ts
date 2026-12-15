import type {SQLiteDatabase} from 'expo-sqlite';

import {
  applyContractItemEdit,contractTrackingMode,finishContractItem,reopenContractItem,validateContractReason,type ContractItem,type ContractUsage,
} from '../../domain/contractQuantities';
import {localDateKey} from '../../domain/fuel';
import {
  checkMoveAmount,computeWholeTarget,limitAfterMove,REOPEN_WHOLE_FIRST,sameTargetName,typedQuantity,type GeneralLinkMode,type GeneralMoveMode,type WholeHistoryKind,type WholeMemberInput,type WholeTarget,type WholeTargetDraft,type WholeTotalMode,
} from '../../domain/wholeTargets';
import {insertContractHistory} from './contractLinks';
import {SqliteContractQuantitiesRepository} from './SqliteContractQuantitiesRepository';
import type {
  GeneralCandidate,GeneralLinkOptions,GeneralLinkOutcome,GeneralLinkPreview,GeneralMoveDraft,GeneralMoveLine,GeneralMoveOutcome,GeneralMovePreview,GeneralMoveState,GeneralMoveUndoPreview,GeneralUndoPreview,MoveDestination,MoveFigures,MoveTargetChoice,TargetFigures,TargetWholeContext,WholeCard,WholeDetail,WholeFormLocation,WholeHistoryLine,
  WholeModePreview,WholePreview,WholeTargetRepository,WholeTargetRow,WholeView,
} from './WholeTargetRepository';

type WholeRow={id:string;project_id:string;name:string;unit_id:string;unit_symbol:string;total_mode:WholeTotalMode;set_quantity:number|null;status:'in_progress'|'complete';completed_on:string|null;cancelled_at:string|null};
type ProjectRow={id:string;name:string;parent_project_id:string|null};
type Target={item:ContractItem;usage:ContractUsage};
/** What a General link wrote, kept in the General target's history so it can be shown and undone. */
type LinkRecord={action:'linked';mode:GeneralLinkMode;generalItemId:string;subProjectId:string;subProjectName:string;targetItemId:string|null;addedQuantity:number;previousWholeId:string|null;joinedWholeId:string|null;loadsAtLink:string[];recordsAtLink:number;/** DEC-588 rule 2 (2026-12-15): Extra work is a dated entry that raises the limit from the link day; the stored limit is not changed. Absent on links saved before. */datedLimit?:boolean};

type MoveRow={id:string;general_item_id:string;target_item_id:string;sub_project_id:string;amount:number;mode:GeneralMoveMode;moved_on:string;created_target:number;joined_whole_id:string|null;loads_at_move_json:string;created_at:string;undone_at:string|null;undo_reason:string|null};
const moveFigures=(quantity:number,used:number):MoveFigures=>({quantity:round6(quantity),used:round6(used),percentUsed:quantity>0?Math.round((used/quantity)*1000)/10:0,remaining:Math.max(0,round6(quantity-used))});

const makeId=(prefix:string)=>`${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,9)}`;
const round6=(value:number)=>Math.round(value*1e6)/1e6;
/** DEC-588 rule 4. The moves and undos being saved now, per database, so a second tap while the first is saving is refused and writes nothing. */
const saving=new WeakMap<object,Set<string>>();
/** DEC-588 amendment 2026-12-15. A move and an undo share one lock per General target, so they never run at once on one connection. */
const generalLockKey=(generalItemId:string)=>`general:${generalItemId}`;
const GENERAL_BUSY='A move or undo of this General target is already being saved. Wait for it to finish, then try again. Nothing else was changed.';
const clean=(text:string)=>text.trim().replace(/\s+/g,' ');
const wholeFromRow=(row:WholeRow):WholeTarget=>({id:row.id,projectId:row.project_id,name:row.name,unitId:row.unit_id,unitSymbol:row.unit_symbol,totalMode:row.total_mode,setQuantity:row.set_quantity,status:row.status,completedOn:row.completed_on,cancelledAt:row.cancelled_at});
const figuresOf=(quantity:number,used:number):TargetFigures=>({quantity:round6(quantity),used:round6(used),percentUsed:quantity>0?Math.round((used/quantity)*1000)/10:0});

/**
 * Whole-project Quantity Targets (DEC-586) on SQLite. Totals are never stored: they are read from the member targets every time. Every
 * change writes its history lines and a sync_outbox entry for every changed row in one transaction. No load is ever rewritten.
 */
export class SqliteWholeTargetRepository implements WholeTargetRepository{
  private readonly contracts:SqliteContractQuantitiesRepository;
  constructor(private readonly db:SQLiteDatabase){this.contracts=new SqliteContractQuantitiesRepository(db);}

  /** DEC-588 rule 4. Marks one save as running (synchronously, before any await) and returns its release; a second one with the same key is refused. */
  private hold(key:string,message:string):()=>void{
    let running=saving.get(this.db);
    if(!running){running=new Set();saving.set(this.db,running);}
    if(running.has(key))throw new Error(message);
    running.add(key);
    return()=>{running.delete(key);};
  }

  /* ── Reading ── */

  private async project(projectId:string):Promise<ProjectRow>{
    const row=await this.db.getFirstAsync<ProjectRow>('SELECT id,name,parent_project_id FROM projects WHERE id=?',projectId);
    if(!row)throw new Error('Select a project that exists.');
    return row;
  }

  private subProjects(projectId:string):Promise<ProjectRow[]>{
    return this.db.getAllAsync<ProjectRow>('SELECT id,name,parent_project_id FROM projects WHERE parent_project_id=? AND is_archived=0 ORDER BY name COLLATE NOCASE,rowid',projectId);
  }

  private async whole(wholeTargetId:string):Promise<WholeTarget>{
    const row=await this.db.getFirstAsync<WholeRow>('SELECT * FROM contract_whole_targets WHERE id=?',wholeTargetId);
    if(!row)throw new Error('The whole-project target was not found.');
    return wholeFromRow(row);
  }

  private async openWhole(wholeTargetId:string):Promise<WholeTarget>{
    const whole=await this.whole(wholeTargetId);
    if(whole.cancelledAt)throw new Error('This whole-project target is cancelled.');
    return whole;
  }

  private async wholes(projectId:string):Promise<WholeTarget[]>{
    const rows=await this.db.getAllAsync<WholeRow>('SELECT * FROM contract_whole_targets WHERE project_id=? ORDER BY created_at,rowid',projectId);
    return rows.map(wholeFromRow);
  }

  private async findWhole(projectId:string,name:string,unitId:string,except?:string):Promise<WholeTarget|null>{
    return (await this.wholes(projectId)).find(value=>value.id!==except&&!value.cancelledAt&&value.unitId===unitId&&sameTargetName(value.name,name))??null;
  }

  private async target(itemId:string):Promise<Target>{
    const {item,usage}=await this.contracts.row(await this.contracts.item(itemId));
    return{item,usage};
  }

  /** The live targets of one project, oldest first: not cancelled and not counted inside another. */
  private async liveTargets(projectId:string):Promise<Target[]>{
    const rows=await this.db.getAllAsync<{id:string}>('SELECT id FROM contract_items WHERE project_id=? AND cancelled_at IS NULL AND merged_into_id IS NULL ORDER BY created_at,rowid',projectId);
    const targets:Target[]=[];
    for(const {id} of rows)targets.push(await this.target(id));
    return targets;
  }

  private memberInput(target:Target,whole:WholeTarget,label:string):WholeMemberInput{
    const {item,usage}=target;
    return{itemId:item.id,projectId:item.projectId,label,isGeneral:item.projectId===whole.projectId,name:item.name,unitId:item.unitId,quantity:usage.allowed,used:usage.used,
      unitPriceUsd:item.unitPriceUsd,status:item.status,completedOn:item.completedOn,tracking:contractTrackingMode(item),cancelled:!!item.cancelledAt,merged:!!item.mergedIntoId,
      ...(usage.fromGeneral>0?{fromGeneral:usage.fromGeneral}:{})};
  }

  private async labelOf(whole:WholeTarget,projectId:string):Promise<string>{
    return projectId===whole.projectId?'General':(await this.project(projectId)).name;
  }

  /** The members of a whole-project target: sub-projects by name, General last. */
  private async members(whole:WholeTarget):Promise<WholeMemberInput[]>{
    const rows=await this.db.getAllAsync<{id:string}>(`SELECT i.id FROM contract_items i JOIN projects p ON p.id=i.project_id
      WHERE i.whole_target_id=? AND i.cancelled_at IS NULL AND i.merged_into_id IS NULL ORDER BY p.parent_project_id IS NULL,p.name COLLATE NOCASE,i.rowid`,whole.id);
    const members:WholeMemberInput[]=[];
    for(const {id} of rows){const target=await this.target(id);members.push(this.memberInput(target,whole,await this.labelOf(whole,target.item.projectId)));}
    return members;
  }

  private async card(whole:WholeTarget):Promise<WholeCard>{
    return{whole,figures:computeWholeTarget(whole,await this.members(whole))};
  }

  async getWholeView(projectId:string):Promise<WholeView>{
    const subs=await this.subProjects(projectId);
    const rowsOf=async(id:string,name:string|null):Promise<WholeTargetRow[]>=>(await this.contracts.listProject(id)).rows.map(row=>({...row,projectId:id,subProjectName:name,wholeTargetId:row.item.wholeTargetId??null}));
    const general=await rowsOf(projectId,null);
    const subProjects:WholeView['subProjects']=[];
    for(const sub of subs)subProjects.push({projectId:sub.id,name:sub.name,rows:await rowsOf(sub.id,sub.name)});
    const wholes=await this.wholes(projectId),cards:WholeCard[]=[];
    for(const whole of wholes)if(!whole.cancelledAt)cards.push(await this.card(whole));
    return{
      hasSubProjects:subs.length>0,sum:cards.filter(value=>value.whole.totalMode==='sum'),set:cards.filter(value=>value.whole.totalMode==='set'),
      cancelled:wholes.filter(value=>value.cancelledAt),subProjects,general,
      notGrouped:subProjects.flatMap(value=>value.rows).filter(row=>!row.wholeTargetId&&!row.item.cancelledAt),
    };
  }

  async getWholeTarget(wholeTargetId:string):Promise<WholeDetail>{
    const card=await this.card(await this.whole(wholeTargetId));
    const rows=await this.db.getAllAsync<{id:string;kind:WholeHistoryKind;reason:string|null;details_json:string;created_at:string}>('SELECT id,kind,reason,details_json,created_at FROM contract_whole_target_history WHERE whole_target_id=? ORDER BY created_at DESC,rowid DESC',wholeTargetId);
    const history:WholeHistoryLine[]=rows.map(row=>({id:row.id,kind:row.kind,reason:row.reason,details:JSON.parse(row.details_json) as Record<string,unknown>,createdAt:row.created_at}));
    return{...card,history};
  }

  /* ── Writing helpers: always inside the caller's transaction ── */

  private async wholeHistory(wholeTargetId:string,kind:WholeHistoryKind,reason:string|null,details:Record<string,unknown>,now:string){
    await this.db.runAsync('INSERT INTO contract_whole_target_history (id,whole_target_id,kind,reason,details_json,created_at) VALUES (?,?,?,?,?,?)',makeId('whole_history'),wholeTargetId,kind,reason,JSON.stringify(details),now);
  }

  private async saveWhole(wholeTargetId:string,change:string,kind:WholeHistoryKind,reason:string|null,details:Record<string,unknown>,now:string){
    await this.db.runAsync('UPDATE contract_whole_targets SET updated_at=? WHERE id=?',now,wholeTargetId);
    await this.wholeHistory(wholeTargetId,kind,reason,details,now);
    const row=await this.db.getFirstAsync<WholeRow>('SELECT * FROM contract_whole_targets WHERE id=?',wholeTargetId);
    await this.contracts.enqueue('contractWholeTarget',wholeTargetId,{...wholeFromRow(row!),change,reason,...details},now);
  }

  private async saveItem(itemId:string,change:string,reason:string|null,details:Record<string,unknown>,now:string){
    await this.db.runAsync('UPDATE contract_items SET updated_at=? WHERE id=?',now,itemId);
    await this.contracts.enqueue('contractItem',itemId,{id:itemId,change,reason,...details},now);
  }

  /** Puts a target in a whole-project total or takes it out, recorded on both. */
  private async setMembership(item:ContractItem,whole:WholeTarget,join:boolean,now:string,reason:string|null=null){
    await this.db.runAsync('UPDATE contract_items SET whole_target_id=? WHERE id=?',join?whole.id:null,item.id);
    const action=join?'linked':'unlinked',subProjectName=await this.labelOf(whole,item.projectId);
    await insertContractHistory(this.db,{contractItemId:item.id,kind:'edited',reason,details:{wholeTarget:{action,id:whole.id,name:whole.name}},createdAt:now});
    await this.saveItem(item.id,`whole_${action}`,reason,{wholeTargetId:join?whole.id:null},now);
    await this.saveWhole(whole.id,`member_${action}`,action,reason,{itemId:item.id,name:item.name,subProjectName},now);
  }

  /* ── Create and edit ── */

  private async matches(subProjectId:string,name:string,unitId:string):Promise<Target[]>{
    return (await this.liveTargets(subProjectId)).filter(value=>value.item.unitId===unitId&&sameTargetName(value.item.name,name));
  }

  /** The sub-project's target for this whole-project target: its member, else the oldest matching one that is in no other whole. */
  private async memberFor(subProjectId:string,name:string,unitId:string,wholeTargetId?:string):Promise<{target:Target|null;taken:boolean}>{
    if(wholeTargetId){
      const own=(await this.liveTargets(subProjectId)).find(value=>value.item.wholeTargetId===wholeTargetId);
      if(own)return{target:own,taken:false};
    }
    const matches=await this.matches(subProjectId,name,unitId),free=matches.find(value=>!value.item.wholeTargetId);
    return{target:free??null,taken:!free&&matches.length>0};
  }

  async wholeFormLocations(projectId:string,name:string,unitId:string,wholeTargetId?:string):Promise<WholeFormLocation[]>{
    const locations:WholeFormLocation[]=[];
    for(const sub of await this.subProjects(projectId)){
      const {target}=await this.memberFor(sub.id,name,unitId,wholeTargetId);
      locations.push({subProjectId:sub.id,name:sub.name,match:target?{itemId:target.item.id,name:target.item.name,quantity:target.item.quantity,used:target.usage.used,unitPriceUsd:target.item.unitPriceUsd,editNeedsReason:await this.contracts.editNeedsReason(target.item.id)}:null});
    }
    return locations;
  }

  private async plan(projectId:string,draft:WholeTargetDraft,wholeTargetId?:string){
    const errors:string[]=[];
    const main=await this.project(projectId);
    const subs=await this.subProjects(projectId);
    if(main.parent_project_id||!subs.length)throw new Error('A whole-project target needs a main project with sub-projects.');
    const existing=wholeTargetId?await this.openWhole(wholeTargetId):null;
    const name=clean(draft.name);
    if(!name)errors.push('Enter the target name.');
    const unit=await this.db.getFirstAsync<{symbol:string}>('SELECT symbol FROM measurement_units WHERE id=?',draft.unitId);
    if(!unit)errors.push('Choose the unit.');
    if(existing&&draft.unitId!==existing.unitId)errors.push('The unit of a whole-project target cannot change. Units are never converted.');
    if(existing&&draft.totalMode!==existing.totalMode)errors.push('Change the total type with its own change, not in this edit.');
    if(draft.totalMode!=='sum'&&draft.totalMode!=='set')errors.push('Choose the total type.');
    const setQuantity=draft.totalMode==='set'?typedQuantity(draft.setQuantity??''):null;
    if(draft.totalMode==='set'&&setQuantity===null)errors.push('The total quantity must be greater than zero.');
    if(name&&await this.findWhole(projectId,name,draft.unitId,wholeTargetId))errors.push(`There is already a whole-project target "${name}" in this unit.`);
    if(draft.locations.some(value=>!subs.some(sub=>sub.id===value.subProjectId)))errors.push('A sub-project on the form does not belong to this project.');
    const before=existing?(await this.card(existing)).figures:null;
    const creates:(WholePreview['creates'][number]&{id:string;values:Awaited<ReturnType<SqliteContractQuantitiesRepository['checkedValues']>>})[]=[];
    const changes:(WholePreview['changes'][number]&{target:Target})[]=[];
    const links:{itemId:string;subProjectName:string;item:ContractItem}[]=[];
    const general=before?.members.find(value=>value.isGeneral);
    let assigned=general?.quantity??0,used=general?.used??0;
    for(const sub of subs){
      const entry=draft.locations.find(value=>value.subProjectId===sub.id);
      const typed=(entry?.quantity??'').trim();
      let price:number|null|undefined;
      if(entry?.unitPriceUsd!==undefined){
        const text=entry.unitPriceUsd.trim().replace(',','.');
        if(!text)price=null;
        else if(/^(\d+\.?\d*|\.\d+)$/.test(text))price=Number(text);
        else errors.push(`${sub.name}: enter the price as a number, zero or more.`);
      }
      const quantity=typed?typedQuantity(typed):null;
      if(typed&&quantity===null)errors.push(`${sub.name}: the quantity must be greater than zero.`);
      const {target,taken}=await this.memberFor(sub.id,name,draft.unitId,wholeTargetId);
      if(target){
        const {item,usage}=target;
        if(item.unitId!==draft.unitId)continue;
        const to=quantity??item.quantity,priceTo=price===undefined?item.unitPriceUsd:price;
        if(to!==item.quantity||priceTo!==item.unitPriceUsd){
          const reason=clean(entry?.reason??'')||null;
          if(!reason&&await this.contracts.editNeedsReason(item.id))errors.push(`${sub.name}: enter the reason for the change.`);
          changes.push({itemId:item.id,subProjectName:sub.name,name:item.name,quantity:{from:item.quantity,to},unitPriceUsd:{from:item.unitPriceUsd,to:priceTo},used:usage.used,reason,target});
        }
        if(!existing||item.wholeTargetId!==existing.id)links.push({itemId:item.id,subProjectName:sub.name,item});
        // The typed quantity is the stored limit; Extra-work moves into the target still count on top of it (DEC-588 R2).
        assigned+=to+round6(usage.allowed-item.quantity);used+=usage.used;
      }else if(quantity!==null){
        if(taken){errors.push(`${sub.name}: its "${name}" target is already part of another whole-project total.`);continue;}
        if(!draft.newTargets){errors.push('Choose how used is tracked and the materials for the new sub-project targets.');continue;}
        try{
          const values=await this.contracts.checkedValues({name,unitId:draft.unitId,quantity:String(quantity),unitPriceUsd:price==null?'':String(price),materialIds:draft.newTargets.materialIds,trackingMode:draft.newTargets.trackingMode});
          creates.push({id:makeId('contract_item'),values,subProjectId:sub.id,subProjectName:sub.name,name:values.name,unitSymbol:values.unitSymbol,quantity:values.quantity,unitPriceUsd:values.unitPriceUsd,
            materialIds:values.materialIds,materialNames:values.materialIds.map(id=>values.materialNames.get(id)!),trackingMode:values.trackingMode});
          assigned+=values.quantity;
        }catch(cause){errors.push(`${sub.name}: ${cause instanceof Error?cause.message:'the new target is not valid.'}`);}
      }
    }
    if(existing?.status==='complete'&&(creates.length||links.length))errors.push(REOPEN_WHOLE_FIRST);
    assigned=round6(assigned);used=round6(used);
    const total=draft.totalMode==='set'?setQuantity??0:assigned;
    if(draft.totalMode==='sum'&&!(assigned>0))errors.push('Give at least one sub-project a quantity.');
    const reason=clean(draft.reason??'')||null;
    if(existing&&before&&before.used>0&&!reason&&(name!==existing.name||setQuantity!==existing.setQuantity))errors.push('Enter the reason for changing this target.');
    const preview:WholePreview={
      ok:errors.length===0,errors:[...new Set(errors)],name,unitSymbol:unit?.symbol??'',totalMode:draft.totalMode,total,assigned,
      unassigned:draft.totalMode==='set'?Math.max(0,round6(total-assigned)):0,overAssigned:draft.totalMode==='set'?Math.max(0,round6(assigned-total)):0,used,before,
      creates:creates.map(({id:_id,values:_values,...line})=>line),changes:changes.map(({target:_target,...line})=>line),links:links.map(({item:_item,...line})=>line),
    };
    return{preview,existing,setQuantity,reason,creates,changes,links};
  }

  async previewWholeTarget(projectId:string,draft:WholeTargetDraft,wholeTargetId?:string):Promise<WholePreview>{
    return (await this.plan(projectId,draft,wholeTargetId)).preview;
  }

  createWholeTarget(projectId:string,draft:WholeTargetDraft):Promise<WholeTarget>{return this.save(projectId,draft);}

  async editWholeTarget(wholeTargetId:string,draft:WholeTargetDraft):Promise<WholeTarget>{
    return this.save((await this.openWhole(wholeTargetId)).projectId,draft,wholeTargetId);
  }

  private async save(projectId:string,draft:WholeTargetDraft,wholeTargetId?:string):Promise<WholeTarget>{
    const {preview,existing,setQuantity,reason,creates,changes,links}=await this.plan(projectId,draft,wholeTargetId);
    if(!preview.ok)throw new Error(preview.errors.join(' '));
    const renamed=!!existing&&(preview.name!==existing.name||setQuantity!==existing.setQuantity);
    if(existing&&!renamed&&!creates.length&&!changes.length&&!links.length)throw new Error('There is nothing to change.');
    const id=existing?.id??makeId('whole_target'),stamp=new Date(),now=stamp.toISOString();
    await this.db.withTransactionAsync(async()=>{
      if(!existing){
        await this.db.runAsync('INSERT INTO contract_whole_targets (id,project_id,name,unit_id,unit_symbol,total_mode,set_quantity,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
          id,projectId,preview.name,draft.unitId,preview.unitSymbol,preview.totalMode,setQuantity,now,now);
        await this.saveWhole(id,'created','created',null,{name:preview.name,unitSymbol:preview.unitSymbol,totalMode:preview.totalMode,setQuantity},now);
      }else if(renamed){
        await this.db.runAsync('UPDATE contract_whole_targets SET name=?,set_quantity=? WHERE id=?',preview.name,setQuantity,id);
        await this.saveWhole(id,'edited','edited',reason,{changes:{name:{from:existing.name,to:preview.name},setQuantity:{from:existing.setQuantity,to:setQuantity}}},now);
      }
      const whole=await this.whole(id);
      for(const change of changes){
        const {item,entry}=applyContractItemEdit(change.target.item,{quantity:change.quantity.to,unitPriceUsd:change.unitPriceUsd.to},{hasHistory:await this.contracts.editNeedsReason(change.itemId),reason:change.reason??'',now:stamp});
        await this.db.runAsync('UPDATE contract_items SET quantity=?,unit_price_usd_cents=? WHERE id=?',item.quantity,item.unitPriceUsd==null?null:Math.round(item.unitPriceUsd*100),item.id);
        await insertContractHistory(this.db,{contractItemId:item.id,kind:'edited',reason:entry.reason,details:entry.details,createdAt:now});
        await this.saveItem(item.id,'edited',entry.reason,entry.details,now);
      }
      for(const line of creates){
        await this.contracts.insertItem(line.id,line.subProjectId,line.values,now);
        await this.setMembership(await this.contracts.item(line.id),whole,true,now);
      }
      for(const link of links)await this.setMembership(link.item,whole,true,now);
    });
    return this.whole(id);
  }

  /* ── Total type ── */

  private async modeChange(wholeTargetId:string,to:WholeTotalMode,setText?:string){
    const whole=await this.openWhole(wholeTargetId);
    if(whole.totalMode===to)throw new Error('This target already uses that total type.');
    const setQuantity=to==='set'?typedQuantity(setText??''):null;
    if(to==='set'&&setQuantity===null)throw new Error('The total quantity must be greater than zero.');
    const members=await this.members(whole),before=computeWholeTarget(whole,members),after=computeWholeTarget({...whole,totalMode:to,setQuantity},members);
    if(!(after.allowed>0))throw new Error('There is no sub-project quantity to add up.');
    return{whole,setQuantity,preview:{from:whole.totalMode,to,before,after,needsReason:before.used>0} as WholeModePreview};
  }

  async previewTotalMode(wholeTargetId:string,to:WholeTotalMode,setQuantity?:string):Promise<WholeModePreview>{
    return (await this.modeChange(wholeTargetId,to,setQuantity)).preview;
  }

  async changeTotalMode(wholeTargetId:string,to:WholeTotalMode,input:{setQuantity?:string;reason:string}):Promise<WholeTarget>{
    const {whole,setQuantity,preview}=await this.modeChange(wholeTargetId,to,input.setQuantity);
    const reason=preview.needsReason?validateContractReason(input.reason,'changing the total type of'):clean(input.reason)||null;
    const now=new Date().toISOString();
    await this.db.withTransactionAsync(async()=>{
      await this.db.runAsync('UPDATE contract_whole_targets SET total_mode=?,set_quantity=? WHERE id=?',to,setQuantity,wholeTargetId);
      await this.saveWhole(wholeTargetId,'total_mode','total_mode',reason,{from:whole.totalMode,to,allowedBefore:preview.before.allowed,allowedAfter:preview.after.allowed,used:preview.before.used},now);
    });
    return this.whole(wholeTargetId);
  }

  /* ── Adding a General target ── */

  async generalCandidates(wholeTargetId:string):Promise<GeneralCandidate[]>{
    const whole=await this.openWhole(wholeTargetId);
    if((await this.members(whole)).some(value=>value.isGeneral))return[];
    return (await this.liveTargets(whole.projectId)).filter(value=>!value.item.wholeTargetId&&value.item.unitId===whole.unitId).map(value=>({item:value.item,used:value.usage.used}));
  }

  private async addGeneral(wholeTargetId:string,itemId:string){
    const whole=await this.openWhole(wholeTargetId),target=await this.target(itemId);
    if(whole.status==='complete')throw new Error(REOPEN_WHOLE_FIRST);
    const {item}=target;
    if(item.projectId!==whole.projectId||item.cancelledAt||item.mergedIntoId)throw new Error('Choose a General target of this project.');
    if(item.unitId!==whole.unitId)throw new Error('This target is in another unit. Units are never converted.');
    if(item.wholeTargetId)throw new Error('This target is already part of a whole-project total.');
    const members=await this.members(whole);
    if(members.some(value=>value.isGeneral))throw new Error('A General target is already in this whole-project total.');
    return{whole,item,preview:{before:computeWholeTarget(whole,members),after:computeWholeTarget(whole,[...members,this.memberInput(target,whole,'General')])}};
  }

  async previewAddGeneral(wholeTargetId:string,contractItemId:string){return (await this.addGeneral(wholeTargetId,contractItemId)).preview;}

  async addGeneralTarget(wholeTargetId:string,contractItemId:string):Promise<void>{
    const {whole,item,preview}=await this.addGeneral(wholeTargetId,contractItemId),now=new Date().toISOString();
    await this.db.withTransactionAsync(async()=>{
      await this.setMembership(item,whole,true,now);
      await this.wholeHistory(whole.id,'general_added',null,{itemId:item.id,name:item.name,usedBefore:preview.before.used,usedAfter:preview.after.used,allowedBefore:preview.before.allowed,allowedAfter:preview.after.allowed},now);
    });
  }

  async removeGeneralTarget(wholeTargetId:string,reason:string):Promise<void>{
    const whole=await this.openWhole(wholeTargetId);
    const member=(await this.members(whole)).find(value=>value.isGeneral);
    if(!member)throw new Error('No General target is in this whole-project total.');
    const why=validateContractReason(reason,'removing the General target from'),item=await this.contracts.item(member.itemId),now=new Date().toISOString();
    await this.db.withTransactionAsync(async()=>{
      await this.setMembership(item,whole,false,now,why);
      await this.wholeHistory(whole.id,'general_removed',why,{itemId:item.id,name:item.name},now);
    });
  }

  /* ── Linking a General target to one sub-project ── */

  private async generalTarget(itemId:string):Promise<Target>{
    const target=await this.target(itemId),project=await this.project(target.item.projectId);
    if(project.parent_project_id||!(await this.subProjects(project.id)).length)throw new Error('Only a General target of a project with sub-projects can be linked.');
    if(target.item.cancelledAt)throw new Error('This target is cancelled.');
    if(target.item.mergedIntoId)throw new Error('This General target is already linked.');
    if(!target.item.generalProjectId&&await this.db.getFirstAsync('SELECT 1 one FROM contract_general_moves WHERE general_item_id=? AND undone_at IS NULL',itemId))throw new Error('Part of this General target was moved to a sub-project. Undo those moves first.');
    return target;
  }

  /** The sub-project target a General one would merge into: same name and unit, preferring one already in a whole-project total. */
  private async mergeTarget(subProjectId:string,general:ContractItem):Promise<Target|null>{
    const matches=await this.matches(subProjectId,general.name,general.unitId);
    return matches.find(value=>value.item.wholeTargetId)??matches[0]??null;
  }

  async linkOptions(generalItemId:string):Promise<GeneralLinkOptions>{
    const {item,usage}=await this.generalTarget(generalItemId);
    const subProjects:GeneralLinkOptions['subProjects']=[];
    for(const sub of await this.subProjects(item.projectId)){
      const match=await this.mergeTarget(sub.id,item);
      let blockedReason:string|null=null;
      try{await this.linkPlan(generalItemId,sub.id);}catch(cause){blockedReason=cause instanceof Error?cause.message:'This sub-project cannot be chosen.';}
      subProjects.push({projectId:sub.id,name:sub.name,blockedReason,match:match?{itemId:match.item.id,quantity:match.item.quantity,used:match.usage.used}:null});
    }
    return{general:item,used:usage.used,subProjects};
  }

  private async linkPlan(generalItemId:string,subProjectId:string){
    const general=await this.generalTarget(generalItemId),g=general.item;
    const sub=(await this.subProjects(g.projectId)).find(value=>value.id===subProjectId);
    if(!sub)throw new Error('Choose a sub-project of this project.');
    const match=await this.mergeTarget(sub.id,g);
    const wholeId=match?.item.wholeTargetId??g.wholeTargetId??(await this.findWhole(g.projectId,match?.item.name??g.name,g.unitId))?.id??null;
    let whole=wholeId?await this.whole(wholeId):null;
    if(whole&&(whole.cancelledAt||whole.unitId!==g.unitId))whole=null;
    const members=whole?await this.members(whole):[];
    // The sub-project's place in the total is taken by a differently named target: the linked one cannot join.
    if(whole&&members.some(value=>value.projectId===sub.id&&value.itemId!==match?.item.id)){
      if(g.wholeTargetId===whole.id)throw new Error(`${sub.name} already has another target in the whole-project "${whole.name}" total.`);
      whole=null;
    }
    const joins=!!whole&&(match?match.item.wholeTargetId!==whole.id:g.wholeTargetId!==whole.id);
    // A finished total takes nothing new: the General target may not join it, nor be merged into one of its members from outside.
    if(whole?.status==='complete'&&(joins||(!!match&&g.wholeTargetId!==whole.id)))throw new Error(REOPEN_WHOLE_FIRST);
    // Merging into a member of another whole takes the General target out of its own, which changes that total too.
    const left=g.wholeTargetId&&g.wholeTargetId!==whole?.id?await this.whole(g.wholeTargetId):null;
    if(left?.status==='complete')throw new Error(REOPEN_WHOLE_FIRST);
    const leftMembers=left?await this.members(left):[];
    const leaves=left?{id:left.id,name:left.name,before:computeWholeTarget(left,leftMembers),after:computeWholeTarget(left,leftMembers.filter(value=>value.itemId!==g.id))}:null;
    const figures=(list:WholeMemberInput[])=>computeWholeTarget(whole!,list);
    const without=members.filter(value=>value.itemId!==g.id);
    const outcome=(mode:GeneralLinkMode):GeneralLinkOutcome=>{
      if(!match){
        const moved:WholeMemberInput|null=whole?{...this.memberInput(general,whole,sub.name),projectId:sub.id,label:sub.name,isGeneral:false}:null;
        return{location:{before:null,after:figuresOf(g.quantity,general.usage.used)},whole:whole?{before:figures(members),after:figures([...without,moved!])}:null};
      }
      const quantity=round6(match.usage.allowed+(mode==='extra'?g.quantity:0)),used=round6(match.usage.used+general.usage.used);
      const merged=whole?{...this.memberInput(match,whole,sub.name),quantity,used}:null;
      return{location:{before:figuresOf(match.usage.allowed,match.usage.used),after:figuresOf(quantity,used)},
        whole:whole?{before:figures(members),after:figures([...without.filter(value=>value.itemId!==match.item.id),merged!])}:null};
    };
    const preview:GeneralLinkPreview={
      kind:match?'merge':'move',subProjectId:sub.id,subProjectName:sub.name,
      general:{itemId:g.id,name:g.name,unitSymbol:g.unitSymbol,quantity:g.quantity,used:general.usage.used},
      target:match?{itemId:match.item.id,quantity:match.usage.allowed,used:match.usage.used,unitPriceUsd:match.item.unitPriceUsd,tracking:contractTrackingMode(match.item)}:null,
      whole:whole?{id:whole.id,name:whole.name,totalMode:whole.totalMode,joins}:null,leaves,
      outcomes:match?{extra:outcome('extra'),included:outcome('included')}:{move:outcome('move')},
    };
    return{general,sub,match,whole,left,joins,preview};
  }

  async previewGeneralLink(generalItemId:string,subProjectId:string):Promise<GeneralLinkPreview>{
    return (await this.linkPlan(generalItemId,subProjectId)).preview;
  }

  private async recordCount(itemId:string):Promise<number>{
    const row=await this.db.getFirstAsync<{n:number}>('SELECT (SELECT COUNT(*) FROM contract_item_adjustments WHERE contract_item_id=?)+(SELECT COUNT(*) FROM contract_item_site_entries WHERE contract_item_id=?) n',itemId,itemId);
    return row?.n??0;
  }

  /** The active loads recorded on a sub-project that count against a target. */
  private async subProjectLoads(itemId:string,subProjectId:string):Promise<string[]>{
    const rows=await this.db.getAllAsync<{id:string}>(`SELECT id FROM loads WHERE contract_item_id=? AND project_id=? AND COALESCE(status,'Active')='Active'
      UNION ALL SELECT id FROM quarry_purchases WHERE contract_item_id=? AND project_id=? AND COALESCE(status,'Active')='Active'`,itemId,subProjectId,itemId,subProjectId);
    return rows.map(row=>row.id);
  }

  async linkGeneral(generalItemId:string,subProjectId:string,merge?:'extra'|'included'):Promise<void>{
    const {general,sub,match,whole,left,joins}=await this.linkPlan(generalItemId,subProjectId),g=general.item;
    if(match&&merge!=='extra'&&merge!=='included')throw new Error('Choose whether the old quantity is extra work or already included.');
    if(!match&&merge)throw new Error(`${sub.name} has no matching target, so there is nothing to merge with.`);
    const mode:GeneralLinkMode=match?merge!:'move';
    const record:LinkRecord={action:'linked',mode,generalItemId:g.id,subProjectId:sub.id,subProjectName:sub.name,targetItemId:match?.item.id??null,addedQuantity:mode==='extra'?g.quantity:0,
      previousWholeId:g.wholeTargetId??null,joinedWholeId:joins?whole!.id:null,
      loadsAtLink:match?await this.subProjectLoads(match.item.id,sub.id):[],recordsAtLink:await this.recordCount(g.id),datedLimit:true};
    const now=new Date().toISOString();
    await this.db.withTransactionAsync(async()=>{
      if(left)await this.saveWhole(left.id,'member_unlinked','unlinked',null,{itemId:g.id,name:g.name,subProjectName:'General'},now);
      if(!match){
        await this.db.runAsync('UPDATE contract_items SET project_id=?,general_project_id=?,whole_target_id=? WHERE id=?',sub.id,g.projectId,whole?.id??null,g.id);
      }else{
        await this.db.runAsync('UPDATE contract_items SET merged_into_id=?,whole_target_id=NULL WHERE id=?',match.item.id,g.id);
        // Rule 2. Extra work is not written into the stored limit: the history line below is the dated entry, counted from the link day only.
        if(joins)await this.db.runAsync('UPDATE contract_items SET whole_target_id=? WHERE id=?',whole!.id,match.item.id);
        await insertContractHistory(this.db,{contractItemId:match.item.id,kind:'edited',reason:null,details:{generalLink:record},createdAt:now});
        await this.saveItem(match.item.id,'general_linked',null,{quantity:match.item.quantity,limitAddedFrom:record.addedQuantity?localDateKey(new Date(now)):null,wholeTargetId:whole?.id??match.item.wholeTargetId??null,generalLink:record},now);
      }
      await insertContractHistory(this.db,{contractItemId:g.id,kind:'edited',reason:null,details:{generalLink:record},createdAt:now});
      await this.saveItem(g.id,'general_linked',null,{projectId:match?g.projectId:sub.id,generalProjectId:match?null:g.projectId,mergedIntoId:match?.item.id??null,wholeTargetId:match?null:whole?.id??null,generalLink:record},now);
      if(whole)await this.saveWhole(whole.id,'general_linked','linked',null,{generalLink:record},now);
    });
  }

  private async linkRecord(generalItemId:string):Promise<{record:LinkRecord;linkedAt:string}>{
    const rows=await this.db.getAllAsync<{details_json:string;created_at:string}>("SELECT details_json,created_at FROM contract_item_history WHERE contract_item_id=? AND kind='edited' ORDER BY created_at DESC,rowid DESC",generalItemId);
    for(const row of rows){
      const record=(JSON.parse(row.details_json) as {generalLink?:LinkRecord}).generalLink;
      if(record?.action==='linked'&&record.generalItemId===generalItemId)return{record,linkedAt:row.created_at};
    }
    throw new Error('This target was not linked from General.');
  }

  private async undoPlan(generalItemId:string){
    const general=await this.target(generalItemId),g=general.item;
    if(!g.mergedIntoId&&!g.generalProjectId)throw new Error('This target is not linked from General.');
    const {record,linkedAt}=await this.linkRecord(g.id);
    const moved=record.mode==='move',target=moved?general:await this.target(record.targetItemId!);
    let blockedReason:string|null=null;
    if((await this.subProjectLoads(target.item.id,record.subProjectId)).some(id=>!record.loadsAtLink.includes(id)))blockedReason=`Loads recorded under ${record.subProjectName} now count against this target, so the link cannot be undone.`;
    else if(moved&&await this.recordCount(g.id)>record.recordsAtLink)blockedReason=`Work was logged on this target under ${record.subProjectName}, so the link cannot be undone.`;
    else if(moved&&(await this.contracts.mergedIds(g.id)).length)blockedReason='Another General target is counted in this one. Undo that link first.';
    else if(!moved&&!record.datedLimit&&!(target.item.quantity-record.addedQuantity>0))blockedReason='The sub-project target is now smaller than the quantity this link added. Change its quantity first.';
    const mainId=moved?g.generalProjectId!:g.projectId;
    let restore=record.previousWholeId?await this.whole(record.previousWholeId):null;
    if(restore&&(restore.cancelledAt||(await this.members(restore)).some(value=>value.isGeneral&&value.itemId!==g.id)))restore=null;
    // Rule 3 (2026-12-15). Refused while a whole-project total the undo touches is finished: the target's, the General target's, the one it
    // would go back to, or the one the link joined (the same finishedTotal check as a move's undo).
    if(!blockedReason&&await this.finishedTotal([target.item.wholeTargetId,g.wholeTargetId,restore?.id,record.joinedWholeId??undefined]))blockedReason=REOPEN_WHOLE_FIRST;
    const wholeId=target.item.wholeTargetId??restore?.id??null;
    const whole=wholeId?await this.whole(wholeId):null;
    let figures:GeneralLinkOutcome['whole']=null;
    const restored=moved?general.usage.used:round6(target.usage.used-general.usage.used),quantity=round6(target.usage.allowed-record.addedQuantity);
    if(whole&&!whole.cancelledAt){
      const members=await this.members(whole),others=members.filter(value=>value.itemId!==g.id&&value.itemId!==target.item.id);
      const after=[...others];
      if(!moved&&record.joinedWholeId!==whole.id&&target.item.wholeTargetId===whole.id)after.push({...this.memberInput(target,whole,record.subProjectName),quantity,used:restored});
      if(restore?.id===whole.id)after.push({...this.memberInput(general,whole,'General'),projectId:mainId,isGeneral:true,used:general.usage.used,merged:false});
      figures={before:computeWholeTarget(whole,members),after:computeWholeTarget(whole,after)};
    }
    const preview:GeneralUndoPreview={
      mode:record.mode,linkedAt,subProjectName:record.subProjectName,blockedReason,general:{quantity:g.quantity,used:general.usage.used},
      location:{before:figuresOf(target.usage.allowed,target.usage.used),after:moved?null:figuresOf(quantity,restored)},whole:figures,
    };
    return{general,target,record,restore,preview};
  }

  async previewUndoGeneralLink(generalItemId:string):Promise<GeneralUndoPreview>{return (await this.undoPlan(generalItemId)).preview;}

  async undoGeneralLink(generalItemId:string,reason:string):Promise<void>{
    const {general,target,record,restore,preview}=await this.undoPlan(generalItemId),g=general.item;
    if(preview.blockedReason)throw new Error(preview.blockedReason);
    const why=validateContractReason(reason,'undoing the link of'),now=new Date().toISOString(),details={generalLink:{...record,action:'undone'}};
    const moved=record.mode==='move',joined=record.joinedWholeId;
    await this.db.withTransactionAsync(async()=>{
      if(moved){
        await this.db.runAsync('UPDATE contract_items SET project_id=general_project_id,general_project_id=NULL,whole_target_id=? WHERE id=?',restore?.id??null,g.id);
        if(g.wholeTargetId&&g.wholeTargetId!==restore?.id)await this.saveWhole(g.wholeTargetId,'general_unlinked','unlinked',why,details,now);
      }else{
        await this.db.runAsync('UPDATE contract_items SET merged_into_id=NULL,whole_target_id=? WHERE id=?',restore?.id??null,g.id);
        // Rule 2. A dated link never changed the stored limit, so undoing it only ends its entry from the undo day; an older one is taken off.
        const quantity=record.datedLimit?target.item.quantity:round6(target.item.quantity-record.addedQuantity);
        const leaves=!!joined&&target.item.wholeTargetId===joined;
        await this.db.runAsync('UPDATE contract_items SET quantity=?,whole_target_id=? WHERE id=?',quantity,leaves?null:target.item.wholeTargetId??null,target.item.id);
        await insertContractHistory(this.db,{contractItemId:target.item.id,kind:'edited',reason:why,details,createdAt:now});
        await this.saveItem(target.item.id,'general_unlinked',why,{quantity,wholeTargetId:leaves?null:target.item.wholeTargetId??null,...details},now);
        if(target.item.wholeTargetId&&target.item.wholeTargetId!==restore?.id)await this.saveWhole(target.item.wholeTargetId,'general_unlinked','unlinked',why,details,now);
      }
      await insertContractHistory(this.db,{contractItemId:g.id,kind:'edited',reason:why,details,createdAt:now});
      await this.saveItem(g.id,'general_unlinked',why,{projectId:g.generalProjectId??g.projectId,generalProjectId:null,mergedIntoId:null,wholeTargetId:restore?.id??null,...details},now);
      if(restore)await this.saveWhole(restore.id,'general_unlinked','unlinked',why,details,now);
    });
  }

  /* ── DEC-588. Moving a General target's used amount to sub-projects ── */

  /** A General target that can take part in moves: on a main project with sub-projects, live, and not linked the older way (DEC-586 (3a)). */
  private async movableGeneral(itemId:string):Promise<{general:Target;subs:ProjectRow[]}>{
    const general=await this.target(itemId),{item}=general,project=await this.project(item.projectId);
    const subs=project.parent_project_id?[]:await this.subProjects(project.id);
    if(!subs.length)throw new Error('Only a General target of a project with sub-projects can be moved.');
    if(item.cancelledAt)throw new Error('This target is cancelled.');
    if(item.mergedIntoId||item.generalProjectId)throw new Error('This General target is linked to a sub-project. Undo that link first.');
    return{general,subs};
  }

  private async moveRow(moveId:string):Promise<MoveRow>{
    const row=await this.db.getFirstAsync<MoveRow>('SELECT * FROM contract_general_moves WHERE id=?',moveId);
    if(!row)throw new Error('The move was not found.');
    return row;
  }

  /**
   * Why a standing move cannot be undone now, or null. Undo is refused once new loads count at the destination since the move, and while the
   * whole-project total of the destination or of the General target is finished (R3). Extra work never changed the stored limit, so undoing it
   * only stops counting it from the undo day.
   */
  private async undoBlock(row:MoveRow,dest:Target,subName:string,general:ContractItem):Promise<string|null>{
    if(row.undone_at)return null;
    const before=JSON.parse(row.loads_at_move_json) as string[];
    if((await this.subProjectLoads(dest.item.id,row.sub_project_id)).some(id=>!before.includes(id)))return`New loads have counted in ${subName} since this move. It can no longer be undone. Nothing was changed.`;
    if(await this.finishedTotal([dest.item.wholeTargetId,general.wholeTargetId]))return REOPEN_WHOLE_FIRST;
    return null;
  }

  /** DEC-588 R3. True when one of these whole-project totals is finished (and not cancelled). */
  private async finishedTotal(wholeTargetIds:readonly (string|undefined)[]):Promise<boolean>{
    for(const id of new Set(wholeTargetIds))if(id){const whole=await this.whole(id);if(!whole.cancelledAt&&whole.status==='complete')return true;}
    return false;
  }

  private async moveLine(row:MoveRow):Promise<GeneralMoveLine>{
    const dest=await this.target(row.target_item_id),sub=await this.project(row.sub_project_id),general=await this.contracts.item(row.general_item_id);
    return{id:row.id,subProjectId:row.sub_project_id,subProjectName:sub.name,targetItemId:row.target_item_id,targetName:dest.item.name,amount:row.amount,mode:row.mode,
      movedOn:row.moved_on,createdAt:row.created_at,createdTarget:row.created_target===1,undoneAt:row.undone_at,undoReason:row.undo_reason,blockedReason:await this.undoBlock(row,dest,sub.name,general)};
  }

  async generalMoveState(generalItemId:string):Promise<GeneralMoveState>{
    const {item,usage}=await this.target(generalItemId),project=await this.project(item.projectId);
    const subs=project.parent_project_id?[]:await this.subProjects(project.id);
    const usedOnly=subs.length>0&&!item.mergedIntoId&&!item.generalProjectId;
    const first=usedOnly?await this.db.getFirstAsync<{at:string|null}>('SELECT MIN(created_at) at FROM projects WHERE parent_project_id=?',project.id):null;
    const rows=await this.db.getAllAsync<MoveRow>('SELECT * FROM contract_general_moves WHERE general_item_id=? ORDER BY created_at DESC,rowid DESC',generalItemId);
    const moves:GeneralMoveLine[]=[];
    for(const row of rows)moves.push(await this.moveLine(row));
    const unmoved=round6(usage.used);
    return{usedOnly,unitSymbol:item.unitSymbol,usedAtFirst:round6(usage.used+usage.movedOut),moved:usage.movedOut,unmoved,storedQuantity:item.quantity,
      splitOn:first?.at?localDateKey(new Date(first.at)):null,
      moveBlockedReason:!usedOnly?'Only a General target of a project with sub-projects can be moved.':item.cancelledAt?'This target is cancelled.':unmoved>0?null:'Nothing left to move.',moves};
  }

  /** The General target's own whole-project total, else the one with its name and unit (DEC-588 (2)). */
  private async generalWhole(general:ContractItem):Promise<WholeTarget|null>{
    if(general.wholeTargetId){const own=await this.whole(general.wholeTargetId);if(!own.cancelledAt)return own;}
    return this.findWhole(general.projectId,general.name,general.unitId);
  }

  /** The whole-project total a move counts in, and whether the destination joins it; throws when the move must be refused. */
  private async moveWhole(general:ContractItem,dest:Target|null,sub:ProjectRow):Promise<{whole:WholeTarget|null;joins:boolean}>{
    const matching=await this.generalWhole(general);
    // R3. A finished total takes no move out of it: the General target's own total must be reopened first.
    if(await this.finishedTotal([general.wholeTargetId]))throw new Error(REOPEN_WHOLE_FIRST);
    if(dest?.item.wholeTargetId){
      const own=await this.whole(dest.item.wholeTargetId);
      if(matching&&own.id!==matching.id)throw new Error(`${dest.item.name} at ${sub.name} belongs to the whole-project "${own.name}" total, not "${matching.name}". The move is refused.`);
      // R3. Nor any move into it.
      if(own.status==='complete')throw new Error(REOPEN_WHOLE_FIRST);
      return{whole:own,joins:false};
    }
    if(!matching)return{whole:null,joins:false};
    if((await this.members(matching)).some(value=>value.projectId===sub.id))throw new Error(`${sub.name} already has another target in the whole-project "${matching.name}" total.`);
    if(matching.status==='complete')throw new Error(REOPEN_WHOLE_FIRST);
    return{whole:matching,joins:true};
  }

  private async moveChoice(general:ContractItem,target:Target,sub:ProjectRow):Promise<MoveTargetChoice>{
    const {item,usage}=target;
    let blockedReason:string|null=null;
    try{await this.moveWhole(general,target,sub);}catch(cause){blockedReason=cause instanceof Error?cause.message:'This target cannot take the move.';}
    return{itemId:item.id,name:item.name,quantity:usage.allowed,used:usage.used,percentUsed:usage.percentUsed,unitPriceUsd:item.unitPriceUsd,wholeTargetId:item.wholeTargetId??null,blockedReason};
  }

  async moveDestinations(generalItemId:string):Promise<MoveDestination[]>{
    const {general,subs}=await this.movableGeneral(generalItemId),g=general.item;
    const list:MoveDestination[]=[];
    for(const sub of subs){
      const targets:MoveTargetChoice[]=[];
      for(const target of await this.liveTargets(sub.id))if(target.item.unitId===g.unitId)targets.push(await this.moveChoice(g,target,sub));
      list.push({subProjectId:sub.id,name:sub.name,targets});
    }
    return list;
  }

  private async movePlan(generalItemId:string,draft:GeneralMoveDraft){
    const {general,subs}=await this.movableGeneral(generalItemId),g=general.item,unit=g.unitSymbol;
    const sub=subs.find(value=>value.id===draft.subProjectId);
    if(!sub)throw new Error('Choose a sub-project of this project.');
    const errors:string[]=[],unmoved=round6(general.usage.used);
    const candidates=(await this.liveTargets(sub.id)).filter(value=>value.item.unitId===g.unitId);
    let dest:Target|null=null,choices:MoveTargetChoice[]=[];
    if(draft.targetItemId){
      dest=candidates.find(value=>value.item.id===draft.targetItemId)??null;
      if(!dest)throw new Error(`Choose a target of ${sub.name} in ${unit}.`);
    }else if(candidates.length===1)dest=candidates[0]!;
    else if(candidates.length>1){
      for(const target of candidates)choices.push(await this.moveChoice(g,target,sub));
      errors.push(`Choose the target of ${sub.name} that counts this amount.`);
    }
    const choosing=choices.length>0;
    const {whole,joins}=choosing?{whole:null,joins:false}:await this.moveWhole(g,dest,sub);
    const checked=checkMoveAmount(draft.amount,unmoved,unit);
    if(!draft.amount.trim())errors.push('Enter the amount to move.');
    else if(checked.error)errors.push(checked.error);
    const amount=checked.amount;
    let createQuantity:number|null=null,createPrice:number|null=null,values:Awaited<ReturnType<SqliteContractQuantitiesRepository['checkedValues']>>|null=null;
    if(!dest&&!choosing){
      const typed=(draft.newTarget?.quantity??'').trim();
      createQuantity=typed?typedQuantity(typed):null;
      if(!typed)errors.push(`Enter the limit for ${sub.name}.`);
      else if(createQuantity===null)errors.push(`${sub.name}: the limit must be greater than zero.`);
      const priceText=(draft.newTarget?.unitPriceUsd??'').trim().replace(',','.');
      if(priceText&&!/^(\d+\.?\d*|\.\d+)$/.test(priceText))errors.push('Enter the price as a number, zero or more.');
      else createPrice=priceText?Number(priceText):null;
      if(createQuantity!==null){
        try{values=await this.contracts.checkedValues({name:g.name,unitId:g.unitId,quantity:String(createQuantity),unitPriceUsd:createPrice===null?'':String(createPrice),materialIds:g.materialIds,trackingMode:contractTrackingMode(g)});}
        catch(cause){errors.push(`${sub.name}: ${cause instanceof Error?cause.message:'the new target is not valid.'}`);}
      }
    }
    const price=dest?dest.item.unitPriceUsd:createPrice;
    const members=whole?await this.members(whole):[];
    const outcome=(mode:GeneralMoveMode):GeneralMoveOutcome=>{
      const base=dest?dest.usage.allowed:createQuantity!,quantity=limitAfterMove(base,amount!,mode),used=round6((dest?.usage.used??0)+amount!);
      let wholeFigures:GeneralMoveOutcome['whole']=null;
      if(whole){
        const after=members.map(value=>value.itemId===g.id?{...value,used:round6(value.used-amount!)}:dest&&value.itemId===dest.item.id?{...value,quantity,used}:value);
        if(joins)after.push(dest?{...this.memberInput(dest,whole,sub.name),quantity,used}:{itemId:'new_target',projectId:sub.id,label:sub.name,isGeneral:false,name:g.name,unitId:g.unitId,quantity,used,unitPriceUsd:price,status:'in_progress',completedOn:null,tracking:contractTrackingMode(g)});
        wholeFigures={before:computeWholeTarget(whole,members),after:computeWholeTarget(whole,after)};
      }
      return{general:{before:unmoved,after:round6(unmoved-amount!)},location:{before:dest?moveFigures(dest.usage.allowed,dest.usage.used):null,after:moveFigures(quantity,used)},whole:wholeFigures};
    };
    const ready=amount!==null&&!choosing&&(dest!==null||createQuantity!==null);
    const preview:GeneralMovePreview={
      ok:errors.length===0,errors,subProjectId:sub.id,subProjectName:sub.name,unitSymbol:unit,generalName:g.name,unmoved,amount,
      target:dest?{itemId:dest.item.id,name:dest.item.name,quantity:dest.usage.allowed,used:dest.usage.used,unitPriceUsd:dest.item.unitPriceUsd,only:candidates.length===1}:null,
      choices,creates:!dest&&!choosing?{name:g.name,quantity:createQuantity,unitPriceUsd:createPrice,materialNames:values?values.materialIds.map(id=>values!.materialNames.get(id)!):[],trackingMode:contractTrackingMode(g)}:null,
      whole:whole?{id:whole.id,name:whole.name,joins}:null,
      valueUsd:price===null||amount===null?null:Math.round(amount*price*100)/100,priceUsd:price,
      outcomes:ready?{included:outcome('included'),extra:outcome('extra')}:null,
    };
    return{preview,general,sub,dest,whole,joins,values,amount};
  }

  async previewGeneralMove(generalItemId:string,draft:GeneralMoveDraft):Promise<GeneralMovePreview>{
    return (await this.movePlan(generalItemId,draft)).preview;
  }

  /**
   * Rule 4 (2026-12-15). The check and the write run in one transaction, and a second call for the same General target while one is saving is
   * refused and writes nothing, so a double tap saves once only. Rule 1: after the write no day may leave General below zero.
   */
  async moveGeneral(generalItemId:string,draft:GeneralMoveDraft):Promise<GeneralMoveLine>{
    const release=this.hold(generalLockKey(generalItemId),GENERAL_BUSY);
    let id='';
    try{
      await this.db.withTransactionAsync(async()=>{id=await this.writeMove(generalItemId,draft);});
    }finally{release();}
    return this.moveLine(await this.moveRow(id));
  }

  /** Inside moveGeneral's transaction: the plan, its checks and every row of one move. Returns the move's id. */
  private async writeMove(generalItemId:string,draft:GeneralMoveDraft):Promise<string>{
    const {preview,general,sub,dest,whole,joins,values,amount}=await this.movePlan(generalItemId,draft),g=general.item;
    if(!preview.ok)throw new Error(preview.errors.join(' '));
    if(draft.mode!=='included'&&draft.mode!=='extra')throw new Error('Choose Already included or Extra work.');
    const mode=draft.mode,id=makeId('general_move'),targetId=dest?.item.id??makeId('contract_item');
    const stamp=new Date(),now=stamp.toISOString(),movedOn=localDateKey(stamp);
    const loadsAtMove=dest?await this.subProjectLoads(dest.item.id,sub.id):[];
    // R2. Extra work is not written into the stored limit: the move row is the dated entry, and the limit counts it from the move day only.
    const limitFrom=dest?dest.usage.allowed:values!.quantity,limitTo=limitAfterMove(limitFrom,amount!,mode);
    if(!dest)await this.contracts.insertItem(targetId,sub.id,values!,now);
    const target=await this.contracts.item(targetId);
    if(joins)await this.setMembership(target,whole!,true,now);
    await this.db.runAsync(`INSERT INTO contract_general_moves (id,general_item_id,target_item_id,sub_project_id,amount,mode,moved_on,created_target,joined_whole_id,loads_at_move_json,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`,id,g.id,targetId,sub.id,amount!,mode,movedOn,dest?0:1,joins?whole!.id:null,JSON.stringify(loadsAtMove),now);
    const record={action:'moved',moveId:id,generalItemId:g.id,targetItemId:targetId,targetName:target.name,subProjectId:sub.id,subProjectName:sub.name,amount,mode,createdTarget:!dest,limit:{from:limitFrom,to:limitTo},joinedWholeId:joins?whole!.id:null};
    await insertContractHistory(this.db,{contractItemId:g.id,kind:'edited',reason:null,details:{generalMove:record},createdAt:now});
    await this.saveItem(g.id,'general_moved',null,{generalMove:record},now);
    await insertContractHistory(this.db,{contractItemId:targetId,kind:'edited',reason:null,details:{generalMove:record},createdAt:now});
    await this.saveItem(targetId,'general_moved',null,{generalMove:record},now);
    await this.contracts.enqueue('contractGeneralMove',id,{id,generalItemId:g.id,targetItemId:targetId,subProjectId:sub.id,amount,mode,movedOn,createdTarget:!dest,joinedWholeId:joins?whole!.id:null,loadsAtMove,createdAt:now},now);
    if(whole)await this.saveWhole(whole.id,'general_moved','general_moved',null,{generalMove:record},now);
    // Rule 1. No day from the move day on may leave General below zero.
    await this.contracts.assertMovesCovered(g.id,movedOn);
    return id;
  }

  private async undoMovePlan(moveId:string){
    const row=await this.moveRow(moveId);
    if(row.undone_at)throw new Error('This move is already undone.');
    const move=await this.moveLine(row),general=await this.target(row.general_item_id),dest=await this.target(row.target_item_id);
    const limitTo=row.mode==='extra'?round6(dest.usage.allowed-row.amount):dest.usage.allowed,usedTo=round6(dest.usage.used-row.amount);
    const others=await this.db.getFirstAsync('SELECT 1 one FROM contract_general_moves WHERE target_item_id=? AND id<>? AND undone_at IS NULL',dest.item.id,row.id);
    // A target that joined a total only because of this move leaves it again; one the move created keeps its place and its typed limit.
    const leaves=!!row.joined_whole_id&&row.created_target===0&&dest.item.wholeTargetId===row.joined_whole_id&&!others;
    const wholeId=dest.item.wholeTargetId??general.item.wholeTargetId??null,whole=wholeId?await this.whole(wholeId):null;
    let figures:GeneralMoveUndoPreview['whole']=null;
    if(whole&&!whole.cancelledAt){
      const members=await this.members(whole);
      const after=members.flatMap(value=>value.itemId===general.item.id?[{...value,used:round6(value.used+row.amount)}]:value.itemId===dest.item.id?(leaves?[]:[{...value,quantity:limitTo,used:usedTo}]):[value]);
      figures={before:computeWholeTarget(whole,members),after:computeWholeTarget(whole,after)};
    }
    const preview:GeneralMoveUndoPreview={move,blockedReason:move.blockedReason,general:{before:round6(general.usage.used),after:round6(general.usage.used+row.amount)},
      location:{before:moveFigures(dest.usage.allowed,dest.usage.used),after:moveFigures(limitTo,usedTo)},whole:figures};
    return{row,preview,general,dest,whole:whole&&!whole.cancelledAt?whole:null,leaves,limitTo};
  }

  async previewUndoGeneralMove(moveId:string):Promise<GeneralMoveUndoPreview>{return (await this.undoMovePlan(moveId)).preview;}

  /**
   * Rule 4 (2026-12-15). Check and write in one transaction; the UPDATE takes only a move not yet undone, and a second call writes nothing.
   * It takes the same lock as moveGeneral (the General target's id), so a move and an undo of one General target never run at once.
   */
  async undoGeneralMove(moveId:string,reason:string):Promise<void>{
    const {general_item_id:generalItemId}=await this.moveRow(moveId);
    const release=this.hold(generalLockKey(generalItemId),GENERAL_BUSY);
    try{
      await this.db.withTransactionAsync(()=>this.writeUndo(moveId,reason));
    }finally{release();}
  }

  /** Inside undoGeneralMove's transaction. */
  private async writeUndo(moveId:string,reason:string):Promise<void>{
    const {row,preview,general,dest,whole,leaves,limitTo}=await this.undoMovePlan(moveId);
    if(preview.blockedReason)throw new Error(preview.blockedReason);
    const why=validateContractReason(reason,'undoing the move of'),stamp=new Date(),now=stamp.toISOString();
    const record={action:'undone',moveId:row.id,generalItemId:row.general_item_id,targetItemId:row.target_item_id,targetName:dest.item.name,subProjectId:row.sub_project_id,subProjectName:preview.move.subProjectName,amount:row.amount,mode:row.mode,limit:{from:dest.usage.allowed,to:limitTo},leftWholeId:leaves?row.joined_whole_id:null};
    const undone=await this.db.runAsync('UPDATE contract_general_moves SET undone_at=?,undo_reason=? WHERE id=? AND undone_at IS NULL',now,why,row.id);
    if(!undone.changes)throw new Error('This move is already undone. Nothing was changed.');
    if(leaves&&whole)await this.setMembership(dest.item,whole,false,now,why);
    await insertContractHistory(this.db,{contractItemId:general.item.id,kind:'edited',reason:why,details:{generalMove:record},createdAt:now});
    await this.saveItem(general.item.id,'general_move_undone',why,{generalMove:record},now);
    await insertContractHistory(this.db,{contractItemId:dest.item.id,kind:'edited',reason:why,details:{generalMove:record},createdAt:now});
    await this.saveItem(dest.item.id,'general_move_undone',why,{generalMove:record},now);
    await this.contracts.enqueue('contractGeneralMove',row.id,{id:row.id,undoneAt:now,undoReason:why},now);
    if(whole)await this.saveWhole(whole.id,'general_move_undone','general_move_undone',why,{generalMove:record},now);
    // Rule 1. An undo only gives back to General, but it is checked the same way.
    await this.contracts.assertMovesCovered(general.item.id,localDateKey(stamp));
  }

  async targetContext(contractItemId:string):Promise<TargetWholeContext>{
    const item=await this.contracts.item(contractItemId),project=await this.project(item.projectId);
    const whole=item.wholeTargetId?await this.whole(item.wholeTargetId):null;
    const hasSubs=!project.parent_project_id&&(await this.subProjects(project.id)).length>0;
    const parent=item.mergedIntoId?await this.contracts.item(item.mergedIntoId):null;
    const generalIds=[...(item.generalProjectId?[item.id]:[]),...await this.contracts.mergedIds(item.id)];
    const links:TargetWholeContext['links']=[];
    for(const id of generalIds){
      const preview=await this.previewUndoGeneralLink(id),general=await this.contracts.item(id);
      links.push({generalItemId:id,name:general.name,mode:preview.mode,quantity:preview.general.quantity,used:preview.general.used,linkedAt:preview.linkedAt,blockedReason:preview.blockedReason});
    }
    const canLinkToSubProject=hasSubs&&!item.cancelledAt&&!item.mergedIntoId;
    const choices=canLinkToSubProject?(await this.linkOptions(item.id)).subProjects:[];
    const linkBlockedReason=choices.length&&choices.every(value=>value.blockedReason)?choices[0]!.blockedReason:null;
    return{
      whole:whole?{id:whole.id,name:whole.name}:null,
      generalState:item.mergedIntoId?'merged':item.generalProjectId?'moved':hasSubs?'general':null,
      mergedInto:parent?{id:parent.id,name:parent.name,projectId:parent.projectId}:null,
      canLinkToSubProject,linkBlockedReason,links,
    };
  }

  /* ── Finish, reopen, cancel ── */

  async previewFinishWhole(wholeTargetId:string){
    const card=await this.card(await this.openWhole(wholeTargetId));
    return{...card,open:card.figures.members.filter(value=>value.status!=='complete'),finished:card.figures.members.filter(value=>value.status==='complete')};
  }

  async finishWholeTarget(wholeTargetId:string,completedOn:string):Promise<WholeTarget>{
    const {whole,open,figures}=await this.previewFinishWhole(wholeTargetId),stamp=new Date(),now=stamp.toISOString();
    if(whole.status==='complete')throw new Error('This whole-project target is already finished.');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(completedOn)||Number.isNaN(Date.parse(completedOn))||new Date(completedOn).toISOString().slice(0,10)!==completedOn)throw new Error('Choose a valid day.');
    if(completedOn>localDateKey(stamp))throw new Error('Choose today or a past day for the finish.');
    const finishes:ReturnType<typeof finishContractItem>[]=[];
    for(const member of open){const {item,usage}=await this.target(member.itemId);finishes.push(finishContractItem(item,usage,completedOn,stamp));}
    await this.db.withTransactionAsync(async()=>{
      for(const {item,entry} of finishes){
        await this.db.runAsync("UPDATE contract_items SET status='complete',completed_on=? WHERE id=?",completedOn,item.id);
        await insertContractHistory(this.db,{contractItemId:item.id,kind:entry.kind,reason:null,details:entry.details,createdAt:now});
        await this.saveItem(item.id,'finished',null,entry.details,now);
      }
      await this.db.runAsync("UPDATE contract_whole_targets SET status='complete',completed_on=? WHERE id=?",completedOn,wholeTargetId);
      await this.saveWhole(wholeTargetId,'finished','finished',null,{completedOn,used:figures.used,allowed:figures.allowed,itemIds:open.map(value=>value.itemId)},now);
    });
    return this.whole(wholeTargetId);
  }

  async reopenWholeTarget(wholeTargetId:string,reason:string,reopenItemIds:string[]=[]):Promise<WholeTarget>{
    const whole=await this.openWhole(wholeTargetId);
    if(whole.status!=='complete')throw new Error('This whole-project target is not finished.');
    const why=validateContractReason(reason,'reopening'),stamp=new Date(),now=stamp.toISOString();
    const members=await this.members(whole),reopens:ReturnType<typeof reopenContractItem>[]=[];
    for(const id of new Set(reopenItemIds)){
      if(!members.some(value=>value.itemId===id))throw new Error('Only targets of this whole-project total can be reopened here.');
      reopens.push(reopenContractItem(await this.contracts.item(id),why,stamp));
    }
    await this.db.withTransactionAsync(async()=>{
      for(const {item,entry} of reopens){
        await this.db.runAsync("UPDATE contract_items SET status='in_progress',completed_on=NULL WHERE id=?",item.id);
        await insertContractHistory(this.db,{contractItemId:item.id,kind:entry.kind,reason:entry.reason,details:entry.details,createdAt:now});
        await this.saveItem(item.id,'reopened',why,entry.details,now);
      }
      await this.db.runAsync("UPDATE contract_whole_targets SET status='in_progress',completed_on=NULL WHERE id=?",wholeTargetId);
      await this.saveWhole(wholeTargetId,'reopened','reopened',why,{previousCompletedOn:whole.completedOn,itemIds:reopens.map(value=>value.item.id)},now);
    });
    return this.whole(wholeTargetId);
  }

  async cancelWholeTarget(wholeTargetId:string,reason:string):Promise<WholeTarget>{
    const whole=await this.openWhole(wholeTargetId),why=validateContractReason(reason,'cancelling'),now=new Date().toISOString();
    // Cancelled sub-project targets lose the link too; nothing else about any of them changes.
    const rows=await this.db.getAllAsync<{id:string}>('SELECT id FROM contract_items WHERE whole_target_id=? ORDER BY rowid',wholeTargetId);
    await this.db.withTransactionAsync(async()=>{
      for(const {id} of rows)await this.setMembership(await this.contracts.item(id),whole,false,now,why);
      await this.db.runAsync('UPDATE contract_whole_targets SET cancelled_at=?,cancellation_reason=? WHERE id=?',now,why,wholeTargetId);
      await this.saveWhole(wholeTargetId,'cancelled','cancelled',why,{itemIds:rows.map(row=>row.id)},now);
    });
    return this.whole(wholeTargetId);
  }
}
