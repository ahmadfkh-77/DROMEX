import {afterEach,describe,expect,it,vi} from 'vitest';

import {setBridge} from '../desktop/src/app/bridge';
import {alert} from '../desktop/src/app/shims/alert';
import * as Print from '../desktop/src/app/shims/print';

const calls:Array<[string,unknown[]]>=[];
function answer(reply:(method:string,args:unknown[])=>unknown){
  calls.length=0;
  setBridge({documentDirectory:'file:///x/',cacheDirectory:'file:///y/',call:async(method,...args)=>{calls.push([method,args]);return reply(method,args);}});
}
const asked=()=>calls[0]![1][0] as {buttons:string[];cancelIndex:number;destructive:boolean};
const settle=()=>new Promise(resolve=>setTimeout(resolve,0));
afterEach(()=>vi.restoreAllMocks());

describe('"Are you sure?" boxes on the laptop',()=>{
  it('runs only the button the user pressed',async()=>{
    answer(()=>1);const keep=vi.fn(),replace=vi.fn();
    alert('Replace?','All data',[{text:'Cancel',style:'cancel',onPress:keep},{text:'Replace',style:'destructive',onPress:replace}]);
    await settle();
    expect(replace).toHaveBeenCalledOnce();expect(keep).not.toHaveBeenCalled();
    expect(asked()).toMatchObject({buttons:['Cancel','Replace'],cancelIndex:0,destructive:true});
  });
  it('adds a Cancel button when there is none, so the Esc key can never press a real one',async()=>{
    answer(()=>2);const first=vi.fn(),second=vi.fn(),dismissed=vi.fn();
    alert('Choose',undefined,[{text:'Delete',style:'destructive',onPress:first},{text:'Print',onPress:second}],{onDismiss:dismissed});
    await settle();
    expect(asked()).toMatchObject({buttons:['Delete','Print','Cancel'],cancelIndex:2});
    expect(first).not.toHaveBeenCalled();expect(second).not.toHaveBeenCalled();expect(dismissed).toHaveBeenCalledOnce();
  });
  it('shows a plain message with OK',async()=>{
    answer(()=>0);
    alert('Saved');await settle();
    expect(asked()).toMatchObject({buttons:['OK'],cancelIndex:0,destructive:false});
  });
});

describe('PDFs on the laptop',()=>{
  it('asks for the phone’s page sizes, US Letter when none is given',async()=>{
    answer(()=>({uri:'file:///y/a.pdf'}));
    await Print.printToFileAsync({html:'<p>a</p>'});
    await Print.printToFileAsync({html:'<p>b</p>',width:176,height:500});
    expect(calls).toEqual([['pdf.create',['<p>a</p>',612,792]],['pdf.create',['<p>b</p>',176,500]]]);
  });
});
