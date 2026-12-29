/**
 * DEC-568, DEC-715, DEC-734. On a device that shares, only the server gives official numbers. Until it has answered,
 * this stands in the place of the number, with the ID of the record that waits for it. The server puts the number in
 * every place where the text is, also inside notes and copies.
 */
export const WAITING='DROMEX-WAITING:';
export const WAITING_FOR=/DROMEX-WAITING:([A-Za-z0-9_-]+)/g;
export const waitingNumber=(recordId:string)=>`${WAITING}${recordId}`;
export const isWaiting=(value:string|null|undefined)=>value?.startsWith(WAITING)||value?.startsWith('Waiting for number (')||false;

/** No 0 and O, no 1 and I: people read this from paper. */
const LETTERS='23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const REFERENCE=/^[2-9A-HJ-NP-Z]{5}$/;
/** The temporary reference of a record: always the same five letters for the same record, on every device. */
export function referenceOf(recordId:string):string{
  let mixed=0x811c9dc5;
  for(let at=0;at<recordId.length;at+=1)mixed=Math.imul(mixed^recordId.charCodeAt(at),0x01000193);
  mixed^=mixed>>>15;
  return Array.from({length:5},(_none,at)=>LETTERS[(mixed>>>(at*5))&31]).join('');
}

/** What a person sees where a number still has to come. */
export const waitingWords=(recordId:string)=>`Waiting for number (${referenceOf(recordId)})`;
export const WAITING_WORDS=/Waiting for number \([2-9A-HJ-NP-Z]{5}\)/g;
/** Every other text stays as it is. */
export const inWords=(text:string)=>text.includes(WAITING)?text.replace(WAITING_FOR,(_all,id:string)=>waitingWords(id)):text;
