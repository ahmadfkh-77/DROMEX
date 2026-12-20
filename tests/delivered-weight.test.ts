import {describe,expect,it} from 'vitest';
import {addUnitQuantities,deliveredTally,otherUnitsText,type DeliveredLoad} from '../src/domain/deliveredWeight';
import {buildDashboardSnapshot,resolveDashboardRange} from '../src/domain/dashboard';
import type {BusinessReportData} from '../src/domain/businessReports';

// A direct load is stored with a 1 kg placeholder net weight.
const direct=(quantity:number,unit:string):DeliveredLoad=>({quantityMethod:'direct',netWeightKg:1,directQuantity:quantity,directUnitSymbol:unit,billedQuantity:quantity,outputUnitSymbol:unit});
const weighed:DeliveredLoad={quantityMethod:'weighbridge',netWeightKg:12400,directQuantity:null,directUnitSymbol:null,billedQuantity:12.4,outputUnitSymbol:'t'};
const example=[weighed,direct(10,'t'),direct(5,'t'),direct(8,'m³'),direct(3,'trips')];

describe('DEC-592 delivered tonnes',()=>{
  it('counts weights only and keeps other units apart',()=>{
    const tally=deliveredTally(example);
    expect(tally.kg).toBe(27400);
    expect(otherUnitsText(tally.other)).toBe('8 m³ · 3 trips');
  });
  it('keeps a load typed in m³ as m³ even when billed in tonnes',()=>{
    expect(deliveredTally([{...direct(8,'m³'),billedQuantity:19.2,outputUnitSymbol:'t'}])).toEqual({kg:0,other:[{unit:'m³',quantity:8}]});
  });
  it('counts kg as weight and merges the same unit',()=>{
    expect(deliveredTally([direct(500,'kg')])).toEqual({kg:500,other:[]});
    expect(addUnitQuantities([[{unit:'m³',quantity:8}],[{unit:'m³',quantity:2.5}]])).toEqual([{unit:'m³',quantity:10.5}]);
  });
  it('applies the same rule on the Home dashboard and orders projects by tonnes',()=>{
    const rows=example.map((load,index)=>({'Record ID':`l${index}`,'Confirmed At':'2026-08-14T08:00:00','Project ID':'p1','Project':'Road'}));
    const heavy={'Record ID':'h','Confirmed At':'2026-08-14T08:00:00','Project ID':'p2','Project':'Bridge'};
    const data={loads:[...rows,heavy],loadQuantities:{...Object.fromEntries(example.map((load,index)=>[`l${index}`,load])),h:direct(30,'t')},
      projects:[{'Project ID':'p1','Project':'Road','Status':'active'},{'Project ID':'p2','Project':'Bridge','Status':'active'}],
      dailyReports:[],payments:[],openingBalances:[],quarryPurchases:[],fuelMovements:[]} as unknown as BusinessReportData;
    const {production}=buildDashboardSnapshot(data,resolveDashboardRange('today','2026-08-14'));
    expect(production.netTonnes).toBeCloseTo(57.4,9);
    expect(otherUnitsText(production.otherDelivered)).toBe('8 m³ · 3 trips');
    expect(production.projects.map(project=>[project.name,project.netTonnes])).toEqual([['Bridge',30],['Road',27.4]]);
  });
});
