/** The app's sign-in of a device. On the website a person signs in instead (see SignIn.tsx). */
export const deviceWord = 'computer';
export const useAccount = () => ({ session: null, account: null, door: { open: true, daysLeft: 30 }, known: true });
/** The lock of a phone or laptop (DEC-739). The website asks for the whole sign-in instead. */
export const useScreenLock = () => null;
