import { ALL_DATES, NOT_RECORDED, type LoadHistoryPdfRow, type LoadHistoryWhole } from '../domain/loadHistoryPdf';
import { MAIN_OWN_RECORDS_LABEL } from '../domain/projectPlace';
import { breakAfterHyphens, colgroup, columnWidths, type ColumnSpec } from './pdfColumns';
import { reportCss } from './pdfTheme';

/**
 * Phase 5. The Load History export as an A4 PDF: the company header, a summary strip (Period, Customer, Items,
 * Status, Loads listed), one table of the Active loads newest first, the totals per unit, and a footer on every
 * page with the company name and the page number. Every fact has its own column and the widths add up to exactly
 * 100%; numbers are right-aligned, long names wrap, and the headings repeat on every page. It is a list only: it
 * changes no record. Cancelled loads are never in it.
 *
 * Step D (D3). `whole` is set when the export is made from a main project that has sub-projects: the header names the
 * project and its locations, a Location tile is added, and with All locations a Location column follows Load No. and the
 * totals per unit are given per location (own records last), then combined per unit. With one location chosen the
 * Location column is dropped and the list is titled "Loads · <location>". Without `whole` the PDF is as before.
 */
export type LoadHistoryPdf = {
  companyName: string;
  logo: string | null;
  contactLine: string | null;
  generatedAt: string;
  summary: { period: string; customer: string; items: string; status: string; listed: string };
  rows: LoadHistoryPdfRow[];
  totals: { unitSymbol: string; quantity: number; loadCount: number }[];
  whole?: LoadHistoryWhole | null;
};

const e = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character] ?? character));
const t = (value: unknown) => `<span dir="auto">${e(value)}</span>`;
const css = (value: string) => value.replace(/["\\]/g, '').replace(/\r?\n/g, ' ');
const two = (value: number) => String(value).padStart(2, '0');
const day = (raw: string) => { const date = new Date(raw); return Number.isNaN(date.getTime()) ? raw.slice(0, 10) : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); };
const time = (raw: string) => { const date = new Date(raw); return Number.isNaN(date.getTime()) ? '' : `${two(date.getHours())}:${two(date.getMinutes())}`; };
const missing = `<span class="missing">${NOT_RECORDED}</span>`;
const orMissing = (value: string | null) => (value ? t(value) : missing);
/** Date and time, Load No., (Location), Item, Supplier, Customer, Driver, Truck plate, Quantity, Status: widths from the content, 100% in all (see pdfColumns.ts). */
export function loadHistoryWidths(rows: readonly LoadHistoryPdfRow[], withLocation = false): number[] {
  const NR = NOT_RECORDED;
  const specs: ColumnSpec[] = [
    { header: 'Date, time', cells: rows.map((row) => day(row.recordedAt)) },
    { header: 'Load No.', kind: 'code', cells: rows.flatMap((row) => [row.loadNumber ?? row.loadNumberLabel, `Transaction ${row.transaction}`]) },
    ...(withLocation ? [{ header: 'Location', cells: rows.map((row) => row.location ?? NR) }] : []),
    { header: 'Item', cells: rows.map((row) => row.item) },
    { header: 'Supplier', cells: rows.map((row) => row.supplier) },
    { header: 'Customer', cells: rows.map((row) => row.customer) },
    { header: 'Driver', cells: rows.map((row) => row.driver ?? NR) },
    { header: 'Truck plate', cells: rows.map((row) => row.truckPlate ?? NR) },
    { header: 'Quantity', kind: 'number', cells: rows.map((row) => row.quantityText) },
    { header: 'Status', cells: rows.map((row) => row.statusLabel) },
  ];
  return columnWidths(specs);
}

export function buildLoadHistoryHtml(input: LoadHistoryPdf): string {
  const whole = input.whole ?? null;
  const withLocation = Boolean(whole && !whole.filtered);
  const rows = input.rows.map((row) => `<tr>
    <td>${e(day(row.recordedAt))}<div class="muted">${e(time(row.recordedAt))}</div></td>
    <td>${row.loadNumber ? `<span class="ln">${breakAfterHyphens(e(row.loadNumber))}</span>` : `<span class="legacy">${e(row.loadNumberLabel)}</span>`}<div class="muted">Transaction ${breakAfterHyphens(e(row.transaction))}</div></td>
    ${withLocation ? `<td>${orMissing(row.location ?? null)}</td>` : ''}<td>${t(row.item)}</td><td>${t(row.supplier)}</td><td>${t(row.customer)}</td><td>${orMissing(row.driver)}</td><td>${orMissing(row.truckPlate)}</td>
    <td class="num">${e(row.quantityText)}</td>
    <td><b>${e(row.statusLabel)}</b>${row.statusNote ? `<div class="muted">${e(row.statusNote)}</div>` : ''}</td></tr>`).join('');
  const columns = ['Date, time', 'Load No.', ...(withLocation ? ['Location'] : []), 'Item', 'Supplier', 'Customer', 'Driver', 'Truck plate', 'Quantity', 'Status'];
  const head = columns.map((column) => `<th${column === 'Quantity' ? ' class="num"' : ''}>${e(column)}</th>`).join('');
  const amount = (total: { quantity: number; unitSymbol: string }) => e(`${Math.round(total.quantity * 1000) / 1000} ${total.unitSymbol}`.trim());
  const loadsText = (count: number) => `${count} load${count === 1 ? '' : 's'}`;
  // One Total row per unit under the list: each unit is totalled on its own and never added to another. On a whole
  // project with All locations the totals have their own block instead (per location, then combined).
  const totalRows = withLocation ? '' : input.totals.map((total) => `<tr class="total-row"><td colspan="7">Total · ${loadsText(total.loadCount)}</td><td class="num">${amount(total)}</td><td></td></tr>`).join('');
  const running = `${input.companyName} · Load History · Export only, no records changed`;
  const summary = input.summary;
  // The section bar is the first row of the table header, so it repeats on every page above the column titles.
  const listName = whole?.filtered ? t(`Loads · ${whole.location}`) : 'All loads, newest first';
  // Approved mockup (step-d-pdf-mockups.html, page 4): "<N> company loads in the period · all locations", or "<N> loads" for one location.
  const inPeriod = input.summary.period !== ALL_DATES ? ' in the period' : '';
  const listFigures = whole ? `<span class="block-figures">${e(whole.filtered ? loadsText(input.rows.length) : `${input.rows.length} company load${input.rows.length === 1 ? '' : 's'}${inPeriod} · all locations`)}</span>` : '';
  const bar = `<div class="block-bar"><span class="block-index">1</span><span class="block-name">${listName}</span>${listFigures}</div>`;
  const unitRows = (label: string, totals: LoadHistoryPdf['totals'], className: string) => totals.map((total, position) => `<tr class="${className}"><td>${position === 0 ? t(label) : ''}</td><td class="num">${amount(total)}</td><td class="num">Total · ${loadsText(total.loadCount)}</td></tr>`).join('');
  const locationTotals = withLocation && whole && input.rows.length ? `<section class="block table-block" data-kind="load-history-location-totals">
      <div class="block-body"><table class="grid">${colgroup([50, 25, 25])}<thead><tr class="bar-row"><th colspan="3"><div class="block-bar"><span class="block-index">2</span><span class="block-name">Totals per unit</span><span class="block-figures">Per location, then combined</span></div></th></tr><tr><th>Location</th><th class="num">Total per unit</th><th class="num">Loads</th></tr></thead><tbody>${whole.sections.map((section) => unitRows(section.label, section.totals, 'location-row')).join('')}${unitRows('COMBINED TOTAL', whole.combined, 'total-row')}</tbody></table></div></section>` : '';
  const tile = (label: string, value: string) => `<div class="tile"><span class="figure-label">${e(label)}</span><b>${value}</b></div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Load History</title><style>
    @page{size:A4;margin:12mm 11mm 16mm;@bottom-left{content:"${css(running)}";font-size:7.5pt;color:#5A6570}@bottom-right{content:"Page " counter(page) " of " counter(pages);font-size:7.5pt;color:#5A6570}}
    @media screen{body{max-width:210mm;margin:0 auto;padding:12mm}}
    ${reportCss()}
    body{font-size:8.5pt}
    .brand{font-size:11pt;font-weight:700;color:#173F67;overflow-wrap:anywhere}
    .tile b{font-size:9.5pt;color:#1F2933;overflow-wrap:anywhere}
    .grid{table-layout:fixed}
    .ln{font-weight:700;color:#173F67}.legacy{color:#52606D;font-style:italic}
    .empty{margin:0;padding:3mm 3.5mm;color:#6B7681;font-style:italic}${whole ? `
    .proj{text-align:right;font-weight:700;color:#1F2933;font-size:10.5pt;margin-top:1.5mm;overflow-wrap:anywhere}` : ''}
  </style></head><body>
    <div class="head"><div>${input.logo ? `<img class="logo" src="${input.logo}" alt=""/>` : ''}<div class="brand">${t(input.companyName)}</div>${input.contactLine ? `<div class="contact">${t(input.contactLine)}</div>` : ''}</div>
      <div class="head-right"><h1>Load History</h1>${whole ? `<div class="proj">${t(whole.title)}</div>` : ''}<div class="when">${e(day(input.generatedAt))}, ${e(time(input.generatedAt))}</div></div></div>
    <div class="tiles">${whole ? `${tile('Project', t(`${whole.projectName} (whole project)`))}${tile('Location', t(whole.location))}` : ''}${tile('Period', t(summary.period))}${tile('Customer', t(summary.customer))}${tile('Items', t(summary.items))}${tile('Status', t(summary.status))}${tile('Loads listed', e(summary.listed))}</div>
    <section class="block table-block" data-kind="load-history">
      <div class="block-body">${input.rows.length ? `<table class="loads grid">${colgroup(loadHistoryWidths(input.rows, withLocation))}<thead><tr class="bar-row"><th colspan="${columns.length}">${bar}</th></tr><tr>${head}</tr></thead><tbody>${rows}${totalRows}</tbody></table>` : `${bar}<p class="empty">No active loads match these filters.</p>`}</div></section>${locationTotals}
    <div class="notes"><h4>Notes</h4><ol><li>Each unit is totalled on its own and different units are never added together. Cancelled loads are never included.</li><li>A load with no driver or plate recorded says Not recorded. This is a list of loads, not an invoice or bill.</li>${withLocation ? `<li>Each location is totalled per unit on its own, ${e(MAIN_OWN_RECORDS_LABEL)} last; the combined total per unit is the sum of the locations.</li>` : ''}</ol></div>
  </body></html>`;
}
