import {oldNumbersOf} from './oldNumber';
import {inLoadRecordsScope} from './projectLoadRecords';
import type {ProjectFamily} from './projectPlace';
import {groupQuarryPurchases,purchaseDestination,purchaseDestinationName,type QuarryPurchase} from './quarry';

/**
 * Supplier Loads list filter (approved mockup output/supplier-loads-filter-mockup.html). The same filter block as the
 * company Load History: group Under supplier (default) or Under project, status All / Active / Cancelled, Project (the
 * load's project or company site), Supplier, Driver name, Material, the free-text search and From/To dates. Pure: the
 * screen only holds the state and renders the result.
 */
export type SupplierLoadStatusFilter='all'|'active'|'cancelled';
export type SupplierLoadGroupMode='supplier'|'project';
export type SupplierLoadFilters={
  status:SupplierLoadStatusFilter;
  /** A destination key from `supplierLoadDestinationKey` ('' = all projects and sites). */
  project:string;
  /** Step D (D7). With a whole-project choice (`familyProjectKey`): '' = all locations, a location id, or the main project's own records (its id). */
  location?:string;
  /** A supplier id ('' = all). */
  supplier:string;
  /** A driver name ('' = all). Supplier Delivering loads have no company driver and never match a driver. */
  driver:string;
  /** An item name ('' = all). */
  material:string;
  /** YYYY-MM-DD, inclusive, on the load's local date ('' = open). */
  fromDate:string;toDate:string;
  search:string;
};
export type SupplierLoadOption={id:string;label:string};
export type SupplierLoadListGroup={id:string;name:string;hint:string;purchases:QuarryPurchase[]};

export const UNASSIGNED_DESTINATION_LABEL='No project linked';
export const emptySupplierLoadFilters=():SupplierLoadFilters=>({status:'all',project:'',supplier:'',driver:'',material:'',fromDate:'',toDate:'',search:''});

export function supplierLoadLocalDate(value:string):string{const date=new Date(value);return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;}
/** The project or site a load went to, as a stable key: a project id, 'site:<id>', or '__unassigned__'. */
export const supplierLoadDestinationKey=(load:QuarryPurchase)=>purchaseDestination(load).key;
const destinationLabel=(load:QuarryPurchase)=>purchaseDestinationName(load)??UNASSIGNED_DESTINATION_LABEL;
/** The company driver of a load, or null for Supplier Delivering (and for a load with no driver name recorded). */
export function supplierLoadDriver(load:QuarryPurchase):string|null{if(load.deliveryMethod==='supplier')return null;const name=load.driverName?.trim();return name?name:null;}

const byLabel=(a:SupplierLoadOption,b:SupplierLoadOption)=>a.label.localeCompare(b.label);
function optionsOf(loads:QuarryPurchase[],pick:(load:QuarryPurchase)=>SupplierLoadOption|null):SupplierLoadOption[]{
  const map=new Map<string,SupplierLoadOption>();
  for(const load of loads){const option=pick(load);if(option&&!map.has(option.id))map.set(option.id,option);}
  return [...map.values()].sort(byLabel);
}
/** Step D (D7). The Project filter choice for a main project's whole family: its own records and every location together. */
export const familyProjectKey=(mainId:string)=>`family:${mainId}`;
export const familyOfProjectKey=(key:string,families:readonly ProjectFamily[])=>key.startsWith('family:')?families.find(family=>familyProjectKey(family.main.id)===key)??null:null;

export function supplierLoadFilterOptions(loads:QuarryPurchase[],families:readonly ProjectFamily[]=[]){
  const wholeOptions=families.filter(family=>loads.some(load=>inLoadRecordsScope(load,family))).map(family=>({id:familyProjectKey(family.main.id),label:`${family.main.name} · all locations`}));
  return {
    projects:[...optionsOf(loads,load=>({id:supplierLoadDestinationKey(load),label:destinationLabel(load)})),...wholeOptions].sort(byLabel),
    suppliers:optionsOf(loads,load=>({id:load.supplierId,label:load.supplierName})),
    drivers:optionsOf(loads,load=>{const name=supplierLoadDriver(load);return name?{id:name,label:name}:null;}),
    materials:optionsOf(loads,load=>({id:load.itemName,label:load.itemName})),
  };
}
export const supplierLoadCancelledCount=(loads:QuarryPurchase[])=>loads.filter(load=>load.status==='Cancelled').length;

export function filterSupplierLoads(loads:QuarryPurchase[],filters:SupplierLoadFilters,families:readonly ProjectFamily[]=[]):QuarryPurchase[]{
  const whole=familyOfProjectKey(filters.project,families);
  const query=filters.search.trim().toLocaleLowerCase('en-US');
  return loads.filter(load=>{
    if(filters.status==='active'&&load.status==='Cancelled')return false;
    if(filters.status==='cancelled'&&load.status!=='Cancelled')return false;
    if(whole){if(!inLoadRecordsScope(load,whole,filters.location??''))return false;}
    else if(filters.project&&supplierLoadDestinationKey(load)!==filters.project)return false;
    if(filters.supplier&&load.supplierId!==filters.supplier)return false;
    if(filters.driver&&supplierLoadDriver(load)!==filters.driver)return false;
    if(filters.material&&load.itemName!==filters.material)return false;
    const date=supplierLoadLocalDate(load.confirmedAt);
    if(filters.fromDate&&date<filters.fromDate)return false;
    if(filters.toDate&&date>filters.toDate)return false;
    // The same text the list searched before the filter card existed.
    if(query&&!`${load.purchaseNumber} ${load.supplierName} ${purchaseDestinationName(load)??''} ${load.itemName} ${load.driverName} ${load.truckPlate} ${oldNumbersOf(load.correctionHistory).join(' ')}`.toLocaleLowerCase('en-US').includes(query))return false;
    return true;
  });
}

const plural=(count:number,word:string)=>`${count} ${word}${count===1?'':'s'}`;
/**
 * Under supplier: exactly the existing `groupQuarryPurchases` grouping (suppliers by name, hint "n linked projects").
 * Under project: one group per project or site by name, unassigned loads last, hint "n suppliers".
 */
export function groupSupplierLoadList(loads:QuarryPurchase[],mode:SupplierLoadGroupMode):SupplierLoadListGroup[]{
  if(mode==='supplier')return groupQuarryPurchases(loads).map(group=>({id:group.id,name:group.name,hint:`${group.projectGroups.filter(value=>value.id).length} linked projects`,purchases:group.purchases}));
  const map=new Map<string,{id:string;name:string;unassigned:boolean;purchases:QuarryPurchase[]}>();
  for(const load of loads){
    const key=supplierLoadDestinationKey(load);let group=map.get(key);
    if(!group){group={id:key,name:destinationLabel(load),unassigned:key==='__unassigned__',purchases:[]};map.set(key,group);}
    group.purchases.push(load);
  }
  return [...map.values()].sort((a,b)=>a.unassigned!==b.unassigned?(a.unassigned?1:-1):a.name.localeCompare(b.name)).map(group=>({id:group.id,name:group.name,hint:plural(new Set(group.purchases.map(load=>load.supplierId)).size,'supplier'),purchases:group.purchases}));
}
export const supplierLoadCountLine=(count:number)=>`${plural(count,'matching load')}`;
export const supplierLoadResultLine=(count:number)=>`${plural(count,'matching supplier load')}`;
