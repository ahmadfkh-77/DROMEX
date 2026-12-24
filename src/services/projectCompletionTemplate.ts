import {clockTime} from '../domain/wasteDumpList';
import {breakAfterHyphens,colgroup,columnWidths} from './pdfColumns';
import {netWorkMinutes,type DailyProjectReport,type ProjectCompletionLoad,type ProjectCompletionWasteDump,type ProjectReportSetup,type ReportProject} from '../domain/projectReports';
import {loadNumberLabel} from '../domain/loadNumberSeries';
import type {ContractFinalReport} from '../domain/contractQuantities';
import {contractModeBadgeHtml} from './contractModeBadge';
import type {CompletionPlaces} from '../domain/projectCompletionScope';
import type {WholePlacedRow,WholeReport} from '../domain/wholeContractReport';
import type {ContractReportRow} from '../domain/contractReport';
import type {ContractTrackingMode} from '../domain/contractQuantities';

const e=(value:unknown)=>String(value??'').replace(/[&<>"']/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]??c));
const display=(value:string|null|undefined)=>value?.trim()?e(value):'&mdash;';
const list=(values:string[])=>values.length?values.map(e).join(', '):'&mdash;';
const group=<T,>(values:T[],key:(value:T)=>string,amount:(value:T)=>number=()=>1)=>[...values.reduce((map,value)=>{const label=key(value);map.set(label,(map.get(label)??0)+amount(value));return map;},new Map<string,number>())].sort((a,b)=>b[1]-a[1]);
const niceDate=(value:string)=>{const match=/^(\d{4})-(\d{2})-(\d{2})$/.exec(value);return match?`${match[3]}/${match[2]}/${match[1]}`:value;};

export type ProjectCompletionPhoto={workDate:string;src:string;projectId?:string};
/** DEC-540. The Quantity Targets table of Section 01; a null report (switch off) or a project without targets prints nothing. */
export type ProjectCompletionTargets={report:ContractFinalReport|null;includeWholeProject:boolean;
  /** DEC-599. A whole project's targets in the three D5 groups; when set it replaces `report` and no cross-unit percent row is printed. */
  whole?:WholeReport|null};

const fmtQty=(value:number)=>Number.isInteger(value)?value.toLocaleString('en-US'):value.toFixed(3).replace(/0+$/,'').replace(/\.$/,'');
const pct=(value:number)=>`${value.toFixed(1)}%`;

const MODE:Record<string,ContractTrackingMode>={AUTOMATIC:'automatic','LINKED MANUAL':'linked_manual',MANUAL:'manual'};
const TARGET_HEAD='<thead><tr><th>Target</th><th class="number">Target qty</th><th class="number">Total used</th><th class="number">Remaining</th><th class="number">% complete</th><th>Status</th></tr></thead>';
const TARGET_COLS='<colgroup><col style="width:34%"/><col style="width:13%"/><col style="width:13%"/><col style="width:14%"/><col style="width:11%"/><col style="width:15%"/></colgroup>';
function wholeCells(row:ContractReportRow,noPercent:boolean):string{
  const over=Math.round((row.used-row.contract)*1e6)/1e6,unit=e(row.unit);
  const tone=row.tone==='over'?'o':row.tone==='done'?'d':'p';
  return `<td class="number">${fmtQty(row.contract)} ${unit}</td><td class="number">${fmtQty(row.used)} ${unit}</td><td class="number">${over>0&&row.contract>0?`over ${fmtQty(over)} ${unit}`:`${fmtQty(row.remaining)} ${unit}`}</td><td class="number">${noPercent?'&mdash;':pct(row.percentUsed)}</td><td><span class="status-pill ${tone}">${e(row.status)}</span></td>`;
}
/** DEC-599. The whole project's targets, each listed once, in the same three groups as the Quantity Targets report (D5). */
function contractWholeHtml(whole:WholeReport):string{
  const badge=(row:WholePlacedRow)=>contractModeBadgeHtml(MODE[row.tracking]);
  const table=(body:string)=>`<table class="target-table">${TARGET_COLS}${TARGET_HEAD}<tbody>${body}</tbody></table>`;
  const none='<p class="target-none">None.</p>';
  const groups=whole.groups.map(group=>`<tr class="target-group"><td dir="auto">${e(group.header.name)} <span class="target-note">&middot; whole project</span></td>${wholeCells(group.header,group.header.noPercent)}</tr>`+group.rows.map(row=>row.rowType==='Unassigned'
    ?`<tr class="target-loc"><td>Unassigned</td>${wholeCells(row,true)}</tr>`
    :`<tr class="target-loc"><td dir="auto">${e(row.subName)}${row.otherName?` <span class="target-note">&middot; ${e(row.otherName)}</span>`:''}</td>${wholeCells(row,false)}</tr>`).join('')).join('');
  const unlinked=whole.unlinked.map(row=>`<tr><td dir="auto">${e(row.name)}${badge(row)}<div class="target-note">${e(row.subName)}</div></td>${wholeCells(row,false)}</tr>`).join('');
  const own=whole.own.map(row=>`<tr><td dir="auto">${e(row.name)}${badge(row)}</td>${wholeCells(row,false)}</tr>`).join('');
  return `<div class="subsection"><h3>Quantity targets</h3><div class="target-sub">1 &middot; Whole-project targets</div>${groups?table(groups):none}<div class="target-sub">2 &middot; Location targets not linked to a whole-project target</div>${unlinked?table(unlinked):none}<div class="target-sub">3 &middot; Main project's own targets</div>${own?table(own):none}<p class="target-foot">Groups 2 and 3 are never added into group 1. Figures are final, as of the recorded completion. Quantities are never converted between units.</p></div>`;
}

function contractFinalHtml(targets:ProjectCompletionTargets|undefined):string{
  if(targets?.whole)return targets.whole.groups.length||targets.whole.unlinked.length||targets.whole.own.length?contractWholeHtml(targets.whole):'';
  const report=targets?.report;
  if(!report||!report.summary.itemCount)return '';
  const rows=report.targets.map(({item,usage})=>{
    const tone=usage.warning==='over'?'over':usage.warning==='near'?'near':'';
    const status=usage.overContract?['o','Over target']:item.status==='complete'?['d','Completed']:['p','In progress'];
    const notCounted=usage.notCounted.length?`<div class="target-note">${usage.notCounted.length} load${usage.notCounted.length===1?'':'s'} in another unit not counted</div>`:'';
    return `<tr><td dir="auto">${e(item.name)}${contractModeBadgeHtml(usage.tracking)}${notCounted}</td><td class="number">${fmtQty(item.quantity)} ${e(item.unitSymbol)}</td><td class="number">${fmtQty(usage.used)} ${e(item.unitSymbol)}</td><td class="number">${usage.overContract?`over ${fmtQty(usage.overBy)} ${e(item.unitSymbol)}`:`${fmtQty(usage.remaining)} ${e(item.unitSymbol)}`}</td><td><b class="${tone?`pct-${tone}`:''}">${pct(usage.percentUsed)}</b><div class="target-bar ${tone}"><i style="width:${Math.min(100,Math.max(0,usage.percentUsed))}%"></i></div></td><td><span class="status-pill ${status[0]}">${status[1]}</span></td></tr>`;
  }).join('');
  const {summary}=report;
  const whole=targets!.includeWholeProject&&summary.overallPercentUsed!==null
    ?`<tr class="target-whole"><td colspan="4">Whole project &middot; ${summary.itemCount} target${summary.itemCount===1?'':'s'} &middot; ${summary.overallBasis==='value'?'weighted by target value':'average of the targets'}</td><td colspan="2" class="number">${pct(summary.overallPercentUsed)}</td></tr>`:'';
  return `<div class="subsection"><h3>Quantity targets</h3><table class="target-table"><colgroup><col style="width:27%"/><col style="width:15%"/><col style="width:15%"/><col style="width:15%"/><col style="width:16%"/><col style="width:12%"/></colgroup><thead><tr><th>Target</th><th class="number">Target qty</th><th class="number">Total used</th><th class="number">Remaining</th><th>% complete</th><th>Status</th></tr></thead><tbody>${rows}${whole}</tbody></table><p class="target-foot">Figures are final, as of the recorded completion. Quantities are never converted between units.</p></div>`;
}

export function buildProjectCompletionHtml(project:ReportProject,reports:DailyProjectReport[],loads:ProjectCompletionLoad[],waste:ProjectCompletionWasteDump[],company:ProjectReportSetup['company'],logo:string|null,photos:ProjectCompletionPhoto[],targets?:ProjectCompletionTargets,places?:CompletionPlaces){
  // Step D. With `places` the report covers a whole project: every record keeps the location it belongs to, in date order across all of them.
  const rank=(id?:string)=>{const at=places&&id?places.order.indexOf(id):-1;return at<0?places?.order.length??0:at;};
  const place=(id?:string)=>places&&id?places.labelOf(id):'';
  const ordered=[...reports].sort((a,b)=>a.workDate.localeCompare(b.workDate)||rank(a.projectId)-rank(b.projectId));
  const orderedLoads=[...loads].sort((a,b)=>a.workDate.localeCompare(b.workDate)||a.transactionNumber.localeCompare(b.transactionNumber));
  const orderedWaste=[...waste].sort((a,b)=>a.workDate.localeCompare(b.workDate)||a.dumpedAt.localeCompare(b.dumpedAt));
  const sameDayPlace=(report:DailyProjectReport,other:{workDate:string;projectId?:string})=>other.workDate===report.workDate&&(!places||other.projectId===report.projectId);
  const placeRows=places?places.order.map(id=>{const mine={r:reports.filter(v=>v.projectId===id),l:loads.filter(v=>v.projectId===id),w:waste.filter(v=>v.projectId===id)};const days=[...mine.r.map(v=>v.workDate),...mine.l.map(v=>v.workDate),...mine.w.map(v=>v.workDate)].sort();const minutes=mine.r.reduce((sum,report)=>sum+(netWorkMinutes({...report,id:report.id})??0),0);return {label:places.labelOf(id),from:days[0]??'',to:days[days.length-1]??'',reports:mine.r.length,loads:mine.l.length,waste:mine.w.length,hours:minutes/60};}):[];
  const placesHtml=places?`<div class="subsection plain"><h3>Locations</h3><table><thead><tr><th>Location</th><th>Period</th><th class="number">Reports</th><th class="number">Loads</th><th class="number">Waste dumps</th><th class="number">Net hours</th></tr></thead><tbody>${placeRows.map(row=>`<tr><td>${e(row.label)}</td><td>${row.from?`${e(niceDate(row.from))} to ${e(niceDate(row.to))}`:'&mdash;'}</td><td class="number">${row.reports}</td><td class="number">${row.loads}</td><td class="number">${row.waste}</td><td class="number">${row.hours.toFixed(1)}</td></tr>`).join('')}<tr class="target-whole"><td colspan="2">Whole project</td><td class="number">${reports.length}</td><td class="number">${loads.length}</td><td class="number">${waste.length}</td><td class="number">${placeRows.reduce((sum,row)=>sum+row.hours,0).toFixed(1)}</td></tr></tbody></table></div>`:'';
  const dates=[...reports.map(v=>v.workDate),...loads.map(v=>v.workDate),...waste.map(v=>v.workDate)].sort();
  const start=dates[0]??'',end=dates[dates.length-1]??'';
  const workMinutes=reports.reduce((sum,report)=>sum+(netWorkMinutes({...report,id:report.id})??0),0);
  const issueDays=reports.filter(report=>{const value=report.problemsDelaysIncidents.trim();return value&&!/^no\b/i.test(value);}).length;
  const delivered=group(loads,v=>`${v.itemName}\u0000${v.unitSymbol}`,v=>v.quantity);
  const materials=group(reports.flatMap(v=>v.materials),v=>`${v.movement}\u0000${v.itemName}\u0000${v.unitSymbol}`,v=>v.quantity);
  const byMaterial=group(waste,v=>v.materialType),byLocation=group(waste,v=>v.dumpLocation);
  const workers=group(reports.flatMap(v=>v.workers),v=>v),drivers=group(reports.flatMap(v=>v.drivers),v=>v),operators=group(reports.flatMap(v=>v.operators??[]),v=>v);
  const trucks=group(reports.flatMap(v=>v.truckPlates),v=>v),machines=group(reports.flatMap(v=>v.machines),v=>v);
  const summaryRows=(values:[string,number][],split=false)=>values.map(([key,value])=>{const parts=key.split('\u0000');return `<tr>${parts.map(part=>`<td>${e(part)}</td>`).join('')}<td class="number">${split?value.toFixed(3):value}</td></tr>`;}).join('');
  const attendanceRows=(values:[string,number][],empty:string)=>values.map(([name,days])=>`<tr><td>${e(name)}</td><td class="number">${days}</td></tr>`).join('')||`<tr><td colspan="2" class="empty">${empty}</td></tr>`;
  const daySections=ordered.map((report,index)=>{
    const dayLoads=loads.filter(v=>sameDayPlace(report,v)),dayWaste=waste.filter(v=>sameDayPlace(report,v));
    const minutes=netWorkMinutes({...report,id:report.id});
    const dayPhotos=photos.filter(v=>sameDayPlace(report,v)).length;
    const materialRows=report.materials.map(material=>`<tr><td>${e(material.itemName)}</td><td>${e(material.movement)}</td><td class="number">${material.quantity.toFixed(3)} ${e(material.unitSymbol)}</td></tr>`).join('');
    return `<article class="day-card"><div class="day-heading"><div><span class="day-index">REPORT ${String(index+1).padStart(2,'0')}</span><h3>${e(niceDate(report.workDate))}${places?` <span class="place-chip">${e(place(report.projectId))}</span>`:''}</h3></div><div class="day-stats"><span>${minutes==null?'No time':`${(minutes/60).toFixed(1)} h net`}</span><span>${dayLoads.length} load${dayLoads.length===1?'':'s'}</span><span>${dayWaste.length} dump${dayWaste.length===1?'':'s'}</span><span>${dayPhotos} photo${dayPhotos===1?'':'s'}</span></div></div><div class="work-block"><span class="field-label">WORK COMPLETED</span><p>${display(report.workDescription)}</p></div><div class="detail-grid"><div><span class="field-label">Working time</span><p>${display(report.workStartTime)} to ${display(report.workEndTime)}${report.breakMinutes?` &middot; ${e(report.breakMinutes)} min break`:''}</p></div><div><span class="field-label">Weather / site conditions</span><p>${display(report.weatherSiteConditions)}</p></div><div><span class="field-label">Workers, drivers and operators</span><p>${list([...report.workers,...report.drivers,...(report.operators??[])])}</p></div><div><span class="field-label">Trucks and machines</span><p>${list([...report.truckPlates,...report.machines])}</p></div></div>${materialRows?`<table class="day-materials"><thead><tr><th>Material</th><th>Movement</th><th class="number">Quantity</th></tr></thead><tbody>${materialRows}</tbody></table>`:''}<div class="day-notes"><div><span class="field-label">SITE NOTES</span><p>${display(report.notes)}</p></div><div class="issue"><span class="field-label">PROBLEMS / DELAYS / INCIDENTS</span><p>${display(report.problemsDelaysIncidents)}</p></div><div><span class="field-label">NEXT WORK PLANNED</span><p>${display(report.nextWorkPlanned)}</p></div></div></article>`;
  }).join('')||'<div class="empty-panel">No daily reports were recorded for this project.</div>';
  // Column widths come from the content (see pdfColumns.ts): room for the longest word of each column, a load number that may break
  // after a hyphen, and exactly 100% in all.
  const loadsColgroup=colgroup(columnWidths([
    {header:'Date',cells:orderedLoads.map(v=>niceDate(v.workDate))},...(places?[{header:'Location',cells:orderedLoads.map(v=>place(v.projectId))}]:[]),{header:'Load number',kind:'code',cells:orderedLoads.map(v=>loadNumberLabel(v.loadNumber))},
    {header:'Receipt',kind:'code',cells:orderedLoads.map(v=>v.transactionNumber)},{header:'Material',cells:orderedLoads.map(v=>v.itemName)},
    {header:'Quantity',kind:'number',cells:orderedLoads.map(v=>`${v.quantity.toFixed(3)} ${v.unitSymbol}`)},
    {header:'Driver',cells:orderedLoads.map(v=>v.driverName)},{header:'Truck',cells:orderedLoads.map(v=>v.truckPlate)},
  ]));
  const wasteColgroup=colgroup(columnWidths([
    {header:'No.',kind:'number',cells:orderedWaste.map((_,index)=>String(index+1))},{header:'Date',cells:orderedWaste.map(v=>niceDate(v.workDate))},
    ...(places?[{header:'Project place',cells:orderedWaste.map(v=>place(v.projectId))}]:[]),{header:'Time',cells:orderedWaste.map(v=>clockTime(v.dumpedAt))},{header:'Material',cells:orderedWaste.map(v=>v.materialType)},
    {header:'Location',cells:orderedWaste.map(v=>v.dumpLocation)},{header:'Truck',cells:orderedWaste.map(v=>v.truckPlate??'—')},
    {header:'Driver',cells:orderedWaste.map(v=>v.driverName??'—')},{header:'Notes',cells:orderedWaste.map(v=>v.notes??'—')},
  ]));
  const loadRows=orderedLoads.map(v=>`<tr><td>${e(niceDate(v.workDate))}</td>${places?`<td>${e(place(v.projectId))}</td>`:''}<td>${breakAfterHyphens(e(loadNumberLabel(v.loadNumber)))}</td><td>${breakAfterHyphens(e(v.transactionNumber))}</td><td>${e(v.itemName)}</td><td class="number">${v.quantity.toFixed(3)} ${e(v.unitSymbol)}</td><td>${e(v.driverName)}</td><td>${e(v.truckPlate)}</td></tr>`).join('')||`<tr><td colspan="${places?8:7}" class="empty">No project-linked loads</td></tr>`;
  const wasteRows=orderedWaste.map((v,index)=>`<tr><td class="number">${index+1}</td><td>${e(niceDate(v.workDate))}</td>${places?`<td>${e(place(v.projectId))}</td>`:''}<td>${e(clockTime(v.dumpedAt))}</td><td>${e(v.materialType)}</td><td>${e(v.dumpLocation)}</td><td>${display(v.truckPlate)}</td><td>${display(v.driverName)}</td><td style="white-space:pre-wrap">${display(v.notes)}</td></tr>`).join('')||`<tr><td colspan="${places?9:8}" class="empty">No active waste dumps</td></tr>`;
  const photoHtml=photos.map((photo,index)=>`<figure><img src="${photo.src}"/><figcaption>${e(niceDate(photo.workDate))}${places&&photo.projectId?` &middot; ${e(place(photo.projectId))}`:''} &middot; Photo ${index+1}</figcaption></figure>`).join('');
  const generated=e(new Date().toLocaleString());
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  @page{size:A4;margin:16mm 13mm 18mm}*{box-sizing:border-box}body{margin:0;font-family:Arial,'Noto Naskh Arabic','Geeza Pro',sans-serif;color:#1F2933;font-size:9pt;line-height:1.35}
  .cover{min-height:246mm;display:flex;flex-direction:column}.header{display:flex;justify-content:space-between;align-items:flex-start;gap:10mm;border-bottom:.8mm solid #C84B31;padding-bottom:4mm;margin-bottom:4mm}.brand{max-width:92mm}.logo{max-width:40mm;max-height:21mm;object-fit:contain}.company-name{font-size:15pt;font-weight:700;color:#173F67;margin:0 0 1mm}.company-contact{color:#52606D;font-size:8pt}
  .report-title{text-align:right}.report-title h1{font-size:20pt;line-height:1.1;color:#173F67;margin:0;font-weight:700}.report-title .subtitle{color:#1F2933;font-size:11pt;font-weight:700;margin-top:1mm}.report-title .when{color:#52606D;font-size:8.5pt;margin-top:1mm}
  .section-kicker,.day-index{display:block;color:#52606D;font-size:7pt;font-weight:700;letter-spacing:1px}
  .panel{border:.35mm solid #9FB0C2;margin:0 0 5mm;background:#fff}.panel-head{padding:2mm 3.5mm;font-size:8.5pt;letter-spacing:.5px;text-transform:uppercase;font-weight:700;color:#173F67;background:#EAF0F6;border-bottom:.35mm solid #9FB0C2}
  .project-meta{display:flex;flex-wrap:wrap}.meta-item{flex:1 1 50%;padding:2.4mm 3.5mm;border-right:.35mm solid #9FB0C2}.meta-item:nth-child(even){border-right:none}.meta-item:nth-child(n+3){border-top:.2mm solid #D5DDE5}.meta-value{font-size:9.5pt;font-weight:700}
  .field-label{display:block;color:#52606D;font-size:6.8pt;font-weight:700;letter-spacing:.7px;text-transform:uppercase;margin-bottom:.7mm}
  .metrics{display:flex;border:.35mm solid #9FB0C2;margin:0 0 5mm;background:#fff}.metric{flex:1;padding:2.8mm 3.5mm;border-right:.35mm solid #9FB0C2}.metric:last-child{border-right:none}.metric strong{display:block;font-size:14pt;color:#173F67;margin-top:.5mm;font-variant-numeric:tabular-nums}
  .cover-note{margin-top:auto;padding-top:6mm;border-top:.2mm solid #D5DDE5;color:#52606D;font-size:8pt}
  .section-page{page-break-before:always}.section-head{display:flex;align-items:flex-end;justify-content:space-between;border-bottom:.8mm solid #C84B31;padding-bottom:3mm;margin-bottom:5mm}.section-head h2{font-size:17pt;color:#173F67;margin:0}.section-head p{margin:0;color:#52606D;font-size:8.5pt}
  .subsection{margin:0 0 6mm;break-inside:avoid;border:.35mm solid #9FB0C2;background:#fff}.subsection h3{font-size:11.5pt;font-weight:700;color:#fff;background:#173F67;margin:0;padding:2.7mm 3.5mm;border-bottom:.8mm solid #C84B31}
  .subsection.plain{border:none;background:none}.subsection.plain h3{background:none;color:#173F67;font-size:8.5pt;text-transform:uppercase;letter-spacing:.5px;padding:0 0 1mm;border:none}
  .two-col{display:grid;grid-template-columns:1fr 1fr;gap:6mm}.subsection .two-col{gap:0}.subsection .two-col>table:last-child{border-left:.35mm solid #9FB0C2}
  table{width:100%;border-collapse:collapse;font-size:8.2pt}thead{display:table-header-group}tr{break-inside:avoid}
  th{text-align:left;color:#173F67;font-size:7.5pt;font-weight:700;border-bottom:.45mm solid #173F67;padding:1.5mm 1.6mm;vertical-align:bottom}td{text-align:left;padding:1.7mm 1.6mm;border-bottom:.2mm solid #D5DDE5;vertical-align:top}
  tbody tr:nth-child(even) td{background:#F5F7FA}.number{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
  .appendix-table{table-layout:fixed;font-size:7.8pt}.appendix-table td{overflow-wrap:anywhere}.empty{color:#6B7681;text-align:center;font-style:italic}
  .day-card{border:.35mm solid #9FB0C2;margin-bottom:6mm;break-inside:avoid;background:#fff}.day-heading{background:#173F67;color:#fff;padding:2.7mm 3.5mm;border-bottom:.8mm solid #C84B31;display:flex;justify-content:space-between;align-items:baseline;gap:4mm}.day-heading h3{font-size:11.5pt;margin:.5mm 0 0;color:#fff}.day-heading .day-index{color:#DCE6F0}
  .day-stats{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:1mm 4mm;font-size:8.5pt;color:#DCE6F0}.day-stats span{white-space:nowrap}
  .work-block{padding:3mm 3.5mm 2mm}.work-block p{font-size:10pt;font-weight:700;margin:1mm 0}
  .detail-grid{display:grid;grid-template-columns:1fr 1fr;gap:0;border-top:.35mm solid #9FB0C2}.detail-grid>div{padding:2.4mm 3.5mm;border-right:.35mm solid #9FB0C2;border-bottom:.2mm solid #D5DDE5}.detail-grid>div:nth-child(even){border-right:none}.detail-grid p,.day-notes p{margin:0;white-space:pre-wrap}
  .day-materials{width:100%;margin:0;border-top:.35mm solid #9FB0C2}
  .day-notes{display:grid;grid-template-columns:1fr 1fr 1fr;border-top:.35mm solid #9FB0C2;background:#fff}.day-notes>div{padding:2.4mm 3.5mm;border-right:.35mm solid #9FB0C2}.day-notes>div:last-child{border-right:0}
  .empty-panel{padding:8mm;border:.35mm solid #9FB0C2;text-align:center;color:#52606D}.photos{display:grid;grid-template-columns:1fr 1fr;gap:5mm}.photos figure{margin:0;break-inside:avoid;border:.35mm solid #9FB0C2;padding:2mm}.photos img{width:100%;height:92mm;object-fit:contain;background:#F5F7FA}.photos figcaption{font-size:8pt;color:#52606D;padding-top:1.5mm}
  @page{size:A4;margin:18mm 17mm 20mm}
  .target-table{table-layout:fixed}.target-table td,.target-table th{overflow-wrap:anywhere}.target-note{font-size:7pt;color:#52606D}
  .target-table b{font-size:9.5pt}.pct-near{color:#8A5300}.pct-over{color:#A61B12}
  .target-bar{height:1.6mm;background:#E4E8EC;margin-top:.8mm;position:relative}.target-bar i{position:absolute;left:0;top:0;bottom:0;background:#173F67}.target-bar.near i{background:#C98A1A}.target-bar.over i{background:#A61B12}
  .place-chip{display:inline;margin-left:1mm;color:#DCE6F0;font-size:9pt;font-weight:400}.place-chip:before{content:'\\00B7\\00A0'}
  tbody tr.target-whole td{font-weight:700;color:#173F67;background:#F5F7FA;border-top:.45mm solid #173F67;border-bottom:none}.target-foot{margin:0;padding:1.5mm 3.5mm;font-size:7.5pt;color:#52606D}
  .target-sub{padding:2mm 3.5mm;font-size:8.5pt;letter-spacing:.5px;text-transform:uppercase;font-weight:700;color:#173F67;background:#EAF0F6;border-top:.35mm solid #9FB0C2;border-bottom:.35mm solid #9FB0C2}.subsection h3+.target-sub{border-top:none}.target-none{margin:0;padding:1.7mm 3.5mm;color:#6B7681;font-style:italic}
  tbody tr.target-group td{background:#EAF0F6;font-weight:700;color:#173F67}tbody tr.target-loc td:first-child{padding-left:6mm}
  .status-pill{font-weight:700;white-space:nowrap}.status-pill.d{color:#2F6B3A}.status-pill.p{color:#173F67}.status-pill.o{color:#A61B12}
  </style></head><body>
  <main class="cover"><header class="header"><div class="brand">${logo?`<img class="logo" src="${logo}"/>`:`<div class="company-name">${e(company.name)}</div>`}<div class="company-contact">${display(company.address)}${company.phone?` &middot; ${e(company.phone)}`:''}${company.email?` &middot; ${e(company.email)}`:''}</div></div><div class="report-title"><h1>Project Completion Report</h1><div class="subtitle">${e(project.name)}</div><div class="when">Final record &middot; Completed${places?` &middot; Whole project &middot; ${places.order.filter(id=>id!==project.id).length} location${places.order.filter(id=>id!==project.id).length===1?'':'s'}`:''}</div></div></header><div class="panel"><div class="panel-head">Project</div><div class="project-meta"><div class="meta-item"><span class="field-label">Contractor</span><div class="meta-value">${e(company.name)}</div></div><div class="meta-item"><span class="field-label">Project location</span><div class="meta-value">${e(project.location)}</div></div><div class="meta-item"><span class="field-label">Recorded start</span><div class="meta-value">${start?e(niceDate(start)):'&mdash;'}</div></div><div class="meta-item"><span class="field-label">Recorded completion</span><div class="meta-value">${end?e(niceDate(end)):'&mdash;'}</div></div></div></div><div class="metrics"><div class="metric"><span class="field-label">Daily reports</span><strong>${reports.length}</strong></div><div class="metric"><span class="field-label">Delivered loads</span><strong>${loads.length}</strong></div><div class="metric"><span class="field-label">Waste dumps</span><strong>${waste.length}</strong></div><div class="metric"><span class="field-label">Net hours</span><strong>${(workMinutes/60).toFixed(1)}</strong></div><div class="metric"><span class="field-label">Photos</span><strong>${photos.length}</strong></div><div class="metric"><span class="field-label">Days with issues</span><strong>${issueDays}</strong></div></div>${placesHtml}<div class="cover-note">This report consolidates the project's recorded daily work, labor, equipment, materials, delivered loads, waste movements, site conditions, issues and photographic evidence. Generated ${generated}.</div></main>
  <section class="section-page"><div class="section-head"><div><span class="section-kicker">SECTION 01</span><h2>Operational Summary</h2></div><p>Start-to-finish recorded totals</p></div><div class="subsection"><h3>Delivered materials</h3><table><thead><tr><th>Material</th><th>Unit</th><th class="number">Total quantity</th></tr></thead><tbody>${summaryRows(delivered,true)||'<tr><td colspan="3" class="empty">No delivered materials</td></tr>'}</tbody></table></div>${contractFinalHtml(targets)}<div class="subsection"><h3>Materials entered in daily reports</h3><table><thead><tr><th>Movement</th><th>Material</th><th>Unit</th><th class="number">Total quantity</th></tr></thead><tbody>${summaryRows(materials,true)||'<tr><td colspan="4" class="empty">No daily-report materials</td></tr>'}</tbody></table></div><div class="subsection"><h3>Waste disposal summary</h3><div class="two-col"><table><thead><tr><th>Material</th><th class="number">Dumps</th></tr></thead><tbody>${summaryRows(byMaterial)||'<tr><td colspan="2" class="empty">No waste dumps</td></tr>'}</tbody></table><table><thead><tr><th>Dump location</th><th class="number">Dumps</th></tr></thead><tbody>${summaryRows(byLocation)||'<tr><td colspan="2" class="empty">No waste dumps</td></tr>'}</tbody></table></div></div></section>
  <section class="section-page"><div class="section-head"><div><span class="section-kicker">SECTION 02</span><h2>People and Equipment</h2></div><p>Number of recorded report days</p></div><div class="two-col"><div class="subsection"><h3>Workers</h3><table><thead><tr><th>Name</th><th class="number">Days</th></tr></thead><tbody>${attendanceRows(workers,'No workers recorded')}</tbody></table></div><div class="subsection"><h3>Drivers</h3><table><thead><tr><th>Name</th><th class="number">Days</th></tr></thead><tbody>${attendanceRows(drivers,'No drivers recorded')}</tbody></table></div><div class="subsection"><h3>Operators</h3><table><thead><tr><th>Name</th><th class="number">Days</th></tr></thead><tbody>${attendanceRows(operators,'No operators recorded')}</tbody></table></div><div class="subsection"><h3>Trucks</h3><table><thead><tr><th>Plate</th><th class="number">Days</th></tr></thead><tbody>${attendanceRows(trucks,'No trucks recorded')}</tbody></table></div><div class="subsection"><h3>Machines</h3><table><thead><tr><th>Machine</th><th class="number">Days</th></tr></thead><tbody>${attendanceRows(machines,'No machines recorded')}</tbody></table></div></div></section>
  <section class="section-page"><div class="section-head"><div><span class="section-kicker">SECTION 03</span><h2>Chronological Site Diary</h2></div><p>${reports.length} daily report${reports.length===1?'':'s'}</p></div>${daySections}</section>
  <section class="section-page"><div class="section-head"><div><span class="section-kicker">APPENDIX A</span><h2>Delivered Loads</h2></div><p>${loads.length} project-linked load${loads.length===1?'':'s'}</p></div><table class="appendix-table">${loadsColgroup}<thead><tr><th>Date</th>${places?'<th>Location</th>':''}<th>Load number</th><th>Receipt</th><th>Material</th><th class="number">Quantity</th><th>Driver</th><th>Truck</th></tr></thead><tbody>${loadRows}</tbody></table></section>
  <section class="section-page"><div class="section-head"><div><span class="section-kicker">APPENDIX B</span><h2>Waste Dump History</h2></div><p>${waste.length} active dump record${waste.length===1?'':'s'}</p></div><table class="appendix-table">${wasteColgroup}<thead><tr><th class="number">No.</th><th>Date</th>${places?'<th>Project place</th>':''}<th>Time</th><th>Material</th><th>Location</th><th>Truck</th><th>Driver</th><th>Notes</th></tr></thead><tbody>${wasteRows}</tbody></table></section>
  ${photoHtml?`<section class="section-page"><div class="section-head"><div><span class="section-kicker">APPENDIX C</span><h2>Project Photos</h2></div><p>${photos.length} photo${photos.length===1?'':'s'}</p></div><div class="photos">${photoHtml}</div></section>`:''}</body></html>`;
}
