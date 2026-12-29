import type {CompanyTotalsRecord} from '../data/repositories/CompanyTotalsRepository';
import {isWaiting} from '../domain/waitingNumber';
import {LEGACY_SERIES_KEY,WAITING_SERIES_KEY,type CompanyLoadGroupNode,type UnitQuantity} from '../domain/companyTotals';
import {groupByMainProject,sumLoadProjects} from '../domain/companyTotalsGroups';
import {formatTotalQuantity} from '../domain/projectTotals';
import {breakAfterHyphens,colgroup,columnWidths} from './pdfColumns';
import {formatDay,formatRecordedAt,recordTitle} from '../domain/recordFormat';

/**
 * DEC-500 (6). Company Load Totals as an A4 PDF: the filters it covers, then each series (or item) with
 * its load count and per-unit totals, its projects, and every Active load. Cancelled loads are left out of
 * this PDF altogether (Owner decision, Phase 5): no row, no column, no count, no section. They stay in the app.
 * Every fact has its own column, the widths add up to 100%, and table headings repeat on every page.
 */
export type CompanyLoadTotalsPdf={companyName:string;/** Company Settings address, phone, email and Tax/VAT under the name. */contactLine?:string|null;logo:string|null;generatedAt:string;filters:string[];groupBy:'series'|'item';groups:CompanyLoadGroupNode[];loads:CompanyTotalsRecord[]};

const e=(value:unknown)=>String(value??'').replace(/[&<>"']/g,character=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]??character));
const t=(value:unknown)=>`<span dir="auto">${e(value)}</span>`;
const units=(values:UnitQuantity[])=>values.length?values.map(value=>e(formatTotalQuantity(value.quantity,value.unitSymbol))).join('<br/>'):'—';
const two=(value:number)=>String(value).padStart(2,'0');
/** The load's own local calendar day (YYYY-MM-DD) and time, without depending on the phone locale. */
const localDay=(value:string)=>{const date=new Date(value);return Number.isNaN(date.getTime())?value.slice(0,10):`${date.getFullYear()}-${two(date.getMonth()+1)}-${two(date.getDate())}`;};
const localTime=(value:string)=>{const date=new Date(value);return Number.isNaN(date.getTime())?'':`${two(date.getHours())}:${two(date.getMinutes())}`;};
const loadsWord=(count:number)=>`${count} load${count===1?'':'s'}`;
/** A series' Delivered figure, one line per item (DEC-593 (5)): different items are never added together. */
const itemUnits=(items:CompanyLoadGroupNode[])=>items.filter(item=>item.units.length).map(item=>`${t(item.label)} ${item.units.map(value=>e(formatTotalQuantity(value.quantity,value.unitSymbol))).join(' · ')}`).join('<br/>')||'—';

function groupKeyOf(record:CompanyTotalsRecord,groupBy:'series'|'item'){
  if(groupBy==='item')return record.snapshot.itemKey;
  if(isWaiting(record.snapshot.loadNumber))return WAITING_SERIES_KEY;
  return record.snapshot.loadNumber?record.seriesId??LEGACY_SERIES_KEY:LEGACY_SERIES_KEY;
}

export function buildCompanyLoadTotalsHtml(input:CompanyLoadTotalsPdf):string{
  // Widths come from the content of every Active load (see pdfColumns.ts): room for the longest word of each column, a load number that
  // may break after a hyphen, and exactly 100% in all, so nothing runs into the next column.
  const everyActive=input.loads.filter(record=>record.status==='Active');
  const loadsColgroup=colgroup(columnWidths([
    {header:'Load number',kind:'code',cells:everyActive.map(record=>recordTitle(record.snapshot))},
    {header:'Date and time',cells:everyActive.map(record=>formatDay(localDay(record.snapshot.recordedAt)))},
    {header:'Item',cells:everyActive.map(record=>record.snapshot.itemName)},
    {header:'Project',cells:everyActive.map(record=>record.snapshot.projectName??'No project')},
    {header:'Customer',cells:everyActive.map(record=>record.snapshot.partyName)},
    {header:'Quantity',kind:'number',cells:everyActive.map(record=>formatTotalQuantity(record.snapshot.quantity,record.snapshot.unitSymbol))},
    {header:'History',cells:everyActive.map(record=>record.correctionCount?`Corrected ${record.correctionCount}×`:'')},
  ]));
  // Step D (D8, DEC-593). A main project's locations are grouped under it, "Main project's own records" last, then a
  // "Total · <main>" row that is the sum of its lines. A removed location stays on its own line, outside that total.
  // A cancelled load is never in this PDF, so a project (or item, or group) with no Active load has no row, table or section.
  const projectRows=(projects:CompanyLoadGroupNode['projects'])=>groupByMainProject(projects.filter(project=>project.loadCount>0)).map(entry=>{
    if(entry.kind==='single')return `<tr><td>${t(entry.label)}</td><td class="num nowrap">${loadsWord(entry.node.loadCount)}</td><td class="num nowrap">${units(entry.node.units)}</td></tr>`;
    const lines=entry.lines;
    const sum=sumLoadProjects(lines.map(line=>line.node));
    return `<tr class="group-row"><td colspan="3">${t(entry.label)}</td></tr>`
      +lines.map(line=>`<tr class="ind${line.isMainOwn?' own':''}"><td>${t(line.label)}</td><td class="num nowrap">${loadsWord(line.node.loadCount)}</td><td class="num nowrap">${units(line.node.units)}</td></tr>`).join('')
      +`<tr class="proj-total"><td>Total · ${t(entry.label)}</td><td class="num nowrap">${loadsWord(sum.loadCount)}</td><td class="num nowrap">${units(sum.units)}</td></tr>`;
  }).join('');
  const projectsTable=(projects:CompanyLoadGroupNode['projects'],caption:string|null)=>`<table class="projects lines"><colgroup><col style="width:52%"/><col style="width:20%"/><col style="width:28%"/></colgroup><thead>${caption?`<tr class="caption"><th colspan="3">${caption}</th></tr>`:''}<tr><th>Project</th><th class="num">Loads</th><th class="num">Delivered</th></tr></thead><tbody>${projectRows(projects)}</tbody></table>`;
  const sections=input.groups.filter(group=>group.loadCount>0).map(group=>{
    const own=input.loads.filter(record=>groupKeyOf(record,input.groupBy)===group.key);
    const active=own.filter(record=>record.status==='Active');
    // DEC-593 (5). By number series, each item of the series has its own projects table, so different items are never added.
    const items=input.groupBy==='series'&&group.items?group.items.filter(item=>item.loadCount>0):null;
    const loadRow=(record:CompanyTotalsRecord)=>`<tr><td class="strong">${breakAfterHyphens(e(recordTitle(record.snapshot)))}<div class="muted">Transaction ${e(record.snapshot.reference)}</div></td>
      <td class="nowrap">${e(formatDay(localDay(record.snapshot.recordedAt)))}<div class="muted">${e(localTime(record.snapshot.recordedAt))}</div></td><td>${t(record.snapshot.itemName)}</td><td>${t(record.snapshot.projectName??'No project')}</td><td>${t(record.snapshot.partyName)}</td>
      <td class="num nowrap">${e(formatTotalQuantity(record.snapshot.quantity,record.snapshot.unitSymbol))}</td>
      <td class="history">${record.correctionCount?`Corrected ${record.correctionCount}×`:''}</td></tr>`;
    const table=(caption:string,rows:CompanyTotalsRecord[])=>rows.length?`<table class="loads lines">${loadsColgroup}<thead><tr class="caption"><th colspan="7">${t(group.label)} · ${e(caption)}</th></tr>
      <tr><th>Load number</th><th>Date and time</th><th>Item</th><th>Project</th><th>Customer</th><th class="num">Quantity</th><th>History</th></tr></thead><tbody>${rows.map(loadRow).join('')}</tbody></table>`:'';
    return `<section class="group">
      <h2>${t(group.label)}</h2>
      <div class="summary"><div><span class="label">Loads</span><b>${loadsWord(group.loadCount)}</b></div><div><span class="label">Delivered</span><b>${items?itemUnits(items):units(group.units)}</b></div></div>
      ${items?items.map(item=>projectsTable(item.projects,`${t(item.label)} · ${e(loadsWord(item.loadCount))}`)).join(''):projectsTable(group.projects,null)}
      ${table('Loads',active)}
    </section>`;
  }).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Company Load Totals</title><style>
    @page{size:A4;margin:13mm 12mm 15mm}
    @media screen{body{max-width:210mm;margin:0 auto;padding:12mm}}
    *{box-sizing:border-box}
    body{font-family:Arial,'Noto Naskh Arabic','Geeza Pro',sans-serif;color:#17212B;font-size:9pt;line-height:1.35}
    .head{display:flex;justify-content:space-between;align-items:flex-start;gap:6mm;border-bottom:2px solid #C84B31;padding-bottom:4mm;margin-bottom:4mm}
    .contact{font-size:8pt;color:#444;margin-top:.5mm;overflow-wrap:anywhere}
    .logo{max-width:40mm;max-height:18mm;object-fit:contain;display:block;margin-bottom:1.5mm}
    h1{font-size:18pt;color:#173F67;margin:0;text-align:right}
    .filters{text-align:right;color:#5A6570;font-size:8.5pt;margin-top:1mm}
    h2{font-size:12.5pt;color:#173F67;margin:6mm 0 2mm;break-after:avoid}
    h3{font-size:10pt;color:#B3261E;margin:4mm 0 1.5mm;break-after:avoid}
    .summary{display:flex;gap:8mm;background:#F5F2EC;border:1px solid #E3DBCD;border-radius:2.5mm;padding:2.5mm 4mm;break-inside:avoid;break-after:avoid}
    .summary .label{display:block;color:#5A6570;font-size:7.5pt;font-weight:700;text-transform:uppercase}
    .summary b{font-size:11pt;font-variant-numeric:tabular-nums}
    table{width:100%;border-collapse:collapse;margin-top:2.5mm}
    thead{display:table-header-group}
    tr{break-inside:avoid}
    th{text-align:left;color:#173F67;font-size:7.5pt;border-bottom:1.5px solid #173F67;padding:1.3mm}
    td{padding:1.3mm;border-bottom:.3mm solid #E3DBCD;vertical-align:top;overflow-wrap:anywhere}
    .caption th{color:#17212B;font-size:8.5pt;background:#F5F2EC;border-bottom:none}
    .num{text-align:right;font-variant-numeric:tabular-nums}
    .strong{font-weight:700}.muted{color:#5A6570;font-size:7.5pt}
    .loads,.projects{table-layout:fixed}
    .nowrap{white-space:nowrap}
    .history{font-size:8pt}
    .loads .muted{overflow-wrap:anywhere}
    .note{color:#5A6570;font-size:8pt;margin-top:6mm}
    .meta{color:#4F5B66;margin:0 0 2mm}
    table.lines td,table.lines th{border-left:.2mm solid #C3CED9;border-right:.2mm solid #C3CED9}
    .caption th{border-left:none;border-right:none}
    tbody tr.group-row td{background:#EAF0F6;font-weight:700}
    tr.ind td:first-child{padding-left:5mm}tr.own td:first-child{font-style:italic}
    tbody tr.proj-total td{font-weight:700;border-top:.35mm solid #9FB0C2;border-bottom:.35mm solid #9FB0C2}
  </style></head><body>
    <div class="head"><div>${input.logo?`<img class="logo" src="${input.logo}" alt=""/>`:''}<b>${t(input.companyName)}</b>${input.contactLine?`<div class="contact">${t(input.contactLine)}</div>`:''}</div>
      <div><h1>Company Load Totals</h1><div class="filters">${e(formatRecordedAt(input.generatedAt))}</div></div></div>
    <p class="meta">${input.filters.map(e).join(' · ')}</p>
    ${sections||'<p>No company loads match these filters.</p>'}
    <p class="note">Each unit is totalled on its own; different units are never added together. Cancelled loads are never included. Loads confirmed before number series existed are shown as legacy loads with no generated number.</p>
  </body></html>`;
}
