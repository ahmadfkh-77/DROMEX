import {describe,expect,it} from 'vitest';

import {buildDieselBatchReport} from '../src/domain/dieselBatchReport';
import {groupProjectFuelByEquipment,type FuelMovement} from '../src/domain/fuel';
import type {DieselBatchOverview} from '../src/domain/fuelBatches';
import {buildFillRows,projectFuelSummary} from '../src/domain/fuelBatchViews';
import {inLoadRecordsScope} from '../src/domain/projectLoadRecords';
import type {ProjectFamily} from '../src/domain/projectPlace';

/** Step D (D7). A main project's fuel history: every location's fills, each fill counted once, own records last. */
const family:ProjectFamily={main:{id:'main',name:'Sample Towers'},locations:[{id:'a',name:'Location A'},{id:'b',name:'Location B'}],isWhole:true};
const fill=(id:string,projectId:string|null,equipment:string,litres:number,extra:Partial<FuelMovement>={}):FuelMovement=>({
  id,type:'fill',fuelType:'diesel',correctionHistory:[],confirmedAt:'2026-12-10T08:00:00',litres,previousBalanceLitres:null,differenceLitres:null,supplierId:null,supplierName:null,
  equipmentType:'machine',equipmentId:equipment.toLowerCase(),equipmentName:equipment,projectId,projectName:projectId?`Sample Towers · ${projectId}`:null,destinationType:projectId?'project':'unassigned',companySiteId:null,companySiteName:null,companySiteIsActive:null,
  ticketNumber:null,odometerReading:null,reason:null,notes:null,fuelPriceHistoryId:null,pricePerLitreUsd:null,priceOverrideReason:null,consumptionCostUsd:null,subtotalUsd:null,vatRatePercent:null,vatAmountUsd:null,
  finalTotalUsd:null,paymentStatus:'Unpriced',status:'Active',cancellationReason:null,cancelledAt:null,balanceAfterLitres:0,fuelSource:'tank',fuelStationId:null,fuelStationName:null,batchId:null,...extra,
});
const movements=[
  fill('f1','a','Loader',120),fill('f2','a','Dump truck',85,{confirmedAt:'2026-12-11T08:00:00'}),fill('f3','b','Excavator',60),fill('f4','main','Generator',25),
  fill('x1','a','Loader',500,{status:'Cancelled'}),fill('x2','other','Loader',900),fill('x3','z','Loader',70),
];
const overview:DieselBatchOverview={started:true,startedAt:'2026-10-01T06:00:00.000Z',tankLitres:0,overfillAlert:false,outstandingShortfallLitres:0,batches:[],fills:{},adjustments:[],changes:[]};
const names={projects:[{id:'a',name:'Sample Towers · Location A'},{id:'b',name:'Sample Towers · Location B'},{id:'main',name:'Sample Towers'}],companySites:[],stations:[]};

describe('a main project\'s fuel',()=>{
  const ids=['main','a','b'];
  it('groups the fills of every location by equipment, counting each once and leaving out cancelled, other projects and removed locations',()=>{
    const usage=groupProjectFuelByEquipment(movements,ids);
    expect(usage.map(group=>[group.equipmentName,group.totalLitres,group.fillCount])).toEqual([['Loader',120,1],['Dump truck',85,1],['Excavator',60,1],['Generator',25,1]]);
    expect(usage.reduce((sum,group)=>sum+group.totalLitres,0)).toBe(290);
  });
  it('totals the whole project, and a single location is exactly its own',()=>{
    expect(projectFuelSummary(ids,movements,overview)).toMatchObject({totalLitres:290,fillCount:4});
    expect(projectFuelSummary('a',movements,overview)).toMatchObject({totalLitres:205,fillCount:2});
    expect(groupProjectFuelByEquipment(movements,'a')).toEqual(groupProjectFuelByEquipment(movements,['a']));
  });
  it('filters by location, with the main project\'s own records as their own choice',()=>{
    const pick=(locationId:string)=>movements.filter(movement=>inLoadRecordsScope(movement,family,locationId)&&movement.status==='Active').map(movement=>movement.id);
    expect(pick('')).toEqual(['f1','f2','f3','f4']);
    expect(pick('b')).toEqual(['f3']);
    expect(pick('main')).toEqual(['f4']);
    expect(buildFillRows(movements.filter(movement=>inLoadRecordsScope(movement,family,'')),overview).map(row=>row.destinationId).sort()).toEqual(['a','a','b','main']);
  });
});

describe('the Project Fuel PDF of a main project',()=>{
  const report=(filter:Parameters<typeof buildDieselBatchReport>[0]['filter'])=>buildDieselBatchReport({movements,overview,names,filter,exportedAt:'2026-12-20T10:00:00'});
  it('covers the fills of every location and names the whole project in the header',()=>{
    const whole=report({projectIds:['main','a','b'],projectLabel:'Sample Towers · all locations',includePrices:false});
    expect(whole.metadata).toContainEqual({label:'Project filter',value:'Sample Towers · all locations'});
    // Loader 120 + Dump truck 85 + Excavator 60 + Generator 25; the cancelled, other-project and removed-location fills are left out.
    expect(whole.machineTotals.find(row=>row.total)?.litres).toContain('290');
    expect(report({projectId:'a',includePrices:false}).machineTotals.find(row=>row.total)?.litres).toContain('205');
  });
});
