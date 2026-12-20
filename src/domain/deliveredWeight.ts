import {mixKgForLoad} from './bitumenUse';

/**
 * DEC-592. "Delivered (t)" counts tonnes only from weighbridge loads and loads entered in tonnes or kg. A load in any other unit
 * (m³, trips …) is never added into tonnes; it is totalled in its own unit. The 1 kg placeholder stored on direct-entry loads is
 * never read.
 */
export type DeliveredLoad=Parameters<typeof mixKgForLoad>[0];
export type UnitQuantity={unit:string;quantity:number};
export type DeliveredTally={kg:number;other:UnitQuantity[]};

const round3=(value:number)=>Math.round(value*1000)/1000;

export function addUnitQuantities(lists:readonly (readonly UnitQuantity[])[]):UnitQuantity[]{
  const byUnit=new Map<string,number>();
  for(const list of lists)for(const {unit,quantity} of list)byUnit.set(unit,round3((byUnit.get(unit)??0)+quantity));
  return [...byUnit].map(([unit,quantity])=>({unit,quantity}));
}

export function deliveredTally(loads:readonly DeliveredLoad[]):DeliveredTally{
  let kg=0;
  const other:UnitQuantity[]=[];
  for(const load of loads){
    // The entered unit decides: a load typed in m³ stays m³ even when it was converted to tonnes for billing.
    const typed=load.quantityMethod==='direct'&&load.directQuantity!=null&&Boolean(load.directUnitSymbol?.trim());
    const weight=mixKgForLoad(typed?{...load,billedQuantity:null}:load);
    if(weight!=null){kg+=weight;continue;}
    if(load.quantityMethod!=='direct')continue;
    const quantity=load.directQuantity??load.billedQuantity;
    const unit=(load.directUnitSymbol??load.outputUnitSymbol??'').trim();
    if(quantity!=null&&quantity>0&&unit)other.push({unit,quantity});
  }
  return {kg:round3(kg),other:addUnitQuantities([other])};
}

/** "8 m³ · 3 trips", or an empty string when every load was a weight. */
export const otherUnitsText=(other:readonly UnitQuantity[])=>other.map(({unit,quantity})=>`${quantity.toLocaleString('en-US',{maximumFractionDigits:3})} ${unit}`).join(' · ');
