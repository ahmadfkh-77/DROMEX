import {accountVatFromRow,resolveVatRate,validateAccountVat} from '../../domain/accountVat';
import type {SQLiteDatabase} from 'expo-sqlite';
import {applyFuelLedger,fuelPriceFromStored,fuelPriceToStored,calculateFuelDelivery,calculateFuelFillCost,companySiteKey,describeFuelDestination,localDateKey,normalizeCompanySiteName,resolveFuelDestination,validateFuelPrice,validateGaugeLitres,validatePositiveLitres,type CompanySite,type FuelDestinationType,type FuelDeliveryDraft,type FuelFillDraft,type FuelGaugeDraft,type FuelMovement,type FuelOverview,type FuelPriceDraft,type FuelPriceRecord,type FuelSetup,type FuelType,type FuelCorrectionEntry,type FuelCorrectionChange,type FuelFillCorrectionDraft,type FuelDeliveryCorrectionDraft,type FuelSource,type FuelStation,type FuelStationDraft} from '../../domain/fuel';
import {batchLitresIssue,type BatchCorrectionChange,type BatchEditDraft,type BatchDetail,type StartDieselBatchesDraft,TankFillPreviewDraft,TankFillPreviewResult,DieselBatchOverview} from '../../domain/fuelBatches';
import {appendBatchHistory,updateOpeningBatchDetails,assertDeliveryDateAllowsBatch,batchTrackingStart,cancelBatchOfDelivery,cancelOpeningBatch,createDeliveryBatch,findBatch,loadAllocationInput,loadBatchOverview,previewFromState,recalculateDieselBatches,startTracking,syncBatchWithDelivery} from './dieselBatches';
import type {FuelRepository} from './FuelRepository';
import {insertClosure,reopenClosure} from './batchClosures';
import {projectNameSql,resolveRecordProject} from './projectPlace';
type Row={id:string;movement_type:'gauge'|'delivery'|'fill';fuel_type:FuelType|null;correction_history_json:string|null;confirmed_at:string;litres:number;previous_balance_litres:number|null;difference_litres:number|null;supplier_id:string|null;supplier_name:string|null;equipment_type:'machine'|'truck';equipment_id:string|null;truck_profile_id:string|null;equipment_name:string|null;project_id:string|null;project_name:string|null;destination_type?:FuelDestinationType|null;company_site_id?:string|null;company_site_name?:string|null;company_site_is_active?:number|null;fuel_source?:'tank'|'station'|null;fuel_station_id?:string|null;fuel_station_name?:string|null;batch_id?:string|null;ticket_number:string|null;odometer_reading:string|null;reason:string|null;notes:string|null;fuel_price_history_id:string|null;price_per_litre_usd_cents:number|null;price_override_reason:string|null;consumption_cost_usd_cents:number|null;subtotal_usd_cents:number|null;vat_rate_basis_points:number|null;vat_amount_usd_cents:number|null;final_total_usd_cents:number|null;payment_status:string;status:'Active'|'Cancelled';cancellation_reason:string|null;cancelled_at:string|null};
type PriceRow={id:string;fuel_type:FuelType|null;price_per_litre_usd_cents:number;effective_at:string;changed_by:string;reason:string|null;created_at:string};
type SiteRow={id:string;name:string;name_key:string;is_active:number;created_at:string;updated_at:string};
type StationRow={id:string;name:string;name_key:string;location:string|null;notes:string|null;is_active:number;created_at:string;updated_at:string};
// DEC-438. A site's name is read live through this join, so renaming a site never rewrites its fills.
const MOVEMENT_SELECT='SELECT f.*,s.name company_site_name,s.is_active company_site_is_active FROM fuel_movements f LEFT JOIN company_sites s ON s.id=f.company_site_id';
const id=(prefix='fuel')=>`${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,9)}`;const clean=(v:string)=>v.trim()||null;const cents=(value:number)=>Math.round(value*100);
function timestampForDate(input?:string):string{const value=input??localDateKey(new Date());if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||value>localDateKey(new Date()))throw new Error('Record date must be today or a valid past date.');const now=new Date(),[year=0,month=0,day=0]=value.split('-').map(Number),date=new Date(year,month-1,day,now.getHours(),now.getMinutes(),now.getSeconds(),now.getMilliseconds());if(localDateKey(date)!==value)throw new Error('Select a valid record date.');return date.toISOString();}
const parseCorrections=(value:string|null)=>{try{const parsed=JSON.parse(value??'[]');return Array.isArray(parsed)?parsed as FuelCorrectionEntry[]:[];}catch{return [];}};
const fromPriceRow=(r:PriceRow):FuelPriceRecord=>({id:r.id,fuelType:r.fuel_type??'diesel',pricePerLitreUsd:fuelPriceFromStored(r.price_per_litre_usd_cents),effectiveAt:r.effective_at,changedBy:r.changed_by,reason:r.reason,createdAt:r.created_at});
const fromStationRow=(r:StationRow):FuelStation=>({id:r.id,name:r.name,location:r.location,notes:r.notes,isActive:r.is_active===1,createdAt:r.created_at,updatedAt:r.updated_at});
const fromSiteRow=(r:SiteRow):CompanySite=>({id:r.id,name:r.name,isActive:r.is_active===1,createdAt:r.created_at,updatedAt:r.updated_at});
const rowDestination=(r:Row):FuelDestinationType=>r.destination_type??(r.project_id?'project':'unassigned');
const fromRow=(r:Row):Omit<FuelMovement,'balanceAfterLitres'>=>({id:r.id,type:r.movement_type,fuelType:r.fuel_type??'diesel',correctionHistory:parseCorrections(r.correction_history_json),confirmedAt:r.confirmed_at,litres:r.litres,previousBalanceLitres:r.previous_balance_litres,differenceLitres:r.difference_litres,supplierId:r.supplier_id,supplierName:r.supplier_name,equipmentType:r.equipment_type??'machine',equipmentId:(r.equipment_type??'machine')==='truck'?r.truck_profile_id:r.equipment_id,equipmentName:r.equipment_name,projectId:r.project_id,projectName:r.project_name,destinationType:r.movement_type==='fill'?rowDestination(r):null,companySiteId:r.company_site_id??null,companySiteName:r.company_site_name??null,companySiteIsActive:r.company_site_id?r.company_site_is_active===1:null,fuelSource:r.fuel_source??null,fuelStationId:r.fuel_station_id??null,fuelStationName:r.fuel_station_name??null,batchId:r.batch_id??null,ticketNumber:r.ticket_number,odometerReading:r.odometer_reading,reason:r.reason,notes:r.notes,fuelPriceHistoryId:r.fuel_price_history_id,pricePerLitreUsd:r.price_per_litre_usd_cents==null?null:fuelPriceFromStored(r.price_per_litre_usd_cents),priceOverrideReason:r.price_override_reason,consumptionCostUsd:r.consumption_cost_usd_cents==null?null:r.consumption_cost_usd_cents/100,subtotalUsd:r.subtotal_usd_cents==null?null:r.subtotal_usd_cents/100,vatRatePercent:r.vat_rate_basis_points==null?null:r.vat_rate_basis_points/100,vatAmountUsd:r.vat_amount_usd_cents==null?null:r.vat_amount_usd_cents/100,finalTotalUsd:r.final_total_usd_cents==null?null:r.final_total_usd_cents/100,paymentStatus:r.payment_status,status:r.status,cancellationReason:r.cancellation_reason,cancelledAt:r.cancelled_at});
export class SqliteFuelRepository implements FuelRepository{constructor(private readonly db:SQLiteDatabase){}
async getSetup():Promise<FuelSetup>{const[suppliers,machineRows,truckRows,projects,tax,prices,siteRows]=await Promise.all([this.db.getAllAsync<{id:string;name:string;phone:string|null;vat_mode:string|null;vat_rate_basis_points:number|null}>('SELECT id,name,phone,vat_mode,vat_rate_basis_points FROM suppliers WHERE is_active=1 ORDER BY name COLLATE NOCASE'),this.db.getAllAsync<{id:string;name:string;machine_type:string|null;identifier:string|null}>('SELECT id,name,machine_type,identifier FROM machine_profiles WHERE is_active=1 ORDER BY name COLLATE NOCASE'),this.db.getAllAsync<{id:string;plate:string;make_model:string|null;owner_name:string|null}>('SELECT id,plate,make_model,owner_name FROM truck_profiles WHERE is_active=1 ORDER BY plate COLLATE NOCASE'),this.db.getAllAsync<{id:string;name:string;location:string;start_date:string;end_date:string|null}>(`SELECT p.id,${projectNameSql('p')} name,p.location,p.start_date,p.end_date FROM projects p WHERE p.status='active' AND p.is_archived=0 ORDER BY ${projectNameSql('p')} COLLATE NOCASE`),this.db.getFirstAsync<{rate:number}>("SELECT vat_rate_basis_points rate FROM tax_settings WHERE id='tax'"),this.db.getAllAsync<PriceRow>('SELECT * FROM fuel_price_history ORDER BY effective_at DESC,created_at DESC'),this.db.getAllAsync<SiteRow>('SELECT * FROM company_sites ORDER BY is_active DESC,name_key,id')]);const stationRows=await this.db.getAllAsync<StationRow>('SELECT * FROM fuel_stations ORDER BY is_active DESC,name_key,id'),trackingStart=await batchTrackingStart(this.db);const history=prices.map(fromPriceRow),dieselHistory=history.filter(v=>v.fuelType==='diesel'),gasolineHistory=history.filter(v=>v.fuelType==='gasoline'),machines=machineRows.map(v=>({id:v.id,name:v.name,detail:[v.machine_type,v.identifier].filter(Boolean).join(' · ')||undefined})),trucks=truckRows.map(v=>({id:v.id,name:v.plate,detail:[v.make_model,v.owner_name].filter(Boolean).join(' · ')||undefined}));return{fuelStations:stationRows.map(fromStationRow),batchTracking:{started:trackingStart!=null,startedAt:trackingStart},suppliers:suppliers.map(v=>({id:v.id,name:v.name,detail:v.phone??undefined,vat:accountVatFromRow(v.vat_mode,v.vat_rate_basis_points)})),machines,trucks,equipment:[...machines,...trucks],projects:projects.map(v=>({id:v.id,name:v.name,detail:v.location,startDate:v.start_date,endDate:v.end_date})),companySites:siteRows.map(fromSiteRow),vatRatePercent:(tax?.rate??0)/100,currentFuelPrice:dieselHistory[0]??null,fuelPriceHistory:dieselHistory,fuelPrices:{diesel:{current:dieselHistory[0]??null,history:dieselHistory},gasoline:{current:gasolineHistory[0]??null,history:gasolineHistory}}};}
async getOverview():Promise<FuelOverview>{const rows=await this.db.getAllAsync<Row>(`${MOVEMENT_SELECT} ORDER BY f.confirmed_at ASC,f.created_at ASC,f.id ASC`);const applied=applyFuelLedger(rows.map(fromRow));const latestGauge=[...applied].reverse().find(v=>v.type==='gauge'&&v.status==='Active')??null;return{currentBalanceLitres:applied.at(-1)?.balanceAfterLitres??0,hasKnownBalance:latestGauge!=null,latestGauge,movements:[...applied].reverse()};}
async setCurrentPrice(draft:FuelPriceDraft):Promise<FuelPriceRecord>{const price=validateFuelPrice(draft.pricePerLitreUsd,true)!;const record=await this.insertPrice(price,clean(draft.reason),new Date().toISOString(),draft.fuelType??'diesel');await this.enqueue('fuelPrice',record.id,record);return record;}
async recordDelivery(draft:FuelDeliveryDraft){const setup=await this.getSetup(),litres=validatePositiveLitres(draft.litres),supplier=setup.suppliers.find(v=>v.id===draft.supplierId)??null,vatRate=resolveVatRate(validateAccountVat(draft.vat),setup.vatRatePercent),values=calculateFuelDelivery(litres,draft.pricePerLitreUsd,vatRate);if(values.finalTotalUsd!=null&&!supplier)throw new Error('Select a supplier for a priced fuel purchase.');if(draft.supplierId&&!supplier)throw new Error('Select a valid supplier or clear the supplier field.');const movementId=id(),createdAt=new Date().toISOString(),confirmedAt=timestampForDate(draft.recordDate),status=values.finalTotalUsd==null?'Unpriced':values.finalTotalUsd===0?'No Payment Due':'Unpaid';let priceRecord=values.pricePerLitreUsd!=null&&setup.currentFuelPrice&&fuelPriceToStored(setup.currentFuelPrice.pricePerLitreUsd)===fuelPriceToStored(values.pricePerLitreUsd)?setup.currentFuelPrice:null;await this.db.withTransactionAsync(async()=>{if(values.pricePerLitreUsd!=null&&draft.updateCurrentPrice&&!priceRecord)priceRecord=await this.insertPrice(values.pricePerLitreUsd,'Updated from confirmed fuel purchase.',createdAt);await this.db.runAsync(`INSERT INTO fuel_movements (id,movement_type,confirmed_at,litres,supplier_id,supplier_name,ticket_number,notes,fuel_price_history_id,price_per_litre_usd_cents,subtotal_usd_cents,vat_rate_basis_points,vat_amount_usd_cents,final_total_usd_cents,payment_status,created_at) VALUES (?,'delivery',?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,movementId,confirmedAt,litres,supplier?.id??null,supplier?.name??null,clean(draft.ticketNumber),clean(draft.notes),priceRecord?.id??null,values.pricePerLitreUsd==null?null:fuelPriceToStored(values.pricePerLitreUsd),values.subtotalUsd==null?null:cents(values.subtotalUsd),values.finalTotalUsd==null?null:Math.round(vatRate*100),values.vatAmountUsd==null?null:cents(values.vatAmountUsd),values.finalTotalUsd==null?null:cents(values.finalTotalUsd),status,createdAt);await createDeliveryBatch(this.db,{movementId,confirmedAt,litres,priceCents:values.pricePerLitreUsd==null?null:fuelPriceToStored(values.pricePerLitreUsd),invoiceNumber:clean(draft.ticketNumber),supplierId:supplier?.id??null,supplierName:supplier?.name??null});await recalculateDieselBatches(this.db,movementId);if(priceRecord&&priceRecord.id!==setup.currentFuelPrice?.id)await this.enqueue('fuelPrice',priceRecord.id,priceRecord);await this.enqueue('fuelMovement',movementId,{type:'delivery',...draft,litres,...values,fuelPriceHistoryId:priceRecord?.id??null,confirmedAt,enteredAt:createdAt});});return (await this.getOverview()).movements.find(v=>v.id===movementId)!;}
async recordFill(draft:FuelFillDraft){
  const setup=await this.getSetup(),litres=validatePositiveLitres(draft.litres),choices=draft.equipmentType==='truck'?setup.trucks:setup.machines,equipment=choices.find(v=>v.id===draft.equipmentId);
  if(!equipment)throw new Error(`Select a valid ${draft.equipmentType}.`);
  // DEC-505. A fill comes from the tank or from an outside station; a station fill needs an active saved station.
  const source:FuelSource=draft.fuelSource??'tank',fuelType=draft.fuelType??'diesel';
  const station=source==='station'?setup.fuelStations.find(v=>v.id===draft.stationId&&v.isActive)??null:null;
  if(source==='station'&&!station)throw new Error('Select a saved fuel station.');
  const destination=resolveFuelDestination(draft);
  const project=destination.projectId?setup.projects.find(v=>v.id===destination.projectId)??null:null;
  if(destination.projectId&&!project)throw new Error('Select a valid project. Only active projects can receive fuel.');
  if(project)await resolveRecordProject(this.db,project.id);
  if(project&&(draft.recordDate<(project.startDate??'')||(project.endDate&&draft.recordDate>project.endDate)))throw new Error('The record date must be within the selected project dates.');
  const site=destination.companySiteId?setup.companySites.find(v=>v.id===destination.companySiteId&&v.isActive)??null:null;
  if(destination.companySiteId&&!site)throw new Error('Select an active company site for this fuel destination.');
  const confirmedAt=timestampForDate(draft.recordDate);
  // A diesel tank fill after tracking started draws from batches: its price and cost come from the batch prices.
  const startedAt=await batchTrackingStart(this.db),tracked=source==='tank'&&fuelType==='diesel'&&startedAt!=null&&confirmedAt>=startedAt;
  let chosenBatchId:string|null=null;
  // A fill with no batch picked draws from the batch the owner chose to use first (Phase A); with none chosen it draws from the oldest open batch.
  if(tracked){const overview=await loadBatchOverview(this.db),wanted=draft.batchId?.trim()||overview?.usingBatchId||'';if(wanted){const chosen=overview?.batches.find(v=>v.id===wanted&&(v.status==='in_use'||v.status==='waiting'));if(!chosen)throw new Error('Choose an open diesel batch.');chosenBatchId=chosen.id;}}
  const values=tracked?{pricePerLitreUsd:null,consumptionCostUsd:null}:calculateFuelFillCost(litres,draft.pricePerLitreUsd),current=setup.currentFuelPrice,isOverride=source==='tank'&&values.pricePerLitreUsd!=null&&current!=null&&fuelPriceToStored(values.pricePerLitreUsd)!==fuelPriceToStored(current.pricePerLitreUsd);
  if(isOverride&&!draft.priceOverrideReason.trim())throw new Error('Enter a reason for overriding the current fuel price.');
  const priceHistoryId=source==='tank'&&values.pricePerLitreUsd!=null&&!isOverride?current?.id??null:null;
  const movementId=id(),createdAt=new Date().toISOString(),machineId=draft.equipmentType==='machine'?equipment.id:null,truckId=draft.equipmentType==='truck'?equipment.id:null;
  await this.db.withTransactionAsync(async()=>{
    await this.db.runAsync(`INSERT INTO fuel_movements (id,movement_type,confirmed_at,litres,equipment_type,equipment_id,truck_profile_id,equipment_name,destination_type,project_id,project_name,company_site_id,odometer_reading,notes,fuel_price_history_id,price_per_litre_usd_cents,consumption_cost_usd_cents,price_override_reason,created_at,fuel_type,fuel_source,fuel_station_id,fuel_station_name,batch_id,ticket_number) VALUES (?,'fill',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,movementId,confirmedAt,litres,draft.equipmentType,machineId,truckId,equipment.name,destination.destinationType,project?.id??null,project?.name??null,site?.id??null,clean(draft.odometerReading),clean(draft.notes),priceHistoryId,values.pricePerLitreUsd==null?null:fuelPriceToStored(values.pricePerLitreUsd),values.consumptionCostUsd==null?null:cents(values.consumptionCostUsd),isOverride?draft.priceOverrideReason.trim():null,createdAt,fuelType,source,station?.id??null,station?.name??null,chosenBatchId,source==='station'?clean(draft.receiptNumber??''):null);
    await recalculateDieselBatches(this.db,movementId);
    await this.enqueue('fuelMovement',movementId,{type:'fill',...draft,...destination,fuelSource:source,litres,equipmentName:equipment.name,projectName:project?.name??null,stationName:station?.name??null,...values,fuelPriceHistoryId:priceHistoryId,confirmedAt,enteredAt:createdAt});
  });
  return (await this.getOverview()).movements.find(v=>v.id===movementId)!;
}
async recordGauge(draft:FuelGaugeDraft){const litres=validateGaugeLitres(draft.actualLitres);if(!draft.reason.trim())throw new Error('Gauge correction reason is required.');const overview=await this.getOverview(),previous=overview.hasKnownBalance?overview.currentBalanceLitres:null,movementId=id(),createdAt=new Date().toISOString(),confirmedAt=timestampForDate(draft.recordDate);await this.db.withTransactionAsync(async()=>{await this.db.runAsync(`INSERT INTO fuel_movements (id,movement_type,confirmed_at,litres,previous_balance_litres,difference_litres,reason,notes,created_at) VALUES (?,'gauge',?,?,?,?,?,?,?)`,movementId,confirmedAt,litres,previous,previous==null?null:litres-previous,draft.reason.trim(),clean(draft.notes),createdAt);await recalculateDieselBatches(this.db,movementId);await this.enqueue('fuelMovement',movementId,{type:'gauge',...draft,actualLitres:litres,previousBalanceLitres:previous,differenceLitres:previous==null?null:litres-previous,reason:draft.reason.trim(),notes:clean(draft.notes),confirmedAt,enteredAt:createdAt});});return (await this.getOverview()).movements.find(v=>v.id===movementId)!;}
async cancelMovement(movementId:string,reason:string){const value=reason.trim();if(!value)throw new Error('Cancellation reason is required.');const row=await this.db.getFirstAsync<{status:string;movement_type:string}>('SELECT status,movement_type FROM fuel_movements WHERE id=?',movementId);if(!row)throw new Error('Fuel movement was not found.');if(row.status==='Cancelled')throw new Error('This movement is already cancelled.');const linked=await this.db.getFirstAsync<{count:number}>("SELECT COUNT(*) count FROM payment_entries WHERE fuel_movement_id=? AND status='Active'",movementId);if((linked?.count??0)>0)throw new Error('Cancel active supplier payments before cancelling this fuel purchase.');const now=new Date().toISOString();await this.db.withTransactionAsync(async()=>{await this.db.runAsync("UPDATE fuel_movements SET status='Cancelled',cancellation_reason=?,cancelled_at=? WHERE id=?",value,now,movementId);if(row.movement_type==='delivery')await cancelBatchOfDelivery(this.db,movementId,value,now);await recalculateDieselBatches(this.db,movementId);await this.enqueue('fuelMovement',movementId,{id:movementId,status:'Cancelled',cancellationReason:value,cancelledAt:now});});}

// DEC-438. name_key is computed only here, so no caller can bypass duplicate protection. The partial
// UNIQUE index on active keys is the database backstop; these checks give the readable message.
async createCompanySite(name:string):Promise<CompanySite>{
  const display=this.requireSiteName(name),key=companySiteKey(display);
  await this.assertNoActiveSiteNamed(key,null);
  const now=new Date().toISOString(),site:CompanySite={id:id('company_site'),name:display,isActive:true,createdAt:now,updatedAt:now};
  await this.db.withTransactionAsync(async()=>{
    await this.db.runAsync('INSERT INTO company_sites (id,name,name_key,is_active,created_at,updated_at) VALUES (?,?,?,1,?,?)',site.id,site.name,key,now,now);
    await this.enqueue('companySite',site.id,site);
  });
  return site;
}
async renameCompanySite(siteId:string,name:string):Promise<CompanySite>{
  const row=await this.loadSite(siteId),display=this.requireSiteName(name),key=companySiteKey(display);
  if(row.is_active===1)await this.assertNoActiveSiteNamed(key,siteId);
  const now=new Date().toISOString();
  await this.db.withTransactionAsync(async()=>{
    await this.db.runAsync('UPDATE company_sites SET name=?,name_key=?,updated_at=? WHERE id=?',display,key,now,siteId);
    await this.enqueue('companySite',siteId,{id:siteId,name:display,updatedAt:now});
  });
  return fromSiteRow(await this.loadSite(siteId));
}
async setCompanySiteActive(siteId:string,isActive:boolean):Promise<CompanySite>{
  const row=await this.loadSite(siteId);
  if(isActive&&row.is_active!==1)await this.assertNoActiveSiteNamed(row.name_key,siteId);
  const now=new Date().toISOString();
  await this.db.withTransactionAsync(async()=>{
    await this.db.runAsync('UPDATE company_sites SET is_active=?,updated_at=? WHERE id=?',isActive?1:0,now,siteId);
    await this.enqueue('companySite',siteId,{id:siteId,isActive,updatedAt:now});
  });
  return fromSiteRow(await this.loadSite(siteId));
}
private requireSiteName(name:string):string{const display=normalizeCompanySiteName(name);if(!display)throw new Error('Company site name is required.');return display;}
private async loadSite(siteId:string):Promise<SiteRow>{const row=await this.db.getFirstAsync<SiteRow>('SELECT * FROM company_sites WHERE id=?',siteId);if(!row)throw new Error('Company site was not found.');return row;}
private async assertNoActiveSiteNamed(key:string,exceptId:string|null){const existing=await this.db.getFirstAsync<{name:string}>('SELECT name FROM company_sites WHERE name_key=? AND is_active=1 AND id<>?',key,exceptId??'');if(existing)throw new Error(`An active company site named "${existing.name}" already exists.`);}

private async insertPrice(price:number,reason:string|null,effectiveAt:string,fuelType:FuelType='diesel'):Promise<FuelPriceRecord>{const record:FuelPriceRecord={id:id('fuel_price'),fuelType,pricePerLitreUsd:price,effectiveAt,changedBy:'Owner',reason,createdAt:new Date().toISOString()};await this.db.runAsync('INSERT INTO fuel_price_history (id,price_per_litre_usd_cents,effective_at,changed_by,reason,created_at,fuel_type) VALUES (?,?,?,?,?,?,?)',record.id,fuelPriceToStored(price),record.effectiveAt,record.changedBy,record.reason,record.createdAt,record.fuelType);return record;}
// DEC-393. Fills and deliveries are corrected in place with a mandatory reason and a field-level
// before/after audit; gauge readings stay cancel-only and cancelled movements are never revived.
private async loadCorrectable(movementId:string,expected:'fill'|'delivery'):Promise<Row>{
  const row=await this.db.getFirstAsync<Row>(`${MOVEMENT_SELECT} WHERE f.id=?`,movementId);
  if(!row)throw new Error('The fuel movement was not found.');
  if(row.movement_type==='gauge')throw new Error('A gauge reading cannot be corrected. Cancel it and record a new reading.');
  if(row.movement_type!==expected)throw new Error(`This movement is not a fuel ${expected}.`);
  if(row.status!=='Active')throw new Error('A cancelled fuel movement cannot be corrected.');
  return row;
}
private appendCorrection(row:Row,reason:string,changes:FuelCorrectionChange[]):string{
  if(!reason.trim())throw new Error('A correction reason is required.');
  const entry:FuelCorrectionEntry={correctedAt:new Date().toISOString(),correctedBy:'Owner',reason:reason.trim(),changes};
  return JSON.stringify([...parseCorrections(row.correction_history_json),entry]);
}
private async activePaymentCents(movementId:string):Promise<number>{
  const row=await this.db.getFirstAsync<{paid:number}>("SELECT COALESCE(SUM(amount_usd_cents),0) paid FROM payment_entries WHERE fuel_movement_id=? AND status='Active'",movementId);
  return row?.paid??0;
}
private changeRecorder(changes:FuelCorrectionChange[]){return (field:string,before:string|null,after:string|null)=>{if((before??null)!==(after??null))changes.push({field,originalValue:before??null,newValue:after??null});};}

async correctFill(movementId:string,draft:FuelFillCorrectionDraft):Promise<FuelMovement>{
  const row=await this.loadCorrectable(movementId,'fill');
  const setup=await this.getSetup(),litres=validatePositiveLitres(draft.litres),fuelType=draft.fuelType??'diesel';
  const pool=draft.equipmentType==='truck'?setup.trucks:setup.machines;
  const equipment=pool.find(v=>v.id===draft.equipmentId);
  if(!equipment)throw new Error('Select the saved equipment that was filled.');
  const destination=resolveFuelDestination(draft);
  const project=destination.projectId?setup.projects.find(v=>v.id===destination.projectId)??null:null;
  if(destination.projectId&&!project)throw new Error('Select a valid project. Only active projects can receive fuel.');
  if(project)await resolveRecordProject(this.db,project.id,row.project_id);
  // A fill may stay on the site it already has after that site is deactivated (as DEC-417 keeps an
  // assigned inactive agency); moving a fill onto a site requires the site to be active.
  const site=destination.companySiteId?setup.companySites.find(v=>v.id===destination.companySiteId)??null:null;
  if(destination.companySiteId&&(!site||(!site.isActive&&site.id!==row.company_site_id)))throw new Error('Select an active company site for this fuel destination.');
  const values=calculateFuelFillCost(litres,draft.pricePerLitreUsd),confirmedAt=timestampForDate(draft.recordDate);
  const changes:FuelCorrectionChange[]=[],note=this.changeRecorder(changes);
  note('Fuel type',row.fuel_type??'diesel',fuelType);
  note('Litres',String(row.litres),String(litres));
  note('Equipment',row.equipment_name,equipment.name);
  note('Fuel destination',describeFuelDestination({destinationType:rowDestination(row),projectName:row.project_name,companySiteName:row.company_site_name??null}),describeFuelDestination({destinationType:destination.destinationType,projectName:project?.name??null,companySiteName:site?.name??null}));
  note('Date',localDateKey(row.confirmed_at),draft.recordDate);
  note('Price per litre',row.price_per_litre_usd_cents==null?null:String(fuelPriceFromStored(row.price_per_litre_usd_cents)),values.pricePerLitreUsd==null?null:String(values.pricePerLitreUsd));
  note('Cost',row.consumption_cost_usd_cents==null?null:String(row.consumption_cost_usd_cents/100),values.consumptionCostUsd==null?null:String(values.consumptionCostUsd));
  note('Odometer',row.odometer_reading,clean(draft.odometerReading));
  note('Notes',row.notes,clean(draft.notes));
  const history=this.appendCorrection(row,draft.correctionReason,changes);
  const machineId=draft.equipmentType==='truck'?null:equipment.id,truckId=draft.equipmentType==='truck'?equipment.id:null;
  await this.db.withTransactionAsync(async()=>{
    await this.db.runAsync('UPDATE fuel_movements SET confirmed_at=?,litres=?,fuel_type=?,equipment_type=?,equipment_id=?,truck_profile_id=?,equipment_name=?,destination_type=?,project_id=?,project_name=?,company_site_id=?,odometer_reading=?,notes=?,price_per_litre_usd_cents=?,consumption_cost_usd_cents=?,correction_history_json=? WHERE id=?',
      confirmedAt,litres,fuelType,draft.equipmentType,machineId,truckId,equipment.name,destination.destinationType,project?.id??null,project?.name??null,site?.id??null,clean(draft.odometerReading),clean(draft.notes),
      values.pricePerLitreUsd==null?null:fuelPriceToStored(values.pricePerLitreUsd),values.consumptionCostUsd==null?null:cents(values.consumptionCostUsd),history,movementId);
    await recalculateDieselBatches(this.db,movementId);
    await this.enqueue('fuelMovement',movementId,{id:movementId,corrected:true});
  });
  return (await this.getOverview()).movements.find(v=>v.id===movementId)!;
}

async correctDelivery(movementId:string,draft:FuelDeliveryCorrectionDraft,options:{preserveTime?:boolean;extra?:()=>Promise<void>}={}):Promise<FuelMovement>{
  const row=await this.loadCorrectable(movementId,'delivery');
  const setup=await this.getSetup(),litres=validatePositiveLitres(draft.litres);
  const supplier=draft.supplierId?setup.suppliers.find(v=>v.id===draft.supplierId)??null:null;
  if(draft.supplierId&&!supplier)throw new Error('Select a valid supplier or clear the supplier field.');
  const vatRate=draft.vat?resolveVatRate(validateAccountVat(draft.vat),setup.vatRatePercent):(row.vat_rate_basis_points??0)/100;
  const values=calculateFuelDelivery(litres,draft.pricePerLitreUsd,vatRate);
  if(values.finalTotalUsd!=null&&!supplier)throw new Error('Select a supplier for a priced fuel purchase.');
  const paidCents=await this.activePaymentCents(movementId);
  if(values.finalTotalUsd==null&&paidCents>0)throw new Error('This delivery has active payments and cannot be corrected to Unpriced. Cancel its payments first.');
  // DEC-506. An edit that leaves the date alone keeps the delivery's own time, so its place in the FIFO order never moves.
  const confirmedAt=options.preserveTime?row.confirmed_at:timestampForDate(draft.recordDate);
  await assertDeliveryDateAllowsBatch(this.db,movementId,confirmedAt);
  const changes:FuelCorrectionChange[]=[],note=this.changeRecorder(changes);
  note('Litres',String(row.litres),String(litres));
  note('Supplier',row.supplier_name,supplier?.name??null);
  note('Date',localDateKey(row.confirmed_at),draft.recordDate);
  note('Price per litre',row.price_per_litre_usd_cents==null?null:String(fuelPriceFromStored(row.price_per_litre_usd_cents)),values.pricePerLitreUsd==null?null:String(values.pricePerLitreUsd));
  note('VAT',row.final_total_usd_cents==null?null:`${(row.vat_rate_basis_points??0)/100}%`,values.finalTotalUsd==null?null:`${vatRate}%`);
  note('Total',row.final_total_usd_cents==null?null:String(row.final_total_usd_cents/100),values.finalTotalUsd==null?null:String(values.finalTotalUsd));
  note('Ticket',row.ticket_number,clean(draft.ticketNumber));
  note('Notes',row.notes,clean(draft.notes));
  const history=this.appendCorrection(row,draft.correctionReason,changes);
  const totalCents=values.finalTotalUsd==null?null:cents(values.finalTotalUsd);
  // Reducing a total below what has already been paid is allowed and reads as Overpaid (DEC-075).
  const status=totalCents==null?'Unpriced':totalCents===0?'No Payment Due':paidCents>totalCents?'Overpaid':paidCents===0?'Unpaid':paidCents<totalCents?'Partially Paid':'Paid';
  await this.db.withTransactionAsync(async()=>{
    await this.db.runAsync('UPDATE fuel_movements SET confirmed_at=?,litres=?,supplier_id=?,supplier_name=?,ticket_number=?,notes=?,price_per_litre_usd_cents=?,subtotal_usd_cents=?,vat_rate_basis_points=?,vat_amount_usd_cents=?,final_total_usd_cents=?,payment_status=?,correction_history_json=? WHERE id=?',
      confirmedAt,litres,supplier?.id??null,supplier?.name??null,clean(draft.ticketNumber),clean(draft.notes),
      values.pricePerLitreUsd==null?null:fuelPriceToStored(values.pricePerLitreUsd),values.subtotalUsd==null?null:cents(values.subtotalUsd),
      values.finalTotalUsd==null?null:Math.round(vatRate*100),values.vatAmountUsd==null?null:cents(values.vatAmountUsd),totalCents,status,history,movementId);
    await syncBatchWithDelivery(this.db,{movementId,confirmedAt,litres,priceCents:values.pricePerLitreUsd==null?null:fuelPriceToStored(values.pricePerLitreUsd),invoiceNumber:clean(draft.ticketNumber),supplierId:supplier?.id??null,supplierName:supplier?.name??null});
    await options.extra?.();
    await recalculateDieselBatches(this.db,movementId);
    await this.enqueue('fuelMovement',movementId,{id:movementId,corrected:true});
  });
  return (await this.getOverview()).movements.find(v=>v.id===movementId)!;
}


// DEC-505. The company printed on the Diesel Batch Report, read from Company Settings like the receipts.
async getCompanyIdentity():Promise<{name:string;logoUri:string|null;contactLine:string|null}>{
  const row=await this.db.getFirstAsync<{company_name:string|null;logo_uri:string|null;address:string|null;phone:string|null;email:string|null}>("SELECT company_name,logo_uri,address,phone,email FROM company_settings WHERE id='company'");
  const contact=[row?.address,row?.phone,row?.email].map(value=>value?.trim()).filter(Boolean).join(' · ');
  return {name:row?.company_name?.trim()||'DROMEX',logoUri:row?.logo_uri?.trim()||null,contactLine:contact||null};
}
// DEC-505. Diesel batches. Tracking starts once, creates the Opening stock batch, and from then on every diesel
// delivery is a batch. Everything else about deliveries, fills and readings keeps working as before.
async getBatchOverview():Promise<DieselBatchOverview>{
  const overview=await loadBatchOverview(this.db);
  if(overview)return overview;
  return{started:false,startedAt:null,tankLitres:(await this.getOverview()).currentBalanceLitres,overfillAlert:false,outstandingShortfallLitres:0,batches:[],fills:{},adjustments:[],changes:[]};
}
// Phase A. Only an open batch can be chosen. Nothing recorded is changed: each fill keeps the batch it drew from.
async setUsingDieselBatch(batchId:string|null):Promise<DieselBatchOverview>{
  const overview=await loadBatchOverview(this.db);
  if(!overview)throw new Error('Diesel batches have not been started.');
  if(batchId){const open=overview.batches.find(value=>value.id===batchId&&(value.status==='in_use'||value.status==='waiting'));if(!open)throw new Error('Choose a batch that is still open.');}
  await this.db.runAsync("UPDATE fuel_batch_settings SET using_batch_id = ? WHERE id = 'batches'",batchId);
  return this.getBatchOverview();
}
// Close a batch by hand, even with some diesel left. The leftover is kept with the closure and no longer counted in the tank; fills made
// after it draw from the next batch. The allocation is rebuilt from the records, as for any correction.
async closeDieselBatch(batchId:string,closedOn:string,reason:string):Promise<DieselBatchOverview>{
  const overview=await loadBatchOverview(this.db);
  if(!overview)throw new Error('Diesel batches have not been started.');
  const batch=overview.batches.find(value=>value.id===batchId);
  if(!batch)throw new Error('The diesel batch was not found.');
  if(batch.status!=='in_use'&&batch.status!=='waiting')throw new Error('Only a batch that is still open can be closed.');
  await this.db.withTransactionAsync(async()=>{
    await insertClosure(this.db,'diesel',batchId,{closedOn,reason,leftover:batch.remainingLitres});
    await this.db.runAsync("UPDATE fuel_batch_settings SET using_batch_id = NULL WHERE id = 'batches' AND using_batch_id = ?",batchId);
    await recalculateDieselBatches(this.db,null);
  });
  return this.getBatchOverview();
}
async reopenDieselBatch(batchId:string,reason:string):Promise<DieselBatchOverview>{
  const row=await findBatch(this.db,batchId);
  if(!row)throw new Error('The diesel batch was not found.');
  if(row.status==='Cancelled')throw new Error('A cancelled batch cannot be reopened.');
  await this.db.withTransactionAsync(async()=>{
    await reopenClosure(this.db,'diesel',batchId,reason);
    await recalculateDieselBatches(this.db,null);
  });
  return this.getBatchOverview();
}
async startDieselBatches(draft:StartDieselBatchesDraft):Promise<BatchDetail|null>{
  if(await batchTrackingStart(this.db))throw new Error('Diesel batch tracking has already started.');
  const dip=draft.dipLitres.trim()?validateGaugeLitres(draft.dipLitres):null,price=validateFuelPrice(draft.pricePerLitreUsd);
  const overview=await this.getOverview(),startedAt=new Date().toISOString();
  let batchId:string|null=null;
  await this.db.withTransactionAsync(async()=>{
    let litres=Math.max(overview.currentBalanceLitres,0),basis:'dip'|'calculated'='calculated',gaugeId:string|null=null;
    if(dip!=null){
      gaugeId=id();litres=dip;basis='dip';
      const previous=overview.hasKnownBalance?overview.currentBalanceLitres:null;
      await this.db.runAsync("INSERT INTO fuel_movements (id,movement_type,confirmed_at,litres,previous_balance_litres,difference_litres,reason,notes,created_at) VALUES (?,'gauge',?,?,?,?,?,NULL,?)",gaugeId,startedAt,dip,previous,previous==null?null:dip-previous,'Opening stock for diesel batches',startedAt);
      await this.enqueue('fuelMovement',gaugeId,{type:'gauge',actualLitres:dip,previousBalanceLitres:previous,reason:'Opening stock for diesel batches',confirmedAt:startedAt,enteredAt:startedAt});
    }
    batchId=await startTracking(this.db,{startedAt,litres,basis,gaugeMovementId:gaugeId,priceCents:price==null?null:fuelPriceToStored(price)});
    await recalculateDieselBatches(this.db,null);
    await this.enqueue('fuelBatch',batchId??'tracking',{startedAt,openingBatchId:batchId,openingLitres:litres,basis});
  });
  return batchId?(await this.getBatchOverview()).batches.find(v=>v.id===batchId)??null:null;
}
/**
 * DEC-506. Edit a saved batch. Supplier, invoice number and price are free (they never change stock). Litres and the
 * arrival date need a reason, and the litres can never go below what has already been used from the batch. Every
 * change is kept, with the original value, in the batch's history.
 */
async editBatch(batchId:string,draft:BatchEditDraft):Promise<BatchDetail>{
  const batch=await findBatch(this.db,batchId);
  if(!batch)throw new Error('The diesel batch was not found.');
  if(batch.status==='Cancelled')throw new Error('A cancelled batch cannot be edited.');
  const detail=(await loadBatchOverview(this.db))?.batches.find(value=>value.id===batchId);
  if(!detail)throw new Error('Diesel batch tracking has not started.');
  const setup=await this.getSetup();
  const supplier=draft.supplierId?(setup.suppliers.find(value=>value.id===draft.supplierId)??(draft.supplierId===batch.supplier_id?{id:batch.supplier_id,name:batch.supplier_name??'Supplier'}:null)):null;
  if(draft.supplierId&&!supplier)throw new Error('Select a valid supplier or clear the supplier field.');
  const price=validateFuelPrice(draft.pricePerLitreUsd),invoice=clean(draft.invoiceNumber),reason=draft.reason.trim();
  const litres=draft.litres.trim()?validatePositiveLitres(draft.litres):batch.delivered_litres,day=draft.recordDate||localDateKey(batch.arrived_at);
  const litresChanged=Math.round(litres*1000)!==Math.round(batch.delivered_litres*1000),dateChanged=day!==localDateKey(batch.arrived_at);
  if(batch.kind==='opening'&&(litresChanged||dateChanged))throw new Error('The quantity and date of Opening stock come from the dip reading. Record a new dip reading to change them.');
  if((litresChanged||dateChanged)&&!reason)throw new Error('A reason is required to change the quantity or the arrival date.');
  if(litresChanged){const issue=batchLitresIssue(litres,detail);if(issue)throw new Error(issue);}
  const changes:BatchCorrectionChange[]=[],note=this.changeRecorder(changes);
  note('Supplier',batch.supplier_name,supplier?.name??null);
  note('Invoice number',batch.invoice_number,invoice);
  note('Price per litre',batch.price_per_litre_usd_cents==null?null:String(fuelPriceFromStored(batch.price_per_litre_usd_cents)),price==null?null:String(price));
  note('Litres',String(batch.delivered_litres),String(litres));
  note('Arrival date',localDateKey(batch.arrived_at),day);
  if(!changes.length)throw new Error('No information was changed.');
  const entry={correctedAt:new Date().toISOString(),kind:(litresChanged||dateChanged?'correction':'details') as 'correction'|'details',reason:litresChanged||dateChanged?reason:(reason||'Supplier, invoice or price updated'),changes};
  if(batch.kind==='delivery'){
    const movementId=batch.delivery_movement_id!,row=await this.loadCorrectable(movementId,'delivery');
    await this.correctDelivery(movementId,{recordDate:day,litres:String(litres),supplierId:supplier?.id??'',ticketNumber:invoice??'',pricePerLitreUsd:draft.pricePerLitreUsd,notes:row.notes??'',correctionReason:entry.reason},{preserveTime:!dateChanged,extra:()=>appendBatchHistory(this.db,batchId,entry)});
  }else{
    await this.db.withTransactionAsync(async()=>{
      await updateOpeningBatchDetails(this.db,batchId,{supplierId:supplier?.id??null,supplierName:supplier?.name??null,invoiceNumber:invoice,priceCents:price==null?null:fuelPriceToStored(price)});
      await appendBatchHistory(this.db,batchId,entry);
      await recalculateDieselBatches(this.db,null);
      await this.enqueue('fuelBatch',batchId,{id:batchId,edited:true,changes});
    });
  }
  return (await this.getBatchOverview()).batches.find(value=>value.id===batchId)!;
}
async cancelBatch(batchId:string,reason:string):Promise<void>{
  const value=reason.trim();
  if(!value)throw new Error('Cancellation reason is required.');
  const batch=await findBatch(this.db,batchId);
  if(!batch)throw new Error('The diesel batch was not found.');
  if(batch.status==='Cancelled')throw new Error('This batch is already cancelled.');
  if(batch.kind==='delivery')return this.cancelMovement(batch.delivery_movement_id!,value);
  const now=new Date().toISOString();
  await this.db.withTransactionAsync(async()=>{
    await cancelOpeningBatch(this.db,batchId,value,now);
    await recalculateDieselBatches(this.db,null);
    await this.enqueue('fuelBatch',batchId,{id:batchId,status:'Cancelled',cancellationReason:value,cancelledAt:now});
  });
}
async previewTankFill(draft:TankFillPreviewDraft):Promise<TankFillPreviewResult|null>{
  const litres=validatePositiveLitres(draft.litres),input=await loadAllocationInput(this.db);
  if(!input)return null;
  const usingBatchId=(await loadBatchOverview(this.db))?.usingBatchId??null;
  return previewFromState(input,{litres,preferredBatchId:draft.batchId.trim()||usingBatchId,at:timestampForDate(draft.recordDate)});
}

// DEC-505. Saved fuel stations are deactivated and reactivated, never deleted, so a fill always keeps its station.
async createFuelStation(draft:FuelStationDraft):Promise<FuelStation>{
  const display=this.requireStationName(draft.name),key=companySiteKey(display);
  await this.assertNoActiveStationNamed(key,null);
  const now=new Date().toISOString(),stationId=id('fuel_station');
  await this.db.withTransactionAsync(async()=>{
    await this.db.runAsync('INSERT INTO fuel_stations (id,name,name_key,location,notes,is_active,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?)',stationId,display,key,clean(draft.location),clean(draft.notes),now,now);
    await this.enqueue('fuelStation',stationId,{id:stationId,name:display,location:clean(draft.location),notes:clean(draft.notes),isActive:true,updatedAt:now});
  });
  return fromStationRow(await this.loadStation(stationId));
}
async renameFuelStation(stationId:string,name:string):Promise<FuelStation>{
  const row=await this.loadStation(stationId),display=this.requireStationName(name),key=companySiteKey(display);
  if(row.is_active===1)await this.assertNoActiveStationNamed(key,stationId);
  const now=new Date().toISOString();
  await this.db.withTransactionAsync(async()=>{
    await this.db.runAsync('UPDATE fuel_stations SET name=?,name_key=?,updated_at=? WHERE id=?',display,key,now,stationId);
    await this.enqueue('fuelStation',stationId,{id:stationId,name:display,updatedAt:now});
  });
  return fromStationRow(await this.loadStation(stationId));
}
async setFuelStationActive(stationId:string,isActive:boolean):Promise<FuelStation>{
  const row=await this.loadStation(stationId);
  if(isActive&&row.is_active!==1)await this.assertNoActiveStationNamed(row.name_key,stationId);
  const now=new Date().toISOString();
  await this.db.withTransactionAsync(async()=>{
    await this.db.runAsync('UPDATE fuel_stations SET is_active=?,updated_at=? WHERE id=?',isActive?1:0,now,stationId);
    await this.enqueue('fuelStation',stationId,{id:stationId,isActive,updatedAt:now});
  });
  return fromStationRow(await this.loadStation(stationId));
}
private requireStationName(name:string):string{const display=normalizeCompanySiteName(name);if(!display)throw new Error('Fuel station name is required.');return display;}
private async loadStation(stationId:string):Promise<StationRow>{const row=await this.db.getFirstAsync<StationRow>('SELECT * FROM fuel_stations WHERE id=?',stationId);if(!row)throw new Error('The fuel station was not found.');return row;}
private async assertNoActiveStationNamed(key:string,exceptId:string|null){const existing=await this.db.getFirstAsync<{name:string}>('SELECT name FROM fuel_stations WHERE name_key=? AND is_active=1 AND id<>?',key,exceptId??'');if(existing)throw new Error(`An active fuel station named "${existing.name}" already exists.`);}

private async enqueue(entityType:'fuelMovement'|'fuelPrice'|'companySite'|'fuelStation'|'fuelBatch',entityId:string,payload:unknown){await this.db.runAsync('INSERT INTO sync_outbox (entity_type,entity_id,operation,payload_json,created_at) VALUES (?,?,\'upsert\',?,?)',entityType,entityId,JSON.stringify(payload),new Date().toISOString());}}
