/** expo-secure-store serves only the cloud code, which is switched off. The laptop stores no cloud sign-in. */
export const AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY=0;
export const getItemAsync=async(_key:string):Promise<string|null>=>null;
export const setItemAsync=async(_key:string,_value:string,_options?:unknown):Promise<void>=>{throw new Error('Cloud sign-in is not available on the laptop.');};
export const deleteItemAsync=async(_key:string):Promise<void>=>{};
