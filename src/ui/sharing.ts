import type {SQLiteDatabase} from 'expo-sqlite';
import Storage from 'expo-sqlite/kv-store';
import {randomUUID} from 'expo-crypto';
import {createContext,useContext,useEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {AppState} from 'react-native';

import {photosElsewhereText} from '../domain/sharing';
import type {AccountSession} from '../services/account/AccountSession';
import {keepReceiptQrKey} from '../services/receiptQrKey';
import {logoFiles} from '../services/sharing/logoFiles';
import {SharingEngine,type SharingView} from '../services/sharing/SharingEngine';

/**
 * DEC-734. The part of the app that shares records, for every page. There is none in a build without a server, such as
 * the website, whose records are the server's own; nothing on any page changes then.
 */
export const SharingContext=createContext<SharingEngine|null>(null);
export const useSharingEngine=()=>useContext(SharingContext);

const nothing=()=>()=>{};
const EACH_MINUTE_MS=60_000;
/** Several saves right after each other go together. */
const SOON_MS=1_000;

/** Begins with the app and goes on by itself: after each save, when the app comes back to the screen, and each minute. */
export function useSharing(db:SQLiteDatabase,session:AccountSession|null,known:boolean):SharingEngine|null{
  const engine=useMemo(()=>session?new SharingEngine({
    db,files:logoFiles,preferences:Storage,newId:randomUUID,keepReceiptKey:keepReceiptQrKey,
    deviceId:()=>session.sharingDevice,ask:(question,body)=>session.askAsDevice(`/api/device/sharing/${question}`,(body??{}) as Record<string,unknown>),
  }):null,[db,session]);
  const device=useSyncExternalStore(session?.subscribe??nothing,()=>session?.sharingDevice??null);
  // Before it is known who is signed in, "nobody is" would be a false alarm.
  useEffect(()=>{
    if(!engine||!known)return;
    const share=()=>{void engine.share().catch(()=>{});};
    let soon:ReturnType<typeof setTimeout>|undefined;
    const stopListening=engine.onSaved(()=>{clearTimeout(soon);soon=setTimeout(share,SOON_MS);});
    share();
    const timer=setInterval(share,EACH_MINUTE_MS),watching=AppState.addEventListener('change',state=>{if(state==='active')share();});
    return()=>{stopListening();clearTimeout(soon);clearInterval(timer);watching.remove();};
  },[engine,known,device]);
  return engine;
}

function usePart<T extends string|number|boolean|null>(part:(view:SharingView)=>T,without:T):T{
  const engine=useSharingEngine();
  return useSyncExternalStore(engine?.subscribe??nothing,()=>engine?part(engine.current):without);
}
/** The whole state, for the sign and the Sharing page. */
export function useSharingView():SharingView|null{
  const engine=useSharingEngine();
  return useSyncExternalStore(engine?.subscribe??nothing,()=>engine?.current??null);
}
/** Whether this device shares, so that official numbers come from the server. */
export const useShares=()=>usePart(view=>view.shares,false);
/**
 * DEC-569. An invoice, bill or statement is issued only while the server can be reached, because it gives the number.
 * Everything saved before goes there first; then this is done, and it goes there at once, so its number is there when
 * the page shows it.
 */
export function useWithServer():(work:()=>Promise<unknown>)=>Promise<void>{
  const engine=useSharingEngine();
  return async work=>{
    if(!engine?.current.shares){await work();return;}
    await engine.share();
    const{trouble,waiting}=engine.current;
    if(trouble||waiting)throw new Error('An official number comes from the server, so this needs internet. Nothing was changed; the draft stays as it is. Try again when the line at the top says "All sent".');
    await work();
    await engine.share();
  };
}
/** DEC-719. "3 photos on Owner phone", or null. The photos themselves never leave the device where they were added. */
export function usePhotosElsewhere(records:readonly{table:string;id:string}[]):string|null{
  const engine=useSharingEngine(),news=useNewsCount(),shares=useShares(),wanted=JSON.stringify(records),[text,setText]=useState<string|null>(null);
  useEffect(()=>{
    if(!engine||!shares){setText(null);return;}
    let active=true;
    engine.photosElsewhere(JSON.parse(wanted) as{table:string;id:string}[]).then(found=>{if(active)setText(photosElsewhereText(found));}).catch(()=>{});
    return()=>{active=false;};
  },[engine,news,shares,wanted]);
  return text;
}
/** Counts up whenever records of another device or the website were put in place. */
export const useNewsCount=()=>usePart(view=>view.news,0);

/** Reads a page's lists again when records of another device arrived. Never used for what a person is typing. */
export function useNews(readAgain:()=>unknown):void{
  const news=useNewsCount(),seen=useRef(news),latest=useRef(readAgain);
  latest.current=readAgain;
  useEffect(()=>{
    if(seen.current===news)return;
    seen.current=news;
    // What cannot be read now is read when the page is opened again.
    void (async()=>latest.current())().catch(()=>{});
  },[news]);
}
