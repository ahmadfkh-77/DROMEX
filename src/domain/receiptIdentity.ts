import type {ConfirmedLoad} from './loads';
import {oldNumbersOf,oldReferencesOf} from './oldNumber';
import {isWaiting,referenceOf} from './waitingNumber';

/**
 * DEC-715. How a receipt or Delivery Authorization says which load it is about: in the preview, on the printed slip in
 * both layouts, and in the PDF. All of them ask here, so they cannot differ.
 */
export type CopyKind='receipt'|'authorization';
/** A copy that was given away before the official number came. */
export type FirstCopy={kind:CopyKind;how:'printed'|'shared';madeAt:string;/** Null while the app still reminds of the final copy. */answer:'final'|'not_needed'|null};

/** Loads entered from this day on have no Transaction line on their papers; earlier ones look as they always did. */
export const NEW_RECEIPTS_FROM='2026-12-29';

export type ReceiptIdentity={
  /** The words above the title of a copy without an official number. */
  mark:'PROVISIONAL'|null;
  loadNumber:string|null;transaction:string|null;reference:string|null;
  /** The copy that takes the place of a provisional one has these words over the line at its end. */
  title:'FINAL COPY'|null;
  /** What stands at the end of a copy that takes the place of an earlier paper. */
  replaces:string|null;
};
type Identified=Pick<ConfirmedLoad,'id'|'loadNumber'|'transactionNumber'|'confirmedAt'|'enteredAt'|'firstCopies'>&Partial<Pick<ConfirmedLoad,'correctionHistory'>>;

export const waitsForNumber=(load:Pick<ConfirmedLoad,'loadNumber'>)=>isWaiting(load.loadNumber);

export function receiptIdentity(load:Identified,kind:CopyKind):ReceiptIdentity{
  if(waitsForNumber(load))return{mark:'PROVISIONAL',loadNumber:null,transaction:null,reference:referenceOf(load.id),title:null,replaces:null};
  const reference=load.firstCopies?.some(copy=>copy.kind===kind)?referenceOf(load.id):null;
  // OQ-216. The load was called something else when a paper may have been given away.
  const old=load.loadNumber?oldNumbersOf(load.correctionHistory).at(-1):undefined;
  const isNew=(load.enteredAt??load.confirmedAt)>=NEW_RECEIPTS_FROM;
  return{
    mark:null,loadNumber:load.loadNumber||null,
    // A load that never got a number has nothing else a person could ask for it by.
    transaction:isNew&&load.loadNumber?null:load.transactionNumber,
    reference,title:reference===null?null:'FINAL COPY',
    replaces:[reference&&`Replaces the provisional copy with reference ${reference}, if one was given.`,
      old&&`Replaces the ${kind==='receipt'?'receipt':'Delivery Authorization'} with the number ${old}, if one was given.`].filter(Boolean).join(' ')||null,
  };
}

/** The provisional copies whose final copy was neither made nor said to be unnecessary. None while the number is still to come. */
export const finalCopiesToMake=(load:Pick<ConfirmedLoad,'loadNumber'|'firstCopies'>)=>waitsForNumber(load)?[]:(load.firstCopies??[]).filter(copy=>copy.answer===null);

/** What a search for a load looks through: its number, one it had before, or the reference on a paper that was printed before it had one. */
export const numbersOf=(load:Identified)=>[load.loadNumber??'',load.transactionNumber,(load.enteredAt??load.confirmedAt)>=NEW_RECEIPTS_FROM?referenceOf(load.id):'',...oldReferencesOf(load.correctionHistory)].join(' ');

/** ASP-00007, or Waiting for number (K7Q4M); for a file name. */
export const fileNumber=(load:Identified,kind:CopyKind)=>{const {mark,loadNumber,transaction,reference}=receiptIdentity(load,kind);return mark?`Provisional-${reference}`:transaction??loadNumber!;};

/** The name of a load on a page: the number its papers carry. */
export const titleOf=(load:Identified)=>(load.enteredAt??load.confirmedAt)>=NEW_RECEIPTS_FROM&&load.loadNumber?load.loadNumber:load.transactionNumber;
