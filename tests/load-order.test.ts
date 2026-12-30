import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';

import {recentLoadRows} from '../desktop/src/app/layout/model';
import {DEFAULT_LOAD_ORDER,enteredOn,orderLoads,parseLoadOrder,recentLoads} from '../src/domain/loadOrder';
import type {ConfirmedLoad} from '../src/domain/loads';
import {waitingNumber} from '../src/domain/waitingNumber';

/** OQ-213. The order of the loads: output/load-order-mockup.html, approved by the Owner on 2026-12-30. */
const at=(day:string,time:string)=>new Date(`${day}T${time}:00`).toISOString();
const load=(loadNumber:string|null,day:string,time:string,over:Partial<ConfirmedLoad>={})=>({id:`${loadNumber}-${day}-${time}`,loadNumber,confirmedAt:at(day,time),enteredAt:at(day,time),customerName:'A',projectName:'B',destinationAddress:null,itemName:'C',billedQuantity:1,outputUnitSymbol:'t',finalTotalUsd:null,status:'Confirmed',...over}) as ConfirmedLoad;
/** The six loads of the Owner's picture. Number 6 was entered on the 30th with the date of the 29th. */
const six=[
  load('LOAD-00005','2026-12-30','08:06'),load('LOAD-00004','2026-12-30','08:03'),load('LOAD-00006','2026-12-29','08:05',{enteredAt:at('2026-12-30','08:05')}),
  load('LOAD-00003','2026-12-29','07:35'),load('LOAD-00002','2026-12-28','21:45'),load('LOAD-00001','2026-12-28','18:07'),
];
const numbers=(loads:readonly ConfirmedLoad[])=>loads.map(each=>each.loadNumber===null?'none':each.loadNumber!.replace(/^LOAD-0*/,'')).join(' ');
const WAITS=load(waitingNumber('made-up-load'),'2026-12-27','10:00');

describe('the order of the loads',()=>{
  it('is by date first, as it always was',()=>{
    expect(numbers(orderLoads(six,DEFAULT_LOAD_ORDER))).toBe('5 4 6 3 2 1');
    expect(numbers(orderLoads(six,{by:'date',oldestFirst:true}))).toBe('1 2 3 6 4 5');
  });
  it('is by number when that is chosen, whatever the date is',()=>{
    expect(numbers(orderLoads(six,{by:'number',oldestFirst:false}))).toBe('6 5 4 3 2 1');
    expect(numbers(orderLoads(six,{by:'number',oldestFirst:true}))).toBe('1 2 3 4 5 6');
  });
  it('counts as people do, also after 99999',()=>{
    const long=[load('LOAD-99999','2026-12-01','08:00'),load('LOAD-100000','2026-12-01','09:00'),load('LOAD-00100','2026-12-30','08:00')];
    expect(numbers(orderLoads(long,{by:'number',oldestFirst:false}))).toBe('100000 99999 100');
  });
  it('has a load that waits for its number at the top, and one from before there were numbers at the end',()=>{
    const all=[...six,WAITS,load(null,'2026-12-31','08:00')];
    const newest=orderLoads(all,{by:'number',oldestFirst:false}),oldest=orderLoads(all,{by:'number',oldestFirst:true});
    expect(newest[0]).toBe(WAITS);expect(newest.at(-1)!.loadNumber).toBeNull();
    expect(oldest.at(-1)).toBe(WAITS);expect(oldest[0]!.loadNumber).toBeNull();
  });
  it('keeps each series of numbers together, the older kind of number below the newer',()=>{
    const mixed=[load('PLA-00002','2026-12-02','08:00'),load('ASP-00001','2026-12-03','08:00'),load('PLA-2026-014','2026-10-01','08:00'),load('PLA-00001','2026-12-01','08:00'),load('PLA-2026-013','2026-09-30','08:00')];
    expect(orderLoads(mixed,{by:'number',oldestFirst:false}).map(each=>each.loadNumber)).toEqual(['ASP-00001','PLA-00002','PLA-00001','PLA-2026-014','PLA-2026-013']);
  });
  it('changes nothing in the list it was given',()=>{const before=[...six];orderLoads(six,{by:'number',oldestFirst:true});expect(six).toEqual(before);});
});

describe('the six recent loads on Home',()=>{
  const many=Array.from({length:20},(_,index)=>load(`LOAD-${String(index+1).padStart(5,'0')}`,'2026-12-10',`08:${String(index).padStart(2,'0')}`)).reverse();
  it('are the newest by date, or the highest numbers',()=>{
    const backdated=load('LOAD-00021','2026-11-01','08:00',{enteredAt:at('2026-12-30','08:00')});
    expect(numbers(recentLoads([...many,backdated],'date',6))).toBe('20 19 18 17 16 15');
    expect(numbers(recentLoads([...many,backdated],'number',6))).toBe('21 20 19 18 17 16');
  });
  it('are the last ones entered when there are several series, so that none hides the others',()=>{
    const other=load('ZED-00001','2026-12-30','09:00');
    const shown=recentLoads([...many,other],'number',6).map(each=>each.loadNumber);
    expect(shown).toHaveLength(6);expect(shown).toContain('ZED-00001');expect(shown).toContain('LOAD-00020');
  });
  it('always hold a load that waits for its number',()=>{expect(recentLoads([...many,WAITS],'number',6)[0]).toBe(WAITS);});
  it('say on which day a load was entered when that is another day',()=>{
    const rows=recentLoadRows(six,'2026-12-30','number');
    expect(rows.map(row=>row.number.slice(-1)).join('')).toBe('654321');
    expect(rows[0]).toMatchObject({when:'2026-12-29 08:05',entered:'Entered on 30 December'});expect(rows[1]).toMatchObject({when:'Today 08:06',entered:null});
    expect(recentLoadRows(six,'2026-12-30').map(row=>row.number.slice(-1)).join('')).toBe('546321');
  });
});

describe('the sign on a load that was entered on another day',()=>{
  it('names the day, and the year when that is another one',()=>{
    expect(enteredOn(six[2]!)).toBe('Entered on 30 December');expect(enteredOn(six[0]!)).toBeNull();
    expect(enteredOn(load('LOAD-00007','2026-12-31','08:00',{enteredAt:at('2027-01-02','08:00')}))).toBe('Entered on 2 January 2027');
  });
  it('is not there for old loads that do not know it',()=>{
    expect(enteredOn(load('LOAD-00007','2026-12-31','08:00',{enteredAt:null}))).toBeNull();
    expect(enteredOn(load('LOAD-00007','2026-12-31','08:00',{enteredAt:'broken'}))).toBeNull();
  });
});

describe('the choice',()=>{
  it('is kept, and anything unreadable gives the usual order',()=>{
    expect(parseLoadOrder('number:oldest')).toEqual({by:'number',oldestFirst:true});expect(parseLoadOrder('date:newest')).toEqual(DEFAULT_LOAD_ORDER);
    for(const broken of [null,'','x','number','number:sideways'])expect(parseLoadOrder(broken)).toEqual(DEFAULT_LOAD_ORDER);
  });
  const read=(path:string)=>readFileSync(path,'utf8').replaceAll('\r\n','\n');
  it('has the approved words',()=>{
    const buttons=read('src/ui/components/LoadOrderChoice.tsx');
    for(const text of ['By date','By load number','Newest first','Oldest first','tap to turn around'])expect(buttons).toContain(text);
    expect(read('src/ui/screens/LoadHistoryScreen.tsx')).toContain('Order of the loads');
  });
  it('is on Home and in Load History, and the files that are made stay by date',()=>{
    const history=read('src/ui/screens/LoadHistoryScreen.tsx'),home=read('desktop/src/app/layout/DesktopHome.tsx');
    expect(home).toContain('<LoadOrderChoice');expect(history).toContain('<LoadOrderChoice');
    expect(history).toContain('for(const load of orderLoads(filtered,order))');
    expect(history).toContain('<LoadHistoryExport headers={headers} loads={filtered}');
  });
});
