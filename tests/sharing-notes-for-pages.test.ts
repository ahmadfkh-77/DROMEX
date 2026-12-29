import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';

import {buildBitumenOverview,overusedBitumen} from '../src/domain/bitumen';
import {overuseText} from '../src/domain/overuse';
import {photosElsewhereText} from '../src/domain/sharing';
import {arrivedAfter,arrivedText,readSharedReport,recordIdsOf} from '../src/domain/sharedReport';
import {buildStockItemOverview,overusedStock} from '../src/domain/stock';

/** DEC-719, DEC-733, DEC-734: the small sentences a page adds when several devices work together. */
describe('a report that was given away before everything had arrived',()=>{
  const page=(...ids:string[])=>[{projectId:'road',loads:ids.map(id=>({id,itemName:'Sand',unit:{symbol:'t'}}))},{fuel:[{id:'fill-1'}]}];
  it('counts the records that were not in it',()=>{
    const shared={at:'2026-12-24T18:00:00.000Z',ids:[...recordIdsOf(page('a','b'))]};
    expect(shared.ids).toEqual(['a','b','fill-1']);
    expect(arrivedAfter(shared,recordIdsOf(page('a','b')))).toBe(0);
    expect(arrivedAfter(shared,recordIdsOf(page('a','b','c','d')))).toBe(2);
    // One that was cancelled since then is not one that arrived.
    expect(arrivedAfter(shared,recordIdsOf(page('c')))).toBe(1);
    expect(arrivedAfter(null,recordIdsOf(page('a')))).toBe(0);
  });
  it('says it in the words of the mockup',()=>{
    expect(arrivedText(2)).toBe('2 records arrived after you shared this. You can share it again.');
    expect(arrivedText(1)).toMatch(/^1 record arrived/);
  });
  it('does not stumble over what was stored',()=>{
    for(const stored of [null,'','no','{}','[]','null','{"at":"x","ids":[1]}'])expect(readSharedReport(stored)).toBeNull();
    expect(readSharedReport('{"at":"x","ids":["a"]}')).toEqual({at:'x',ids:['a']});
  });
  it('is remembered by the PDF and the Excel of both daily reports',()=>{
    for(const path of ['src/ui/screens/ReportsScreen.tsx','src/ui/screens/CompanyDailyReportScreen.tsx']){
      const source=readFileSync(path,'utf8');
      expect(source.match(/await rememberSharedReport\(report\.id|await given\(report\)/g),path).toHaveLength(2);
    }
  });
});

describe('Home, when records of another device arrive',()=>{
  it('reads its lists again, on the phone and in a wide window',()=>{
    const wide=readFileSync('desktop/src/app/layout/DesktopHome.tsx','utf8'),card=readFileSync('src/ui/components/CompanyDailyReportCard.tsx','utf8');
    // One reader for the recent loads and for the figures of today.
    expect(wide.match(/useRead\(read\)/g)).toHaveLength(2);
    expect(wide).toMatch(/const news=useNewsCount\(\);[\s\S]*?useEffect\([\s\S]*?\},\[news\]\);/);
    expect(card).toMatch(/useNews\(\(\)=>\{if\(open\)/);
  });
});

describe('photos on another device',()=>{
  it('says how many and where',()=>{
    expect(photosElsewhereText([{count:3,place:'Owner phone'}])).toBe('3 photos on Owner phone');
    expect(photosElsewhereText([{count:1,place:'Office laptop'},{count:2,place:null}])).toBe('1 photo on Office laptop · 2 photos on the phone whose backup was brought in');
    expect(photosElsewhereText([])).toBeNull();
  });
});

describe('more taken from a batch than it had',()=>{
  const closure=(batchId:string)=>({id:'c',kind:'bitumen',batchId,closedOn:'2026-12-20',reason:'Empty',leftover:-5,closedAt:'2026-12-20T10:00:00.000Z',reopenedAt:null,reopenReason:null}) as never;
  const bitumen=(id:string,usedKg:number,recordStatus='Active')=>({id,batchNumber:`BIT-${id}`,arrivedAt:`2026-12-0${id}T08:00:00.000Z`,deliveredKg:1000,adjustmentKg:0,usedKg,recordStatus}) as never;
  it('is an Overfill Alert for bitumen',()=>{
    const {batches}=buildBitumenOverview([bitumen('1',1120),bitumen('2',400),bitumen('3',1000),bitumen('4',2000,'Cancelled'),bitumen('5',1005)],null,[closure('5')]);
    expect(overusedBitumen(batches)).toEqual([{batchNumber:'BIT-1',amount:120}]);
    expect(overuseText('BIT-1','120 kg')).toMatch(/^Overfill Alert: 120 kg more was taken from BIT-1 than it had\. Everything is saved\./);
  });
  it('and for every stock item',()=>{
    const item={itemId:'cement',itemName:'Cement',unitSymbol:'kg',unitName:'Kilogram',prefix:'CEM'};
    const batch=(id:string)=>({id,itemId:'cement',batchNumber:`CEM-${id}`,arrivedAt:`2026-12-0${id}T08:00:00.000Z`,quantity:100,recordStatus:'Active'}) as never;
    const use=(batchId:string,quantity:number)=>({id:`${batchId}-${quantity}`,groupId:`${batchId}-${quantity}`,itemId:'cement',batchId,quantity,usedOn:'2026-12-10',kind:'use',source:'manual',createdAt:'2026-12-10T08:00:00.000Z',note:null}) as never;
    const {batches}=buildStockItemOverview(item,[batch('1'),batch('2')],[use('1',60),use('1',70),use('2',100)]);
    expect(overusedStock(batches)).toEqual([{batchNumber:'CEM-1',amount:30}]);
  });
  it('is on the list and on the batch, so that nobody has to look for it',()=>{
    expect(readFileSync('src/ui/screens/BitumenScreen.tsx','utf8').match(/overuseText\(/g)).toHaveLength(2);
    expect(readFileSync('src/ui/screens/StockScreen.tsx','utf8').match(/overuseText\(/g)).toHaveLength(2);
  });
});

describe('restoring a backup file on a device that shares',()=>{
  it('says before it that sharing stops',()=>{
    const page=readFileSync('src/ui/screens/BackupRestoreScreen.tsx','utf8');
    expect(page).toContain('Restoring stops that first, so old records can never replace newer ones on the server.');
    expect(page.indexOf('Restoring stops that first')).toBeLessThan(page.indexOf('04 · Protect current data before restore'));
  });
});
