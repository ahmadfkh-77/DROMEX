/** Only on the laptop: a receipt printer on the local network, entered by its IP address. */
import {useState} from 'react';

import {printBluetoothTest,saveBluetoothPrinter,type SavedBluetoothPrinter} from '../../../src/services/bluetoothPrinter';
import type {PaperWidth} from '../../../src/services/documentTemplates';
import {AppButton,AppCard,AppField,Feedback} from '../../../src/ui/components/AppPrimitives';
import {networkPrinterAddress} from '../printer-address';

export function LaptopNetworkPrinter({saved,paper,onSaved}:{saved:SavedBluetoothPrinter|null;paper:PaperWidth;onSaved:(value:SavedBluetoothPrinter)=>void}){
  const[,savedIp='',savedPort='9100']=/^lan:([\d.]+):(\d+)$/.exec(saved?.address??'')??[];
  const[ip,setIp]=useState<string|null>(null),[port,setPort]=useState<string|null>(null);
  const[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[message,setMessage]=useState<string|null>(null);
  const run=async(action:(printer:SavedBluetoothPrinter)=>Promise<string>)=>{
    setBusy(true);setError(null);setMessage(null);
    try{
      const address=networkPrinterAddress(ip??savedIp,port??savedPort);
      const printer={name:`Network printer ${ip??savedIp}`,address,paperWidth:paper};
      setMessage(await action(printer));
    }catch(cause){setError(cause instanceof Error?cause.message:'The network printer could not be used.');}
    finally{setBusy(false);}
  };
  return <AppCard title="Network printer" hint="For a printer on your own network (LAN or Wi-Fi). It needs a fixed IP address.">
    {error?<Feedback kind="error">{error}</Feedback>:null}{message?<Feedback kind="success">{message}</Feedback>:null}
    <AppField label="Printer IP address *" value={ip??savedIp} onChangeText={setIp} placeholder="192.168.1.50"/>
    <AppField label="Port" value={port??savedPort} onChangeText={setPort} placeholder="9100"/>
    <AppButton label="Save Network Printer" busy={busy} onPress={()=>void run(async printer=>{await saveBluetoothPrinter(printer);onSaved(printer);return`${printer.name} selected as the DROMEX printer.`;})}/>
    <AppButton label="Print Test Slip" tone="secondary" busy={busy} onPress={()=>void run(async printer=>{await printBluetoothTest(printer);return'Test data sent. Check that the printer produced a clear test slip, then save the printer.';})}/>
  </AppCard>;
}
