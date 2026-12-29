/**
 * DEC-734. A Daily Report that was given away can miss records that another device sent later. The app remembers which
 * records were in it and says so; whether it is shared again is up to the person.
 */
export type SharedReport={at:string;ids:string[]};

/** The ID of every record anywhere in what a report is made of. */
export function recordIdsOf(value:unknown,found:Set<string>=new Set()):Set<string>{
  if(Array.isArray(value))for(const each of value)recordIdsOf(each,found);
  else if(typeof value==='object'&&value!==null)for(const [name,each] of Object.entries(value)){
    if(name==='id'&&typeof each==='string')found.add(each);else recordIdsOf(each,found);
  }
  return found;
}

export function arrivedAfter(shared:SharedReport|null|undefined,now:ReadonlySet<string>):number{
  if(!shared)return 0;
  const then=new Set(shared.ids);
  return [...now].filter(id=>!then.has(id)).length;
}
export const arrivedText=(count:number)=>`${count} record${count===1?'':'s'} arrived after you shared this. You can share it again.`;

export function readSharedReport(stored:string|null):SharedReport|null{
  if(stored===null)return null;
  try{
    const value=JSON.parse(stored) as Partial<SharedReport>|null;
    return value&&typeof value.at==='string'&&Array.isArray(value.ids)&&value.ids.every(id=>typeof id==='string')?{at:value.at,ids:value.ids}:null;
  }catch{return null;}
}
