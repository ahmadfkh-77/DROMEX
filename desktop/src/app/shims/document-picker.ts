/** expo-document-picker: the Windows "Open" window. The chosen file is copied into the app, as the phone does. */
import {call} from '../bridge';

export async function getDocumentAsync(_options?:unknown){
  const picked=await call<{uri:string;name:string}|null>('dialog.pickFile',false);
  return picked?{canceled:false as const,assets:[picked]}:{canceled:true as const,assets:null};
}
