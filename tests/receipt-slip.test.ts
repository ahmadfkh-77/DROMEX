import {describe,expect,it} from 'vitest';

import type {ConfirmedLoad} from '../src/domain/loads';
import {printedDateTime} from '../src/domain/recordFormat';
import {buildLoadEscPos,signatureRaster} from '../src/services/escpos';
import {receiptQrRaster} from '../src/services/receiptQrCode';
import {buildReceiptSlip,oneLineFontSize,SLIP_FONT,SLIP_SPACE,type SlipBlock,type SlipSegment} from '../src/services/receiptSlip';
import {printLoad} from './support/printLoad';

const priced=printLoad;
const blocks=(segments:SlipSegment[]):SlipBlock[]=>segments.flatMap(segment=>segment.type==='text'?segment.blocks:[]);
/** One readable line per drawn thing, so a test can assert the whole order. */
const outline=(segments:SlipSegment[]):string[]=>segments.flatMap(segment=>segment.type==='bitmap'?['<bitmap>']:segment.blocks.map(block=>{
  if(block.type==='divider'||block.type==='gap')return `<${block.type}>`;
  if(block.type==='row')return `${block.label}=${block.value}${block.strong?' !':''}`;
  if(block.type==='box')return `[${block.label}=${block.value}]`;
  return block.text;
}));
const header=['DROMEX Asphalt','Hasbaya','+961 70 123 456','info@dromex.example','Tax/VAT: 601','<divider>'];
const date=printedDateTime(priced.confirmedAt);
const top=['Load No.=ASP-00048 !','Transaction=20261021-0150-00088',`Date=${date}`,'Customer=Road Works Ltd','Project=North Road','Item=Asphalt','<divider>'];

describe('printed date',()=>{
  it('is dd/mm/yyyy HH:mm in local time, 24 hour, without seconds',()=>{
    expect(printedDateTime(new Date(2026,0,5,7,3,45).toISOString())).toBe('05/01/2026 07:03');
    expect(printedDateTime(new Date(2026,9,21,23,57,59).toISOString())).toBe('21/10/2026 23:57');
  });
});

describe('receipt slip sizes',()=>{
  it('uses the larger text and wider spacing the Owner approved (DEC-587)',()=>{
    expect(SLIP_FONT).toMatchObject({body:25,strong:28,company:36,title:27,boxLabel:22,box:58});
    expect(SLIP_SPACE).toEqual({row:11,divider:22,gap:24,endLines:7});
  });
});

describe('receipt slip segments',()=>{
  it('lays out a priced receipt with VAT in the approved order',()=>{
    expect(outline(buildReceiptSlip(priced,'receipt','58',null,true))).toEqual([
      ...header,'RECEIPT',...top,
      'Entered=49745 kg','Conversion=1000 kg = 1 t','[QUANTITY=49.745 t]','Unit price=$62.00','<gap>',
      'Subtotal=$3084.19','VAT rate=11%','VAT amount=$339.26','<divider>','Final total=$3423.45 !',
      '<divider>','Thank you',
    ]);
  });

  it('hides Entered and Conversion when conversion is off, and always keeps the quantity',()=>{
    const lines=outline(buildReceiptSlip(priced,'receipt','58',null,false));
    expect(lines.join('|')).not.toMatch(/Entered|Conversion/);
    expect(lines).toContain('[QUANTITY=49.745 t]');
  });

  it('prints an unpriced receipt without any money rows after Unit price',()=>{
    const lines=outline(buildReceiptSlip({...priced,unitPriceUsd:null,subtotalUsd:null,vatAmountUsd:null,finalTotalUsd:null},'receipt','58',null,false));
    expect(lines.slice(lines.indexOf('[QUANTITY=49.745 t]'))).toEqual(['[QUANTITY=49.745 t]','Unit price=Unpriced','<divider>','Thank you']);
  });

  it('leaves out VAT rows when there is no VAT',()=>{
    const lines=outline(buildReceiptSlip({...priced,vatRatePercent:0},'receipt','58',null,true));
    expect(lines.join('|')).not.toContain('VAT rate');
    expect(lines).toContain('Final total=$3423.45 !');
  });

  it('prints no Load No., project or footer rows that the record does not have',()=>{
    const lines=outline(buildReceiptSlip({...priced,loadNumber:null,projectName:null,companyReceiptFooter:null,companyPhone:null},'receipt','58',null,true));
    expect(lines.join('|')).not.toMatch(/Load No|Project|Thank you|\+961/);
    expect(lines[lines.length-1]).toBe('Final total=$3423.45 !');
  });

  it('lays out a direct-quantity authorization with both signatures as bitmaps, then the QR',()=>{
    const segments=buildReceiptSlip(priced,'authorization','58','QR TEXT',true);
    expect(outline(segments)).toEqual([
      ...header,'DELIVERY AUTHORIZATION',...top,
      'Destination=North district','Driver=Ali Driver','Truck plate=T 123456','Entered=49745 kg','[QUANTITY=49.745 t]',
      '<divider>','<bitmap>','Driver signature: Ali Driver',
      '<divider>','<bitmap>','Supplier signature: Sample Signer','Plant Manager - Operations',
      '<divider>','<bitmap>','Scan to read the load details','Verify in DROMEX',
      '<divider>','Thank you',
    ]);
    expect(outline(buildReceiptSlip(priced,'authorization','58',null,false)).join('|')).not.toContain('Entered');
  });

  it('prints the weighbridge weights whatever the conversion switch says',()=>{
    const load:ConfirmedLoad={...priced,quantityMethod:'weighbridge',requestedQuantityKg:30000,emptyWeightKg:14200,fullWeightKg:44180,netWeightKg:29980,billedQuantity:29.98,driverRole:'operator',signaturePaths:[],supplierSignature:null,companyReceiptFooter:null};
    for(const include of [true,false]){
      const lines=outline(buildReceiptSlip(load,'authorization','58',null,include));
      expect(lines.slice(lines.indexOf('Truck plate=T 123456')+1)).toEqual(['Requested quantity=30000 kg','Empty weight=14200 kg','Full weight=44180 kg','Net weight=29980 kg !','[CONVERTED QUANTITY=29.980 t]','Operator signature=Unsigned']);
    }
  });

  it('shows a name-only supplier signature as text, with no bitmap',()=>{
    const load:ConfirmedLoad={...priced,signaturePaths:[],companyReceiptFooter:null,supplierSignature:{...priced.supplierSignature!,display:'name_only',jobTitle:'',department:''}};
    const segments=buildReceiptSlip(load,'authorization','58',null,true);
    expect(segments.every(segment=>segment.type==='text')).toBe(true);
    expect(outline(segments).slice(-3)).toEqual(['<divider>','Signed by name','Supplier signature: Sample Signer']);
  });

  it('marks a cancelled load above the title, with its date, and never draws a QR',()=>{
    const cancelledAt=new Date(2026,9,21,14,2,9).toISOString();
    const segments=buildReceiptSlip({...priced,status:'Cancelled',cancellationReason:'Wrong customer',cancelledAt},'receipt','58','QR TEXT',true);
    const lines=outline(segments);
    expect(lines.slice(6,12)).toEqual(['*** CANCELLED ***','NOT AN ACTIVE DELIVERY','Reason: Wrong customer','Cancelled 21/10/2026 14:02','<divider>','RECEIPT']);
    expect(segments.every(segment=>segment.type==='text')).toBe(true);
    expect(lines.join('|')).not.toContain('Scan to read');
  });

  it('keeps long and Arabic strings and the saved phone exactly as they are',()=>{
    const customer='مؤسسة الأرز للمقاولات العامة وتجارة المعدات الثقيلة',project='Rehabilitation and Asphalt Paving of the Northern Village Main Road, Phase Two (Sections A to D)';
    const rows=blocks(buildReceiptSlip({...priced,customerName:customer,projectName:project,companyPhone:'03/123 456'},'receipt','58',null,true));
    expect(rows).toContainEqual(expect.objectContaining({type:'row',label:'Customer',value:customer}));
    expect(rows).toContainEqual(expect.objectContaining({type:'row',label:'Project',value:project}));
    expect(rows).toContainEqual(expect.objectContaining({type:'center',text:'03/123 456'}));
  });

  it('asks for one line on Transaction and Date, shrinking a value that would not fit',()=>{
    const rows=blocks(buildReceiptSlip(priced,'receipt','58',null,true)).filter(block=>block.type==='row');
    expect(rows.filter(row=>row.oneLine).map(row=>row.label)).toEqual(['Load No.','Transaction','Date']);
    expect(oneLineFontSize('Transaction','20261021-0150-00088',384,22)).toBe(22);
    expect(oneLineFontSize('Transaction','20261021-0150-00088-EXTRA-99',384,22)).toBeLessThan(22);
    expect(oneLineFontSize('Transaction','9'.repeat(200),384,22)).toBeNull();
  });

  it('centres the signature and QR bitmaps in the full paper width',()=>{
    for(const [paper,dots] of [['58',384],['80',576]] as const){
      const bitmaps=buildReceiptSlip(priced,'authorization',paper,'QR TEXT',true).flatMap(segment=>segment.type==='bitmap'?[segment]:[]);
      expect(bitmaps).toHaveLength(3);
      const signature=signatureRaster(priced.signaturePaths,paper),offset=(dots-320)/2;
      expect(bitmaps[0]).toMatchObject({widthBytes:dots/8,height:140});
      const dot=(pixels:Uint8Array,widthBytes:number,x:number,y:number)=>(pixels[y*widthBytes+(x>>3)]!>>(7-(x&7)))&1;
      for(let y=0;y<140;y+=1)for(let x=0;x<dots;x+=1){
        const expected=x>=offset&&x<offset+320?dot(signature.subarray(8),40,x-offset,y):0;
        if(dot(bitmaps[0]!.pixels,dots/8,x,y)!==expected)throw new Error(`signature dot ${x},${y} on ${paper} mm`);
      }
      const qr=receiptQrRaster('QR TEXT',paper);
      expect(bitmaps[2]).toMatchObject({widthBytes:dots/8,height:qr.height});
    }
  });

  it('uses the same layout on 80 mm paper',()=>{
    expect(outline(buildReceiptSlip(priced,'receipt','80',null,true))).toEqual(outline(buildReceiptSlip(priced,'receipt','58',null,true)));
  });
});

describe('the plain text fallback receipt',()=>{
  const text=(load:ConfirmedLoad,kind:'receipt'|'authorization',include?:boolean)=>buildLoadEscPos(load,kind,'58',null,include).toString('utf8');
  it('honours the conversion switch on both documents, on by default',()=>{
    expect(text(priced,'receipt')).toContain('Conversion:');
    expect(text(priced,'receipt',false)).not.toMatch(/Entered:|Conversion:/);
    expect(text(priced,'receipt',false)).toContain('49.745 t');
    expect(text(priced,'authorization')).toContain('Entered:');
    expect(text(priced,'authorization',false)).not.toContain('Entered:');
  });
  it('prints the same date format as the picture receipt',()=>{
    expect(text(priced,'receipt')).toContain(date);
  });
});
