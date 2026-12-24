import type {WorkbookRow} from '../domain/businessReports';
import type {ContractReport} from '../domain/contractReport';
import type {WholePlacedRow} from '../domain/wholeContractReport';
import {buildWorkbookFromSheets,type SheetSpec} from './businessWorkbook';

/**
 * DEC-522 Phase E. The Quantity Targets workbook: the same facts as the PDF, as Excel sheets with numeric columns and a data dictionary.
 * Each item keeps its own unit and quantities of different units are never added. Price, leftover and saving columns exist only with prices;
 * every used quantity and percent is identical in both versions.
 */
export function contractWorkbookSheets(report:ContractReport,company:{name:string}):SheetSpec[]{
  const prices=report.includePrices;
  const whole=report.whole;
  // DEC-591 (D5). Location targets (and each set target's Unassigned part), then unlinked, then the main project's own. No whole-target row.
  const targets=whole?[...whole.groups.flatMap(group=>group.rows),...whole.unlinked,...whole.own]:report.rows;
  const items:WorkbookRow[]=targets.map(row=>{
    const value:WorkbookRow={Item:row.name,Tracking:row.tracking,Materials:row.materials,Unit:row.unit,'Target Quantity':row.contract,'From Loads':row.manual?null:row.fromLoads,'Site Entries':row.siteEntries,'Delivered In Loads (Not Counted)':row.delivered,Adjustments:row.adjustments,Used:row.used,Remaining:row.remaining,'% Used':'rowType' in row&&row.rowType==='Unassigned'?null:row.percentUsed,Status:row.status};
    if(prices){value['Target Price USD']=row.contractPriceUsd;value['Leftover']=row.leftover;value['Saving USD']=row.savingUsd;value['Saving Is Estimate']=row.savingUsd===null?'':row.savingIsEstimate?'Yes':'No';}
    if(whole){const placed=row as WholePlacedRow;value['Location']=placed.location;value['Row Type']=placed.rowType;}
    return value;
  });
  const siteEntries:WorkbookRow[]=report.siteEntries.flatMap(target=>target.entries.map(entry=>({Item:target.name,Tracking:target.tracking,Date:entry.date,Amount:entry.amount,Unit:target.unit,'Entries Total After':entry.totalAfter,'Note / Reason':entry.note})));
  const notCounted:WorkbookRow[]=report.notCounted.map(value=>({Load:value.load,Item:value.item,Quantity:value.quantity,Why:value.why}));
  const info:WorkbookRow[]=[
    {Metric:'Report',Value:report.title},{Metric:'Company',Value:company.name},{Metric:'Project',Value:report.project.name},{Metric:'Customer',Value:report.project.customerName},
    {Metric:'As of',Value:report.generatedAt},{Metric:'Prices',Value:prices?'Included':'Excluded'},
    ...(whole?[
      {Metric:'Whole-project targets',Value:whole.groups.length},{Metric:'Unlinked location targets',Value:whole.unlinked.length},{Metric:"Main project's own targets",Value:whole.own.length},
      ...whole.unassigned.map(value=>({Metric:`Unassigned (${value.unit})`,Value:value.quantity})),
    ]:[
      {Metric:'Quantity used, whole project (%)',Value:report.summary.overallPercentUsed},{Metric:'Basis',Value:report.summary.basis==='value'?'Weighted by target value':'Average of items'},
      {Metric:'Items complete',Value:report.summary.itemsComplete},
      ...(prices?[{Metric:'Saving, finished items (USD)',Value:report.summary.totalSavingUsd},{Metric:'Estimated saving, items in progress (USD)',Value:report.summary.estimatedSavingUsd}]:[]),
    ]),
  ];
  const dictionary:WorkbookRow[]=[
    {Sheet:'Targets',Column:'From Loads / Adjustments / Used',Meaning:'Used is the quantity from the Active loads linked to the item plus the adjustments, each with a reason. All three are in the item\'s unit.'},
    {Sheet:'Targets',Column:'Tracking / Site Entries',Meaning:'AUTOMATIC targets are calculated from loads. LINKED MANUAL and MANUAL targets use the sum of their site entries instead; loads linked to a LINKED MANUAL target are shown in their own unit under Delivered In Loads and are never added to Used.'},
    {Sheet:'Targets',Column:'% Used',Meaning:'Used ÷ Target Quantity, one decimal. It is the true quantity used and does not change when an item is marked Complete.'},
    {Sheet:'Targets',Column:'Status',Meaning:'The work status: In progress, Over target or Complete with its day. It is separate from % Used.'},
    ...(prices?[{Sheet:'Targets',Column:'Leftover / Saving USD',Meaning:'Leftover is what was not used (never below zero); Saving is Leftover × Target Price, empty without a price. An item still in progress is marked as an estimate.'}]:[]),
    {Sheet:'Not Counted',Column:'Why',Meaning:'A linked load in another unit, or without a quantity. It is never converted or added to Used.'},
    ...(whole?[
      {Sheet:'Targets',Column:'Location / Row Type',Meaning:'Location target: the target of one location inside a whole-project target (Item is the whole-project target). Unassigned: the part of a set total no location has. Unlinked location target and Main project\'s own target are in no whole total. There is no whole-project row. Across the Location target and Unassigned rows of one Item, only Target Quantity and Used add up to the whole-project target; when a set total is over assigned, Target Quantity adds up to more than the set total (by the amount in the Unassigned row Status). Remaining, Leftover and % Used are per row and do not add up to the whole-project figures.'},
    ]:[]),
    {Sheet:'All sheets',Column:'Unit',Meaning:'Every item keeps its own unit. Quantities of different units are never added together.'},
  ];
  return [{name:'Report Info',rows:info},{name:'Targets',rows:items},...(siteEntries.length?[{name:'Site Entries',rows:siteEntries}]:[]),{name:'Not Counted',rows:notCounted},{name:'Data Dictionary',rows:dictionary}];
}

export const buildContractWorkbook=(report:ContractReport,company:{name:string}):Uint8Array=>buildWorkbookFromSheets(contractWorkbookSheets(report,company));
