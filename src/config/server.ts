/**
 * DEC-717. The one DROMEX server this build signs in to, fixed when the app is built. Without an address there is no
 * Account page and the app is exactly as before.
 */
const HTTPS=/^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?$/i;
/** Only for test builds: this computer itself, also as the Android emulator sees it. */
const THIS_COMPUTER=/^http:\/\/(?:localhost|127\.0\.0\.1|10\.0\.2\.2)(?::\d{1,5})?$/;

export function readServerAddress(value:string):string|null{
  const address=value.trim().replace(/\/$/,'');
  return HTTPS.test(address)||THIS_COMPUTER.test(address)?address:null;
}

export const serverAddress=readServerAddress(process.env.EXPO_PUBLIC_DROMEX_SERVER??'');
