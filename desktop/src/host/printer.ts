/**
 * The laptop's side of receipt printing: which addresses are allowed, and one open connection per printer so that the
 * consecutive pieces of a receipt go out in order. Nothing is ever sent twice, because that could print a receipt twice.
 */
import {parsePrinterAddress} from '../printer-address';

export {parsePrinterAddress,type PrinterAddress} from '../printer-address';

export type PrinterDevice={name:string;address:string};
export type PrinterSystem={list():Promise<PrinterDevice[]>;write(address:string,bytes:Uint8Array):Promise<void>};
export type PrinterSession={write(bytes:Uint8Array):Promise<void>;close():Promise<void>};
/** A system that can hold a connection open. Without `open`, every piece goes through `write`. */
export type SessionPrinterSystem=PrinterSystem&{open?(address:string):Promise<PrinterSession>};
type Lane={tail:Promise<void>;session?:PrinterSession;idle?:ReturnType<typeof setTimeout>;waiting:number;failures:number;error?:unknown};

export function createPrinterHost(system?:SessionPrinterSystem,{idleMs=3000}={}){
  const lanes=new Map<string,Lane>();
  let closed=false;
  const open=async(address:string):Promise<PrinterSession>=>system!.open?system!.open(address):{write:bytes=>system!.write(address,bytes),close:async()=>{}};
  const drop=async(lane:Lane)=>{const session=lane.session;lane.session=undefined;await session?.close().catch(()=>{});};

  function write(address:string,bytes:Uint8Array):Promise<void>{
    if(!system)return Promise.reject(new Error('Printing is not set up.'));
    if(closed)return Promise.reject(new Error('Printing has stopped.'));
    let lane=lanes.get(address);
    if(!lane)lanes.set(address,lane={tail:Promise.resolve(),waiting:0,failures:0});
    const current=lane,failures=current.failures,data=new Uint8Array(bytes);
    clearTimeout(current.idle);current.waiting+=1;
    const job=current.tail.then(async()=>{
      // A piece queued behind a failed one belongs to the same broken receipt, so it is not sent.
      if(current.failures!==failures)throw current.error;
      try{current.session??=await open(address);await current.session.write(data);}
      catch(error){current.failures+=1;current.error=error;await drop(current);throw error;}
    });
    const done=()=>{current.waiting-=1;if(!current.waiting&&!closed)current.idle=setTimeout(()=>{current.tail=current.tail.then(()=>drop(current));},idleMs);};
    current.tail=job.then(done,done);
    return job;
  }

  return{
    list:async():Promise<PrinterDevice[]>=>system?system.list():[],
    write,
    /** Lets a piece already being sent finish, refuses the rest and closes every connection. */
    async close():Promise<void>{
      closed=true;
      await Promise.all([...lanes.values()].map(lane=>{
        clearTimeout(lane.idle);lane.failures+=1;lane.error=new Error('Printing has stopped.');
        return lane.tail=lane.tail.then(()=>drop(lane));
      }));
    },
  };
}
