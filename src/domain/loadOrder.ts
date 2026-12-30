import {localDay} from './companyDailyReport';
import type {ConfirmedLoad} from './loads';
import {waitsForNumber} from './receiptIdentity';

/** OQ-213. In which order the loads stand on Home and in Load History. The files that are made stay by date. */
export type LoadOrder={by:'date'|'number';oldestFirst:boolean};
export const DEFAULT_LOAD_ORDER:LoadOrder={by:'date',oldestFirst:false};
export const LOAD_ORDER_KEY='dromex.load-order.v1';

export const loadOrderText=(order:LoadOrder)=>`${order.by}:${order.oldestFirst?'oldest':'newest'}`;
export function parseLoadOrder(text:string|null):LoadOrder{
  const found=/^(date|number):(newest|oldest)$/.exec(text??'');
  return found?{by:found[1] as LoadOrder['by'],oldestFirst:found[2]==='oldest'}:DEFAULT_LOAD_ORDER;
}

/** Below: loads from before there were numbers. Above: those that still wait for theirs. */
const LEGACY=0,NUMBERED=1,WAITING=2;
type Place={rank:number;series:string;number:readonly number[]};
function placeOf(load:ConfirmedLoad):Place{
  if(waitsForNumber(load))return{rank:WAITING,series:'',number:[]};
  if(!load.loadNumber)return{rank:LEGACY,series:'',number:[]};
  // Builds 23 to 25 gave PREFIX-YEAR-NNN; a series goes on after those with PREFIX-NNNNN (DEC-504).
  const older=/^(.+)-(\d{4})-(\d{3,})$/.exec(load.loadNumber);if(older)return{rank:NUMBERED,series:older[1]!,number:[0,Number(older[2]),Number(older[3])]};
  const usual=/^(.+)-(\d+)$/.exec(load.loadNumber);
  return{rank:NUMBERED,series:usual?.[1]??load.loadNumber,number:[1,0,Number(usual?.[2]??0)]};
}
const byText=(one:string,other:string)=>one<other?-1:one>other?1:0;

export function orderLoads<T extends ConfirmedLoad>(loads:readonly T[],order:LoadOrder):T[]{
  const turn=order.oldestFirst?1:-1;
  const placed=loads.map(load=>({load,place:placeOf(load)}));
  type Placed=(typeof placed)[number];
  const byDate=(one:Placed,other:Placed)=>turn*byText(one.load.confirmedAt,other.load.confirmedAt);
  const byNumber=({place:one}:Placed,{place:other}:Placed)=>turn*(one.rank-other.rank)||byText(one.series,other.series)
    ||turn*(one.number.map((part,at)=>part-(other.number[at]??0)).find(Boolean)??0);
  return placed.sort((one,other)=>order.by==='date'?byDate(one,other):byNumber(one,other)||byDate(one,other)).map(each=>each.load);
}

/** The few on Home, newest first. By number, a series that is used less must not hide the others, nor be hidden by them. */
export function recentLoads<T extends ConfirmedLoad>(loads:readonly T[],by:LoadOrder['by'],count:number):T[]{
  // They arrive newest first, as Load History reads them.
  if(by==='date')return loads.slice(0,count);
  const ordered=orderLoads(loads,{by,oldestFirst:false});
  const taken=new Map<string,number>(),entered=(load:T)=>load.enteredAt??load.confirmedAt;
  const highest=ordered.map(load=>({load,place:placeOf(load)})).filter(({place})=>{
    const series=`${place.rank} ${place.series}`,before=taken.get(series)??0;taken.set(series,before+1);return before<count;
  });
  const kept=new Set(highest.sort((one,other)=>other.place.rank-one.place.rank||byText(entered(other.load),entered(one.load))).slice(0,count).map(each=>each.load));
  return ordered.filter(load=>kept.has(load));
}

const MONTHS=['January','February','March','April','May','June','July','August','September','October','November','December'];
/** Why a load stands where its number does not fit: it was entered on another day than its own date. */
export function enteredOn(load:Pick<ConfirmedLoad,'confirmedAt'|'enteredAt'>):string|null{
  if(!load.enteredAt||!Number.isFinite(Date.parse(load.enteredAt)))return null;
  const day=localDay(load.enteredAt),own=localDay(load.confirmedAt);
  if(day===own)return null;
  const[year,month,date]=day.split('-').map(Number);
  return `Entered on ${date} ${MONTHS[month!-1]}${day.slice(0,4)===own.slice(0,4)?'':` ${year}`}`;
}
