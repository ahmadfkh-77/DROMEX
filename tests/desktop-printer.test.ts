import {createServer,type AddressInfo,type Server,type Socket} from 'node:net';
import {afterEach,describe,expect,it} from 'vitest';

import {createPrinterHost,parsePrinterAddress,type PrinterSession} from '../desktop/src/host/printer';
import {createWindowsPrinterSystem,parseSerialPortNames,type SerialDevice} from '../desktop/src/host/windowsPrinter';

const wait=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
const bytes=(...values:number[])=>new Uint8Array(values);

const servers:Server[]=[],sockets:Socket[]=[];
afterEach(()=>{sockets.splice(0).forEach(socket=>socket.destroy());servers.splice(0).forEach(server=>server.close());});

/** A stand-in network printer: records what each connection received and whether it was ended cleanly. */
async function fakeLanPrinter(stalled=false){
  const connections:{received:number[];ended:boolean}[]=[];
  const server=createServer(socket=>{
    const connection={received:[] as number[],ended:false};connections.push(connection);sockets.push(socket);
    if(stalled){socket.pause();return;}
    socket.on('data',(data:Buffer)=>connection.received.push(...data));
    socket.on('end',()=>{connection.ended=true;});
  });
  servers.push(server);
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  return{address:`lan:127.0.0.1:${(server.address() as AddressInfo).port}`,connections};
}

/** Session opener fake: writes what happened into a log. */
function fakeSystem({delay=0,failOn=-1}={}){
  const log:string[]=[];let writes=0,opens=0;
  return{log,opens:()=>opens,system:{
    list:async()=>[],
    write:async()=>{throw new Error('The session should have been used.');},
    open:async(address:string):Promise<PrinterSession>=>{
      opens+=1;log.push(`open ${address}`);await wait(delay);
      return{
        write:async data=>{await wait(delay);if(writes++===failOn)throw new Error('Lost.');log.push(`write ${address} ${[...data].join(',')}`);},
        close:async()=>{await wait(delay);log.push(`close ${address}`);},
      };
    },
  }};
}

/** A stand-in serial port. */
function fakeSerial({accept=Infinity,hang=false}={}){
  const chunks:number[][]=[],paths:string[]=[],pauses:number[]=[];let closed=0;
  const openDevice=async(path:string):Promise<SerialDevice>=>{
    paths.push(path);
    return{
      write:async(data:Uint8Array,offset:number,length:number)=>{
        if(hang)return new Promise<never>(()=>{});
        const bytesWritten=Math.min(length,accept);chunks.push([...data.subarray(offset,offset+bytesWritten)]);return{bytesWritten};
      },
      close:async()=>{closed+=1;},
    };
  };
  return{chunks,paths,pauses,closed:()=>closed,openDevice,pause:async(ms:number)=>{pauses.push(ms);}};
}

describe('printer addresses',()=>{
  it('accepts a serial port and a private network printer',()=>{
    expect(parsePrinterAddress('COM5')).toEqual({kind:'com',port:'COM5'});
    expect(parsePrinterAddress('COM12')).toEqual({kind:'com',port:'COM12'});
    expect(parsePrinterAddress('lan:192.168.1.50')).toEqual({kind:'lan',host:'192.168.1.50',port:9100});
    for(const host of ['10.0.0.9','172.16.0.1','172.31.255.254','192.168.0.1','169.254.4.4'])expect(parsePrinterAddress(`lan:${host}:9101`)).toEqual({kind:'lan',host,port:9101});
  });

  it.each([
    '','COM','COM0','COM5 ','COM5\\..\\x','\\\\.\\COM5','C:\\temp\\out.bin','file:///c:/x','/dev/usb/lp0',
    'lan:','lan:printer.local','lan:localhost','lan:8.8.8.8','lan:172.15.0.1','lan:172.32.0.1','lan:192.169.1.1','lan:0.0.0.0','lan:255.255.255.255',
    'lan:127.0.0.1','lan:192.168.1.050','lan:3232235826','lan:192.168.1.50:0','lan:192.168.1.50:65536','lan:192.168.1.50:9100/x','lan:[::1]',
    'tcp://192.168.1.50','http://192.168.1.50','192.168.1.50',
  ])('rejects %j in plain words',address=>{
    expect(()=>parsePrinterAddress(address)).toThrow(/printer address|local network/i);
  });

  it('allows the laptop itself only when a test asks for it',()=>{
    expect(()=>parsePrinterAddress('lan:127.0.0.1')).toThrow(/local network/);
    expect(parsePrinterAddress('lan:127.0.0.1',{allowLoopback:true})).toEqual({kind:'lan',host:'127.0.0.1',port:9100});
  });

  it('is checked before anything is opened',async()=>{
    const serial=fakeSerial(),system=createWindowsPrinterSystem({openDevice:serial.openDevice});
    await expect(system.write('C:\\temp\\out.bin',bytes(1))).rejects.toThrow(/printer address/);
    await expect(system.write('lan:127.0.0.1',bytes(1))).rejects.toThrow(/local network/);
    expect(serial.paths).toEqual([]);
  });
});

describe('network printer',()=>{
  it('sends every byte and ends the connection cleanly',async()=>{
    const printer=await fakeLanPrinter(),payload=new Uint8Array(100_000).map((_,index)=>index%251);
    await createWindowsPrinterSystem({allowLoopback:true}).write(printer.address,payload);
    await wait(50);
    expect(printer.connections).toHaveLength(1);
    expect(printer.connections[0]!.received).toEqual([...payload]);
    expect(printer.connections[0]!.ended).toBe(true);
  });

  it('keeps one connection for consecutive chunks of a receipt, then lets go when idle',async()=>{
    const printer=await fakeLanPrinter();
    const host=createPrinterHost(createWindowsPrinterSystem({allowLoopback:true}),{idleMs:80});
    await host.write(printer.address,bytes(1,2));
    await host.write(printer.address,bytes(3,4));
    await wait(30);
    expect(printer.connections).toHaveLength(1);
    expect(printer.connections[0]).toEqual({received:[1,2,3,4],ended:false});
    await wait(150);
    expect(printer.connections[0]!.ended).toBe(true);
    await host.write(printer.address,bytes(5));
    await host.close();
    await wait(50);
    expect(printer.connections).toHaveLength(2);
    expect(printer.connections[1]).toEqual({received:[5],ended:true});
  });

  it('says plainly when nothing answers at that port',async()=>{
    const printer=await fakeLanPrinter();
    servers.splice(0).forEach(server=>server.close());
    await expect(createWindowsPrinterSystem({allowLoopback:true}).write(printer.address,bytes(1))).rejects.toThrow(/printer at 127\.0\.0\.1 refused the connection/);
  });

  it('gives up on a printer that stops accepting data, without sending again',async()=>{
    const printer=await fakeLanPrinter(true);
    const system=createWindowsPrinterSystem({allowLoopback:true,writeTimeoutMs:250});
    await expect(system.write(printer.address,new Uint8Array(64*1024*1024))).rejects.toThrow(/stopped accepting data/);
    expect(printer.connections).toHaveLength(1);
  });
});

describe('printer host',()=>{
  it('writes to one address in order over one session',async()=>{
    const fake=fakeSystem({delay:5}),host=createPrinterHost(fake.system,{idleMs:20});
    await Promise.all([host.write('COM5',bytes(1)),host.write('COM5',bytes(2)),host.write('COM5',bytes(3))]);
    expect(fake.log).toEqual(['open COM5','write COM5 1','write COM5 2','write COM5 3']);
    await wait(80);
    expect(fake.log.at(-1)).toBe('close COM5');
  });

  it('keeps the bytes as they were when write was called',async()=>{
    const fake=fakeSystem({delay:5}),host=createPrinterHost(fake.system),data=bytes(7);
    const sent=host.write('COM5',data);data[0]=9;await sent;
    expect(fake.log).toContain('write COM5 7');
    await host.close();
  });

  it('finishes closing before it opens the same printer again',async()=>{
    const fake=fakeSystem({delay:30}),host=createPrinterHost(fake.system,{idleMs:10});
    await host.write('COM5',bytes(1));
    await wait(25);
    await host.write('COM5',bytes(2));
    expect(fake.log).toEqual(['open COM5','write COM5 1','close COM5','open COM5','write COM5 2']);
    await host.close();
  });

  it('after a failure drops the rest of that receipt and never retries',async()=>{
    const fake=fakeSystem({delay:5,failOn:1}),host=createPrinterHost(fake.system);
    const results=await Promise.allSettled([host.write('COM5',bytes(1)),host.write('COM5',bytes(2)),host.write('COM5',bytes(3))]);
    expect(results.map(result=>result.status)).toEqual(['fulfilled','rejected','rejected']);
    expect(fake.log).toEqual(['open COM5','write COM5 1','close COM5']);
    await host.write('COM5',bytes(4));
    expect(fake.opens()).toBe(2);
    expect(fake.log.at(-1)).toBe('write COM5 4');
    await host.close();
  });

  it('closes every session and takes nothing more once closed',async()=>{
    const fake=fakeSystem(),host=createPrinterHost(fake.system);
    await host.write('COM5',bytes(1));await host.write('COM6',bytes(2));
    await host.close();
    expect(fake.log).toEqual(expect.arrayContaining(['close COM5','close COM6']));
    await expect(host.write('COM5',bytes(3))).rejects.toThrow(/stopped/);
    expect(fake.opens()).toBe(2);
  });

  it('works with a system that only writes, and explains when there is none',async()=>{
    const sent:string[]=[];
    const host=createPrinterHost({list:async()=>[{name:'A',address:'COM1'}],write:async(address,data)=>{sent.push(`${address} ${[...data]}`);}});
    await host.write('COM1',bytes(1,2));
    expect(sent).toEqual(['COM1 1,2']);
    expect(await host.list()).toEqual([{name:'A',address:'COM1'}]);
    await host.close();
    const none=createPrinterHost();
    expect(await none.list()).toEqual([]);
    await expect(none.write('COM1',bytes(1))).rejects.toThrow('Printing is not set up.');
  });
});

describe('serial (Bluetooth) printer',()=>{
  it('opens the Windows device and sends 768-byte pieces with 18 ms pauses, across calls too',async()=>{
    const serial=fakeSerial(),host=createPrinterHost(createWindowsPrinterSystem({openDevice:serial.openDevice,pause:serial.pause}));
    const payload=new Uint8Array(2000).map((_,index)=>index%251);
    await host.write('COM5',payload);
    await host.write('COM5',bytes(1,2,3));
    expect(serial.paths).toEqual(['\\\\.\\COM5']);
    expect(serial.chunks.map(chunk=>chunk.length)).toEqual([768,768,464,3]);
    expect(serial.chunks.flat()).toEqual([...payload,1,2,3]);
    expect(serial.pauses).toEqual([18,18,18]);
    await host.close();
    expect(serial.closed()).toBe(1);
  });

  it('finishes a piece the port only partly accepted',async()=>{
    const serial=fakeSerial({accept:3});
    await createWindowsPrinterSystem({openDevice:serial.openDevice}).write('COM5',bytes(1,2,3,4,5,6,7));
    expect(serial.chunks).toEqual([[1,2,3],[4,5,6],[7]]);
    expect(serial.closed()).toBe(1);
  });

  it('does not loop on a port that accepts nothing',async()=>{
    const serial=fakeSerial({accept:0});
    await expect(createWindowsPrinterSystem({openDevice:serial.openDevice}).write('COM5',bytes(1))).rejects.toThrow(/COM5 stopped accepting data/);
  });

  it('gives up after the overall time limit',async()=>{
    const serial=fakeSerial({hang:true});
    await expect(createWindowsPrinterSystem({openDevice:serial.openDevice,writeTimeoutMs:40}).write('COM5',bytes(1))).rejects.toThrow(/COM5 stopped accepting data/);
  });

  it('closes a port that opens only after the wait was given up',async()=>{
    const serial=fakeSerial();
    const system=createWindowsPrinterSystem({openDevice:async path=>{await wait(60);return serial.openDevice(path);},connectTimeoutMs:20});
    await expect(system.write('COM5',bytes(1))).rejects.toThrow(/COM5 did not answer/);
    await wait(80);
    expect(serial.closed()).toBe(1);
    expect(serial.chunks).toEqual([]);
  });

  it.each([['ENOENT',/COM5 was not found/],['EBUSY',/COM5 is in use/],['EACCES',/COM5 is in use/],['UNKNOWN',/Could not open COM5/]])('explains %s',async(code,message)=>{
    const system=createWindowsPrinterSystem({openDevice:async()=>{throw Object.assign(new Error(code),{code});}});
    await expect(system.write('COM5',bytes(1))).rejects.toThrow(message);
  });
});

describe('list of serial ports',()=>{
  it('reads the names Windows gives',()=>{
    expect(parseSerialPortNames('Standard Serial over Bluetooth link (COM12)\r\nUSB-SERIAL CH340 (COM3)\r\n\r\nSomething else\r\nStandard Serial over Bluetooth link (COM5)\r\n')).toEqual([
      {name:'USB-SERIAL CH340 (COM3)',address:'COM3'},
      {name:'Standard Serial over Bluetooth link (COM5)',address:'COM5'},
      {name:'Standard Serial over Bluetooth link (COM12)',address:'COM12'},
    ]);
    expect(parseSerialPortNames('')).toEqual([]);
  });

  it('asks PowerShell with fixed arguments and no shell string',async()=>{
    const calls:[string,readonly string[]][]=[];
    const system=createWindowsPrinterSystem({run:async(file,args)=>{calls.push([file,args]);return 'Printer (COM7)\n';}});
    expect(await system.list()).toEqual([{name:'Printer (COM7)',address:'COM7'}]);
    expect(calls[0]![0]).toMatch(/powershell\.exe$/i);
    expect(calls[0]![1].slice(0,3)).toEqual(['-NoProfile','-NonInteractive','-Command']);
    expect(calls[0]![1][3]).toContain('Get-CimInstance Win32_PnPEntity');
  });

  it('is empty when Windows cannot be asked',async()=>{
    expect(await createWindowsPrinterSystem({run:async()=>{throw new Error('no powershell');}}).list()).toEqual([]);
  });
});
