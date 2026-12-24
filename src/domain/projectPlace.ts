/** DEC-585. A record of a sub-project is saved as "Main project · Location"; a list never shows a location alone. */
export const PLACE_SEPARATOR = ' · ';

export function placeName(mainName: string, subName: string): string {
  return `${mainName}${PLACE_SEPARATOR}${subName}`;
}

/** The two printed lines of a receipt or Delivery Authorization. Records without a sub-project print as before. */
export function printedProject(record: { projectName?: string | null; subProjectName?: string | null }): { project: string | null; location: string | null } {
  const name = record.projectName ?? null, location = record.subProjectName ?? null;
  if (!name || !location) return { project: name, location: null };
  const suffix = `${PLACE_SEPARATOR}${location}`;
  return { project: name.endsWith(suffix) ? name.slice(0, -suffix.length) : name, location };
}

/**
 * Step D (DEC-585 (6)(D)). A main project and its non-archived sub-projects (locations), in project order. A sub-project's
 * family is itself only (one level), so `locations` is empty and `isWhole` is false; so is a project without sub-projects.
 */
export type ProjectFamilyMember = { id: string; name: string };
export type ProjectFamily = { main: ProjectFamilyMember; locations: ProjectFamilyMember[]; isWhole: boolean };

/** SQLite's NOCASE: only ASCII letters are folded, then the text is compared code unit by code unit. */
const nocase = (value: string) => value.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

/**
 * Step D (D3). The same family as `projectFamily` (data/repositories/projectPlace.ts), built from a project list that already
 * leaves archived projects out (LoadRepository.listProjects). Locations are in project order: name (NOCASE), then list order.
 * Null when `projectId` is not in the list. A sub-project's family is itself only, named "Main · Sub".
 */
export function familyFromProjects(projects: readonly { id: string; name: string; parentProjectId?: string | null }[], projectId: string): ProjectFamily | null {
  const project = projects.find((value) => value.id === projectId);
  if (!project) return null;
  const parent = project.parentProjectId ? projects.find((value) => value.id === project.parentProjectId) : undefined;
  const name = project.parentProjectId && parent ? placeName(parent.name, project.name) : project.name;
  const locations = projects
    .map((value, position) => ({ value, position }))
    .filter(({ value }) => value.parentProjectId === projectId)
    .sort((a, b) => { const left = nocase(a.value.name), right = nocase(b.value.name); return left < right ? -1 : left > right ? 1 : a.position - b.position; })
    .map(({ value }) => ({ id: value.id, name: value.name }));
  return { main: { id: project.id, name }, locations, isWhole: locations.length > 0 };
}

/** R2. The one label for records saved on the main project itself; its section is always the last one. */
export const MAIN_OWN_RECORDS_LABEL = "Main project's own records";

/** "Sample Towers · Locations: A, B". Names are given in project order; with no locations the main name alone. */
export function wholeProjectTitle(main: string | { name: string }, names: readonly string[]): string {
  const mainName = typeof main === 'string' ? main : main.name;
  return names.length ? `${mainName}${PLACE_SEPARATOR}Locations: ${names.join(', ')}` : mainName;
}

/**
 * The location label of a record in a family: the location name, or MAIN_OWN_RECORDS_LABEL for the main project's own
 * records of a whole project. A family without locations labels its records with its own name. Null for a project
 * outside the family (for example an archived sub-project).
 */
export function locationLabel(projectId: string, family: ProjectFamily): string | null {
  if (projectId === family.main.id) return family.isWhole ? MAIN_OWN_RECORDS_LABEL : family.main.name;
  return family.locations.find(location => location.id === projectId)?.name ?? null;
}

/** "Sample Towers · A" -> "Sample-Towers-A". Keeps letters (any script), digits, "_" and "-"; every other run becomes one "-". */
export function fileSafeName(name: string): string {
  return name.replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '');
}

export type UnitTotal = { unit: string; quantity: number; records: number };
export type LocationSection<T> = { projectId: string; label: string; isMainOwn: boolean; rows: T[]; totals: UnitTotal[] };
export type LocationSplit<T> = {
  sections: LocationSection<T>[];
  /** R3. The sum of the sections' totals, one line per unit; units are never added together. */
  combined: UnitTotal[];
  /** Rows whose project is not in the family. Never placed in a section and never counted. */
  outside: T[];
};

function addTotal(totals: Map<string, UnitTotal>, unit: string, quantity: number, records: number) {
  const current = totals.get(unit);
  if (current) { current.quantity += quantity; current.records += records; }
  else totals.set(unit, { unit, quantity, records });
}

/**
 * R1-R3. Splits rows into one section per location (project order), then the main project's own records LAST. A section
 * with no rows is left out. Each row goes into exactly one section, by `keyOf` (its project id). When `measureOf` gives a
 * unit and quantity, each section is totalled per unit, and `combined` is the per-unit sum of the section totals.
 */
export function splitByLocation<T>(
  rows: readonly T[],
  keyOf: (row: T) => string | null | undefined,
  family: ProjectFamily,
  measureOf?: (row: T) => { unit: string; quantity: number } | null | undefined,
): LocationSplit<T> {
  const order = [...family.locations.map(location => ({ ...location, isMainOwn: false })), { ...family.main, isMainOwn: true }];
  const byId = new Map(order.map(member => [member.id, [] as T[]]));
  const outside: T[] = [];
  for (const row of rows) {
    const key = keyOf(row);
    const bucket = key == null ? undefined : byId.get(key);
    if (bucket) bucket.push(row); else outside.push(row);
  }
  const sections: LocationSection<T>[] = [];
  const combined = new Map<string, UnitTotal>();
  for (const member of order) {
    const sectionRows = byId.get(member.id)!;
    if (!sectionRows.length) continue;
    const totals = new Map<string, UnitTotal>();
    if (measureOf) for (const row of sectionRows) {
      const measure = measureOf(row);
      if (measure) addTotal(totals, measure.unit, measure.quantity, 1);
    }
    const sectionTotals = [...totals.values()];
    for (const total of sectionTotals) addTotal(combined, total.unit, total.quantity, total.records);
    sections.push({ projectId: member.id, label: locationLabel(member.id, family)!, isMainOwn: member.isMainOwn, rows: sectionRows, totals: sectionTotals });
  }
  return { sections, combined: [...combined.values()], outside };
}
