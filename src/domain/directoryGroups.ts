/**
 * DEC-563. Directory groups: a custom directory that belongs to Drivers, Operators, Workers, Trucks or
 * Machines groups the REAL records of that kind. Each person, truck and machine stays one record and
 * is in at most one group (a nullable `group_id` on its own row). These are the pure rules: which
 * group fits which record, the grouped read model the pickers show, search narrowing, the bulk-move
 * summary, and the classification of names typed earlier into a directory before they are moved into
 * the real lists. Nothing here touches the database.
 */
import {customDirectoryNameKey,normalizeCustomDirectoryText,type DirectoryBelongsTo,type DirectoryGroupKind} from './customDirectories';
import {personNameKey,personRoleLabels,type PersonRole} from './people';

/**
 * The group part of a person, truck or machine write (added to PersonDraft, TruckDraft, MachineDraft).
 * Absent leaves the group as it is, except that a person's role change takes them out of their group;
 * null takes the record out of its group; an id puts it in that group, which must be active and of the
 * record's kind (for a person, of the draft's role).
 */
export type GroupChoice = { groupId?: string | null };

/** The three real record lists a group can hold. People groups are further split by role. */
export type GroupRecordKind = 'person' | 'truck' | 'machine';
export type GroupRecordShape = { kind: 'person'; role: PersonRole } | { kind: 'truck' } | { kind: 'machine' };

/** The directory fields the grouping needs. */
export type GroupHeadingSource = { id: string; name: string; belongsTo: DirectoryBelongsTo; displayOrder: number; isActive: boolean };
export type GroupHeading = { id: string; name: string; belongsTo: DirectoryGroupKind };
/** One heading of a picker. `group` is null for the "No group" section, which is always last. */
export type GroupedSection<T> = { group: GroupHeading | null; records: T[] };

export function recordKindOfGroup(kind: DirectoryGroupKind): GroupRecordKind {
  return kind === 'truck' ? 'truck' : kind === 'machine' ? 'machine' : 'person';
}

/** True when the record may be a member of the group: a person of the group's role, or a truck/machine for a truck/machine group. */
export function groupFitsRecord(group: Pick<GroupHeadingSource, 'belongsTo'>, record: GroupRecordShape): boolean {
  if (record.kind === 'person') return group.belongsTo === record.role;
  return group.belongsTo === record.kind;
}

const isGroupKind = (value: DirectoryBelongsTo): value is DirectoryGroupKind => value !== 'own' && value !== 'title';

/**
 * Sections in directory display order, then "No group". A record goes under its group only when that
 * group exists, is active and fits it; otherwise (archived group, wrong kind, unknown id) it is listed
 * under "No group". Its stored group id is not changed by this, so restoring an archived directory
 * brings its members back. Empty groups are kept (a directory screen shows them); pickers use
 * `filterGroupedSections`, which hides them. Records keep the order they were given in.
 */
export function groupRecordsByDirectory<T extends { groupId?: string | null }>(
  records: readonly T[],
  groups: readonly GroupHeadingSource[],
  fits: (record: T, group: GroupHeadingSource) => boolean,
): GroupedSection<T>[] {
  const ordered = groups
    .filter((group) => group.isActive && isGroupKind(group.belongsTo))
    .map((group, index) => ({ group, index }))
    .sort((a, b) => a.group.displayOrder - b.group.displayOrder || a.index - b.index)
    .map(({ group }) => group);
  const sections = new Map<string, GroupedSection<T>>(ordered.map((group) => [group.id, { group: { id: group.id, name: group.name, belongsTo: group.belongsTo as DirectoryGroupKind }, records: [] }]));
  const byId = new Map(ordered.map((group) => [group.id, group]));
  const none: GroupedSection<T> = { group: null, records: [] };
  for (const record of records) {
    const group = record.groupId ? byId.get(record.groupId) : undefined;
    if (group && fits(record, group)) sections.get(group.id)!.records.push(record);
    else none.records.push(record);
  }
  return [...sections.values(), none];
}

/**
 * Picker narrowing: with no query, drops empty sections only. With a query, a section whose group name
 * matches keeps all its records; otherwise only records whose text matches stay. Empty sections hide.
 */
export function filterGroupedSections<T>(sections: readonly GroupedSection<T>[], query: string, recordText: (record: T) => string): GroupedSection<T>[] {
  const needle = query.trim().toLocaleLowerCase('en-US');
  const matches = (value: string) => value.toLocaleLowerCase('en-US').includes(needle);
  return sections
    .map((section) => {
      if (!needle || (section.group && matches(section.group.name))) return section;
      return { ...section, records: section.records.filter((record) => matches(recordText(record))) };
    })
    .filter((section) => section.records.length > 0);
}

export const NO_GROUP_LABEL = 'No group';

/** The confirmation of a bulk move: how many records, to where, and how many come from each place. */
export type GroupMoveSummary = { total: number; target: { id: string | null; name: string }; from: { groupId: string | null; name: string; count: number }[] };

/** Records whose stored group is archived or unknown are counted as coming from "No group", as they are shown there. */
export function describeGroupMove(records: readonly { groupId?: string | null }[], groups: readonly GroupHeadingSource[], targetGroupId: string | null): GroupMoveSummary {
  const active = new Map(groups.filter((group) => group.isActive).map((group) => [group.id, group]));
  const from: GroupMoveSummary['from'] = [];
  for (const record of records) {
    const group = record.groupId ? active.get(record.groupId) : undefined;
    const groupId = group?.id ?? null;
    const existing = from.find((value) => value.groupId === groupId);
    if (existing) existing.count += 1;
    else from.push({ groupId, name: group?.name ?? NO_GROUP_LABEL, count: 1 });
  }
  const target = targetGroupId ? { id: targetGroupId, name: active.get(targetGroupId)?.name ?? groups.find((group) => group.id === targetGroupId)?.name ?? '' } : { id: null, name: NO_GROUP_LABEL };
  return { total: records.length, target, from };
}

/** Plate form used for storing and matching: trimmed, internal spaces collapsed, upper case. */
export function normalizeTruckPlate(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
}

/**
 * The plate a typed truck entry becomes: an edited plate when the caller gives one, else the entry's
 * identifier, else its name. A plate taken from a name with no digit is flagged for checking.
 */
export function truckPlateFromEntry(entry: { name: string; identifier: string | null }, edited?: string): { plate: string; source: 'identifier' | 'name' | 'edited'; check: boolean } {
  if (edited !== undefined) return { plate: normalizeTruckPlate(edited), source: 'edited', check: false };
  const identifier = normalizeTruckPlate(entry.identifier);
  if (identifier) return { plate: identifier, source: 'identifier', check: false };
  const plate = normalizeTruckPlate(entry.name);
  return { plate, source: 'name', check: !/\d/.test(plate) };
}

/**
 * How one typed name would be moved:
 * - `new`: a record is created in the group.
 * - `exists`: an active record of the right kind already has this name (plate for trucks); it is linked
 *   and moved into the group, never duplicated.
 * - `other_role`: a person with this name is saved with another role; left out unless the caller
 *   explicitly chooses to change their role.
 * - `inactive`: the matching record is deactivated; left out unless the caller explicitly chooses to
 *   reactivate it (and, for a person of another role, also to change the role). Never duplicated.
 * - `ambiguous`: more than one person already has this name; left out (pick the person by hand).
 * - `duplicate`: an earlier selected entry gives the same name/plate; both become the same one record.
 * - `invalid`: no usable plate; left out.
 */
export type EntryMoveStatus = 'new' | 'exists' | 'other_role' | 'inactive' | 'ambiguous' | 'duplicate' | 'invalid';

export type EntryMoveExisting = { id: string; label: string; role: PersonRole | null; isActive: boolean; groupId: string | null };

export type EntryMovePreviewItem = {
  entryId: string;
  name: string;
  identifier: string | null;
  kind: DirectoryGroupKind;
  status: EntryMoveStatus;
  /** True for new, exists and duplicate: ticked in the preview unless the Owner unticks it. */
  includedByDefault: boolean;
  needsRoleChange: boolean;
  needsReactivation: boolean;
  existing: EntryMoveExisting | null;
  /** For a duplicate: the earlier selected entry it will share a record with. */
  sameAsEntryId: string | null;
  /** Trucks only; null for people and machines. */
  plate: string | null;
  plateSource: 'identifier' | 'name' | 'edited' | null;
  plateCheck: boolean;
  message: string;
};

/** What the caller confirms for one entry. Entries not listed are left where they are. */
export type EntryMoveSelection = { entryId: string; plate?: string; changeRole?: boolean; reactivate?: boolean };

export type EntryMoveInput = {
  /** Plates of internal records, which no typed truck may take. */
  reservedPlates?: readonly string[];
  kind: DirectoryGroupKind;
  entries: readonly { id: string; name: string; identifier: string | null; notes: string | null }[];
  people: readonly { id: string; name: string; role: PersonRole; isActive: boolean; groupId: string | null }[];
  trucks: readonly { id: string; plate: string; isActive: boolean; groupId: string | null }[];
  machines: readonly { id: string; name: string; isActive: boolean; groupId: string | null }[];
  /** Edited plates by entry id (trucks only). */
  plates?: Readonly<Record<string, string>>;
};

const article = (role: PersonRole) => role === 'operator' ? 'an' : 'a';

export function classifyEntryMove(input: EntryMoveInput): EntryMovePreviewItem[] {
  const reserved = new Set((input.reservedPlates ?? []).map(normalizeTruckPlate));
  const kindLabel = input.kind === 'truck' ? 'truck' : input.kind === 'machine' ? 'machine' : personRoleLabels[input.kind as PersonRole];
  const seen = new Map<string, string>();
  return input.entries.map((entry) => {
    const name = normalizeCustomDirectoryText(entry.name);
    const identifier = normalizeCustomDirectoryText(entry.identifier) || null;
    const base: EntryMovePreviewItem = {
      entryId: entry.id, name, identifier, kind: input.kind, status: 'new', includedByDefault: true, needsRoleChange: false, needsReactivation: false,
      existing: null, sameAsEntryId: null, plate: null, plateSource: null, plateCheck: false, message: '',
    };
    let key: string;
    let matches: EntryMoveExisting[];
    if (input.kind === 'truck') {
      const plate = truckPlateFromEntry({ name, identifier }, input.plates?.[entry.id]);
      Object.assign(base, { plate: plate.plate, plateSource: plate.source, plateCheck: plate.check });
      if (!plate.plate) return { ...base, status: 'invalid', includedByDefault: false, message: 'Enter the number plate, or untick this one.' };
      key = plate.plate;
      if (reserved.has(key)) return { ...base, status: 'invalid', includedByDefault: false, message: 'This plate is reserved by the app. Change the plate, or untick this one.' };
      matches = input.trucks.filter((truck) => normalizeTruckPlate(truck.plate) === key).map((truck) => ({ id: truck.id, label: truck.plate, role: null, isActive: truck.isActive, groupId: truck.groupId }));
    } else if (input.kind === 'machine') {
      key = customDirectoryNameKey(name);
      matches = input.machines.filter((machine) => customDirectoryNameKey(machine.name) === key).map((machine) => ({ id: machine.id, label: machine.name, role: null, isActive: machine.isActive, groupId: machine.groupId }));
    } else {
      key = personNameKey(name);
      matches = input.people.filter((person) => personNameKey(person.name) === key).map((person) => ({ id: person.id, label: person.name, role: person.role, isActive: person.isActive, groupId: person.groupId }));
    }
    if (matches.length > 1) return { ...base, status: 'ambiguous', includedByDefault: false, message: 'More than one saved record has this name. Choose the right one with Choose existing instead.' };
    const existing = matches[0];
    if (existing) {
      const needsRoleChange = existing.role !== null && existing.role !== input.kind;
      const withExisting = { ...base, existing, needsRoleChange };
      if (!existing.isActive) {
        return { ...withExisting, status: 'inactive', includedByDefault: false, needsReactivation: true,
          message: needsRoleChange
            ? `Matches a deactivated ${personRoleLabels[existing.role!]}. Tick to reactivate and change the role to ${kindLabel}. Left out if not ticked.`
            : `Matches a deactivated ${kindLabel.toLocaleLowerCase('en-US')}. Tick to reactivate and link it. Left out if not ticked.` };
      }
      if (needsRoleChange) {
        return { ...withExisting, status: 'other_role', includedByDefault: false,
          message: `Saved as ${article(existing.role!)} ${personRoleLabels[existing.role!]}. Tick to change the role to ${kindLabel}. Left out if not ticked.` };
      }
      return { ...withExisting, status: 'exists', message: `Already saved. Will be linked, not duplicated.` };
    }
    const earlier = seen.get(key);
    if (earlier) return { ...base, status: 'duplicate', sameAsEntryId: earlier, message: 'Same as an earlier selected name. Both become one record.' };
    seen.set(key, entry.id);
    return { ...base, message: input.kind === 'truck' || input.kind === 'machine' ? `Will be added to ${input.kind === 'truck' ? 'Trucks' : 'Machines'}.` : `Will be added to People as ${article(input.kind as PersonRole)} ${kindLabel}.` };
  });
}
