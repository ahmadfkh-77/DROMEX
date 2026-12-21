import {describe,expect,it} from 'vitest';

import type {ProjectFamily} from '../src/domain/projectPlace';
import type {QuarryPurchase} from '../src/domain/quarry';
import {emptySupplierLoadFilters,familyProjectKey,filterSupplierLoads,supplierLoadFilterOptions,type SupplierLoadFilters} from '../src/domain/supplierLoadFilter';

/** Step D (D7). The Supplier Loads history can show a main project's whole family: every location and its own records, with a Location filter. */
const family:ProjectFamily={main:{id:'main',name:'Sample Towers'},locations:[{id:'a',name:'Location A'},{id:'b',name:'Location B'}],isWhole:true};
let sequence=0;
const load=(projectId:string|null,projectName:string|null,extra:Partial<QuarryPurchase>={}):QuarryPurchase=>{sequence+=1;return {id:`q${sequence}`,purchaseNumber:`QP-${sequence}`,confirmedAt:'2026-12-10T09:00:00',supplierId:'sup',supplierName:'Hamra Quarry',projectId,projectName,
  destinationType:projectId?'project':'unassigned',companySiteId:null,companySiteName:null,itemId:'sand',itemName:'Sand',itemCode:null,categoryName:'Aggregates',unitId:'m3',unitName:'Cubic metre',unitSymbol:'m³',quantityCubicMetres:12,
  deliveryMethod:'company',driverId:'d',driverName:'Sami',truckId:'t',truckPlate:'AB 1',supplierTicketNumber:null,priceBasis:'per_unit',unitPriceUsd:null,subtotalUsd:null,vatMode:'none',vatInclusive:false,vatRatePercent:null,vatAmountUsd:null,
  finalTotalUsd:null,paymentStatus:'Unpriced',notes:null,photos:[],status:'Active',cancellationReason:null,cancelledAt:null,correctionHistory:[],updatedAt:'2026-12-10T09:00:00',...extra} as QuarryPurchase;};
const own=load('main','Sample Towers'),inA=load('a','Sample Towers · Location A'),inB=load('b','Sample Towers · Location B'),other=load('other','Harbour Road'),removed=load('z','Sample Towers · Location Z');
const ALL=[own,inA,inB,other,removed];
const numbers=(list:QuarryPurchase[])=>list.map(value=>value.purchaseNumber);
const filters=(extra:Partial<SupplierLoadFilters>={})=>({...emptySupplierLoadFilters(),...extra});
const WHOLE=familyProjectKey('main');

describe('Supplier Loads of a main project',()=>{
  it('offers the whole project as one Project choice, next to the single places',()=>{
    const labels=supplierLoadFilterOptions(ALL,[family]).projects.map(option=>option.label);
    expect(labels).toContain('Sample Towers · all locations');
    expect(labels).toContain('Sample Towers · Location A');
    expect(supplierLoadFilterOptions(ALL,[family]).projects.find(option=>option.label==='Sample Towers · all locations')!.id).toBe(WHOLE);
  });
  it('shows every location and the main project\'s own loads by default, and leaves out other projects and removed locations',()=>{
    expect(numbers(filterSupplierLoads(ALL,filters({project:WHOLE}),[family]))).toEqual(numbers([own,inA,inB]));
  });
  it('filters by location, with the main project\'s own records as their own choice',()=>{
    expect(numbers(filterSupplierLoads(ALL,filters({project:WHOLE,location:'a'}),[family]))).toEqual(numbers([inA]));
    expect(numbers(filterSupplierLoads(ALL,filters({project:WHOLE,location:'main'}),[family]))).toEqual(numbers([own]));
  });
  it('keeps the existing single-place filter exactly as it was',()=>{
    expect(numbers(filterSupplierLoads(ALL,filters({project:'a'})))).toEqual(numbers([inA]));
    expect(numbers(filterSupplierLoads(ALL,filters({project:'a'}),[family]))).toEqual(numbers([inA]));
    expect(numbers(filterSupplierLoads(ALL,emptySupplierLoadFilters(),[family]))).toEqual(numbers(ALL));
    expect(supplierLoadFilterOptions(ALL).projects.map(option=>option.label)).not.toContain('Sample Towers · all locations');
  });
  it('does not offer the whole project when none of its loads exist',()=>{
    expect(supplierLoadFilterOptions([other],[family]).projects.map(option=>option.id)).not.toContain(WHOLE);
  });
});
