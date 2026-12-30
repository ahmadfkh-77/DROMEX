/** The wide desktop layout's own rules. Display only: every value comes from the phone app's records and helpers. */
import {localDay,localTime} from '../../../../src/domain/companyDailyReport';
import {enteredOn,recentLoads,type LoadOrder} from '../../../../src/domain/loadOrder';
import {loadNumberLabel} from '../../../../src/domain/loadNumberSeries';
import {formatUsd,type ConfirmedLoad} from '../../../../src/domain/loads';

export const wideFrom=1000,sidebarWidth=216,contentWidth=1280;
export const isWide=(width:number)=>width>=wideFrom;

/** The phone Home's parts, in the order it draws them. A change there stops the desktop build's test until it is placed. */
export function homeSlots<T>(parts:T[]){
  if(parts.length!==12)throw new Error(`Home has ${parts.length} parts; the desktop layout places 12.`);
  const[header,receipt,supplier,attention,report,totals,daily,stock,records,finance,setup,dashboard]=parts as [T,T,T,T,T,T,T,T,T,T,T,T];
  return{header,receipt,supplier,attention,report,totals,groups:[daily,stock,records,finance,setup],dashboard};
}

export function recentLoadRows(loads:ConfirmedLoad[],today:string,by:LoadOrder['by']='date'){
  return recentLoads(loads,by,6).map(load=>{
    const day=localDay(load.confirmedAt);
    return{
      id:load.id,
      number:loadNumberLabel(load.loadNumber),
      when:`${day===today?'Today':day} ${localTime(load.confirmedAt)}`,
      entered:enteredOn(load),
      who:load.customerName,
      where:load.projectName??load.destinationAddress??'Not recorded',
      what:load.itemName,
      quantity:`${load.billedQuantity.toFixed(3)} ${load.outputUnitSymbol}`,
      total:load.finalTotalUsd===null?'Unpriced':formatUsd(load.finalTotalUsd),
      cancelled:load.status==='Cancelled',
    };
  });
}
