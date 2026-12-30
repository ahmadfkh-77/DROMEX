import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';

import {numberGivenAgain} from '../src/domain/oldNumber';
import type {QuarryPurchase} from '../src/domain/quarry';
import {emptySupplierLoadFilters,filterSupplierLoads,groupSupplierLoadList,supplierLoadCancelledCount,supplierLoadCountLine,supplierLoadDriver,supplierLoadFilterOptions,supplierLoadResultLine,type SupplierLoadFilters} from '../src/domain/supplierLoadFilter';

let sequence=0;
function load(extra:Partial<QuarryPurchase>={}):QuarryPurchase{
  sequence+=1;
  return {id:`q${sequence}`,purchaseNumber:`QP-${String(sequence).padStart(3,'0')}`,confirmedAt:'2026-12-10T09:00:00',supplierId:'sup_a',supplierName:'Al Noor Quarry',
    projectId:'p_road',projectName:'Road 7',destinationType:'project',companySiteId:null,companySiteName:null,itemId:'i_sand',itemName:'Sand',itemCode:null,categoryName:'Aggregates',
    unitId:'u_m3',unitName:'Cubic metre',unitSymbol:'m³',quantityCubicMetres:10,deliveryMethod:'company',driverId:'d_sami',driverName:'Sami',truckId:'t1',truckPlate:'AB 123',
    supplierTicketNumber:null,priceBasis:'per_unit',unitPriceUsd:null,subtotalUsd:null,vatMode:'none',vatInclusive:false,vatRatePercent:null,vatAmountUsd:null,finalTotalUsd:null,
    paymentStatus:'Unpriced',notes:null,photos:[],status:'Active',cancellationReason:null,cancelledAt:null,correctionHistory:[],updatedAt:'2026-12-10T09:00:00',...extra} as QuarryPurchase;
}
const filters=(extra:Partial<SupplierLoadFilters>={}):SupplierLoadFilters=>({...emptySupplierLoadFilters(),...extra});
const numbers=(list:QuarryPurchase[])=>list.map(value=>value.purchaseNumber);

const L1=load();
const L2=load({supplierId:'sup_d',supplierName:'Delta Sand Co.',itemId:'i_gravel',itemName:'Gravel',driverId:'d_omar',driverName:'Omar',truckPlate:'CD 456',confirmedAt:'2026-12-12T08:00:00'});
const L3=load({deliveryMethod:'supplier',driverId:'',driverName:'',truckId:'',truckPlate:'XY 9',supplierId:'sup_d',supplierName:'Delta Sand Co.',confirmedAt:'2026-12-14T08:00:00'});
const L4=load({projectId:null,projectName:null,destinationType:'company_site',companySiteId:'s_yard',companySiteName:'Yard B',status:'Cancelled',cancellationReason:'Wrong',cancelledAt:'2026-12-15T10:00:00',confirmedAt:'2026-12-15T08:00:00'});
const L5=load({projectId:null,projectName:null,destinationType:'unassigned',supplierId:'sup_c',supplierName:'Cedar Asphalt',itemId:'i_asph',itemName:'Asphalt',driverName:'Sami',confirmedAt:'2026-12-16T08:00:00'});
const ALL=[L1,L2,L3,L4,L5];

describe('supplier load filter: each filter alone',()=>{
  it('finds a load by the number it had before (OQ-216)',()=>{
    const again=load({purchaseNumber:'SUP-00015',correctionHistory:[{correctedAt:'2026-12-16T08:00:00',correctedBy:'DROMEX',reason:numberGivenAgain('supplier load'),changes:[{field:'Load number',originalValue:'SUP-00012',newValue:'SUP-00015'}]}]});
    expect(filterSupplierLoads([L1,again],filters({search:'sup-00012'}))).toEqual([again]);
  });
  it('no filter keeps every load, cancelled ones included',()=>{expect(numbers(filterSupplierLoads(ALL,filters()))).toEqual(numbers(ALL));});
  it('status Active and Cancelled',()=>{
    expect(numbers(filterSupplierLoads(ALL,filters({status:'active'})))).toEqual(numbers([L1,L2,L3,L5]));
    expect(numbers(filterSupplierLoads(ALL,filters({status:'cancelled'})))).toEqual(numbers([L4]));
  });
  it('project matches the load project or company site',()=>{
    expect(numbers(filterSupplierLoads(ALL,filters({project:'p_road'})))).toEqual(numbers([L1,L2,L3]));
    expect(numbers(filterSupplierLoads(ALL,filters({project:'site:s_yard'})))).toEqual(numbers([L4]));
    expect(numbers(filterSupplierLoads(ALL,filters({project:'__unassigned__'})))).toEqual(numbers([L5]));
  });
  it('supplier',()=>{expect(numbers(filterSupplierLoads(ALL,filters({supplier:'sup_d'})))).toEqual(numbers([L2,L3]));});
  it('driver, and Supplier Delivering loads never match a driver',()=>{
    expect(numbers(filterSupplierLoads(ALL,filters({driver:'Sami'})))).toEqual(numbers([L1,L4,L5]));
    expect(numbers(filterSupplierLoads(ALL,filters({driver:'Omar'})))).toEqual(numbers([L2]));
    expect(supplierLoadDriver(L3)).toBeNull();
    // A Supplier Delivering load with a stale driver name still does not match.
    const stale=load({deliveryMethod:'supplier',driverName:'Sami'});
    expect(filterSupplierLoads([stale],filters({driver:'Sami'}))).toEqual([]);
  });
  it('material',()=>{expect(numbers(filterSupplierLoads(ALL,filters({material:'Gravel'})))).toEqual(numbers([L2]));});
  it('search as before: reference, supplier, project or site, item, driver, plate',()=>{
    expect(numbers(filterSupplierLoads(ALL,filters({search:'qp-002'})))).toEqual(numbers([L2]));
    expect(numbers(filterSupplierLoads(ALL,filters({search:'cedar'})))).toEqual(numbers([L5]));
    expect(numbers(filterSupplierLoads(ALL,filters({search:'yard b'})))).toEqual(numbers([L4]));
    expect(numbers(filterSupplierLoads(ALL,filters({search:'asphalt'})))).toEqual(numbers([L5]));
    expect(numbers(filterSupplierLoads(ALL,filters({search:'omar'})))).toEqual(numbers([L2]));
    expect(numbers(filterSupplierLoads(ALL,filters({search:' xy 9 '})))).toEqual(numbers([L3]));
  });
  it('dates as before: inclusive on the local load date',()=>{
    expect(numbers(filterSupplierLoads(ALL,filters({fromDate:'2026-12-12'})))).toEqual(numbers([L2,L3,L4,L5]));
    expect(numbers(filterSupplierLoads(ALL,filters({toDate:'2026-12-14'})))).toEqual(numbers([L1,L2,L3]));
    expect(numbers(filterSupplierLoads(ALL,filters({fromDate:'2026-12-12',toDate:'2026-12-14'})))).toEqual(numbers([L2,L3]));
  });
});

describe('supplier load filter: combined, clear, counts, empty',()=>{
  it('combines filters with AND',()=>{
    expect(numbers(filterSupplierLoads(ALL,filters({supplier:'sup_d',project:'p_road',material:'Sand'})))).toEqual(numbers([L3]));
    expect(numbers(filterSupplierLoads(ALL,filters({driver:'Sami',status:'active',fromDate:'2026-12-11'})))).toEqual(numbers([L5]));
    expect(filterSupplierLoads(ALL,filters({supplier:'sup_d',driver:'Sami'}))).toEqual([]);
  });
  it('clearing the filters restores the full list',()=>{
    const narrowed=filterSupplierLoads(ALL,filters({supplier:'sup_a',status:'cancelled',search:'sand'}));
    expect(narrowed.length).toBe(1);
    expect(filterSupplierLoads(ALL,emptySupplierLoadFilters())).toEqual(ALL);
  });
  it('counts and count lines',()=>{
    expect(supplierLoadCancelledCount(ALL)).toBe(1);expect(supplierLoadCancelledCount([L1])).toBe(0);
    expect(supplierLoadCountLine(5)).toBe('5 matching loads');expect(supplierLoadCountLine(1)).toBe('1 matching load');
    expect(supplierLoadResultLine(5)).toBe('5 matching supplier loads');expect(supplierLoadResultLine(1)).toBe('1 matching supplier load');
  });
  it('empty result and empty list',()=>{
    expect(filterSupplierLoads(ALL,filters({search:'nothing like this'}))).toEqual([]);
    expect(groupSupplierLoadList([],'supplier')).toEqual([]);expect(groupSupplierLoadList([],'project')).toEqual([]);
  });
  it('options: projects and sites, suppliers, company drivers only, materials, sorted and unique',()=>{
    const options=supplierLoadFilterOptions(ALL);
    expect(options.projects).toEqual([{id:'__unassigned__',label:'No project linked'},{id:'p_road',label:'Road 7'},{id:'site:s_yard',label:'Yard B'}]);
    expect(options.suppliers).toEqual([{id:'sup_a',label:'Al Noor Quarry'},{id:'sup_c',label:'Cedar Asphalt'},{id:'sup_d',label:'Delta Sand Co.'}]);
    expect(options.drivers).toEqual([{id:'Omar',label:'Omar'},{id:'Sami',label:'Sami'}]);
    expect(options.materials.map(value=>value.label)).toEqual(['Asphalt','Gravel','Sand']);
  });
});

describe('supplier load list grouping',()=>{
  it('under supplier is the existing grouping (default)',()=>{
    const groups=groupSupplierLoadList(ALL,'supplier');
    expect(groups.map(group=>group.name)).toEqual(['Al Noor Quarry','Cedar Asphalt','Delta Sand Co.']);
    expect(groups.map(group=>group.purchases.length)).toEqual([2,1,2]);
    // Unchanged from before: the hint counts linked projects only (Road 7), not the company site.
    expect(groups[0]!.hint).toBe('1 linked projects');expect(groups[1]!.hint).toBe('0 linked projects');
  });
  it('under project groups by project or site, unassigned last',()=>{
    const groups=groupSupplierLoadList(ALL,'project');
    expect(groups.map(group=>group.name)).toEqual(['Road 7','Yard B','No project linked']);
    expect(groups.map(group=>numbers(group.purchases))).toEqual([numbers([L1,L2,L3]),numbers([L4]),numbers([L5])]);
    expect(groups.map(group=>group.hint)).toEqual(['2 suppliers','1 supplier','1 supplier']);
  });
  it('grouping a filtered list neither loses nor duplicates a load',()=>{
    const filtered=filterSupplierLoads(ALL,filters({status:'active'}));
    for(const mode of ['supplier','project'] as const)expect(groupSupplierLoadList(filtered,mode).flatMap(group=>group.purchases).map(value=>value.id).sort()).toEqual(filtered.map(value=>value.id).sort());
  });
});

describe('Supplier Loads screen uses the shared filter card',()=>{
  const source=readFileSync('src/ui/screens/LoadHistoryScreen.tsx','utf8');
  const screen=source.slice(source.indexOf('function SupplierLoadHistory('),source.indexOf('function FilterChoice('));
  it('is closed by default and titled like the company list',()=>{
    expect(screen).toContain("useState(false)");
    expect(screen).toContain('Find supplier loads');
    expect(screen).toContain('styles.filterToggle');
    expect(screen).toContain('Clear filters');
  });
  it('has the group, status and selector controls in the mockup order',()=>{
    const order=['Under supplier','Under project','Cancelled (','label="Project"','label="Supplier"','label="Driver name"','label="Material name"','label="Search load"','From date','To date'].map(text=>screen.indexOf(text));
    expect(order.every(index=>index>=0)).toBe(true);
    expect([...order].sort((a,b)=>a-b)).toEqual(order);
    expect(screen).toContain('cancelledCount>0?');
  });
});
