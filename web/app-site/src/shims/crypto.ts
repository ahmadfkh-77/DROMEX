/** expo-crypto, from the secure random numbers of the browser. */
export const randomUUID = () => globalThis.crypto.randomUUID();
export function getRandomBytes(size: number): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(size));
}
export const getRandomBytesAsync = async (size: number) => getRandomBytes(size);
