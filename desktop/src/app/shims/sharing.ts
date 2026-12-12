/** expo-sharing: Windows has no share sheet for this, so sharing a file means "Save as". */
import {call} from '../bridge';

export const isAvailableAsync=async()=>true;
export async function shareAsync(uri:string,options?:{dialogTitle?:string}){
  const name=readable(uri.split('/').pop()??'document'),title=options?.dialogTitle?.replace(/^Share /,'').replace(/ PDF$/,'').replace(/[\\/:*?"<>|]/g,'-');
  // A PDF nobody named has only a temporary number; the sheet's title says what it is.
  await call('dialog.saveCopy',uri,/^print-\d+-\d+\.pdf$/.test(name)&&title?`${title}.pdf`:name);
}
/** The name is encoded once, as part of the file's address. */
const readable=(name:string)=>{try{return decodeURIComponent(name);}catch{return name;}};
