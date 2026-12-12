import {afterEach,describe,expect,it,vi} from 'vitest';

import {setBridge} from '../desktop/src/app/bridge';
import {shareAsync} from '../desktop/src/app/shims/sharing';

const calls:Array<[string,unknown[]]>=[];
setBridge({documentDirectory:'file:///x/',cacheDirectory:'file:///y/',call:async(method,...args)=>{calls.push([method,args]);return true;}});
afterEach(()=>{calls.length=0;vi.restoreAllMocks();});
const offered=()=>calls[0]![1][1];

describe('the name offered when a file is saved on the laptop',()=>{
  it('uses the sheet title when a PDF has only its temporary number',async()=>{
    await shareAsync('file:///y/print-1797009097593-6.pdf',{dialogTitle:'Share Pavement Quantity PDF'});
    expect(offered()).toBe('Pavement Quantity.pdf');
  });
  it('keeps a name the app gave the file',async()=>{
    await shareAsync('file:///y/Load-History-2026-12-11.pdf',{dialogTitle:'Share Load History'});
    expect(offered()).toBe('Load-History-2026-12-11.pdf');
  });
  it('keeps the temporary number when there is no title to use',async()=>{
    await shareAsync('file:///y/print-1-1.pdf');
    expect(offered()).toBe('print-1-1.pdf');
  });
});
