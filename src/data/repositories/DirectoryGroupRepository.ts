import type {EntryMovePreviewItem,EntryMoveSelection,GroupedSection,GroupRecordKind} from '../../domain/directoryGroups';
import type {MachineProfile,TruckProfile} from '../../domain/loads';
import type {PersonProfile,TruckCrewRole} from '../../domain/people';

export type {EntryMovePreviewItem,EntryMoveSelection,GroupedSection,GroupRecordKind};

/** Every record list split into group sections: active groups in directory display order, then "No group". */
export type GroupedRecords = {
  people: GroupedSection<PersonProfile>[];
  trucks: GroupedSection<TruckProfile>[];
  machines: GroupedSection<MachineProfile>[];
};

/** Records whose stored group id is this directory (whatever its state), active and inactive. */
export type GroupMembers = { people: PersonProfile[]; trucks: TruckProfile[]; machines: MachineProfile[] };

export type EntryMoveResult = {
  created: number;
  linked: number;
  roleChanged: number;
  reactivated: number;
  /** The moved entries, now archived in the old directory, in the order given. */
  archivedEntryIds: string[];
  /** The real record each moved entry became or was linked to. */
  recordIdsByEntryId: Record<string, string>;
};

export type TruckLastDriver = { personId: string; name: string; role: TruckCrewRole; lastTripAt: string };
export type TruckUsedToday = { truck: TruckProfile; trips: number; lastTripAt: string; lastDriver: TruckLastDriver | null };
export type TruckCrewHints = {
  /** Active trucks on at least one non-cancelled load dated today (local date), latest trip first. */
  usedToday: TruckUsedToday[];
  /**
   * By truck id: the person on that truck's latest non-cancelled load among loads whose saved person is
   * still active and a Driver or Operator. Trucks with no such load are absent.
   */
  lastDriverByTruckId: Record<string, TruckLastDriver>;
};

/**
 * DEC-563. Directory groups of the real People, Trucks and Machines records. Membership is a nullable
 * group id on each record, so a record is in at most one group. Every write is one transaction with its
 * sync_outbox entries; a write that fails any check changes nothing. Creating a record directly in a
 * group, and the "role change leaves the group" rule, are on the profile writes (LoadRepository
 * createPerson/updatePerson/createTruck/updateTruck/createMachine/updateMachine with `groupId`).
 */
export interface DirectoryGroupRepository {
  /** Read model for pickers and lists. Active records only unless `includeInactive`. */
  listGroupedRecords(options?: { includeInactive?: boolean }): Promise<GroupedRecords>;
  listGroupMembers(groupId: string): Promise<GroupMembers>;
  /** "Choose existing": the ticked records become exactly the group's members; unticked members go to No group. */
  setGroupMembers(groupId: string, recordIds: readonly string[]): Promise<{ added: number; removed: number }>;
  /** Bulk "Move to": all the records, of one kind, to one group or to No group (null). */
  moveRecordsToGroup(kind: GroupRecordKind, recordIds: readonly string[], groupId: string | null): Promise<{ moved: number }>;
  /** Classifies typed entries of a group directory before moving; saves nothing. `plates` are edited truck plates by entry id. */
  previewEntryMove(directoryId: string, entryIds: readonly string[], plates?: Readonly<Record<string, string>>): Promise<EntryMovePreviewItem[]>;
  /** Moves the selected entries into the real list in one transaction and archives them. Entries not listed stay. */
  moveEntries(directoryId: string, selections: readonly EntryMoveSelection[]): Promise<EntryMoveResult>;
  /** Make Receipt: trucks used today and the last eligible driver of each truck. `today` is yyyy-mm-dd, local; defaults to now. */
  getTruckCrewHints(today?: string): Promise<TruckCrewHints>;
}
