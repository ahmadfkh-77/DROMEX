import {randomUUID} from 'expo-crypto';
import type {SQLiteDatabase} from 'expo-sqlite';

import {migrateDatabase} from '../database/migrations';
import {openNotes} from './notes';
import {numbersWait} from './waitingNumbers';

/**
 * When the app opens, before any page can save something. A device that shares notes its saves from the first one on,
 * also when nobody is signed in. On every other device this is only what the app always did.
 */
export async function prepareDatabase(db:SQLiteDatabase):Promise<void>{
  await migrateDatabase(db);
  if(await numbersWait(db))await openNotes(db,{newId:randomUUID});
}
