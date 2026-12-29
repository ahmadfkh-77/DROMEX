import {readFileSync} from 'node:fs';
import {beforeEach,describe,expect,it,vi} from 'vitest';

const stored=vi.hoisted(()=>new Map<string,string>());
vi.mock('expo-sqlite/kv-store',()=>({default:{getItem:async(key:string)=>stored.get(key)??null,setItem:async(key:string,value:string)=>{stored.set(key,value);}}}));

import {buildLoadDocumentHtml} from '../src/services/documentTemplates';
import {createConversionChoice,loadIncludeConversion,saveIncludeConversion} from '../src/ui/receiptPrintStore';
import {printLoad} from './support/printLoad';

const source=(path:string)=>readFileSync(path,'utf8');

describe('Include conversion choice',()=>{
  beforeEach(()=>stored.clear());
  it('is on until the Owner turns it off, then remembers the last choice',async()=>{
    expect(await loadIncludeConversion()).toBe(true);
    await saveIncludeConversion(false);
    expect(await loadIncludeConversion()).toBe(false);
    await saveIncludeConversion(true);
    expect(await loadIncludeConversion()).toBe(true);
  });
});

describe('a print or share before the stored value has been read',()=>{
  beforeEach(()=>stored.clear());
  it('waits for the stored value instead of using the default',async()=>{
    stored.set('dromex.receipt.include-conversion.v1','off');
    expect(await createConversionChoice().current()).toBe(false);
  });
  it('uses what was just chosen, even if the stored value arrives later',async()=>{
    stored.set('dromex.receipt.include-conversion.v1','off');
    const choice=createConversionChoice();
    choice.choose(true);
    expect(await choice.current()).toBe(true);
    expect(await loadIncludeConversion()).toBe(true);
  });
});

describe('the shared PDF honours the choice',()=>{
  it('hides Entered and Conversion on the receipt and Entered on the authorization, keeping the quantity',()=>{
    expect(buildLoadDocumentHtml(printLoad,'receipt','58')).toContain('Conversion:');
    const receipt=buildLoadDocumentHtml(printLoad,'receipt','58',null,null,false);
    expect(receipt).not.toMatch(/Entered:|Conversion:/);expect(receipt).toContain('49.745 t');
    expect(buildLoadDocumentHtml(printLoad,'authorization','58')).toContain('Entered:');
    const authorization=buildLoadDocumentHtml(printLoad,'authorization','58',null,null,false);
    expect(authorization).not.toContain('Entered:');expect(authorization).toContain('49.745 t');
  });
});

// Static contract checks: there is no React Native renderer in the test stack.
describe('screens and capture host',()=>{
  const makeReceipt=source('src/ui/screens/MakeReceiptScreen.tsx');
  const history=source('src/ui/screens/LoadHistoryScreen.tsx');
  it('offers the switch under Paper on Make Receipt and passes it to print, PDF and preview',()=>{
    const view=makeReceipt.slice(makeReceipt.indexOf('function ConfirmedView('),makeReceipt.indexOf('function MethodChoice('));
    expect(view.indexOf('label="Include conversion"')).toBeGreaterThan(view.indexOf('label="Paper"'));
    expect(view.indexOf('label="Include conversion"')).toBeLessThan(view.indexOf('label="Verification QR code"'));
    expect(view).toContain('includeConversion: readIncludeConversion');
    expect(view.match(/giveCopy\(repository, record, which, '(printed|shared)', choices\)/g)).toHaveLength(2);
    expect(view).toContain('kind={kind} paper={paper} includeConversion={includeConversion}');
  });
  it('offers it in Load History too and says when the plain text layout was used',()=>{
    expect(history).toContain('Include conversion');
    expect(history).toContain('<LoadDocuments data={confirmedDocument(shown)} isDraft={false} includeConversion={includeConversion}/>');
    // DEC-715: both pages give their papers away through one place.
    const copies=source('src/ui/receiptCopies.ts');
    expect(copies).toContain('printer.plainText');
    expect(copies.match(/await includeConversion\(\)/g)).toHaveLength(1);
    expect(history).toContain('includeConversion:readIncludeConversion');
    for(const screen of [makeReceipt,history])expect(screen).not.toMatch(/printLoadBluetooth|exportAndShareLoadDocument/);
  });
  it('hides the conversion rows in the preview when off',()=>{
    expect(source('src/ui/components/LoadDocuments.tsx')).toContain('const entered = includeConversion ? data.enteredQuantity : null;');
  });
  it('mounts one capture host and never imports view-shot at app start',()=>{
    expect(source('App.tsx')).toContain('<ReceiptCaptureHost />');
    const host=source('src/ui/components/ReceiptCaptureHost.tsx');
    expect(host).not.toMatch(/^import .*react-native-view-shot/m);
    expect(host.indexOf("TurboModuleRegistry.get('RNViewShot')")).toBeLessThan(host.indexOf("require('react-native-view-shot')"));
    expect(host).not.toMatch(/captureRef\([^)]*(width|height)/);
    expect(source('src/ui/components/ReceiptSlipView.tsx').match(/<Text /g)!.length).toBe(source('src/ui/components/ReceiptSlipView.tsx').match(/allowFontScaling=\{false\}/g)!.length);
  });
});
