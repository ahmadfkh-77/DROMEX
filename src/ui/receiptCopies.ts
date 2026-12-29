import type {LoadRepository} from '../data/repositories/LoadRepository';
import {applyHeaderCompany,type HeaderCompany} from '../domain/companyHeaders';
import type {ConfirmedLoad} from '../domain/loads';
import {waitsForNumber} from '../domain/receiptIdentity';
import {printLoadBluetooth} from '../services/bluetoothPrinter';
import {exportAndShareLoadDocument} from '../services/documentExport';
import type {LoadDocumentKind,PaperWidth} from '../services/documentTemplates';
import {receiptQrPayloadFor} from '../services/receiptQrKey';

export type CopyChoices={header:HeaderCompany|null;paper:PaperWidth;withQr:boolean;includeConversion:()=>Promise<boolean>};
export const documentName=(kind:LoadDocumentKind)=>kind==='receipt'?'Receipt':'Delivery Authorization';

/**
 * DEC-715. Every receipt and Delivery Authorization the app gives away is made here. It is made from the load as it is
 * saved at this moment, never from what an open page remembers, and what was given away is written down.
 */
export async function giveCopy(repository:LoadRepository,load:ConfirmedLoad,kind:LoadDocumentKind,how:'printed'|'shared',{header,paper,withQr,includeConversion}:CopyChoices):Promise<{load:ConfirmedLoad;message:string}>{
  const saved=await repository.getLoad(load.id)??load,provisional=waitsForNumber(saved);
  const shown=header?applyHeaderCompany(saved,header):saved;
  // The code in the square carries the load number, so there is none without a number.
  const qr=withQr&&!provisional?await receiptQrPayloadFor(shown):null,conversion=await includeConversion();
  const name=`${provisional?'Provisional ':''}${documentName(kind)}`;
  let message=`${name} PDF created.`;
  if(how==='shared')await exportAndShareLoadDocument(shown,kind,paper,qr,conversion);
  else{
    const printer=await printLoadBluetooth(shown,kind,paper,qr,conversion);
    message=`${name} sent to ${printer.name}.${printer.plainText?' The picture layout could not be made, so the plain text layout was used.':''}`;
  }
  await repository.noteCopy(saved.id,{kind,how,provisional});
  return{load:await repository.getLoad(saved.id)??saved,message};
}
