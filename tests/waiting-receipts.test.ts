import {readFileSync} from 'node:fs';
import {beforeEach,describe,expect,it,vi} from 'vitest';

const given=vi.hoisted(()=>({shared:[] as unknown[][],printed:[] as unknown[][],plainText:false}));
vi.mock('../src/services/documentExport',()=>({exportAndShareLoadDocument:async(...all:unknown[])=>{given.shared.push(all);}}));
vi.mock('../src/services/bluetoothPrinter',()=>({printLoadBluetooth:async(...all:unknown[])=>{given.printed.push(all);return{name:'Printer',plainText:given.plainText};}}));
vi.mock('../src/services/receiptQrKey',()=>({receiptQrPayloadFor:async()=>'a code'}));

import type {ConfirmedLoad} from '../src/domain/loads';
import {fileNumber,finalCopiesToMake,NEW_RECEIPTS_FROM,numbersOf,receiptIdentity,titleOf,type CopyKind} from '../src/domain/receiptIdentity';
import {receiptQrFacts} from '../src/domain/receiptQr';
import {referenceOf,waitingWords} from '../src/domain/waitingNumber';
import {buildLoadDocumentHtml} from '../src/services/documentTemplates';
import {buildLoadEscPos} from '../src/services/escpos';
import {buildReceiptSlip,type SlipSegment} from '../src/services/receiptSlip';
import {numberGivenAgain,oldNumbersOf,wasNumber} from '../src/domain/oldNumber';
import {giveCopy} from '../src/ui/receiptCopies';
import {printLoad} from './support/printLoad';

/** DEC-715 and output/number-waiting-mockup.html: what a paper says while the server still has to give the number. */
const NOW=`${NEW_RECEIPTS_FROM}T09:57:31.000Z`,REFERENCE=referenceOf(printLoad.id);
const fresh:ConfirmedLoad={...printLoad,confirmedAt:NOW,enteredAt:NOW};
const waiting:ConfirmedLoad={...fresh,loadNumber:waitingWords(fresh.id)};
const copy=(kind:CopyKind,answer:null|'final'|'not_needed'=null)=>({kind,how:'shared' as const,madeAt:NOW,answer});
const final:ConfirmedLoad={...fresh,firstCopies:[copy('receipt')]};
const old:ConfirmedLoad={...printLoad};

const slip=(segments:SlipSegment[])=>segments.flatMap(segment=>segment.type==='text'?segment.blocks:[]).map(block=>block.type==='row'?`${block.label}=${block.value}`:'text' in block?block.text:'').join('\n');
const html=(value:string)=>value.replace(/<style>[\s\S]*?<\/style>/,'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
/** Every form in which a load leaves the app. */
const papers=(load:ConfirmedLoad)=>(['receipt','authorization'] as const).flatMap(kind=>(['58','80'] as const).flatMap(paper=>[
  {kind,name:`${kind} picture ${paper}`,text:slip(buildReceiptSlip(load,kind,paper,null,true))},
  {kind,name:`${kind} plain ${paper}`,text:buildLoadEscPos(load,kind,paper).toString('latin1')},
  {kind,name:`${kind} PDF ${paper}`,text:html(buildLoadDocumentHtml(load,kind,paper))},
]));

describe('a copy without an official number',()=>{
  it('is only PROVISIONAL, with the reference, in every form',()=>{
    for(const {name,text} of papers(waiting)){
      expect(text,name).toContain('PROVISIONAL');
      expect(text,name).toContain(REFERENCE);
      expect(text,name).not.toMatch(/Load No\.|Transaction|Waiting for number|DROMEX-WAITING|to follow/);
      expect(text,name).not.toContain(waiting.transactionNumber);
    }
  });
  it('never has the square code, whose facts are the official number',()=>{
    expect(receiptQrFacts(waiting)).toBeNull();
    expect(receiptQrFacts(fresh)).toMatchObject({load:'ASP-00048'});
  });
  it('has the reference in its file name',()=>{
    expect(fileNumber(waiting,'receipt')).toBe(`Provisional-${REFERENCE}`);
  });
});

describe('the final copy',()=>{
  it('has the official number, the reference and the line about the first copy',()=>{
    for(const {kind,name,text} of papers(final)){
      expect(text,name).toContain('ASP-00048');
      expect(text,name).not.toContain('PROVISIONAL');
      // Only of the paper that was given away before.
      if(kind==='receipt'){
        expect(text.replace(/\s+/g,' '),name).toContain(`Replaces the provisional copy with reference ${REFERENCE}, if one was given.`);
        expect(text,name).toContain('FINAL COPY');
        expect(text.replace(/\s+/g,' '),name).toMatch(new RegExp(`Temporary (${REFERENCE} )?ref\\.`));
      }else expect(text,name).not.toContain(REFERENCE);
    }
  });
  it('is asked for until it is made or nobody needs it',()=>{
    expect(finalCopiesToMake(final)).toHaveLength(1);
    expect(finalCopiesToMake({...waiting,firstCopies:[copy('receipt')]})).toEqual([]);
    for(const answer of ['final','not_needed'] as const)expect(finalCopiesToMake({...final,firstCopies:[copy('receipt',answer)]})).toEqual([]);
    // A second copy says it too, because the first paper is still somewhere.
    expect(receiptIdentity({...final,firstCopies:[copy('receipt','final')]},'receipt').replaces).toContain(REFERENCE);
  });
});

/** OQ-216 and output/double-number-mockup.html: the number was given a second time, and this load got a new one. */
describe('a load that was called something else before',()=>{
  const entry=(originalValue:string,newValue:string,correctedAt=NOW)=>({correctedAt,correctedBy:'DROMEX',reason:numberGivenAgain('load'),changes:[{field:'Load number',originalValue,newValue}]}) as ConfirmedLoad['correctionHistory'][number];
  const again:ConfirmedLoad={...fresh,correctionHistory:[entry('ASP-00031','ASP-00048')]};
  it('says on every paper which one it replaces, without calling it the final copy',()=>{
    for(const {kind,name,text} of papers(again)){
      expect(text.replace(/\s+/g,' '),name).toContain(`Replaces the ${kind==='receipt'?'receipt':'Delivery Authorization'} with the number ASP-00031, if one was given.`);
      expect(text,name).toContain('ASP-00048');
      expect(text,name).not.toMatch(/FINAL COPY|PROVISIONAL|Temporary/);
    }
  });
  it('says both, when the first paper was provisional and a later one had the old number',()=>{
    for(const {kind,name,text} of papers({...again,firstCopies:[copy('receipt','final')]}))if(kind==='receipt'){
      expect(text,name).toContain('FINAL COPY');
      expect(text.replace(/\s+/g,' '),name).toContain(`reference ${REFERENCE}, if one was given. Replaces the receipt with the number ASP-00031, if one was given.`);
    }
  });
  it('says nothing while it waits for the new number: that copy is provisional',()=>{
    for(const {name,text} of papers({...waiting,correctionHistory:[entry('ASP-00031',waitingWords(fresh.id))]}))expect(text,name).not.toContain('ASP-00031');
  });
  it('names the last number on the paper, and is found by all of them',()=>{
    const twice:ConfirmedLoad={...again,correctionHistory:[entry('ASP-00031','ASP-00040'),entry('ASP-00040','ASP-00048')]};
    expect(receiptIdentity(twice,'receipt').replaces).toBe('Replaces the receipt with the number ASP-00040, if one was given.');
    expect(numbersOf(twice)).toContain('ASP-00031');
    expect(wasNumber(twice.correctionHistory)).toBe('Was ASP-00031, ASP-00040');
  });
  it('is not a load that a person corrected',()=>{
    const corrected:ConfirmedLoad={...fresh,correctionHistory:[{correctedAt:NOW,correctedBy:'Sami',reason:'Wrong driver',changes:[{field:'Driver',originalValue:'Ali',newValue:'Omar'}]}] as ConfirmedLoad['correctionHistory']};
    expect(oldNumbersOf(corrected.correctionHistory)).toEqual([]);
    expect(wasNumber(corrected.correctionHistory)).toBeNull();
    expect(wasNumber(undefined)).toBeNull();
    expect(receiptIdentity(corrected,'receipt').replaces).toBeNull();
    // Not every list of loads brings the history along.
    expect(receiptIdentity({...fresh,correctionHistory:undefined as never},'receipt').replaces).toBeNull();
  });
});

describe('the Transaction line',()=>{
  it('is on no new paper',()=>{
    for(const {name,text} of papers(fresh)){expect(text,name).not.toContain('Transaction');expect(text,name).not.toContain(fresh.transactionNumber);}
    expect(titleOf(fresh)).toBe('ASP-00048');
    expect(fileNumber(fresh,'receipt')).toBe('ASP-00048');
  });
  it('stays on every paper of a load from before, however late it is printed',()=>{
    for(const {name,text} of papers(old)){expect(text,name).toContain('Transaction');expect(text.replace(/\s+/g,''),name).toContain(old.transactionNumber.replace(/\s+/g,''));}
    expect(titleOf(old)).toBe(old.transactionNumber);
    // Recorded now for a day long ago is new as well.
    expect(receiptIdentity({...old,enteredAt:NOW},'receipt').transaction).toBeNull();
  });
  it('stays where a load never got a number',()=>{
    for(const {name,text} of papers({...fresh,loadNumber:null}))expect(text,name).toContain('Transaction');
  });
});

describe('looking for a load',()=>{
  it('finds the number and the reference, but gives an old load no reference it never had',()=>{
    expect(numbersOf(waiting)).toContain(REFERENCE);
    expect(numbersOf(fresh)).toContain('ASP-00048');
    expect(numbersOf(fresh)).toContain(REFERENCE);
    expect(numbersOf(old)).not.toContain(REFERENCE);
  });
});

describe('giving a copy away',()=>{
  beforeEach(()=>{given.shared.length=0;given.printed.length=0;given.plainText=false;});
  /** A page that is still open, while the saved load may already have its number. */
  const repository=(saved:ConfirmedLoad|null)=>{
    const noted:unknown[]=[];
    return{noted,value:{getLoad:async()=>saved,noteCopy:async(id:string,what:object)=>void noted.push({id,...what})} as never};
  };
  const choices={header:null,paper:'58' as const,withQr:true,includeConversion:async()=>false};

  it('uses the load as it is saved, not as the page remembers it',async()=>{
    const saved=repository(fresh),result=await giveCopy(saved.value,waiting,'receipt','shared',choices);
    expect(given.shared).toEqual([[fresh,'receipt','58','a code',false]]);
    expect(saved.noted).toEqual([{id:'load-1',kind:'receipt',how:'shared',provisional:false}]);
    expect(result).toEqual({load:fresh,message:'Receipt PDF created.'});
  });
  it('writes down that it was provisional, without the square code',async()=>{
    const saved=repository(waiting),result=await giveCopy(saved.value,waiting,'authorization','printed',choices);
    expect(given.printed).toEqual([[waiting,'authorization','58',null,false]]);
    expect(saved.noted).toEqual([{id:'load-1',kind:'authorization',how:'printed',provisional:true}]);
    expect(result.message).toBe('Provisional Delivery Authorization sent to Printer.');
  });
  it('says when the plain layout was used, and with the header that was chosen',async()=>{
    given.plainText=true;
    const {message}=await giveCopy(repository(fresh).value,fresh,'receipt','printed',{...choices,withQr:false,header:{id:'x',name:'Other Company'} as never});
    expect(message).toBe('Receipt sent to Printer. The picture layout could not be made, so the plain text layout was used.');
    expect(given.printed[0]![0]).toMatchObject({companyName:'Other Company',loadNumber:'ASP-00048'});
    expect(given.printed[0]![3]).toBeNull();
  });
  it('is the only way to a paper for the pages',()=>{
    const pages=['src/ui/screens/MakeReceiptScreen.tsx','src/ui/screens/LoadHistoryScreen.tsx'].map(path=>readFileSync(path,'utf8'));
    for(const page of pages){
      expect(page).toContain("from '../receiptCopies'");
      expect(page).toContain('<WaitingNumberCard ');
      expect(page).toContain('<FinalCopyCard ');
      expect(page).toMatch(/Print Provisional (Receipt|\$\{label\})/);
    }
    const history=pages[1]!;
    for(const words of ['label="All loads"','`Waiting for number (${waitingCount})`','`Final copy to send (${finalCount})`',' · Final copy sent'])expect(history).toContain(words);
  });
});
