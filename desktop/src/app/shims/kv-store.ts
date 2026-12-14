/** expo-sqlite/kv-store, as far as DROMEX uses it. */
import {call} from '../bridge';

const Storage={
  getItem:(key:string)=>call<string|null>('kv.getItem',key),
  setItem:(key:string,value:string)=>call('kv.setItem',key,value),
  removeItem:(key:string)=>call('kv.removeItem',key),
  getAllKeys:()=>call<string[]>('kv.getAllKeys'),
  multiGet:(keys:string[])=>call<Array<[string,string|null]>>('kv.multiGet',keys),
  multiSet:(pairs:Array<[string,string]>)=>call('kv.multiSet',pairs),
  multiRemove:(keys:string[])=>call('kv.multiRemove',keys),
};

export default Storage;
