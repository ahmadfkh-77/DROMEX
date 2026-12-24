/** The screen's only line to the laptop. The program sets it up before the app loads; tests set up their own. */
export type Bridge={
  documentDirectory:string;
  cacheDirectory:string;
  /** Suggested as the name of this laptop when signing in. */
  computerName?:string;
  call(method:string,...args:unknown[]):Promise<unknown>;
};

let bridge:Bridge|null=null;
const listeners:Array<(next:Bridge)=>void>=[];

export function setBridge(next:Bridge){bridge=next;for(const listener of listeners)listener(next);}
export function onBridge(listener:(next:Bridge)=>void){listeners.push(listener);if(bridge)listener(bridge);}

export async function call<T=void>(method:string,...args:unknown[]):Promise<T>{
  if(!bridge)throw new Error('The laptop program is not connected.');
  return await bridge.call(method,...args) as T;
}
