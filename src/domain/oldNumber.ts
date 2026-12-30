/**
 * OQ-216, output/double-number-mockup.html. After an old copy of the server was put back, the server can give a number a
 * second time, and a device that made records before it shared counted by itself. When a person says that these are two records, the one from this device gets the next free number, and its
 * own history says what it was called before: a paper with the old number may be anywhere.
 */
type Change={field?:string;originalValue?:string|null;before?:string|null};
type Entry={reason?:string|null;changes?:readonly Change[]|null;documentNumber?:string};

export const numberGivenAgain=(thing:string)=>`On the server, another ${thing} already had this number.`;
export const isNumberGivenAgain=(entry:Entry)=>/^On the server, another .+ already had this number\.$/.test(entry.reason??'');

/** The hidden number the app makes for every load. It is on receipts from before the short reference. */
export const TRANSACTION_NUMBER='Transaction number';
const before=(history:readonly Entry[]|null|undefined,is:(change:Change)=>boolean):string[]=>
  (history??[]).filter(isNumberGivenAgain).flatMap(entry=>entry.changes??[]).filter(is).map(change=>change.originalValue??change.before??'').filter(Boolean);
/** The numbers a record had before, the first one first. */
export const oldNumbersOf=(history:readonly Entry[]|null|undefined):string[]=>before(history,change=>change.field!==TRANSACTION_NUMBER);
/** Everything a person can look for, also the transaction numbers. */
export const oldReferencesOf=(history:readonly Entry[]|null|undefined):string[]=>before(history,()=>true);

/** "Was LOAD-00012", for a list. */
export const wasNumber=(history:readonly Entry[]|null|undefined):string|null=>{const old=oldNumbersOf(history);return old.length?`Was ${old.join(', ')}`:null;};
