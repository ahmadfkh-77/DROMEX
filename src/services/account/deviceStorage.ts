import * as SecureStore from 'expo-secure-store';

import type {AccountStore} from './AccountSession';

const NAME='dromex.account.v1';

/** The phone's own locked storage. It is in no backup, neither DROMEX's nor Google's, and in no log. */
export const accountStore:AccountStore={
  read:()=>SecureStore.getItemAsync(NAME),
  write:text=>SecureStore.setItemAsync(NAME,text,{keychainAccessible:SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY}),
};
