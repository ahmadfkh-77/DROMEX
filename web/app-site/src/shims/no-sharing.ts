/**
 * Sharing between devices (DEC-734), for the website. Its records are the server's own, so there is nothing to send, to
 * wait for or to ask, and every number is there at once. The pages of the app are told so here.
 */
import { createContext } from 'react';

export const SharingContext = createContext<null>(null);
export const useSharingEngine = () => null;
export const useSharing = () => null;
export const useSharingView = () => null;
export const useShares = () => false;
export const useNewsCount = () => 0;
export const useNews = () => undefined;
export const usePhotosElsewhere = () => null;
export const useWithServer = () => async (work: () => Promise<unknown>) => void (await work());
/** The database as the pages read it. No number waits here. */
export const spoken = <T>(records: T): T => records;
