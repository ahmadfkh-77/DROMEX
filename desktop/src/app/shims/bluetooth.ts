/**
 * react-native-bluetooth-classic. On Windows a paired Bluetooth printer appears as a COM port, so the app's printer
 * screen lists those, and its print code writes to the chosen one.
 */
import {call} from '../bridge';

type Found={name:string;address:string};
const device=(found:Found)=>({...found,bonded:true,type:'CLASSIC'});
const connection=(address:string)=>({
  ...device({name:address,address}),
  isConnected:async()=>true,
  write:async(bytes:Uint8Array)=>{await call('printer.write',address,new Uint8Array(bytes));return true;},
});
const list=async()=>(await call<Found[]>('printer.list')).map(device);

const RNBluetoothClassic={
  isBluetoothEnabled:async()=>true,
  requestBluetoothEnabled:async()=>true,
  getBondedDevices:list,
  startDiscovery:list,
  async pairDevice(address:string){const found=(await list()).find(value=>value.address===address);if(!found)throw new Error('Pair the printer in Windows first, then choose it here.');return found;},
  openBluetoothSettings(){void call('dialog.printerSettings');},
  getConnectedDevice:async(address:string)=>connection(address),
  connectToDevice:async(address:string,_options?:unknown)=>connection(address),
};
export default RNBluetoothClassic;
