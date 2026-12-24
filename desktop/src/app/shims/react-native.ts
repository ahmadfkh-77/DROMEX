/**
 * What the app's own screens get when they import 'react-native'. The laptop answers as Android, so the app takes the
 * same routes as on the phone (choose a folder for backups, the printer screen, picture receipts).
 */
import {Platform as WebPlatform,PixelRatio as WebPixelRatio} from 'react-native-web';

export * from 'react-native-web';
export {alert} from './alert';
import {alert} from './alert';

export const Alert={alert};
export const Platform={...WebPlatform,OS:'android' as const,Version:34,select:<T>(choices:{android?:T;native?:T;default?:T}):T|undefined=>'android' in choices?choices.android:'native' in choices?choices.native:choices.default};
// One screen point is one picture point, so a receipt is drawn exactly as many dots wide as the paper.
export const PixelRatio={...WebPixelRatio,get:()=>1};
export const NativeModules={RNBluetoothClassic:true};
export const TurboModuleRegistry={get:(name:string)=>name==='RNViewShot'?{}:null};
export const PermissionsAndroid={RESULTS:{GRANTED:'granted'},requestMultiple:async(permissions:string[])=>Object.fromEntries(permissions.map(name=>[name,'granted']))};
