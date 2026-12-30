import Storage from 'expo-sqlite/kv-store';
import {useEffect,useRef,useState} from 'react';

import {DEFAULT_LOAD_ORDER,LOAD_ORDER_KEY,loadOrderText,parseLoadOrder,type LoadOrder} from '../domain/loadOrder';

/** The order this device showed the loads in the last time, on Home and in Load History alike. */
export function useLoadOrder():[LoadOrder,(change:Partial<LoadOrder>)=>void]{
  const[order,setOrder]=useState(DEFAULT_LOAD_ORDER);
  const chosen=useRef(false);
  useEffect(()=>{
    let active=true;
    // Whoever is quicker than the storage keeps what they chose.
    void Storage.getItem(LOAD_ORDER_KEY).then(text=>{if(active&&!chosen.current)setOrder(parseLoadOrder(text));}).catch(()=>undefined);
    return()=>{active=false;};
  },[]);
  function choose(change:Partial<LoadOrder>){
    const next={...order,...change};
    chosen.current=true;setOrder(next);void Storage.setItem(LOAD_ORDER_KEY,loadOrderText(next)).catch(()=>undefined);
  }
  return[order,choose];
}
