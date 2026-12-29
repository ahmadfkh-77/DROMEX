import * as Crypto from 'expo-crypto';
import Storage from 'expo-sqlite/kv-store';

import type {ConfirmedLoad} from '../domain/loads';
import {buildReceiptQrPayload,receiptQrFacts,verifyReceiptQrPayload,type ReceiptQrCheck} from '../domain/receiptQr';

/**
 * DEC-541. The secret behind the receipt QR code. It is made once on first use and kept as an app preference, so the encrypted backup
 * carries it and a restored phone still verifies receipts it printed before. It is never printed or shown.
 */
export const RECEIPT_QR_KEY_PREFERENCE='dromex.receipt-qr-key.v1';

/** Secrets this device used before it shared, so that receipts it printed then are still recognised (DEC-734). */
const EARLIER_KEYS_PREFERENCE='dromex.receipt-qr-earlier-keys.v1';
const isKey=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);

export async function receiptQrKey():Promise<string>{
  const existing=await Storage.getItem(RECEIPT_QR_KEY_PREFERENCE);
  if(isKey(existing))return existing;
  const created=Array.from(Crypto.getRandomBytes(32),byte=>byte.toString(16).padStart(2,'0')).join('');
  await Storage.setItem(RECEIPT_QR_KEY_PREFERENCE,created);
  return created;
}

async function earlierKeys():Promise<string[]>{
  try{const found:unknown=JSON.parse(await Storage.getItem(EARLIER_KEYS_PREFERENCE)??'[]');return Array.isArray(found)?found.filter(isKey):[];}catch{return[];}
}

/** From here on this device marks its receipts like every other device of the company. */
export async function keepReceiptQrKey(key:string):Promise<void>{
  const own=await Storage.getItem(RECEIPT_QR_KEY_PREFERENCE);
  if(!isKey(key)||own===key)return;
  if(isKey(own))await Storage.setItem(EARLIER_KEYS_PREFERENCE,JSON.stringify([...new Set([...(await earlierKeys()),own])]));
  await Storage.setItem(RECEIPT_QR_KEY_PREFERENCE,key);
}

/** The text to put in the QR for this load, or null for a cancelled load (not an active delivery). */
export async function receiptQrPayloadFor(record:ConfirmedLoad):Promise<string|null>{
  const facts=receiptQrFacts(record);
  return facts?buildReceiptQrPayload(facts,await receiptQrKey()):null;
}

export async function verifyScannedReceipt(text:string):Promise<ReceiptQrCheck>{
  const checks=[await receiptQrKey(),...await earlierKeys()].map(key=>verifyReceiptQrPayload(text,key));
  return checks.find(check=>check.status==='genuine')??checks[0]!;
}
