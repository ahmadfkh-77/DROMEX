import type {WholeTargetRow,WholeView} from '../data/repositories/WholeTargetRepository';
import {reportDay,type ContractReportInput,type ContractReportRow} from './contractReport';
import {MAIN_OWN_RECORDS_LABEL,placeName,wholeProjectTitle} from './projectPlace';
import {computeWholeTarget,sameTargetName,type WholeFigures,type WholeTarget} from './wholeTargets';

/**
 * DEC-591 (D5). The Quantity Targets report of a main project with sub-projects: whole-project targets split by location, the location
 * targets in no whole total, and the main project's own targets. Each target is listed once. The second and third groups are never added
 * into a whole total (DEC-589 (3), DEC-590), and there is no total across units or across sections.
 */
export type WholeRowType='Location target'|'Unassigned'|'Unlinked location target'|"Main project's own target";

export type WholePlacedRow=ContractReportRow&{
  /** "Main · Sub", "Unassigned" or "Main project's own records". */
  location:string;
  /** The sub-project's own name; empty for Unassigned and main-own rows. */
  subName:string;
  /** The target's own name when it is linked under a name other than the whole-project target's; otherwise empty. */
  otherName:string;
  rowType:WholeRowType;
};

export type WholeReportGroup={
  /** The whole-project target's own line, shown in the PDF only: the workbook has no such row, so a column sum never counts twice. */
  header:ContractReportRow&{noPercent:boolean;unpricedPart:boolean;fromAutomatic:boolean};
  rows:WholePlacedRow[];
};

export type WholeReport={
  groups:WholeReportGroup[];
  unlinked:WholePlacedRow[];
  own:WholePlacedRow[];
  /** The unassigned parts of the set-and-divide targets, one figure per unit. */
  unassigned:{unit:string;quantity:number}[];
};

const round6=(value:number)=>Math.round(value*1e6)/1e6;
const sum=(values:number[])=>round6(values.reduce((total,value)=>total+value,0));
const amount=(value:number)=>String(Number(value.toFixed(3)));
const common=(values:string[])=>values.length&&values.every(value=>value===values[0])?values[0]!:'';

function headerRow(whole:WholeTarget,figures:WholeFigures,members:ContractReportRow[],prices:boolean):WholeReportGroup['header']{
  const automatic=members.filter(row=>!row.manual),manual=members.filter(row=>row.siteEntries!==null);
  // The money the Quantity Targets screen shows for this whole target: value less value used over the priced sub-projects, so one
  // sub-project's overrun is netted against the others, as in Leftover. Never below zero, and zero when nothing is left over.
  const money=figures.money;
  const savingUsd=prices&&money?figures.remaining>0?Math.max(0,Math.round((money.valueUsd-money.valueUsedUsd)*100)/100):0:null;
  return{
    name:whole.name,materials:common(members.map(row=>row.materials)),unit:whole.unitSymbol,
    tracking:common(members.map(row=>row.tracking)),manual:members.length>0&&!automatic.length,fromAutomatic:automatic.length>0,
    siteEntries:manual.length?sum(manual.map(row=>row.siteEntries!)):null,delivered:'',
    contract:figures.allowed,fromLoads:sum(automatic.map(row=>row.fromLoads)),adjustments:sum(members.map(row=>row.adjustments)),
    used:figures.used,remaining:figures.remaining,percentUsed:figures.percentUsed,noPercent:!(figures.allowed>0),
    status:whole.status==='complete'?`${figures.overBy>0?'Complete · over target':`Complete ${whole.completedOn?reportDay(whole.completedOn):''}`.trim()}`:figures.overBy>0?'Over target':'In progress',
    tone:whole.status==='complete'?'done':figures.overBy>0?'over':'progress',
    contractPriceUsd:null,leftover:prices?figures.remaining:null,
    savingUsd,savingIsEstimate:members.some(row=>row.savingUsd!==null&&row.savingIsEstimate),
    unpricedPart:savingUsd!==null&&(money!.unpriced.length>0||figures.unassigned>0),
  };
}

export function buildWholeReport(view:WholeView,own:readonly ContractReportInput[],mainName:string,toRow:(input:ContractReportInput)=>ContractReportRow,prices:boolean):{
  report:WholeReport;title:string;
  /** Every target the report lists, named with its location, for the site entries, not counted, savings and overrun lists. */
  listed:ContractReportInput[];
}{
  // Archived sub-projects are not in `subProjects`, so their targets are left out of every section and every total.
  const targets=new Map<string,WholeTargetRow>(view.subProjects.flatMap(value=>value.rows).filter(row=>!row.item.cancelledAt).map(row=>[row.item.id,row]));
  const live=new Set(view.subProjects.map(value=>value.projectId));
  const listed:ContractReportInput[]=[],linked=new Set<string>();
  const place=(row:WholeTargetRow,rowType:WholeRowType,name=row.item.name):WholePlacedRow=>{
    const location=placeName(mainName,row.subProjectName);
    listed.push({...row,item:{...row.item,name:`${row.item.name} · ${location}`}});
    return{...toRow(row),name,location,subName:row.subProjectName,otherName:'',rowType};
  };
  const unassigned=new Map<string,number>();
  const groups=[...view.sum,...view.set].map(({whole,figures:saved}):WholeReportGroup=>{
    const figures=computeWholeTarget(whole,saved.members.filter(member=>live.has(member.projectId)));
    const members=view.subProjects.flatMap(value=>figures.members.filter(member=>member.projectId===value.projectId));
    const own=members.map(member=>targets.get(member.itemId)!);
    for(const row of own)linked.add(row.item.id);
    const rows=own.map(row=>place(row,'Location target',whole.name)).map((row,index)=>({...row,
      // A target linked under another name keeps its own name beside the location.
      otherName:sameTargetName(own[index]!.item.name,whole.name)?'':own[index]!.item.name}));
    const header=headerRow(whole,figures,rows,prices);
    if(whole.totalMode==='set'){
      if(figures.unassigned>0)unassigned.set(whole.unitSymbol,round6((unassigned.get(whole.unitSymbol)??0)+figures.unassigned));
      rows.push({
        name:whole.name,materials:header.materials,unit:whole.unitSymbol,tracking:header.tracking,manual:false,siteEntries:null,delivered:'',
        contract:figures.unassigned,fromLoads:0,adjustments:0,used:0,remaining:figures.unassigned,percentUsed:0,
        status:figures.overAssigned>0?`Over assigned by ${amount(figures.overAssigned)} ${whole.unitSymbol}`:figures.unassigned>0?'Not yet split':'Fully split',
        tone:figures.overAssigned>0?'over':'progress',contractPriceUsd:null,leftover:prices?figures.unassigned:null,savingUsd:null,savingIsEstimate:false,
        location:'Unassigned',subName:'',otherName:'',rowType:'Unassigned',
      });
    }
    return{header,rows};
  });
  const unlinked=[...targets.values()].filter(row=>!linked.has(row.item.id)).map(row=>place(row,'Unlinked location target'));
  const ownRows=own.map((input):WholePlacedRow=>{listed.push(input);return{...toRow(input),location:MAIN_OWN_RECORDS_LABEL,subName:'',otherName:'',rowType:"Main project's own target"};});
  return{
    report:{groups,unlinked,own:ownRows,unassigned:[...unassigned].map(([unit,quantity])=>({unit,quantity}))},
    title:wholeProjectTitle(mainName,view.subProjects.map(value=>value.name)),listed,
  };
}
