/**
 * Prints a short test slip using the app's own printer transport.
 *   node desktop/tools/print-test.mjs --list
 *   node desktop/tools/print-test.mjs --com COM5
 *   node desktop/tools/print-test.mjs --lan 192.168.1.50
 */
import {createPrinterHost} from '../src/host/printer.ts';
import {createWindowsPrinterSystem} from '../src/host/windowsPrinter.ts';

const usage='Use: --list, --com COM5, or --lan 192.168.1.50';
const [option,value,...extra]=process.argv.slice(2);
const host=createPrinterHost(createWindowsPrinterSystem());

function slip(){
  const now=new Date(),two=number=>String(number).padStart(2,'0');
  const date=`${now.getFullYear()}-${two(now.getMonth()+1)}-${two(now.getDate())} ${two(now.getHours())}:${two(now.getMinutes())}`;
  return Buffer.from(`\x1b@DROMEX test print\n${date}\n${'-'.repeat(32)}\n\n\n\n\n`,'ascii');
}

try{
  if(option==='--list'&&value===undefined){
    const ports=await host.list();
    console.log(ports.length?ports.map(port=>`${port.address}  ${port.name}`).join('\n'):'No serial ports were found.');
  }else{
    const address=option==='--com'&&/^com\d+$/i.test(value??'')?value.toUpperCase():option==='--lan'&&value?`lan:${value}`:null;
    if(!address||extra.length)throw new Error(usage);
    await host.write(address,slip());
    await host.close();
    console.log(`Test slip sent to ${address}. Check the paper.`);
  }
}catch(error){
  console.error(error instanceof Error?error.message:String(error));
  // A serial port that never answers would otherwise keep the program waiting.
  process.exit(1);
}
