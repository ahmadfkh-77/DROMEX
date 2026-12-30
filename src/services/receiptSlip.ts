import {printedProject} from '../domain/projectPlace';
import {Buffer} from 'buffer';

import {directConversionLines,type ConfirmedLoad} from '../domain/loads';
import {truckCrewRoleLabel} from '../domain/people';
import {receiptIdentity} from '../domain/receiptIdentity';
import {printedDateTime} from '../domain/recordFormat';
import type {LoadDocumentKind,PaperWidth} from './documentTemplates';
import {signatureRaster} from './escpos';
import {receiptQrRaster} from './receiptQrCode';
import {centerRaster,type Raster} from './receiptRaster';

/**
 * DEC-562. The picture receipt, as data. A text segment is drawn by the phone (so any language and proportional
 * letters line up) and captured; a bitmap segment is already dots. The fields, conditions and order are those of
 * `buildLoadEscPos`, which stays as the fallback. All sizes are printer dots.
 */
export type SlipBlock=
  |{type:'companyName';text:string}
  |{type:'center';text:string;bold?:boolean}
  |{type:'title';text:string}
  |{type:'row';label:string;value:string;strong:boolean;oneLine:boolean;valueSize:number}
  |{type:'box';label:string;value:string}
  |{type:'divider'}
  |{type:'gap'};
export type SlipSegment={type:'text';blocks:SlipBlock[]}|({type:'bitmap'}&Raster);

/** DEC-587. Text sizes and blank space: the Owner asked for a longer receipt that is easier to read. */
export const SLIP_FONT={body:25,strong:28,company:36,title:27,boxLabel:22,box:58,labelMaxShare:.48,rowGap:12,smallest:14} as const;
export const SLIP_SPACE={row:11,divider:22,gap:24,endLines:7} as const;
export const paperDots=(paper:PaperWidth)=>paper==='58'?384:576;

/** A cautious estimate of a string's width in multiples of the font size. */
function ems(value:string):number{
  let total=0;
  for(const char of value)total+=/[0-9]/.test(char)?.58:/[a-z]/.test(char)?.55:/[A-Z]/.test(char)?.7:char===' '?.3:/[-.,:/]/.test(char)?.4:.7;
  return total;
}

/** The value size that keeps a row on one line, or null when it would have to be unreadably small (it then wraps). */
export function oneLineFontSize(label:string,value:string,dots:number,base:number):number|null{
  const labelWidth=Math.min(ems(label)*base,dots*SLIP_FONT.labelMaxShare);
  const size=Math.min(base,Math.floor((dots-labelWidth-SLIP_FONT.rowGap)/Math.max(ems(value),1)));
  return size>=SLIP_FONT.smallest?size:null;
}

/** The raster inside `signatureRaster`'s GS v 0 command. */
function signatureBitmap(paths:string[],paper:PaperWidth):SlipSegment{
  const command=signatureRaster(paths,paper),widthBytes=command.readUInt16LE(4),height=command.readUInt16LE(6);
  return {type:'bitmap',...centerRaster({widthBytes,height,pixels:command.subarray(8,8+widthBytes*height)},widthBytes*8,paperDots(paper))};
}

export function buildReceiptSlip(record:ConfirmedLoad,kind:LoadDocumentKind,paper:PaperWidth,qrPayload:string|null,includeConversion:boolean):SlipSegment[]{
  const dots=paperDots(paper),segments:SlipSegment[]=[];
  let blocks:SlipBlock[]=[];
  const flush=()=>{if(blocks.length)segments.push({type:'text',blocks});blocks=[];};
  const bitmap=(segment:SlipSegment)=>{flush();segments.push(segment);};
  const center=(text:string,bold=false)=>blocks.push(bold?{type:'center',text,bold}:{type:'center',text});
  const divider=()=>blocks.push({type:'divider'});
  const row=(label:string,value:unknown,{strong=false,oneLine=false}={})=>{
    const text=String(value??'—'),base=strong?SLIP_FONT.strong:SLIP_FONT.body,size=oneLine?oneLineFontSize(label,text,dots,base):null;
    blocks.push({type:'row',label,value:text,strong,oneLine:size!==null,valueSize:size??base});
  };
  const box=(label:string,value:string)=>blocks.push({type:'box',label,value});

  blocks.push({type:'companyName',text:record.companyName});
  for(const value of [record.companyAddress,record.companyPhone,record.companyEmail,record.companyTaxVatNumber?`Tax/VAT: ${record.companyTaxVatNumber}`:null])if(value)center(value);
  divider();
  if(record.status==='Cancelled'){
    center('*** CANCELLED ***',true);center('NOT AN ACTIVE DELIVERY',true);
    center(`Reason: ${record.cancellationReason??'—'}`);
    center(`Cancelled ${record.cancelledAt?printedDateTime(record.cancelledAt):'—'}`);
    divider();
  }
  const identity=receiptIdentity(record,kind);
  if(identity.mark)blocks.push({type:'title',text:`*** ${identity.mark} ***`});
  blocks.push({type:'title',text:kind==='receipt'?'RECEIPT':'DELIVERY AUTHORIZATION'});
  if(identity.loadNumber)row('Load No.',identity.loadNumber,{strong:true,oneLine:true});
  if(identity.transaction)row('Transaction',identity.transaction,{oneLine:true});
  if(identity.reference)row('Temporary ref.',identity.reference,{strong:identity.mark!==null,oneLine:true});
  row('Date',printedDateTime(record.confirmedAt),{oneLine:true});
  row('Customer',record.customerName);
  const place=printedProject(record);
  if(place.project)row('Project',place.project);
  if(place.location)row('Location',place.location);
  row('Item',record.itemName);
  divider();
  const conversion=includeConversion?directConversionLines(record):null;
  const quantity=`${record.billedQuantity.toFixed(3)} ${record.outputUnitSymbol}`;
  if(kind==='receipt'){
    if(conversion){row('Entered',conversion.entered);row('Conversion',conversion.rule);}
    box('QUANTITY',quantity);
    row('Unit price',record.unitPriceUsd==null?'Unpriced':`$${record.unitPriceUsd.toFixed(2)}`);
    if(record.unitPriceUsd!=null){
      blocks.push({type:'gap'});
      row('Subtotal',`$${record.subtotalUsd?.toFixed(2)}`);
      if((record.vatRatePercent??0)>0){row('VAT rate',`${record.vatRatePercent}%`);row('VAT amount',`$${record.vatAmountUsd?.toFixed(2)}`);}
      divider();
      row('Final total',`$${record.finalTotalUsd?.toFixed(2)}`,{strong:true});
    }
  }else{
    const destination=record.projectLocation??record.destinationAddress;
    if(destination)row('Destination',destination);
    // DEC-477. The role this person served in on this load; a pre-DEC-477 load reads Driver.
    const crewRole=truckCrewRoleLabel(record.driverRole);
    row(crewRole,record.driverName);
    row('Truck plate',record.truckPlate);
    if(record.quantityMethod==='weighbridge'){
      if(record.requestedQuantityKg!=null)row('Requested quantity',`${record.requestedQuantityKg} kg`);
      row('Empty weight',`${record.emptyWeightKg} kg`);
      row('Full weight',`${record.fullWeightKg} kg`);
      row('Net weight',`${record.netWeightKg} kg`,{strong:true});
      box('CONVERTED QUANTITY',quantity);
    }else{
      if(conversion)row('Entered',conversion.entered);
      box('QUANTITY',quantity);
    }
    if(record.signaturePaths.length){
      divider();bitmap(signatureBitmap(record.signaturePaths,paper));center(`${crewRole} signature: ${record.driverName}`);
    }else row(`${crewRole} signature`,'Unsigned');
    // DEC-503. The supplier's (Owner's) signature, as this load keeps it.
    const supplier=record.supplierSignature;
    if(supplier){
      const role=[supplier.jobTitle,supplier.department].filter(Boolean).join(' - ');
      divider();
      if(supplier.display==='name_with_signature'&&supplier.signature.length)bitmap(signatureBitmap(supplier.signature,paper));
      else center('Signed by name');
      center(`Supplier signature: ${supplier.name}`);
      if(role)center(role);
    }
  }
  // DEC-541. The verification QR, only when asked for and never on a cancelled load.
  if(qrPayload&&!identity.mark&&record.status!=='Cancelled'){
    const qr=receiptQrRaster(qrPayload,paper);
    divider();
    bitmap({type:'bitmap',...centerRaster({widthBytes:qr.widthBytes,height:qr.height,pixels:Buffer.from(qr.pixels)},qr.height,dots)});
    center('Scan to read the load details');center('Verify in DROMEX');
  }
  if(identity.replaces){divider();if(identity.title)center(identity.title,true);center(identity.replaces);}
  if(record.companyReceiptFooter){divider();center(record.companyReceiptFooter);}
  flush();
  return segments;
}
