/**
 * DEC-717. The program's one door to the internet: six sign-in addresses on the one server it was built for. The screen
 * names the address and hands over a small form; it cannot choose another server, and reaches nothing by itself.
 */
export type ServerReply={kind:'answer';status:number;body:unknown}|{kind:'offline'|'unreachable'|'silent'};
export type Network={online():boolean;fetch(url:string,init:RequestInit):Promise<Response>};

const PATHS:ReadonlySet<unknown>=new Set(['/api/device/sign-in','/api/device/sign-in/code','/api/device/sign-in/setup','/api/device/credential','/api/device/sign-out','/api/device/password']);
const LARGEST_FORM=16_000;
const LONGEST_MS=60_000;

/** Whether the part of the program that holds the door may load this address. */
export const mayAskServer=(url:string,address:string|null)=>address!==null&&url.startsWith(`${address}/`)&&PATHS.has(url.slice(address.length));

export function createServerDoor(address:string|null,network:Network){
  return{
    async post(path:string,form:Record<string,unknown>):Promise<ServerReply>{
      const body=typeof form==='object'&&form!==null&&!Array.isArray(form)?JSON.stringify(form):null;
      if(address===null||!PATHS.has(path)||body===null||body.length>LARGEST_FORM)throw new Error('Unknown request to the server.');
      if(!network.online())return{kind:'offline'};
      const stop=new AbortController(),timer=setTimeout(()=>stop.abort(),LONGEST_MS);
      try{
        const response=await network.fetch(address+path,{method:'POST',headers:{accept:'application/json','content-type':'application/json'},body,credentials:'omit',redirect:'error',cache:'no-store',signal:stop.signal});
        const text=await response.text();
        let read:unknown=null;try{read=JSON.parse(text);}catch{/* Not from this server; the screen sees an answer without content. */}
        return{kind:'answer',status:response.status,body:read};
      }catch{return{kind:stop.signal.aborted?'silent':'unreachable'};}
      finally{clearTimeout(timer);}
    },
  };
}
export type ServerDoor=ReturnType<typeof createServerDoor>;
