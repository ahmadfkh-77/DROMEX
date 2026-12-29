/**
 * DEC-717, DEC-734. The program's one door to the internet: six addresses for signing in and seven for sharing, on the one
 * server it was built for. The screen names the address and hands over a form; it cannot choose another server, and
 * reaches nothing by itself.
 */
export type ServerReply={kind:'answer';status:number;body:unknown}|{kind:'offline'|'unreachable'|'silent'};
export type Network={online():boolean;fetch(url:string,init:RequestInit):Promise<Response>};

const LARGEST_FORM=16_000;
/** What may be asked, and how large the form can be. The last seven only as this device, with its key. */
const SIGN_IN:ReadonlyMap<string,number>=new Map(['sign-in','sign-in/code','sign-in/setup','credential','sign-out','password'].map(name=>[`/api/device/${name}`,LARGEST_FORM]));
const SHARING:ReadonlyMap<string,number>=new Map([['join',LARGEST_FORM],['records',LARGEST_FORM],['changes',LARGEST_FORM],['packets',4_000_000],['logos',3_000_000],['logo',LARGEST_FORM],['photos',2_000_000]].map(([name,size])=>[`/api/device/sharing/${name}`,Number(size)]));
const DEVICE_KEY=/^dxc1\.\d+\.\d+\.[\w-]{43}\.[\w-]{43}$/;
const LONGEST_MS=60_000;
const LONGEST_WITH_RECORDS_MS=180_000;

/** Whether the part of the program that holds the door may load this address. */
export const mayAskServer=(url:string,address:string|null)=>address!==null&&url.startsWith(`${address}/`)&&(SIGN_IN.has(url.slice(address.length))||SHARING.has(url.slice(address.length)));

export function createServerDoor(address:string|null,network:Network){
  return{
    async post(path:string,form:Record<string,unknown>,credential?:string):Promise<ServerReply>{
      const body=typeof form==='object'&&form!==null&&!Array.isArray(form)?JSON.stringify(form):null;
      const shares=SHARING.has(path),largest=shares?SHARING.get(path):SIGN_IN.get(path);
      const known=shares?typeof credential==='string'&&DEVICE_KEY.test(credential):credential===undefined;
      if(address===null||largest===undefined||!known||body===null||body.length>largest)throw new Error('Unknown request to the server.');
      if(!network.online())return{kind:'offline'};
      const stop=new AbortController(),timer=setTimeout(()=>stop.abort(),shares?LONGEST_WITH_RECORDS_MS:LONGEST_MS);
      try{
        const response=await network.fetch(address+path,{method:'POST',headers:{accept:'application/json','content-type':'application/json',...(shares&&{authorization:`Device ${credential}`})},body,credentials:'omit',redirect:'error',cache:'no-store',signal:stop.signal});
        const text=await response.text();
        let read:unknown=null;try{read=JSON.parse(text);}catch{/* Not from this server; the screen sees an answer without content. */}
        return{kind:'answer',status:response.status,body:read};
      }catch{return{kind:stop.signal.aborted?'silent':'unreachable'};}
      finally{clearTimeout(timer);}
    },
  };
}
export type ServerDoor=ReturnType<typeof createServerDoor>;
