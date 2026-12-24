import {buildMaterialTree,type CompanyDeliveryRow,type CompanyTotalsData,type CompanyUsageRow,type MaterialNode,type Measure,type ProjectNode,type RecordedValue,type UnitMeasures} from './companyTotals';
import {wholeFamily} from './projectLoadRecords';
import {locationLabel,placeName,splitByLocation,wholeProjectTitle,type ProjectFamily} from './projectPlace';
import {summarizeConstruction,summarizeFuel,type ConstructionSummary,type FuelSummary,type ProjectFuelFill,type ProjectTotalsData} from './projectTotals';

/**
 * Step D (D4, answer 1). Project Totals of a main project that has sub-projects: the SAME blocks as today (Delivered by
 * project and supplier; Recorded on site: Used / Transported / Delivered minus recorded use; and the separate Fuel block),
 * each split per location in project order, then "Main project's own records" LAST, then a COMBINED total per item and
 * unit (approved mockup output/step-d-pdf-mockups.html, page 2).
 *
 * - R2: every row is placed by its own project id, so each record is counted once, in its own section.
 * - R3: the combined total is the sum of the sections. Quantities are only added within one item and one unit; different
 *   units, and different items, are never added together. Recorded value adds priced records only and keeps the unpriced count.
 * - Fuel fills are consumption, never deliveries: they stay in the Fuel block, split per location, and never enter Delivered.
 *
 * A sub-project, or a project without sub-projects, has no whole view: every builder here returns null for it, so its
 * screen and PDF stay exactly as they were.
 */
export type ProjectTotalsSection = {
  projectId: string;
  /** The location name, or "Main project's own records" (always the last section). */
  label: string;
  isMainOwn: boolean;
  /** The location's place in project order (the LocationChip tint); -1 for the main project's own records. */
  chipIndex: number;
  /** The section's own Delivered and Recorded on site rows, named by the section label. */
  data: CompanyTotalsData;
  tree: MaterialNode[];
  /** The section's equipment fills; null when fuel is left out. */
  fills: ProjectFuelFill[] | null;
};
export type CombinedMaterial = { itemKey: string; itemName: string; units: UnitMeasures[]; value: RecordedValue; recordCount: number };
export type ProjectTotalsWhole = {
  /** "Sample Towers · Locations: A, B". */
  title: string;
  mainName: string;
  sections: ProjectTotalsSection[];
  /** R3. Per item, per unit: the sum of the sections. */
  combined: CombinedMaterial[];
  /** Every fill of the family (the combined Fuel block); null when fuel is left out. */
  fills: ProjectFuelFill[] | null;
  /** R2. The label of every family member: each location's name, and "Main project's own records" for the main project. */
  locationLabels: Record<string, string>;
  /** The locations' names, in project order (the PDF's Locations box). */
  locationNames: string[];
  /**
   * Approved mockup output/step-d-project-totals-whole-v2-mockup.html: one entry per material (never added to another),
   * its project lines being its locations in project order, the main project's own records LAST.
   */
  materials: WholeMaterial[];
};
export type WholeMaterial = { material: MaterialNode; locations: { projectId: string; label: string; isMainOwn: boolean; node: ProjectNode }[] };

const clean = (value: number) => Math.round(value * 1e6) / 1e6;
const byLabel = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
const addMeasure = (measure: Measure | null, add: Measure | null): Measure | null => (add ? { quantity: clean((measure?.quantity ?? 0) + add.quantity), recordCount: (measure?.recordCount ?? 0) + add.recordCount } : measure);
const addValue = (value: RecordedValue, add: RecordedValue): RecordedValue => ({ totalCents: add.totalCents == null ? value.totalCents : (value.totalCents ?? 0) + add.totalCents, pricedCount: value.pricedCount + add.pricedCount, unpricedCount: value.unpricedCount + add.unpricedCount });
const chipIndexOf = (projectId: string, family: ProjectFamily) => family.locations.findIndex((location) => location.id === projectId);

type Entry = { kind: 'delivery'; row: CompanyDeliveryRow } | { kind: 'usage'; row: CompanyUsageRow } | { kind: 'fill'; fill: ProjectFuelFill };
const projectOfEntry = (entry: Entry) => (entry.kind === 'fill' ? entry.fill.projectId : entry.row.projectKey);

/**
 * The whole view of Project Totals for `data` (rows of the family, each with its own project key) and, when fuel is
 * included, `fills` (each with its own project id). Null unless `family` is a main project with sub-projects.
 */
export function projectTotalsWhole(data: CompanyTotalsData, family: ProjectFamily | null | undefined, fills?: readonly ProjectFuelFill[] | null): ProjectTotalsWhole | null {
  const whole = wholeFamily(family);
  if (!whole) return null;
  const entries: Entry[] = [
    ...data.deliveries.map((row): Entry => ({ kind: 'delivery', row })),
    ...data.usage.map((row): Entry => ({ kind: 'usage', row })),
    ...(fills ?? []).map((fill): Entry => ({ kind: 'fill', fill })),
  ];
  const split = splitByLocation(entries, projectOfEntry, whole);
  const sections = split.sections.map((section): ProjectTotalsSection => {
    const deliveries = section.rows.flatMap((entry) => (entry.kind === 'delivery' ? [{ ...entry.row, projectName: section.label }] : []));
    const usage = section.rows.flatMap((entry) => (entry.kind === 'usage' ? [{ ...entry.row, projectName: section.label }] : []));
    const own: CompanyTotalsData = { deliveries, usage, usageHiddenReason: data.usageHiddenReason };
    return {
      projectId: section.projectId, label: section.label, isMainOwn: section.isMainOwn, chipIndex: section.isMainOwn ? -1 : chipIndexOf(section.projectId, whole),
      data: own, tree: buildMaterialTree(own),
      fills: fills ? section.rows.flatMap((entry) => (entry.kind === 'fill' ? [entry.fill] : [])) : null,
    };
  });
  return {
    title: wholeProjectTitle(whole.main, whole.locations.map((location) => location.name)),
    mainName: whole.main.name,
    sections,
    combined: combineSections(sections),
    fills: fills ? sections.flatMap((section) => section.fills ?? []) : null,
    locationLabels: Object.fromEntries([...whole.locations, whole.main].map((member) => [member.id, locationLabel(member.id, whole)!])),
    locationNames: whole.locations.map((location) => location.name),
    materials: buildMaterialTree(data).map((material) => ({
      material,
      locations: (materialByLocation(material, whole) ?? []).map((entry) => ({ projectId: entry.node.projectKey, label: entry.label, isMainOwn: entry.chipIndex < 0, node: entry.node })),
    })),
  };
}

/** R3. Adds the sections' materials, per item and per unit, into one combined line each. Units are never added together. */
export function combineSections(sections: readonly Pick<ProjectTotalsSection, 'tree'>[]): CombinedMaterial[] {
  const items = new Map<string, { itemName: string; units: Map<string, UnitMeasures>; value: RecordedValue; recordCount: number }>();
  for (const section of sections) for (const material of section.tree) {
    const entry = items.get(material.itemKey) ?? { itemName: material.itemName, units: new Map(), value: { totalCents: null, pricedCount: 0, unpricedCount: 0 }, recordCount: 0 };
    items.set(material.itemKey, entry);
    entry.value = addValue(entry.value, material.value);
    entry.recordCount += material.inclusion.total;
    for (const unit of material.units) {
      const current = entry.units.get(unit.unitKey) ?? { unitKey: unit.unitKey, unitSymbol: unit.unitSymbol, delivered: null, used: null, transported: null };
      entry.units.set(unit.unitKey, { ...current, delivered: addMeasure(current.delivered, unit.delivered), used: addMeasure(current.used, unit.used), transported: addMeasure(current.transported, unit.transported) });
    }
  }
  return [...items.entries()].map(([itemKey, entry]) => ({
    itemKey, itemName: entry.itemName, value: entry.value, recordCount: entry.recordCount,
    units: [...entry.units.values()].sort((a, b) => byLabel(a.unitSymbol, b.unitSymbol) || a.unitKey.localeCompare(b.unitKey)),
  })).sort((a, b) => byLabel(a.itemName, b.itemName) || a.itemKey.localeCompare(b.itemKey));
}

/**
 * The project lines of one material on the whole view, in family order (locations, then the main project's own records
 * LAST), each named by its location label. Lines outside the family are left out. Null without a whole view.
 */
export function materialByLocation(material: MaterialNode, family: ProjectFamily | null | undefined): { node: ProjectNode; label: string; chipIndex: number }[] | null {
  const whole = wholeFamily(family);
  if (!whole) return null;
  return splitByLocation(material.projects, (node) => node.projectKey, whole).sections.map((section) => ({
    node: section.rows[0]!, label: section.label, chipIndex: section.isMainOwn ? -1 : chipIndexOf(section.projectId, whole),
  }));
}

/** The name a whole-view location carries in a title or a PDF: "Main · Location", or the main name for its own records. */
export function locationPlaceName(projectId: string, family: ProjectFamily): string {
  if (projectId === family.main.id) return family.main.name;
  const label = locationLabel(projectId, family);
  return label ? placeName(family.main.name, label) : family.main.name;
}

/** Fuel and wall/foundation materials of one location on the Project Totals screen. */
export type SiteTotalsSection = { projectId: string; label: string; isMainOwn: boolean; chipIndex: number; fuel: FuelSummary[]; construction: ConstructionSummary[] };

/**
 * The screen's Fuel used and Wall and foundation materials sections split per location (family rows of
 * ProjectTotalsRepository.getProjectTotals with scope 'family'). Each fuel type and each construction source stays on its
 * own, as in the whole-project figures; each location's figures add up to the whole. Null without a whole view.
 */
export function splitSiteTotals(data: ProjectTotalsData, family: ProjectFamily | null | undefined): SiteTotalsSection[] | null {
  const whole = wholeFamily(family);
  if (!whole) return null;
  type Site = { kind: 'fuel'; row: ProjectTotalsData['fuel'][number] } | { kind: 'construction'; row: ProjectTotalsData['construction'][number] };
  const rows: Site[] = [...data.fuel.map((row): Site => ({ kind: 'fuel', row })), ...data.construction.map((row): Site => ({ kind: 'construction', row }))];
  return splitByLocation(rows, (entry) => entry.row.projectId, whole).sections.map((section) => ({
    projectId: section.projectId, label: section.label, isMainOwn: section.isMainOwn, chipIndex: section.isMainOwn ? -1 : chipIndexOf(section.projectId, whole),
    fuel: summarizeFuel(section.rows.flatMap((entry) => (entry.kind === 'fuel' ? [entry.row] : []))),
    construction: summarizeConstruction(section.rows.flatMap((entry) => (entry.kind === 'construction' ? [entry.row] : []))),
  }));
}

type ExplorerNode = { key: string; name: string };
/** The explorer's level as Project Totals sees it (structurally the same as TotalsExplorer's ExplorerLevel). */
export type TotalsLevel = { material?: ExplorerNode; project?: ExplorerNode; supplier?: ExplorerNode };

/**
 * Back on Project Totals, one level at a time (the rules of CompanyTotalsScreen's stepUp). A single project has no project
 * level of its own, so Back from a material's suppliers goes to the top. On the whole view (Step D, D4) a location is a real
 * level: Back from {material, location} returns to that material's "By location" list. Null means leave the screen.
 */
export function projectTotalsBack(level: TotalsLevel, isWhole: boolean): TotalsLevel | null {
  if (level.supplier) return { material: level.material, project: level.project };
  if (level.project && isWhole) return { material: level.material };
  if (level.material) return {};
  return null;
}
