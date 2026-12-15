import {accountVatBasisPoints,accountVatFromRow,validateAccountVat} from '../../domain/accountVat';
import type { SQLiteDatabase } from 'expo-sqlite';
import type { DriverProfile, Project, TruckProfile } from '../../domain/loads';
import {
  calculateQuarryPurchase,
  purchaseDestination,
  purchaseDestinationLabel,
  type QuarryCorrectionDraft,
  type QuarryPurchase,
  type QuarryPurchaseDraft,
  type QuarrySetup,
  type Supplier,
  type SupplierCorrectionEntry,
  type SupplierDraft,
  validateQuarryPurchase,
} from '../../domain/quarry';
import {paymentStatus} from '../../domain/financials';
import {DEFAULT_STEEL_DIAMETERS,defaultSteelSettings,validateSteelSettings,type SteelSettings} from '../../domain/rebar';
import type { QuarryRepository } from './QuarryRepository';
import {linkAtConfirmation,reconcileContractLink} from './contractLinks';
import {assertGeneralMovesCovered} from './SqliteContractQuantitiesRepository';
import {projectNameSql,resolveRecordProject} from './projectPlace';

type PurchaseRow = {
  id:string;purchase_number:string;confirmed_at:string;supplier_id:string;supplier_name:string;
  project_id:string|null;project_name:string|null;item_id:string;item_name:string;item_code:string|null;
  category_name:string;unit_id:string|null;unit_name:string|null;unit_symbol:string|null;quantity_cubic_metres:number;
  delivery_method:'company'|'supplier';driver_profile_id:string;driver_name:string;truck_profile_id:string;
  truck_plate:string;supplier_ticket_number:string|null;price_basis:'per_unit'|'whole'|null;
  unit_price_usd_cents:number|null;subtotal_usd_cents:number|null;vat_mode:'company'|'none'|'custom'|null;
  vat_inclusive:number|null;vat_rate_basis_points:number|null;vat_amount_usd_cents:number|null;
  final_total_usd_cents:number|null;payment_status:QuarryPurchase['paymentStatus'];notes:string|null;
  photos_json:string;status:'Active'|'Cancelled';cancellation_reason:string|null;cancelled_at:string|null;
  correction_history_json:string|null;updated_at:string|null;
  destination_type?:'project'|'company_site'|'unassigned'|null;company_site_id?:string|null;company_site_name?:string|null;
  pieces?:number|null;delivery_group_id?:string|null;contract_item_id?:string|null;
  diameter_mm?:number|null;length_per_bar_m?:number|null;calculated_weight_kg?:number|null;weight_source?:'typed'|'calculated'|null;
};
// DEC-506. A site's name is read live through this join, so renaming a site never rewrites its loads.
const PURCHASE_SELECT='SELECT q.*,cs.name company_site_name FROM quarry_purchases q LEFT JOIN company_sites cs ON cs.id=q.company_site_id';
const SUPPLIER_DRIVER_ID='system_supplier_delivery_driver';
const SUPPLIER_TRUCK_ID='system_supplier_delivery_truck';
function makeId(prefix:string){return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,10)}`;}
function clean(value:string){const next=value.trim().replace(/\s+/g,' ');return next||null;}
function dateKey(value:string){const date=new Date(value);return`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;}
/** DEC-525. Moves a saved timestamp to another calendar day and keeps its time of day, so a corrected date never invents a new time. */
function movedToDate(original:string,value:string){const was=new Date(original),[year=0,month=0,day=0]=value.split('-').map(Number);return new Date(year,month-1,day,was.getHours(),was.getMinutes(),was.getSeconds(),was.getMilliseconds()).toISOString();}
function timestampForDate(value:string){const now=new Date(),[year=0,month=0,day=0]=value.split('-').map(Number);return new Date(year,month-1,day,now.getHours(),now.getMinutes(),now.getSeconds(),now.getMilliseconds()).toISOString();}
/** Steel and counted goods: pieces typed beside the quantity; blank means not recorded. */
function piecesOf(value?:string){const text=value?.trim();return text?Number(text):null;}
/** Rebar calculator inputs (diameter, length per bar, calculated weight): a decimal typed with a point or a comma; blank means not recorded. */
function decimalOf(value?:string){const text=value?.trim().replace(',','.');return text?Number(text):null;}
const sourceOf=(draft:{weightSource?:string})=>draft.weightSource==='typed'||draft.weightSource==='calculated'?draft.weightSource:null;
const steelRow=(value:number|null|undefined)=>value==null?null:String(value);
function cents(value:number|null){return value===null?null:Math.round(value*100);}
function safeHistory(value:string|null):SupplierCorrectionEntry[]{try{return JSON.parse(value||'[]') as SupplierCorrectionEntry[];}catch{return[];}}
/** DEC-506. The same rule a fuel fill uses: a destination keeps only the link its type needs. */
function resolveDestination(draft:{destinationType?:'project'|'company_site'|'unassigned';projectId:string;companySiteId?:string},_setup:unknown){
  const info=purchaseDestination({projectId:draft.projectId.trim()||null,destinationType:draft.destinationType,companySiteId:draft.companySiteId?.trim()||null});
  return info;
}
function fromRow(row:PurchaseRow):QuarryPurchase{
  return{id:row.id,purchaseNumber:row.purchase_number,confirmedAt:row.confirmed_at,supplierId:row.supplier_id,
    supplierName:row.supplier_name,projectId:row.project_id,projectName:row.project_name,destinationType:row.destination_type??(row.project_id?'project':'unassigned'),companySiteId:row.company_site_id??null,companySiteName:row.company_site_name??null,itemId:row.item_id,
    itemName:row.item_name,itemCode:row.item_code,categoryName:row.category_name,unitId:row.unit_id??'unit_m3',
    unitName:row.unit_name??'Cubic metre',unitSymbol:row.unit_symbol??'m³',quantityCubicMetres:row.quantity_cubic_metres,pieces:row.pieces??null,deliveryGroupId:row.delivery_group_id??null,contractItemId:row.contract_item_id??null,diameterMm:row.diameter_mm??null,lengthPerBarM:row.length_per_bar_m??null,calculatedWeightKg:row.calculated_weight_kg??null,weightSource:row.weight_source??null,
    deliveryMethod:row.delivery_method??'company',driverId:row.driver_profile_id,driverName:row.driver_name,
    truckId:row.truck_profile_id,truckPlate:row.truck_plate,supplierTicketNumber:row.supplier_ticket_number,
    priceBasis:row.price_basis??'per_unit',unitPriceUsd:row.unit_price_usd_cents==null?null:row.unit_price_usd_cents/100,
    subtotalUsd:row.subtotal_usd_cents==null?null:row.subtotal_usd_cents/100,vatMode:row.vat_mode??'company',
    vatInclusive:row.vat_inclusive===1,vatRatePercent:row.vat_rate_basis_points==null?null:row.vat_rate_basis_points/100,
    vatAmountUsd:row.vat_amount_usd_cents==null?null:row.vat_amount_usd_cents/100,
    finalTotalUsd:row.final_total_usd_cents==null?null:row.final_total_usd_cents/100,paymentStatus:row.payment_status,
    notes:row.notes,photos:JSON.parse(row.photos_json||'[]') as string[],status:row.status,
    cancellationReason:row.cancellation_reason,cancelledAt:row.cancelled_at,
    correctionHistory:safeHistory(row.correction_history_json),updatedAt:row.updated_at??row.confirmed_at};
}

export class SqliteQuarryRepository implements QuarryRepository {
  constructor(private readonly db:SQLiteDatabase){}

  async getSetup():Promise<QuarrySetup>{
    const [suppliers,projects,items,units,drivers,trucks,tax,siteRows]=await Promise.all([
      this.db.getAllAsync<{id:string;name:string;phone:string|null;email:string|null;address:string|null;tax_vat_number:string|null;notes:string|null;is_active:number;vat_mode:string|null;vat_rate_basis_points:number|null}>('SELECT * FROM suppliers WHERE is_active=1 ORDER BY name COLLATE NOCASE'),
      this.db.getAllAsync<{id:string;customer_id:string;customer_name:string;name:string;location:string;status:'active'|'completed';notes:string|null;start_date:string|null;end_date:string|null}>(`SELECT p.*,${projectNameSql('p')} name,c.name customer_name FROM projects p JOIN customers c ON c.id=p.customer_id WHERE p.status='active' AND p.is_archived=0 ORDER BY ${projectNameSql('p')} COLLATE NOCASE`),
      this.db.getAllAsync<{id:string;name:string;internal_code:string|null;category_name:string;default_unit_id:string|null}>('SELECT i.id,i.name,i.internal_code,i.default_unit_id,c.name category_name FROM catalog_items i JOIN categories c ON c.id=i.category_id WHERE i.is_active=1 AND i.quarry_enabled=1 AND c.is_active=1 ORDER BY c.name COLLATE NOCASE,i.name COLLATE NOCASE'),
      this.db.getAllAsync<{id:string;name:string;symbol:string}>('SELECT id,name,symbol FROM measurement_units WHERE is_active=1 ORDER BY name COLLATE NOCASE'),
      this.db.getAllAsync<{id:string;name:string;phone:string|null;license_number:string|null;notes:string|null;is_active:number}>("SELECT * FROM driver_profiles WHERE is_active=1 AND person_role='driver' ORDER BY name COLLATE NOCASE"),
      this.db.getAllAsync<{id:string;plate:string;make_model:string|null;capacity_kg:number|null;owner_name:string|null;notes:string|null;is_active:number}>('SELECT * FROM truck_profiles WHERE is_active=1 ORDER BY plate COLLATE NOCASE'),
      this.db.getFirstAsync<{vat_rate_basis_points:number}>("SELECT vat_rate_basis_points FROM tax_settings WHERE id='tax'"),
      this.db.getAllAsync<{id:string;name:string;is_active:number;created_at:string;updated_at:string}>('SELECT id,name,is_active,created_at,updated_at FROM company_sites ORDER BY name COLLATE NOCASE'),
    ]);
    return{suppliers:suppliers.map(r=>({id:r.id,name:r.name,phone:r.phone,email:r.email,address:r.address,taxVatNumber:r.tax_vat_number,notes:r.notes,isActive:r.is_active===1,vat:accountVatFromRow(r.vat_mode,r.vat_rate_basis_points)})),
      projects:projects.map((r):Project=>({id:r.id,customerId:r.customer_id,customerName:r.customer_name,name:r.name,location:r.location,status:r.status,notes:r.notes,startDate:r.start_date,endDate:r.end_date})),
      items:items.map(r=>({id:r.id,name:r.name,internalCode:r.internal_code,categoryName:r.category_name,defaultUnitId:r.default_unit_id})),
      units,drivers:drivers.map((r):DriverProfile=>({id:r.id,name:r.name,phone:r.phone,licenseNumber:r.license_number,notes:r.notes,isActive:r.is_active===1,role:'driver'})),
      trucks:trucks.map((r):TruckProfile=>({id:r.id,plate:r.plate,makeModel:r.make_model,capacityKg:r.capacity_kg,ownerName:r.owner_name,notes:r.notes,isActive:r.is_active===1})),
      vatRatePercent:(tax?.vat_rate_basis_points??0)/100,
      companySites:siteRows.map(r=>({id:r.id,name:r.name,isActive:r.is_active===1,createdAt:r.created_at,updatedAt:r.updated_at}))};
  }

  async createSupplier(draft:SupplierDraft):Promise<Supplier>{
    const name=draft.name.trim().replace(/\s+/g,' ');if(!name)throw new Error('Supplier name is required.');
    const id=makeId('supplier'),now=new Date().toISOString();
    const supplier:Supplier={id,name,phone:clean(draft.phone??''),email:clean(draft.email??''),address:clean(draft.address??''),taxVatNumber:clean(draft.taxVatNumber??''),notes:clean(draft.notes??''),isActive:true,vat:validateAccountVat(draft.vat)};
    await this.db.withTransactionAsync(async()=>{await this.db.runAsync('INSERT INTO suppliers (id,name,phone,email,address,tax_vat_number,notes,vat_mode,vat_rate_basis_points,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',id,name,supplier.phone,supplier.email,supplier.address,supplier.taxVatNumber,supplier.notes,supplier.vat.mode,accountVatBasisPoints(supplier.vat),now,now);await this.enqueue('supplier',id,supplier);});
    return supplier;
  }

  async updateSupplier(id:string,draft:SupplierDraft):Promise<Supplier>{
    const name=draft.name.trim().replace(/\s+/g,' ');if(!name)throw new Error('Supplier name is required.');const now=new Date().toISOString();
    const vatChange=draft.vat?validateAccountVat(draft.vat):null;
    const result=await this.db.runAsync('UPDATE suppliers SET name=?,phone=?,email=?,address=?,tax_vat_number=?,notes=?,updated_at=? WHERE id=?',name,clean(draft.phone??''),clean(draft.email??''),clean(draft.address??''),clean(draft.taxVatNumber??''),clean(draft.notes??''),now,id);if(!result.changes)throw new Error('Supplier was not found.');
    if(vatChange)await this.db.runAsync('UPDATE suppliers SET vat_mode=?,vat_rate_basis_points=? WHERE id=?',vatChange.mode,accountVatBasisPoints(vatChange),id);
    const row=await this.db.getFirstAsync<{id:string;name:string;phone:string|null;email:string|null;address:string|null;tax_vat_number:string|null;notes:string|null;is_active:number;vat_mode:string|null;vat_rate_basis_points:number|null}>('SELECT * FROM suppliers WHERE id=?',id);if(!row)throw new Error('Supplier was not found after saving.');
    const supplier:Supplier={id:row.id,name:row.name,phone:row.phone,email:row.email,address:row.address,taxVatNumber:row.tax_vat_number,notes:row.notes,isActive:row.is_active===1,vat:accountVatFromRow(row.vat_mode,row.vat_rate_basis_points)};await this.enqueue('supplier',id,{...supplier,updatedAt:now});return supplier;
  }

  async confirmPurchase(draft:QuarryPurchaseDraft):Promise<QuarryPurchase>{
    const [saved]=await this.confirmDelivery([draft]);return saved!;
  }

  /** One delivery note with several items: every item is saved as its own Supplier Load, all or none, and the loads of a multi-item delivery share one delivery group id. */
  async confirmDelivery(drafts:QuarryPurchaseDraft[]):Promise<QuarryPurchase[]>{
    if(!drafts.length)throw new Error('Add at least one item.');
    const setup=await this.getSetup();
    drafts.forEach((draft,index)=>{const issues=validateQuarryPurchase(draft,setup);if(issues.length)throw new Error((drafts.length>1?`Item ${index+1}: `:'')+issues.join('\n'));});
    const groupId=drafts.length>1?makeId('delivery'):null,ids:string[]=[];
    await this.db.withTransactionAsync(async()=>{for(const draft of drafts)ids.push(await this.insertPurchase(draft,setup,groupId));});
    return Promise.all(ids.map(id=>this.get(id)));
  }

  private async insertPurchase(draft:QuarryPurchaseDraft,setup:QuarrySetup,groupId:string|null):Promise<string>{
    const supplier=setup.suppliers.find(v=>v.id===draft.supplierId)!;
    const destination=resolveDestination(draft,setup);
    const project=destination.projectId?setup.projects.find(v=>v.id===destination.projectId)??null:null;
    const item=setup.items.find(v=>v.id===draft.itemId)!;
    const unit=setup.units.find(v=>v.id===draft.unitId)!;
    const company=draft.deliveryMethod==='company',driver=company?setup.drivers.find(v=>v.id===draft.driverId)!:null,truck=company?setup.trucks.find(v=>v.id===draft.truckId)!:null;
    const driverId=driver?.id??SUPPLIER_DRIVER_ID,driverName=driver?.name??'Supplier Delivering';
    const truckId=truck?.id??SUPPLIER_TRUCK_ID,truckPlate=truck?.plate??(clean(draft.supplierTruckPlate)??'');
    const calculation=calculateQuarryPurchase(draft,setup.vatRatePercent),price=draft.unitPriceUsd.trim()?Number(draft.unitPriceUsd.replace(',','.')):null;
    const enteredAt=new Date().toISOString(),confirmedAt=timestampForDate(draft.recordDate),id=makeId('supplier_load');let purchaseNumber='';
    {
      if(project)await resolveRecordProject(this.db,project.id);
      purchaseNumber=await this.nextPurchaseNumber(confirmedAt);
      const status:QuarryPurchase['paymentStatus']=price==null?'Unpriced':calculation.finalTotalUsd===0?'No Payment Due':'Unpaid';
      await this.db.runAsync(
        'INSERT INTO quarry_purchases (id,purchase_number,confirmed_at,supplier_id,supplier_name,project_id,project_name,item_id,item_name,item_code,category_name,unit_id,unit_name,unit_symbol,quantity_cubic_metres,delivery_method,driver_profile_id,driver_name,truck_profile_id,truck_plate,supplier_ticket_number,price_basis,unit_price_usd_cents,subtotal_usd_cents,vat_mode,vat_inclusive,vat_rate_basis_points,vat_amount_usd_cents,final_total_usd_cents,payment_status,notes,photos_json,correction_history_json,updated_at,entered_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        id,purchaseNumber,confirmedAt,supplier.id,supplier.name,project?.id??null,project?.name??null,item.id,item.name,item.internalCode,item.categoryName,
        unit.id,unit.name,unit.symbol,Number(draft.quantityCubicMetres),draft.deliveryMethod,driverId,driverName,truckId,truckPlate,
        clean(draft.supplierTicketNumber),draft.priceBasis,price==null?null:Math.round(price*100),cents(calculation.subtotalUsd),draft.vatMode,
        draft.vatInclusive?1:0,calculation.vatRatePercent==null?null:Math.round(calculation.vatRatePercent*100),cents(calculation.vatAmountUsd),
        cents(calculation.finalTotalUsd),status,clean(draft.notes),JSON.stringify(draft.photos),'[]',enteredAt,enteredAt);
      await this.db.runAsync('UPDATE quarry_purchases SET destination_type=?,company_site_id=? WHERE id=?',destination.type,destination.companySiteId,id);
      await this.db.runAsync('UPDATE quarry_purchases SET pieces=?,delivery_group_id=?,diameter_mm=?,length_per_bar_m=?,calculated_weight_kg=?,weight_source=? WHERE id=?',piecesOf(draft.pieces),groupId,decimalOf(draft.diameterMm),decimalOf(draft.lengthPerBarM),decimalOf(draft.calculatedWeightKg),sourceOf(draft),id);
      await linkAtConfirmation(this.db,'supplier',id,draft.contractItemId,enteredAt);
      await this.enqueue('quarryPurchase',id,{id,purchaseNumber,confirmedAt,enteredAt,projectId:project?.id??null,destinationType:destination.type,companySiteId:destination.companySiteId,deliveryMethod:draft.deliveryMethod,pieces:piecesOf(draft.pieces),deliveryGroupId:groupId});
    }
    return id;
  }

  async incrementPurchase(sourcePurchaseId:string,quantityCubicMetres:number,supplierTicketNumber=''):Promise<QuarryPurchase>{
    if(!Number.isFinite(quantityCubicMetres)||quantityCubicMetres<=0)throw new Error('Trip quantity must be greater than zero.');
    const source=await this.get(sourcePurchaseId);if(source.status!=='Active')throw new Error('A cancelled supplier load cannot be incremented.');
    const confirmedAt=new Date().toISOString();if(dateKey(source.confirmedAt)!==dateKey(confirmedAt))throw new Error('This counter belongs to an earlier day. Create the first supplier load for today.');
    const price=source.unitPriceUsd,calculation=calculateQuarryPurchase({
      ...this.draftFromPurchase(source),quantityCubicMetres:String(quantityCubicMetres),vatMode:'custom',
      customVatRatePercent:String(source.vatRatePercent??0),
    },source.vatRatePercent??0);
    const id=makeId('supplier_load');let purchaseNumber='';
    await this.db.withTransactionAsync(async()=>{
      // DEC-585. A +1 Trip is a new record: a General trip cannot be repeated once the project has sub-projects.
      if(source.projectId)await resolveRecordProject(this.db,source.projectId);
      purchaseNumber=await this.nextPurchaseNumber(confirmedAt);
      const status:QuarryPurchase['paymentStatus']=price===null?'Unpriced':calculation.finalTotalUsd===0?'No Payment Due':'Unpaid';
      await this.db.runAsync(
        'INSERT INTO quarry_purchases (id,purchase_number,confirmed_at,supplier_id,supplier_name,project_id,project_name,item_id,item_name,item_code,category_name,unit_id,unit_name,unit_symbol,quantity_cubic_metres,delivery_method,driver_profile_id,driver_name,truck_profile_id,truck_plate,supplier_ticket_number,price_basis,unit_price_usd_cents,subtotal_usd_cents,vat_mode,vat_inclusive,vat_rate_basis_points,vat_amount_usd_cents,final_total_usd_cents,payment_status,notes,photos_json,correction_history_json,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        id,purchaseNumber,confirmedAt,source.supplierId,source.supplierName,source.projectId,source.projectName,source.itemId,source.itemName,
        source.itemCode,source.categoryName,source.unitId,source.unitName,source.unitSymbol,quantityCubicMetres,source.deliveryMethod,
        source.driverId,source.driverName,source.truckId,source.truckPlate,clean(supplierTicketNumber),source.priceBasis,price==null?null:Math.round(price*100),
        cents(calculation.subtotalUsd),source.vatMode,source.vatInclusive?1:0,source.vatRatePercent==null?null:Math.round(source.vatRatePercent*100),
        cents(calculation.vatAmountUsd),cents(calculation.finalTotalUsd),status,source.notes,'[]','[]',confirmedAt);
      await this.db.runAsync('UPDATE quarry_purchases SET destination_type=?,company_site_id=? WHERE id=?',purchaseDestination(source).type,purchaseDestination(source).companySiteId,id);
      // DEC-522. A +1 Trip keeps the contract item of the trip it copies; if that item can no longer take it, the trip saves unlinked.
      await linkAtConfirmation(this.db,'supplier',id,source.contractItemId??undefined,confirmedAt,{keepLoadIfInvalid:true});
      await this.enqueue('quarryPurchase',id,{id,purchaseNumber,confirmedAt,incrementedFrom:sourcePurchaseId,supplierTicketNumber:clean(supplierTicketNumber),quantity:quantityCubicMetres,unitSymbol:source.unitSymbol,projectId:source.projectId});
    });
    return this.get(id);
  }

  /** The steel density and the diameter list, kept once for the whole app (a backup carries them). */
  async getSteelSettings():Promise<SteelSettings>{
    const row=await this.db.getFirstAsync<{density_kg_m3:number;diameters_json:string}>("SELECT density_kg_m3,diameters_json FROM steel_settings WHERE id='steel'");
    if(!row)return defaultSteelSettings();
    let diameters:number[]=[];try{const parsed=JSON.parse(row.diameters_json);if(Array.isArray(parsed))diameters=parsed.map(Number).filter(value=>Number.isFinite(value)&&value>0);}catch{diameters=[];}
    return{densityKgM3:row.density_kg_m3,diameters:diameters.length?diameters:[...DEFAULT_STEEL_DIAMETERS]};
  }
  async saveSteelSettings(settings:SteelSettings):Promise<SteelSettings>{
    const next:SteelSettings={densityKgM3:settings.densityKgM3,diameters:[...new Set(settings.diameters)].sort((a,b)=>a-b)};
    const issues=validateSteelSettings(next);if(issues.length)throw new Error(issues.join('\n'));
    const now=new Date().toISOString();
    await this.db.withTransactionAsync(async()=>{
      await this.db.runAsync("INSERT INTO steel_settings (id,density_kg_m3,diameters_json,updated_at) VALUES ('steel',?,?,?) ON CONFLICT(id) DO UPDATE SET density_kg_m3=excluded.density_kg_m3,diameters_json=excluded.diameters_json,updated_at=excluded.updated_at",next.densityKgM3,JSON.stringify(next.diameters),now);
      await this.enqueue('steelSettings','steel',{...next,updatedAt:now});
    });
    return next;
  }

  async listPurchases(){return(await this.db.getAllAsync<PurchaseRow>(PURCHASE_SELECT+' ORDER BY q.confirmed_at DESC')).map(fromRow);}

  async correctPurchase(id:string,draft:QuarryCorrectionDraft):Promise<QuarryPurchase>{
    const existing=await this.get(id);if(existing.status==='Cancelled')throw new Error('A cancelled supplier load cannot be corrected.');
    const reason=draft.correctionReason.trim();if(!reason)throw new Error('Correction reason is required.');
    const loaded=await this.getSetup();
    // A load may stay on a site that was deactivated since (as a fill may); moving it onto a site needs an active one.
    const setup={...loaded,companySites:(loaded.companySites??[]).map(site=>site.id===existing.companySiteId?{...site,isActive:true}:site)},issues=validateQuarryPurchase({...draft,photos:[]},setup);if(issues.length)throw new Error(issues.join('\n'));
    const paid=await this.activePaymentCents(id);
    if(draft.supplierId!==existing.supplierId&&paid>0)throw new Error('Cancel active payments before changing the supplier.');
    if(!draft.unitPriceUsd.trim()&&paid>0)throw new Error('Cancel active payments before changing this supplier load to unpriced.');
    const supplier=setup.suppliers.find(v=>v.id===draft.supplierId)!;
    const destination=resolveDestination(draft,setup);
    const project=destination.projectId?setup.projects.find(v=>v.id===destination.projectId)??null:null;
    const site=destination.companySiteId?(setup.companySites??[]).find(v=>v.id===destination.companySiteId)??null:null;
    if(project)await resolveRecordProject(this.db,project.id,existing.projectId);
    const item=setup.items.find(v=>v.id===draft.itemId)!;
    const unit=setup.units.find(v=>v.id===draft.unitId)!;
    const company=draft.deliveryMethod==='company',driver=company?setup.drivers.find(v=>v.id===draft.driverId)!:null,truck=company?setup.trucks.find(v=>v.id===draft.truckId)!:null;
    const driverId=driver?.id??SUPPLIER_DRIVER_ID,driverName=driver?.name??'Supplier Delivering';
    const truckId=truck?.id??SUPPLIER_TRUCK_ID,truckPlate=truck?.plate??(clean(draft.supplierTruckPlate)??'');
    const calculation=calculateQuarryPurchase({...draft,photos:[]},setup.vatRatePercent);
    const price=draft.unitPriceUsd.trim()?Number(draft.unitPriceUsd.replace(',','.')):null,total=cents(calculation.finalTotalUsd);
    const status:QuarryPurchase['paymentStatus']=total===null?'Unpriced':total===0?'No Payment Due':paymentStatus(total,paid);
    const now=new Date().toISOString();
    const values:Record<string,string|null>={
      Date:draft.recordDate,Supplier:supplier.name,Destination:purchaseDestinationLabel({projectId:project?.id??null,projectName:project?.name??null,destinationType:destination.type,companySiteId:destination.companySiteId,companySiteName:site?.name??null}),Item:item.name,Unit:unit.symbol,Quantity:String(Number(draft.quantityCubicMetres)),Pieces:piecesOf(draft.pieces)===null?null:String(piecesOf(draft.pieces)),'Length per bar':steelRow(decimalOf(draft.lengthPerBarM)),Diameter:steelRow(decimalOf(draft.diameterMm)),'Calculated weight':steelRow(decimalOf(draft.calculatedWeightKg)),
      Delivery:draft.deliveryMethod,Driver:driverName,Truck:truckPlate,Ticket:clean(draft.supplierTicketNumber),
      'Price basis':draft.priceBasis,Price:price===null?null:String(price),VAT:calculation.vatRatePercent===null?null:String(calculation.vatRatePercent),
      'VAT treatment':draft.vatInclusive?'Included':'Excluded',Notes:clean(draft.notes),
    };
    const oldValues:Record<string,string|null>={
      Date:dateKey(existing.confirmedAt),Supplier:existing.supplierName,Destination:purchaseDestinationLabel(existing),Item:existing.itemName,Unit:existing.unitSymbol,Quantity:String(existing.quantityCubicMetres),Pieces:existing.pieces?String(existing.pieces):null,'Length per bar':steelRow(existing.lengthPerBarM),Diameter:steelRow(existing.diameterMm),'Calculated weight':steelRow(existing.calculatedWeightKg),
      Delivery:existing.deliveryMethod,Driver:existing.driverName,Truck:existing.truckPlate,Ticket:existing.supplierTicketNumber,
      'Price basis':existing.priceBasis,Price:existing.unitPriceUsd===null?null:String(existing.unitPriceUsd),
      VAT:existing.vatRatePercent===null?null:String(existing.vatRatePercent),'VAT treatment':existing.vatInclusive?'Included':'Excluded',Notes:existing.notes,
    };
    const changes=Object.keys(values).filter(field=>values[field]!==oldValues[field]).map(field=>({field,originalValue:oldValues[field]??null,newValue:values[field]??null}));
    if(!changes.length)throw new Error('No information was changed.');
    // DEC-525. A load's date can be corrected with the reason and audit like every other field; the number and the time of day stay. Stock copies the arrival date when a load is added to it, so that batch is cancelled first.
    const dateChanged=values.Date!==oldValues.Date;
    if(dateChanged){const inStock=await this.db.getFirstAsync<{batch_number:string}>("SELECT batch_number FROM stock_batches WHERE source_purchase_id=? AND status='Active'",id);if(inStock)throw new Error(`This supplier load is in Stock as ${inStock.batch_number}. Cancel that Stock batch first to change its date.`);}
    const movedAt=dateChanged?movedToDate(existing.confirmedAt,draft.recordDate):null;
    const history=[...existing.correctionHistory,{correctedAt:now,correctedBy:'Admin',reason,changes}];
    const linkedTo=(await this.db.getFirstAsync<{id:string|null}>('SELECT contract_item_id id FROM quarry_purchases WHERE id=?',id))?.id??null;
    await this.db.withTransactionAsync(async()=>{
      await this.db.runAsync(
        'UPDATE quarry_purchases SET supplier_id=?,supplier_name=?,project_id=?,project_name=?,item_id=?,item_name=?,item_code=?,category_name=?,unit_id=?,unit_name=?,unit_symbol=?,quantity_cubic_metres=?,delivery_method=?,driver_profile_id=?,driver_name=?,truck_profile_id=?,truck_plate=?,supplier_ticket_number=?,price_basis=?,unit_price_usd_cents=?,subtotal_usd_cents=?,vat_mode=?,vat_inclusive=?,vat_rate_basis_points=?,vat_amount_usd_cents=?,final_total_usd_cents=?,payment_status=?,notes=?,correction_history_json=?,updated_at=? WHERE id=?',
        supplier.id,supplier.name,project?.id??null,project?.name??null,item.id,item.name,item.internalCode,item.categoryName,unit.id,unit.name,unit.symbol,
        Number(draft.quantityCubicMetres),draft.deliveryMethod,driverId,driverName,truckId,truckPlate,clean(draft.supplierTicketNumber),
        draft.priceBasis,price==null?null:Math.round(price*100),cents(calculation.subtotalUsd),draft.vatMode,draft.vatInclusive?1:0,
        calculation.vatRatePercent==null?null:Math.round(calculation.vatRatePercent*100),cents(calculation.vatAmountUsd),total,status,
        clean(draft.notes),JSON.stringify(history),now,id);
      if(movedAt)await this.db.runAsync('UPDATE quarry_purchases SET confirmed_at=? WHERE id=?',movedAt,id);
      await this.db.runAsync('UPDATE quarry_purchases SET destination_type=?,company_site_id=? WHERE id=?',destination.type,destination.companySiteId,id);
      await this.db.runAsync('UPDATE quarry_purchases SET pieces=?,diameter_mm=?,length_per_bar_m=?,calculated_weight_kg=?,weight_source=? WHERE id=?',piecesOf(draft.pieces),decimalOf(draft.diameterMm),decimalOf(draft.lengthPerBarM),decimalOf(draft.calculatedWeightKg),sourceOf(draft),id);
      await reconcileContractLink(this.db,'supplier',id,now);
      // DEC-588 R1. A reassigned or smaller supplier load must not leave General's unmoved amount below zero.
      // Rule 1 (2026-12-15): every day from the older of the old and new dates, so a re-date is checked too.
      await assertGeneralMovesCovered(this.db,[linkedTo],[oldValues.Date!,draft.recordDate].sort()[0]);
      await this.enqueue('quarryPurchase',id,{id,correctedAt:now,reason,changes,...(movedAt?{confirmedAt:movedAt}:{}),paymentStatus:status,destinationType:destination.type,companySiteId:destination.companySiteId});
    });
    return this.get(id);
  }

  async cancelPurchase(id:string,reason:string):Promise<QuarryPurchase>{
    const value=reason.trim();if(!value)throw new Error('Cancellation reason is required.');
    const existing=await this.get(id);if(existing.status==='Cancelled')throw new Error('A cancelled supplier load cannot be changed.');
    if(await this.activePaymentCents(id)>0)throw new Error('Cancel all active payments for this supplier load first.');
    const inStock=await this.db.getFirstAsync<{batch_number:string}>("SELECT batch_number FROM stock_batches WHERE source_purchase_id=? AND status='Active'",id);
    if(inStock)throw new Error(`This supplier load is in Stock as ${inStock.batch_number}. Cancel that Stock batch first.`);
    const now=new Date().toISOString();
    const linkedTo=(await this.db.getFirstAsync<{id:string|null}>('SELECT contract_item_id id FROM quarry_purchases WHERE id=?',id))?.id??null;
    await this.db.withTransactionAsync(async()=>{
      await this.db.runAsync("UPDATE quarry_purchases SET status='Cancelled',cancellation_reason=?,cancelled_at=?,updated_at=? WHERE id=?",value,now,now,id);await this.enqueue('quarryPurchase',id,{id,status:'Cancelled',cancellationReason:value,cancelledAt:now});
      // DEC-588 R1. Cancelling a supplier load that a General move stands on is refused; the move is named, never undone here.
      await assertGeneralMovesCovered(this.db,[linkedTo],dateKey(existing.confirmedAt));
    });
    return this.get(id);
  }

  async reactivatePurchase(id:string,draft:QuarryCorrectionDraft):Promise<QuarryPurchase>{
    const existing=await this.get(id);if(existing.status!=='Cancelled')throw new Error('Only a cancelled supplier load can be reactivated.');
    const reason=draft.correctionReason.trim();if(!reason)throw new Error('Reactivation reason is required.');if(await this.activePaymentCents(id)>0)throw new Error('Cancel active payments before reactivating this supplier load.');
    const now=new Date().toISOString();
    await this.db.runAsync("UPDATE quarry_purchases SET status='Active',updated_at=? WHERE id=?",now,id);
    try{await this.correctPurchase(id,draft);}catch(cause){if(!(cause instanceof Error&&cause.message==='No information was changed.')){await this.db.runAsync("UPDATE quarry_purchases SET status='Cancelled',updated_at=? WHERE id=?",now,id);throw cause;}}
    const corrected=await this.get(id);const history=[...corrected.correctionHistory,{correctedAt:now,correctedBy:'Admin',reason,changes:[{field:'Status',originalValue:'Cancelled',newValue:'Active'}]}];
    await this.db.withTransactionAsync(async()=>{await this.db.runAsync("UPDATE quarry_purchases SET status='Active',correction_history_json=?,updated_at=? WHERE id=?",JSON.stringify(history),now,id);await this.enqueue('quarryPurchase',id,{id,status:'Active',reactivatedAt:now,reason});});return this.get(id);
  }

  private draftFromPurchase(p:QuarryPurchase):QuarryPurchaseDraft{
    return{recordDate:dateKey(p.confirmedAt),supplierId:p.supplierId,projectId:p.projectId??'',destinationType:purchaseDestination(p).type,companySiteId:p.companySiteId??'',itemId:p.itemId,unitId:p.unitId,quantityCubicMetres:String(p.quantityCubicMetres),pieces:p.pieces?String(p.pieces):'',diameterMm:steelRow(p.diameterMm)??'',lengthPerBarM:steelRow(p.lengthPerBarM)??'',calculatedWeightKg:steelRow(p.calculatedWeightKg)??'',weightSource:p.weightSource??'',
      deliveryMethod:p.deliveryMethod,driverId:p.driverId,truckId:p.truckId,supplierTruckPlate:p.truckPlate,
      supplierTicketNumber:p.supplierTicketNumber??'',priceBasis:p.priceBasis,unitPriceUsd:p.unitPriceUsd===null?'':String(p.unitPriceUsd),
      vatMode:p.vatMode,customVatRatePercent:p.vatMode==='custom'?String(p.vatRatePercent??0):'',vatInclusive:p.vatInclusive,notes:p.notes??'',photos:[]};
  }
  private async nextPurchaseNumber(confirmedAt:string){
    const state=await this.db.getFirstAsync<{device_code:string;next_quarry_sequence:number}>('SELECT device_code,next_quarry_sequence FROM device_state WHERE id=?','local');
    if(!state)throw new Error('Device numbering is not configured.');
    const d=new Date(confirmedAt),day=`${d.getFullYear()}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}`;
    const number=`SUP-${day}-${state.device_code}-${String(state.next_quarry_sequence).padStart(5,'0')}`;
    await this.db.runAsync('UPDATE device_state SET next_quarry_sequence=next_quarry_sequence+1 WHERE id=?','local');
    return number;
  }
  private async get(id:string){const row=await this.db.getFirstAsync<PurchaseRow>(PURCHASE_SELECT+' WHERE q.id=?',id);if(!row)throw new Error('Supplier load was not found.');return fromRow(row);}
  private async activePaymentCents(id:string){const row=await this.db.getFirstAsync<{total:number}>("SELECT COALESCE(SUM(amount_usd_cents),0) total FROM payment_entries WHERE quarry_purchase_id=? AND status='Active'",id);return row?.total??0;}
  private async enqueue(entityType:string,entityId:string,payload:unknown){await this.db.runAsync("INSERT INTO sync_outbox (entity_type,entity_id,operation,payload_json,created_at) VALUES (?,?,'upsert',?,?)",entityType,entityId,JSON.stringify(payload),new Date().toISOString());}
}
