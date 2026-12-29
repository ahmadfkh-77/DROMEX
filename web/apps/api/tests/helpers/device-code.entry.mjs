// What runs on a phone or laptop: the app's rules, and the app's own code for
// sharing (DEC-734). Built like the server's rules, for tests only.
export * from '../../tools/app-rules.entry.mjs';
export { DEVICE_TABLES, LOGO_COLUMNS, NEVER_SENT, PART_OF, PHOTO_COLUMNS, SHARED_TABLES, WORKED_OUT, ADDED_ONLY, MAY_BE_REMOVED, isRecordTable } from '@app/src/data/sharing/sharedTables';
export { notesOf, openNotes, toSend } from '@app/src/data/sharing/notes';
export { leaveSharing } from '@app/src/data/sharing/leave';
export { spoken } from '@app/src/data/sharing/spoken';
export { referenceOf } from '@app/src/domain/waitingNumber';
export { finalCopiesToMake, receiptIdentity } from '@app/src/domain/receiptIdentity';
export { SharingEngine } from '@app/src/services/sharing/SharingEngine';
