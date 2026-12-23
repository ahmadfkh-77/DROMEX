import { locationLabel, MAIN_OWN_RECORDS_LABEL, type ProjectFamily } from './projectPlace';

/**
 * Step D (D3, answer 3). Project Load Records opened from a main project that has sub-projects: every company load of the
 * family (the main project and its non-archived locations) by default, each labelled with its location, and a Location
 * filter. Loads are matched by project id only, never by name text. A sub-project or a project without sub-projects has
 * no family view (`family` is null or not whole), so its list behaves exactly as before.
 */
export const ALL_LOCATIONS_LABEL = 'All locations';

/** The whole view applies only to a main project that has sub-projects. */
export const wholeFamily = (family: ProjectFamily | null | undefined): ProjectFamily | null => (family?.isWhole ? family : null);

/** All locations (id ''), each location in project order, then "Main project's own records" LAST. Empty without a whole view. */
export function locationFilterOptions(family: ProjectFamily | null | undefined): { id: string; label: string }[] {
  const whole = wholeFamily(family);
  if (!whole) return [];
  return [{ id: '', label: ALL_LOCATIONS_LABEL }, ...whole.locations.map((location) => ({ id: location.id, label: location.name })), { id: whole.main.id, label: MAIN_OWN_RECORDS_LABEL }];
}

/** True when the load belongs to the family and, with a location chosen (`locationId` not ''), to that location. */
export function inLoadRecordsScope(load: { projectId?: string | null }, family: ProjectFamily, locationId = ''): boolean {
  const id = load.projectId ?? '';
  if (!id) return false;
  if (locationId) return id === locationId;
  return id === family.main.id || family.locations.some((location) => location.id === id);
}

/** The chip of a load on the whole view: its location (with its place in project order for the tint), or own records (-1). */
export function loadLocationChip(load: { projectId?: string | null }, family: ProjectFamily | null | undefined): { label: string; index: number } | null {
  const whole = wholeFamily(family);
  if (!whole || !load.projectId) return null;
  const label = locationLabel(load.projectId, whole);
  if (!label) return null;
  return { label, index: whole.locations.findIndex((location) => location.id === load.projectId) };
}

/** The label of the chosen location filter: "All locations", a location name, or "Main project's own records". */
export function locationFilterLabel(family: ProjectFamily, locationId: string): string {
  if (!locationId) return ALL_LOCATIONS_LABEL;
  return locationLabel(locationId, family) ?? ALL_LOCATIONS_LABEL;
}

/** "94 company loads · all locations" / "52 company loads · Location A" (approved mockup, section 3). */
export function loadRecordsCountLine(count: number, family: ProjectFamily, locationId: string): string {
  return `${count} company load${count === 1 ? '' : 's'} · ${locationId ? locationFilterLabel(family, locationId) : ALL_LOCATIONS_LABEL.toLowerCase()}`;
}

/**
 * DEC-600. The tick-box Location drop-down of the Records screens (Load History, Fuel history). The ticked choices are
 * location ids and, for "Main project's own records", the main project's id. Nothing ticked means every location, and so
 * does every box ticked: both are kept as []. Ids not in the family are dropped. The order is the family's (own records last).
 */
export function normalizeLocationIds(family: ProjectFamily, ids: readonly string[]): string[] {
  const all = [...family.locations.map((location) => location.id), family.main.id];
  const kept = all.filter((id) => ids.includes(id));
  return kept.length === all.length ? [] : kept;
}

/** True when the record belongs to the family and, with locations ticked, to one of them. Matched by project id only. */
export function inLocationsScope(record: { projectId?: string | null }, family: ProjectFamily, ids: readonly string[]): boolean {
  const chosen = normalizeLocationIds(family, ids);
  if (!chosen.length) return inLoadRecordsScope(record, family);
  return Boolean(record.projectId) && chosen.includes(record.projectId!);
}

/** What the closed drop-down shows: "All locations", one location, or the ticked names joined, with "2 of 3 locations". */
export function locationsSelectionLabel(family: ProjectFamily, ids: readonly string[]): { label: string; detail: string | null } {
  const chosen = normalizeLocationIds(family, ids);
  if (!chosen.length) return { label: ALL_LOCATIONS_LABEL, detail: null };
  const label = chosen.map((id) => locationLabel(id, family) ?? '').filter(Boolean).join(', ');
  return { label, detail: chosen.length > 1 ? `${chosen.length} of ${family.locations.length + 1} locations` : null };
}
