/** expo-crypto, from the secure random numbers built into the browser engine. */
export const randomUUID=()=>globalThis.crypto.randomUUID();
export function getRandomBytes(size:number){const bytes=new Uint8Array(size);globalThis.crypto.getRandomValues(bytes);return bytes;}
export const getRandomBytesAsync=async(size:number)=>getRandomBytes(size);
