/**
 * React Native's Alert, shown as a Windows message box, as the phone shows an Android one. Closing the box with Esc
 * must never press a real button, so one that cancels is always there.
 */
import {call} from '../bridge';

type Button={text?:string;style?:'default'|'cancel'|'destructive';onPress?:()=>void};

export function alert(title:string,message?:string,buttons?:Button[],options?:{onDismiss?:()=>void}){
  const list:Button[]=buttons?.length?[...buttons]:[{text:'OK'}];
  let cancelIndex=list.findIndex(button=>button.style==='cancel');
  if(cancelIndex<0&&list.length>1){list.push({text:'Cancel',style:'cancel',onPress:options?.onDismiss});cancelIndex=list.length-1;}
  void call<number>('dialog.alert',{
    title,message:message??'',buttons:list.map(button=>button.text??'OK'),cancelIndex:Math.max(cancelIndex,0),
    destructive:list.some(button=>button.style==='destructive'),
  }).then(pressed=>list[pressed]?.onPress?.());
}
