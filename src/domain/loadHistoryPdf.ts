import type { ConfirmedLoad } from './loads';
import { loadNumberLabel } from './loadNumberSeries';
import { loadLocalDate } from './loadCorrection';
import { plantSupplierName } from './loadSupplier';
import { ALL_LOCATIONS_LABEL, locationFilterLabel, locationsSelectionLabel, wholeFamily } from './projectLoadRecords';
import { fileSafeName, locationLabel, placeName, splitByLocation, wholeProjectTitle, type ProjectFamily } from './projectPlace';

/**
 * Phase 5. The Load History export: the company loads a person is looking at in Load History, as a list
 * PDF. Only Active loads are ever listed or counted; a cancelled load stays in the app, marked, and its number is
 * never reused. The Supplier column reads the CURRENT Plant Company name (see plantSupplierName); the name saved on a load is used only when none is set.
 */
export const NOT_RECORDED = 'Not recorded';

/** The short noun a corrected field is called in the Status column ("Truck changed"). */
const FIELD_NOUN: Record<string, string> = {
  'Record date': 'Date', Customer: 'Customer', Project: 'Project', 'Destination address': 'Destination', Item: 'Item',
  'Driver / Operator': 'Driver', 'Truck plate': 'Truck', 'Requested quantity kg': 'Quantity', 'Empty weight kg': 'Quantity',
  'Full weight kg': 'Quantity', 'Direct quantity': 'Quantity', Unit: 'Unit', Conversion: 'Unit', 'Unit price': 'Price', Notes: 'Notes',
  'Load number': 'Number', 'Driver signature': 'Signature', 'Supplier signature': 'Signature',
};

/** Confirmed, or Corrected with what was ever changed: "Truck, price changed". Older loads without a history read Confirmed. */
export function loadHistoryStatus(load: Pick<ConfirmedLoad, 'correctionHistory'>): { label: 'Confirmed' | 'Corrected'; note: string | null } {
  const history = load.correctionHistory ?? [];
  if (!history.length) return { label: 'Confirmed', note: null };
  const nouns: string[] = [];
  for (const entry of history) for (const change of entry.changes ?? []) {
    const noun = FIELD_NOUN[change.field] ?? change.field;
    if (!nouns.includes(noun)) nouns.push(noun);
  }
  if (!nouns.length) return { label: 'Corrected', note: null };
  const [first, ...rest] = nouns;
  return { label: 'Corrected', note: `${[first, ...rest.map((value) => value.toLowerCase())].join(', ')} changed` };
}

export type LoadHistoryPdfRow = {
  recordedAt: string;
  /** The generated load number; null on a load confirmed before numbers existed (shown as a legacy load). */
  loadNumber: string | null;
  loadNumberLabel: string;
  transaction: string;
  item: string;
  supplier: string;
  customer: string;
  driver: string | null;
  truckPlate: string | null;
  quantityText: string;
  unitSymbol: string;
  statusLabel: 'Confirmed' | 'Corrected';
  statusNote: string | null;
  /** Step D (D3). The load's location on a whole-project export ("Location A" / "Main project's own records"); absent otherwise. */
  location?: string | null;
};

const quantity = (value: number) => String(Math.round(value * 1000) / 1000);

/** Active loads only, newest first, ready to print. A missing driver or plate is null so the template can say Not recorded. */
export function loadHistoryRows(loads: ConfirmedLoad[], currentPlantName?: string | null, family?: ProjectFamily | null): LoadHistoryPdfRow[] {
  const whole = wholeFamily(family);
  return loads
    .filter((load) => load.status !== 'Cancelled')
    .sort((a, b) => b.confirmedAt.localeCompare(a.confirmedAt) || b.transactionNumber.localeCompare(a.transactionNumber))
    .map((load) => {
      const status = loadHistoryStatus(load);
      return {
        recordedAt: load.confirmedAt,
        loadNumber: load.loadNumber ?? null,
        loadNumberLabel: load.loadNumber ? loadNumberLabel(load.loadNumber) : 'Legacy load',
        transaction: load.transactionNumber,
        item: load.itemName,
        supplier: plantSupplierName(currentPlantName, load.companyName) ?? NOT_RECORDED,
        customer: load.customerName,
        driver: load.driverName?.trim() || null,
        truckPlate: load.truckPlate?.trim() || null,
        quantityText: `${quantity(load.billedQuantity)} ${load.outputUnitSymbol}`.trim(),
        unitSymbol: load.outputUnitSymbol,
        statusLabel: status.label,
        statusNote: status.note,
        ...(whole ? { location: (load.projectId ? locationLabel(load.projectId, whole) : null) ?? NOT_RECORDED } : {}),
      };
    });
}

/** Whole-list quantity per unit; units are never added together. */
export function loadHistoryUnitTotals(loads: ConfirmedLoad[]): { unitSymbol: string; quantity: number; loadCount: number }[] {
  const totals = new Map<string, { unitSymbol: string; quantity: number; loadCount: number }>();
  for (const load of loads) {
    if (load.status === 'Cancelled') continue;
    const current = totals.get(load.outputUnitSymbol) ?? { unitSymbol: load.outputUnitSymbol, quantity: 0, loadCount: 0 };
    current.quantity += load.billedQuantity;
    current.loadCount += 1;
    totals.set(load.outputUnitSymbol, current);
  }
  return [...totals.values()].map((value) => ({ ...value, quantity: Math.round(value.quantity * 1000) / 1000 }));
}

/** The Period of an export with no date filter. */
export const ALL_DATES = 'All dates';

export type LoadHistoryFilters = { fromDate: string; toDate: string; customer: string; item: string };

/** The summary strip: Period, Customer, Items, Status and how many loads are listed. */
export function loadHistorySummary(filters: LoadHistoryFilters, listed: number): { period: string; customer: string; items: string; status: string; listed: string } {
  const day = (value: string) => new Date(`${value}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const period = filters.fromDate && filters.toDate ? `${day(filters.fromDate)} – ${day(filters.toDate)}` : filters.fromDate ? `From ${day(filters.fromDate)}` : filters.toDate ? `Until ${day(filters.toDate)}` : ALL_DATES;
  return { period, customer: filters.customer || 'All customers', items: filters.item || 'All items', status: 'Active loads', listed: String(listed) };
}

/** The loads the export would list for what is on screen: cancelled loads are never part of a PDF. */
export function exportableLoads(filtered: ConfirmedLoad[]): ConfirmedLoad[] {
  return filtered.filter((load) => load.status !== 'Cancelled');
}

/** True when the visible filters point at exactly one project, so "remember for this project" makes sense. */
export function singleProjectId(loads: ConfirmedLoad[]): string | null {
  const ids = new Set(loads.map((load) => load.projectId ?? ''));
  return ids.size === 1 && [...ids][0] ? [...ids][0]! : null;
}

/** `project` (Step D, D3) is the whole project or the chosen location, made file-safe; without it the name is as before. */
export function loadHistoryFileName(filters: Pick<LoadHistoryFilters, 'fromDate' | 'toDate'>, generatedAt: string, project?: string | null): string {
  const part = filters.fromDate || filters.toDate ? `${filters.fromDate || 'start'}_to_${filters.toDate || 'today'}` : loadLocalDate(generatedAt);
  const name = project ? fileSafeName(project) : '';
  return `Load-History-${name ? `${name}-` : ''}${part}.pdf`;
}

export type LoadHistoryUnitTotal = { unitSymbol: string; quantity: number; loadCount: number };

/**
 * Step D (D3). The whole-project part of a Load History export, opened from a main project that has sub-projects.
 * `locationId` '' is All locations: the PDF then has a Location column and the totals per unit per location (own records
 * LAST), then combined per unit, the combined being the sum of the locations. A chosen location drops the Location column
 * and titles the list "Loads · <location>". Active loads only, as everywhere in this export.
 */
export type LoadHistoryWhole = {
  /** "Sample Towers · Locations: A, B". */
  title: string;
  /** "All locations", a location name, or "Main project's own records". */
  location: string;
  filtered: boolean;
  /** Per location then own records; empty when a location is chosen (the list's own totals are then the location's). */
  sections: { label: string; totals: LoadHistoryUnitTotal[] }[];
  /** R3. Per unit, the sum of the sections (units never added together); empty when a location is chosen. */
  combined: LoadHistoryUnitTotal[];
  /** The name the file carries: the main project, or "Main · Location" for a chosen location. */
  fileProject: string;
  /** The main project's name, for the "Project: <name> (whole project)" tile. */
  projectName: string;
};

const round = (value: number) => Math.round(value * 1000) / 1000;

/** DEC-600: `tickedIds` are the locations ticked in the Records Location drop-down; with several, the Location tile names them. */
export function loadHistoryWhole(loads: ConfirmedLoad[], family: ProjectFamily | null | undefined, locationId = '', tickedIds: readonly string[] = []): LoadHistoryWhole | null {
  const whole = wholeFamily(family);
  if (!whole) return null;
  const title = wholeProjectTitle(whole.main, whole.locations.map((location) => location.name));
  const label = locationFilterLabel(whole, locationId);
  if (locationId) return { title, location: label, filtered: true, sections: [], combined: [], fileProject: placeName(whole.main.name, label), projectName: whole.main.name };
  const split = splitByLocation(loads.filter((load) => load.status !== 'Cancelled'), (load) => load.projectId, whole, (load) => ({ unit: load.outputUnitSymbol, quantity: load.billedQuantity }));
  const sections = split.sections.map((section) => ({ label: section.label, totals: section.totals.map((total) => ({ unitSymbol: total.unit, quantity: round(total.quantity), loadCount: total.records })) }));
  // R3 as printed: the combined line per unit is the sum of the ROUNDED location lines (re-rounded), so the printed
  // locations always add up to the printed combined total. Units are never added together.
  const combined = new Map<string, LoadHistoryUnitTotal>();
  for (const section of sections) for (const total of section.totals) {
    const current = combined.get(total.unitSymbol) ?? { unitSymbol: total.unitSymbol, quantity: 0, loadCount: 0 };
    current.quantity = round(current.quantity + total.quantity);
    current.loadCount += total.loadCount;
    combined.set(total.unitSymbol, current);
  }
  return { title, location: locationId ? ALL_LOCATIONS_LABEL : locationsSelectionLabel(whole, tickedIds).label, filtered: false, sections, combined: [...combined.values()], fileProject: whole.main.name, projectName: whole.main.name };
}

/** The project whose remembered Header company the export uses: the main project on a whole view, else as before. */
export function loadHistoryHeaderProjectId(exportable: ConfirmedLoad[], family: ProjectFamily | null | undefined): string | null {
  return wholeFamily(family)?.main.id ?? singleProjectId(exportable);
}

