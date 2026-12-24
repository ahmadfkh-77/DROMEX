/** The printer addresses the laptop accepts, used by the screen and again by the program before anything is sent. */
export type PrinterAddress={kind:'com';port:string}|{kind:'lan';host:string;port:number};

const isIPv4=(text:string)=>{const parts=text.split('.');return parts.length===4&&parts.every(part=>/^(0|[1-9]\d{0,2})$/.test(part)&&Number(part)<=255);};

/** Only a Windows serial port, or a printer on the local network by number. No names, so nothing is looked up. */
export function parsePrinterAddress(address:string,{allowLoopback=false}={}):PrinterAddress{
  if(/^COM[1-9]\d{0,2}$/.test(address))return{kind:'com',port:address};
  const match=/^lan:([\d.]+)(?::(\d{1,5}))?$/.exec(address),host=match?.[1]??'',port=Number(match?.[2]??9100);
  if(!match||!isIPv4(host)||port<1||port>65535)throw new Error('This printer address is not valid. Use a port such as COM5, or lan: followed by the printer\'s IP number.');
  const [first,second]=host.split('.').map(Number) as [number,number];
  const local=first===10||(first===172&&second>=16&&second<=31)||(first===192&&second===168)||(first===169&&second===254)||(allowLoopback&&first===127);
  if(!local)throw new Error('Only a printer on the local network can be used (for example lan:192.168.1.50).');
  return{kind:'lan',host,port};
}

/** What the owner typed in the network printer card, as an address. An empty port means the usual 9100. */
export function networkPrinterAddress(ip:string,port:string):string{
  const host=ip.trim(),number=port.trim()||'9100';
  if(!isIPv4(host))throw new Error('Enter the printer\'s IP address as four numbers, for example 192.168.1.50.');
  if(!/^\d{1,5}$/.test(number))throw new Error('Enter the port as a number, usually 9100.');
  const address=`lan:${host}:${number}`;
  parsePrinterAddress(address);
  return address;
}
