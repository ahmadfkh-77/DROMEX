/** expo-print. Page sizes are in points, as on the phone; US Letter when none is given. */
import {call} from '../bridge';

export const printToFileAsync=({html,width=612,height=792}:{html:string;width?:number;height?:number})=>call<{uri:string}>('pdf.create',html,width,height);
export const printAsync=({html}:{html:string})=>call('pdf.print',html);
