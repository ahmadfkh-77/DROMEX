import {describe,expect,it} from 'vitest';

import {findLoss} from '../desktop/src/app/older-backup';

const empty={getAllAsync:async()=>[]} as never;
const fuel=(payload:unknown)=>findLoss(empty,empty,{laptop:[['dromex.draft.fuel.v2',JSON.stringify(payload)]],backup:[]});

describe('unfinished fuel forms in the older-backup warning',()=>{
  it('does not count a price the fuel screen filled in by itself',async()=>{
    expect(await fuel({tab:'delivery',delivery:{pricePerLitreUsd:'0.95',litres:'',notes:''}})).toBeNull();
  });
  it('counts a filled station fill even when another tab is open',async()=>{
    expect((await fuel({tab:'history',fill:{receiptNumber:'R-1'}}))?.drafts).toBe(1);
  });
});
