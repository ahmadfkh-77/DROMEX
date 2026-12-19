import type {SQLiteDatabase} from 'expo-sqlite';

import {
  applyContractItemEdit,contractTrackingMode,finishContractItem,reopenContractItem,validateContractReason,type ContractItem,type ContractItemDraft,type ContractUsage,
} from '../../domain/contractQuantities';
import {localDateKey} from '../../domain/fuel';
import {
  alreadyInTotal,computeWholeTarget,REOPEN_WHOLE_FIRST,sameNameFirst,sameTargetName,targetDetail,targetLabel,typedQuantity,
  type WholeHistoryKind,type WholeMemberInput,type WholeTarget,type WholeTargetDraft,type WholeTotalMode,
} from '../../domain/wholeTargets';
import type {ContractMaterial} from './ContractQuantitiesRepository';
import {insertContractHistory} from './contractLinks';
import {SqliteContractQuantitiesRepository} from './SqliteContractQuantitiesRepository';
import type {
  TargetLinkOffer,TargetWholeContext,WholeCard,WholeDetail,WholeFormLocation,WholeHistoryLine,WholeLinkCandidate,WholeLinkInput,WholeLinkOption,WholeLinkPreview,
  WholeModePreview,WholePreview,WholeTargetRepository,WholeTargetRow,WholeUnlinkedSub,WholeView,
} from './WholeTargetRepository';

type WholeRow={id:string;project_id:string;name:string;unit_id:string;unit_symbol:string;total_mode:WholeTotalMode;set_quantity:number|null;status:'in_progress'|'complete';completed_on:string|null;cancelled_at:string|null};
type ProjectRow={id:string;name:string;parent_project_id:string|null;created_at?:string};
type Target={item:ContractItem;usage:ContractUsage;materials:ContractMaterial[]};
const makeId=(prefix:string)=>`${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,9)}`;
const round6=(value:number)=>Math.round(value*1e6)/1e6;
const clean=(text:string)=>text.trim().replace(/\s+/g,' ');
const wholeFromRow=(row:WholeRow):WholeTarget=>({id:row.id,projectId:row.project_id,name:row.name,unitId:row.unit_id,unitSymbol:row.unit_symbol,totalMode:row.total_mode,setQuantity:row.set_quantity,status:row.status,completedOn:row.completed_on,cancelledAt:row.cancelled_at});

/**
 * Whole-project Quantity Targets (DEC-586) on SQLite. Totals are never stored: they are read from the member targets every time. Every
 * change writes its history lines and a sync_outbox entry for every changed row in one transaction. No load is ever rewritten.
 */
export class SqliteWholeTargetRepository implements WholeTargetRepository{
  private readonly contracts:SqliteContractQuantitiesRepository;
  /** DEC-590. Link writes run one after another, so a double tap is checked again after the first has saved and is then refused. */
  private queue:Promise<unknown>=Promise.resolve();
  constructor(private readonly db:SQLiteDatabase){this.contracts=new SqliteContractQuantitiesRepository(db);}

  /* ── Reading ── */

  private async project(projectId:string):Promise<ProjectRow>{
    const row=await this.db.getFirstAsync<ProjectRow>('SELECT id,name,parent_project_id FROM projects WHERE id=?',projectId);
    if(!row)throw new Error('Select a project that exists.');
    return row;
  }

  private subProjects(projectId:string):Promise<ProjectRow[]>{
    return this.db.getAllAsync<ProjectRow>('SELECT id,name,parent_project_id,created_at FROM projects WHERE parent_project_id=? AND is_archived=0 ORDER BY name COLLATE NOCASE,rowid',projectId);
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
    const {item,usage,materials}=await this.contracts.row(await this.contracts.item(itemId));
    return{item,usage,materials};
  }

  /** The live targets of one project, oldest first: not cancelled. */
  private async liveTargets(projectId:string):Promise<Target[]>{
    const rows=await this.db.getAllAsync<{id:string}>('SELECT id FROM contract_items WHERE project_id=? AND cancelled_at IS NULL ORDER BY created_at,rowid',projectId);
    const targets:Target[]=[];
    for(const {id} of rows)targets.push(await this.target(id));
    return targets;
  }

  private memberInput(target:Target,label:string):WholeMemberInput{
    const {item,usage}=target;
    return{itemId:item.id,projectId:item.projectId,label,name:item.name,unitId:item.unitId,quantity:usage.allowed,used:usage.used,
      unitPriceUsd:item.unitPriceUsd,status:item.status,completedOn:item.completedOn,tracking:contractTrackingMode(item),cancelled:!!item.cancelledAt};
  }

  private async labelOf(projectId:string):Promise<string>{
    return (await this.project(projectId)).name;
  }

  /** The members of a whole-project target: sub-project targets, by sub-project name. An archived (removed) sub-project is left out (DEC-591). */
  private async members(whole:WholeTarget):Promise<WholeMemberInput[]>{
    const rows=await this.db.getAllAsync<{id:string}>(`SELECT i.id FROM contract_items i JOIN projects p ON p.id=i.project_id
      WHERE i.whole_target_id=? AND i.cancelled_at IS NULL AND p.is_archived=0 ORDER BY p.name COLLATE NOCASE,i.rowid`,whole.id);
    const members:WholeMemberInput[]=[];
    for(const {id} of rows){const target=await this.target(id);members.push(this.memberInput(target,await this.labelOf(target.item.projectId)));}
    return members;
  }

  private async card(whole:WholeTarget):Promise<WholeCard>{
    return{whole,figures:computeWholeTarget(whole,await this.members(whole))};
  }

  async getWholeView(projectId:string):Promise<WholeView>{
    const subs=await this.subProjects(projectId);
    const rowsOf=async(id:string,name:string):Promise<WholeTargetRow[]>=>(await this.contracts.listProject(id)).rows.map(row=>({...row,projectId:id,subProjectName:name,wholeTargetId:row.item.wholeTargetId??null}));
    const subProjects:WholeView['subProjects']=[];
    for(const sub of subs)subProjects.push({projectId:sub.id,name:sub.name,rows:await rowsOf(sub.id,sub.name)});
    const wholes=await this.wholes(projectId),cards:WholeCard[]=[];
    for(const whole of wholes)if(!whole.cancelledAt)cards.push(await this.card(whole));
    return{
      hasSubProjects:subs.length>0,sum:cards.filter(value=>value.whole.totalMode==='sum'),set:cards.filter(value=>value.whole.totalMode==='set'),
      cancelled:wholes.filter(value=>value.cancelledAt),subProjects,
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
    // DEC-590 (E). Every way in is checked here, so no caller can put a target in two totals or two targets of one sub-project in one.
    if(join){const refusal=await this.joinRefusal(item,whole);if(refusal)throw new Error(refusal);}
    await this.db.runAsync('UPDATE contract_items SET whole_target_id=? WHERE id=?',join?whole.id:null,item.id);
    const action=join?'linked':'unlinked',subProjectName=await this.labelOf(item.projectId);
    const label=targetLabel(item.name,(await this.target(item.id)).materials.map(value=>value.name),item.unitSymbol);
    await insertContractHistory(this.db,{contractItemId:item.id,kind:'edited',reason,details:{wholeTarget:{action,id:whole.id,name:whole.name}},createdAt:now});
    await this.saveItem(item.id,`whole_${action}`,reason,{wholeTargetId:join?whole.id:null},now);
    await this.saveWhole(whole.id,`member_${action}`,action,reason,{itemId:item.id,name:item.name,label,subProjectName},now);
  }

  /** DEC-590 (E). Why a target cannot join a whole-project total, or null. */
  private async joinRefusal(item:ContractItem,whole:WholeTarget):Promise<string|null>{
    if(whole.cancelledAt)return 'This whole-project target is cancelled.';
    if(whole.status==='complete')return REOPEN_WHOLE_FIRST;
    if(item.cancelledAt)return 'A cancelled target cannot be linked.';
    if(item.wholeTargetId)return alreadyInTotal(item.wholeTargetId===whole.id?whole.name:(await this.whole(item.wholeTargetId)).name);
    const sub=await this.project(item.projectId);
    if(sub.parent_project_id!==whole.projectId)return 'Only a target of one of this project\'s sub-projects can be linked.';
    if(item.unitId!==whole.unitId)return `${item.name} is in ${item.unitSymbol} and ${whole.name} is in ${whole.unitSymbol}. Units are never converted.`;
    const taken=await this.db.getFirstAsync<{name:string}>('SELECT name FROM contract_items WHERE whole_target_id=? AND project_id=? AND cancelled_at IS NULL AND id<>? LIMIT 1',whole.id,item.projectId,item.id);
    if(taken)return `${sub.name} already has ${taken.name} in ${whole.name} total. A whole-project target holds one target from each sub-project.`;
    return null;
  }

  private serial<T>(action:()=>Promise<T>):Promise<T>{
    const run=this.queue.then(action,action);
    this.queue=run.catch(()=>undefined);
    return run;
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
      const {target,taken}=await this.memberFor(sub.id,name,unitId,wholeTargetId);
      // A same-name target already in another total is not "another name": it is reported as taken, and only the rest are counted.
      const otherTargets=target?0:(await this.liveTargets(sub.id)).filter(value=>value.item.unitId===unitId&&!sameTargetName(value.item.name,name)).length;
      let takenBy:WholeFormLocation['taken']=null;
      if(!target&&taken){
        const first=(await this.matches(sub.id,name,unitId))[0]!;
        takenBy={name:first.item.name,wholeName:(await this.whole(first.item.wholeTargetId!)).name};
      }
      const linked=!!target&&!!wholeTargetId&&target.item.wholeTargetId===wholeTargetId;
      locations.push({subProjectId:sub.id,name:sub.name,match:target?{itemId:target.item.id,name:target.item.name,label:targetLabel(target.item.name,target.materials.map(value=>value.name),target.item.unitSymbol),
        quantity:target.item.quantity,used:target.usage.used,unitPriceUsd:target.item.unitPriceUsd,editNeedsReason:await this.contracts.editNeedsReason(target.item.id),linked}:null,otherTargets,taken:takenBy});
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
    const links:(WholePreview['links'][number]&{item:ContractItem})[]=[];
    let assigned=0,used=0;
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
      const {target:found,taken}=await this.memberFor(sub.id,name,draft.unitId,wholeTargetId);
      // A same-name target in no total joins only when "Link it when I save" was ticked for it; never by itself (Owner, 2026-12-15).
      const member=!!found&&!!existing&&found.item.wholeTargetId===existing.id;
      const chosen=!!found&&!member&&entry?.itemId===found.item.id;
      const target=member||chosen?found:null;
      if(entry?.itemId&&!member&&!chosen){errors.push(`${sub.name}: that target cannot be linked from this form. Use Link on the whole-project target page.`);continue;}
      if(target){
        const {item,usage}=target;
        if(item.unitId!==draft.unitId)continue;
        const to=quantity??item.quantity,priceTo=price===undefined?item.unitPriceUsd:price;
        if(to!==item.quantity||priceTo!==item.unitPriceUsd){
          const reason=clean(entry?.reason??'')||null;
          if(!reason&&await this.contracts.editNeedsReason(item.id))errors.push(`${sub.name}: enter the reason for the change.`);
          changes.push({itemId:item.id,subProjectName:sub.name,name:item.name,quantity:{from:item.quantity,to},unitPriceUsd:{from:item.unitPriceUsd,to:priceTo},used:usage.used,reason,target});
        }
        if(!existing||item.wholeTargetId!==existing.id)links.push({itemId:item.id,subProjectName:sub.name,label:targetLabel(item.name,target.materials.map(value=>value.name),item.unitSymbol),quantity:to,used:usage.used,item});
        assigned+=to;used+=usage.used;
      }else if(quantity!==null){
        if(taken){errors.push(`${sub.name}: its "${name}" target is already part of another whole-project total.`);continue;}
        // DEC-590 (H). A sub-project with any target in this unit gets no new one from this form: the Owner chooses one with Link instead.
        if((await this.liveTargets(sub.id)).some(value=>value.item.unitId===draft.unitId)){errors.push(`${sub.name} already has a target in ${unit?.symbol??'this unit'}. Use Link on the whole-project target page to choose it; no new target is created.`);continue;}
        if(!draft.newTargets){errors.push('Choose how used is tracked and the materials for the new sub-project targets.');continue;}
        try{
          const values=await this.contracts.checkedValues({name,unitId:draft.unitId,quantity:String(quantity),unitPriceUsd:price==null?'':String(price),materialIds:draft.newTargets.materialIds,trackingMode:draft.newTargets.trackingMode});
          creates.push({id:makeId('contract_item'),values,subProjectId:sub.id,subProjectName:sub.name,name:values.name,unitSymbol:values.unitSymbol,quantity:values.quantity,unitPriceUsd:values.unitPriceUsd,
            materialIds:values.materialIds,materialNames:values.materialIds.map(id=>values.materialNames.get(id)!),trackingMode:values.trackingMode});
          assigned+=values.quantity;
        }catch(cause){errors.push(`${sub.name}: ${cause instanceof Error?cause.message:'the new target is not valid.'}`);}
      }
    }
    // Owner rule (DEC-590 amendment, review fixes 5): a finished total takes no rename, total change, quantity or price change, or new
    // member until it is reopened.
    const editsTotal=!!existing&&(name!==existing.name||setQuantity!==existing.setQuantity);
    if(existing?.status==='complete'&&(creates.length||links.length||changes.length||editsTotal))errors.push(REOPEN_WHOLE_FIRST);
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

  /** DEC-590. Saves run one after another with every link write, and everything the preview checked is read again inside the transaction. */
  private save(projectId:string,draft:WholeTargetDraft,wholeTargetId?:string):Promise<WholeTarget>{
    return this.serial(()=>this.saveNow(projectId,draft,wholeTargetId));
  }

  private async saveNow(projectId:string,draft:WholeTargetDraft,wholeTargetId?:string):Promise<WholeTarget>{
    const {preview,existing,setQuantity,reason,creates,changes,links}=await this.plan(projectId,draft,wholeTargetId);
    if(!preview.ok)throw new Error(preview.errors.join(' '));
    const renamed=!!existing&&(preview.name!==existing.name||setQuantity!==existing.setQuantity);
    if(existing&&!renamed&&!creates.length&&!changes.length&&!links.length)throw new Error('There is nothing to change.');
    const id=existing?.id??makeId('whole_target'),stamp=new Date(),now=stamp.toISOString();
    await this.db.withTransactionAsync(async()=>{
      if(existing){
        const current=await this.openWhole(existing.id);
        if(current.name!==existing.name||current.setQuantity!==existing.setQuantity||current.status!==existing.status)throw new Error('This whole-project target changed since the form was checked. Check it again.');
      }
      if(await this.findWhole(projectId,preview.name,draft.unitId,existing?.id))throw new Error(`There is already a whole-project target "${preview.name}" in this unit.`);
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
        const fresh=await this.contracts.item(change.itemId);
        if(fresh.cancelledAt||fresh.quantity!==change.quantity.from||fresh.unitPriceUsd!==change.unitPriceUsd.from)throw new Error(`${change.subProjectName}: ${change.name} changed since the form was checked. Check it again.`);
        const {item,entry}=applyContractItemEdit(fresh,{quantity:change.quantity.to,unitPriceUsd:change.unitPriceUsd.to},{hasHistory:await this.contracts.editNeedsReason(change.itemId),reason:change.reason??'',now:stamp});
        await this.db.runAsync('UPDATE contract_items SET quantity=?,unit_price_usd_cents=? WHERE id=?',item.quantity,item.unitPriceUsd==null?null:Math.round(item.unitPriceUsd*100),item.id);
        await insertContractHistory(this.db,{contractItemId:item.id,kind:'edited',reason:entry.reason,details:entry.details,createdAt:now});
        await this.saveItem(item.id,'edited',entry.reason,entry.details,now);
      }
      for(const line of creates){
        if((await this.liveTargets(line.subProjectId)).some(value=>value.item.unitId===draft.unitId))throw new Error(`${line.subProjectName} already has a target in ${preview.unitSymbol}. Use Link on the whole-project target page to choose it; no new target is created.`);
        await this.contracts.insertItem(line.id,line.subProjectId,line.values,now);
        await this.setMembership(await this.contracts.item(line.id),whole,true,now);
      }
      // Read again: setMembership refuses a target that joined another total since the preview, and the whole save rolls back.
      for(const link of links)await this.setMembership(await this.contracts.item(link.itemId),whole,true,now);
    });
    return this.whole(id);
  }

  /* ── Total type ── */

  private async modeChange(wholeTargetId:string,to:WholeTotalMode,setText?:string){
    const whole=await this.openWhole(wholeTargetId);
    // Owner rule (DEC-590 amendment, bypass closures): a finished total keeps its type and set total until it is reopened.
    if(whole.status==='complete')throw new Error(REOPEN_WHOLE_FIRST);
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

  /** Runs one after another with every link, finish and save; the total is read again inside the transaction. */
  changeTotalMode(wholeTargetId:string,to:WholeTotalMode,input:{setQuantity?:string;reason:string}):Promise<WholeTarget>{
    return this.serial(()=>this.changeTotalModeNow(wholeTargetId,to,input));
  }

  private async changeTotalModeNow(wholeTargetId:string,to:WholeTotalMode,input:{setQuantity?:string;reason:string}):Promise<WholeTarget>{
    const {whole,setQuantity,preview}=await this.modeChange(wholeTargetId,to,input.setQuantity);
    const reason=preview.needsReason?validateContractReason(input.reason,'changing the total type of'):clean(input.reason)||null;
    const now=new Date().toISOString();
    await this.db.withTransactionAsync(async()=>{
      const current=await this.openWhole(wholeTargetId);
      if(current.status==='complete')throw new Error(REOPEN_WHOLE_FIRST);
      if(current.totalMode!==whole.totalMode||current.setQuantity!==whole.setQuantity)throw new Error('This whole-project target changed since it was checked. Check it again.');
      await this.db.runAsync('UPDATE contract_whole_targets SET total_mode=?,set_quantity=? WHERE id=?',to,setQuantity,wholeTargetId);
      await this.saveWhole(wholeTargetId,'total_mode','total_mode',reason,{from:whole.totalMode,to,allowedBefore:preview.before.allowed,allowedAfter:preview.after.allowed,used:preview.before.used},now);
    });
    return this.whole(wholeTargetId);
  }

  async targetContext(contractItemId:string):Promise<TargetWholeContext>{
    const item=await this.contracts.item(contractItemId);
    const whole=item.wholeTargetId?await this.whole(item.wholeTargetId):null;
    return{whole:whole?{id:whole.id,name:whole.name}:null};
  }

  /* ── Finish, reopen, cancel ── */

  async previewFinishWhole(wholeTargetId:string){
    const card=await this.card(await this.openWhole(wholeTargetId));
    return{...card,open:card.figures.members.filter(value=>value.status!=='complete'),finished:card.figures.members.filter(value=>value.status==='complete')};
  }

  /** DEC-590 (amendment, review fixes 4). Runs one after another with every link write; the members are read inside the transaction. */
  finishWholeTarget(wholeTargetId:string,completedOn:string):Promise<WholeTarget>{
    return this.serial(()=>this.finishNow(wholeTargetId,completedOn));
  }

  private async finishNow(wholeTargetId:string,completedOn:string):Promise<WholeTarget>{
    const stamp=new Date(),now=stamp.toISOString();
    if(!/^\d{4}-\d{2}-\d{2}$/.test(completedOn)||Number.isNaN(Date.parse(completedOn))||new Date(completedOn).toISOString().slice(0,10)!==completedOn)throw new Error('Choose a valid day.');
    if(completedOn>localDateKey(stamp))throw new Error('Choose today or a past day for the finish.');
    await this.db.withTransactionAsync(async()=>{
      const {whole,open,figures}=await this.previewFinishWhole(wholeTargetId);
      if(whole.status==='complete')throw new Error('This whole-project target is already finished.');
      const finishes:ReturnType<typeof finishContractItem>[]=[];
      for(const member of open){const {item,usage}=await this.target(member.itemId);finishes.push(finishContractItem(item,usage,completedOn,stamp));}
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

  /** DEC-590 (amendment, reopen serialised). Runs one after another with every whole-target write; the status and members are read inside the transaction, so a second tap is refused and writes nothing. */
  reopenWholeTarget(wholeTargetId:string,reason:string,reopenItemIds:string[]=[]):Promise<WholeTarget>{
    return this.serial(()=>this.reopenNow(wholeTargetId,reason,reopenItemIds));
  }

  private async reopenNow(wholeTargetId:string,reason:string,reopenItemIds:string[]):Promise<WholeTarget>{
    const why=validateContractReason(reason,'reopening'),stamp=new Date(),now=stamp.toISOString();
    let whole!:WholeTarget;
    const reopens:ReturnType<typeof reopenContractItem>[]=[];
    await this.db.withTransactionAsync(async()=>{
      whole=await this.openWhole(wholeTargetId);
      if(whole.status!=='complete')throw new Error('This whole-project target is not finished.');
      const members=await this.members(whole);
      for(const id of new Set(reopenItemIds)){
        if(!members.some(value=>value.itemId===id))throw new Error('Only targets of this whole-project total can be reopened here.');
        reopens.push(reopenContractItem(await this.contracts.item(id),why,stamp));
      }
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

  /** DEC-590 (amendment, review fixes 4). Runs one after another with every link write; the members are read inside the transaction. */
  cancelWholeTarget(wholeTargetId:string,reason:string):Promise<WholeTarget>{
    return this.serial(()=>this.cancelNow(wholeTargetId,reason));
  }

  private async cancelNow(wholeTargetId:string,reason:string):Promise<WholeTarget>{
    const why=validateContractReason(reason,'cancelling'),now=new Date().toISOString();
    await this.db.withTransactionAsync(async()=>{
      const whole=await this.openWhole(wholeTargetId);
      // Cancelled sub-project targets lose the link too; nothing else about any of them changes.
      const rows=await this.db.getAllAsync<{id:string}>('SELECT id FROM contract_items WHERE whole_target_id=? ORDER BY rowid',wholeTargetId);
      for(const {id} of rows)await this.setMembership(await this.contracts.item(id),whole,false,now,why);
      await this.db.runAsync('UPDATE contract_whole_targets SET cancelled_at=?,cancellation_reason=? WHERE id=?',now,why,wholeTargetId);
      await this.saveWhole(wholeTargetId,'cancelled','cancelled',why,{itemIds:rows.map(row=>row.id)},now);
    });
    return this.whole(wholeTargetId);
  }

  /* ── Linking one target at a time (DEC-590) ── */

  private candidate(target:Target,whole:{name:string},refusal:string|null):WholeLinkCandidate{
    const {item,usage,materials}=target,names=materials.map(value=>value.name);
    return{itemId:item.id,name:item.name,detail:targetDetail(names,item.unitSymbol),label:targetLabel(item.name,names,item.unitSymbol),quantity:usage.allowed,used:usage.used,sameName:sameTargetName(item.name,whole.name),refusal};
  }

  async listUnlinkedSubProjects(wholeTargetId:string):Promise<WholeUnlinkedSub[]>{
    const whole=await this.whole(wholeTargetId);
    if(whole.cancelledAt)return[];
    const members=await this.db.getAllAsync<{id:string;project_id:string}>('SELECT id,project_id FROM contract_items WHERE whole_target_id=? AND cancelled_at IS NULL ORDER BY rowid',whole.id);
    const linked=new Set(members.map(row=>row.project_id));
    const first=members[0]?await this.target(members[0].id):null;
    const newTargetTemplate=first?{trackingMode:contractTrackingMode(first.item),materialIds:first.materials.map(value=>value.id),materialNames:first.materials.map(value=>value.name)}:null;
    const result:WholeUnlinkedSub[]=[];
    for(const sub of await this.subProjects(whole.projectId)){
      if(linked.has(sub.id))continue;
      const inUnit=(await this.liveTargets(sub.id)).filter(value=>value.item.unitId===whole.unitId);
      const candidates:WholeLinkCandidate[]=[];
      for(const target of inUnit)candidates.push(this.candidate(target,whole,target.item.wholeTargetId?alreadyInTotal((await this.whole(target.item.wholeTargetId)).name):null));
      result.push({subProjectId:sub.id,name:sub.name,addedOn:sub.created_at?localDateKey(new Date(sub.created_at)):'',candidates:sameNameFirst(candidates,value=>value.name,whole.name),newTargetTemplate});
    }
    return result;
  }

  private async linkPlan(wholeTargetId:string,input:WholeLinkInput){
    const whole=await this.whole(wholeTargetId),errors:string[]=[];
    const members=await this.members(whole),before=computeWholeTarget(whole,members);
    let joining:WholeMemberInput|null=null,item:ContractItem|null=null,target:WholeLinkPreview['target']=null;
    let create:{subProjectId:string;values:Awaited<ReturnType<SqliteContractQuantitiesRepository['checkedValues']>>}|null=null;
    if('itemId' in input&&!input.itemId)errors.push('Choose a target to link.');
    else if('itemId' in input){
      const found=await this.target(input.itemId),subProjectName=await this.labelOf(found.item.projectId);
      item=found.item;
      const refusal=await this.joinRefusal(found.item,whole);
      if(refusal)errors.push(refusal);else joining=this.memberInput(found,subProjectName);
      target={name:found.item.name,label:targetLabel(found.item.name,found.materials.map(value=>value.name),found.item.unitSymbol),quantity:found.usage.allowed,used:found.usage.used,subProjectName};
    }else{
      const sub=await this.project(input.subProjectId);
      if(sub.parent_project_id!==whole.projectId)errors.push('Only one of this project\'s sub-projects can be linked.');
      else if(whole.cancelledAt)errors.push('This whole-project target is cancelled.');
      else if(whole.status==='complete')errors.push(REOPEN_WHOLE_FIRST);
      // DEC-590 (C). Never a duplicate: a new target only where the sub-project has none in this unit at all.
      else if((await this.liveTargets(sub.id)).some(value=>value.item.unitId===whole.unitId))errors.push(`${sub.name} already has a target in ${whole.unitSymbol}. Choose it; no new target is created.`);
      else{
        try{
          const values=await this.contracts.checkedValues({name:input.create.name,unitId:whole.unitId,quantity:input.create.quantity,unitPriceUsd:input.create.unitPriceUsd??'',materialIds:input.create.materialIds,trackingMode:input.create.trackingMode});
          create={subProjectId:sub.id,values};
          joining={itemId:'new',projectId:sub.id,label:sub.name,name:values.name,unitId:whole.unitId,quantity:values.quantity,used:0,unitPriceUsd:values.unitPriceUsd,status:'in_progress',completedOn:null,tracking:values.trackingMode};
          target={name:values.name,label:targetLabel(values.name,values.materialIds.map(id=>values.materialNames.get(id)!),whole.unitSymbol),quantity:values.quantity,used:0,subProjectName:sub.name};
        }catch(cause){errors.push(cause instanceof Error?cause.message:'The new target is not valid.');}
      }
    }
    const after=joining&&!errors.length?computeWholeTarget(whole,[...members,joining]):null;
    const preview:WholeLinkPreview={ok:!errors.length,errors,whole,before,after,target};
    return{preview,item,create};
  }

  async previewLink(wholeTargetId:string,input:WholeLinkInput):Promise<WholeLinkPreview>{
    return (await this.linkPlan(wholeTargetId,input)).preview;
  }

  linkTarget(wholeTargetId:string,input:WholeLinkInput):Promise<WholeTarget>{
    return this.serial(async()=>{
      const {preview,item,create}=await this.linkPlan(wholeTargetId,input);
      if(!preview.ok)throw new Error(preview.errors.join(' '));
      const now=new Date().toISOString();
      await this.db.withTransactionAsync(async()=>{
        // Read again inside the transaction: setMembership refuses anything that changed since the preview.
        const whole=await this.whole(wholeTargetId);
        if(item){await this.setMembership(await this.contracts.item(item.id),whole,true,now);return;}
        if(!create)throw new Error('Choose a target to link.');
        if((await this.liveTargets(create.subProjectId)).some(value=>value.item.unitId===whole.unitId))throw new Error('This sub-project already has a target in this unit. Choose it; no new target is created.');
        const id=makeId('contract_item');
        await this.contracts.insertItem(id,create.subProjectId,create.values,now);
        await this.setMembership(await this.contracts.item(id),whole,true,now);
      });
      return this.whole(wholeTargetId);
    });
  }

  private async options(subProjectId:string,unitId:string,name:string,exceptItemId?:string):Promise<WholeLinkOption[]>{
    const sub=await this.project(subProjectId);
    if(!sub.parent_project_id)return[];
    const options:WholeLinkOption[]=[];
    for(const whole of await this.wholes(sub.parent_project_id)){
      if(whole.cancelledAt||whole.unitId!==unitId)continue;
      const card=await this.card(whole);
      const materials=new Set<string>();
      for(const member of card.figures.members)for(const material of (await this.target(member.itemId)).materials)materials.add(material.name);
      const taken=card.figures.members.find(member=>member.projectId===subProjectId&&member.itemId!==exceptItemId);
      const refusal=whole.status==='complete'?REOPEN_WHOLE_FIRST:taken?`${sub.name} already has ${taken.name} in ${whole.name} total.`:null;
      options.push({wholeTargetId:whole.id,name:whole.name,detail:targetDetail([...materials],whole.unitSymbol),allowed:card.figures.allowed,unitSymbol:whole.unitSymbol,sameName:sameTargetName(whole.name,name),refusal});
    }
    return sameNameFirst(options,value=>value.name,name);
  }

  async targetLinkOffer(contractItemId:string):Promise<TargetLinkOffer>{
    const item=await this.contracts.item(contractItemId);
    if(item.wholeTargetId){const whole=await this.whole(item.wholeTargetId);return{linked:{id:whole.id,name:whole.name},canLink:false,options:[]};}
    const sub=await this.project(item.projectId);
    if(!sub.parent_project_id||item.cancelledAt)return{linked:null,canLink:false,options:[]};
    return{linked:null,canLink:true,options:await this.options(sub.id,item.unitId,item.name,item.id)};
  }

  wholeTargetsForNewTarget(subProjectId:string,unitId:string,name:string):Promise<WholeLinkOption[]>{
    return this.options(subProjectId,unitId,name);
  }

  createTargetAndLink(subProjectId:string,draft:ContractItemDraft,wholeTargetId:string):Promise<ContractItem>{
    return this.serial(async()=>{
      const sub=await this.project(subProjectId);
      if(!sub.parent_project_id)throw new Error('Only a sub-project target can be added to a whole-project target.');
      const values=await this.contracts.checkedValues(draft),id=makeId('contract_item'),now=new Date().toISOString();
      await this.db.withTransactionAsync(async()=>{
        await this.contracts.insertItem(id,subProjectId,values,now);
        // Refused (and the new target rolled back) when the total is finished, in another unit, or already holds a target of this sub-project.
        await this.setMembership(await this.contracts.item(id),await this.whole(wholeTargetId),true,now);
      });
      return this.contracts.item(id);
    });
  }

  unlinkTarget(contractItemId:string,reason:string):Promise<WholeTarget>{
    return this.serial(async()=>{
      const item=await this.contracts.item(contractItemId);
      if(!item.wholeTargetId)throw new Error('This target is not part of a whole-project target.');
      const whole=await this.openWhole(item.wholeTargetId);
      if(whole.status==='complete')throw new Error(REOPEN_WHOLE_FIRST);
      const why=validateContractReason(reason,'unlinking'),now=new Date().toISOString();
      await this.db.withTransactionAsync(async()=>{await this.setMembership(item,whole,false,now,why);});
      return this.whole(whole.id);
    });
  }
}
