import {emptyInclusion,familyProjectKey,NO_PROJECT_KEY,type CompanyLoadProjectNode,type InclusionCounts,type Measure,type ProjectNode,type ProjectPlace,type RecordedValue,type UnitMeasures,type UnitQuantity} from './companyTotals';
import {MAIN_OWN_RECORDS_LABEL,placeName} from './projectPlace';

/**
 * Step D, phase D8 (DEC-591 (5), DEC-593). Company Totals, Company Load Totals and the Customer page group a main project's
 * locations under it (approved mockup output/step-d-d8-mockups.html):
 * - one main-project entry with its locations nested in project order, then "Main project's own records" LAST;
 * - the main project's figures are the sum of its nested lines, per unit (each record is counted once, in its own line);
 * - an archived (removed) location stays counted company-wide, on its own "Main · Name (removed)" line, outside the main
 *   project's total, so company totals never drop (DEC-593 (1));
 * - a project without sub-projects keeps exactly the same line and figures as before.
 * Only lines are grouped here; quantities are never added across units, items or materials.
 */
export const REMOVED_SUFFIX=' (removed)';

type Placed={projectKey:string;projectName:string;place?:ProjectPlace};
export type GroupedLine<N>={label:string;isMainOwn:boolean;node:N};
export type ProjectEntry<N>=
  |{kind:'single';key:string;label:string;node:N}
  |{kind:'main';key:string;label:string;lines:GroupedLine<N>[]};

const byLabel=(a:string,b:string)=>a.localeCompare(b,undefined,{sensitivity:'base',numeric:true});
/** SQLite's NOCASE, as projectFamily orders locations: ASCII letters folded, then code units. */
const nocase=(value:string)=>value.replace(/[A-Z]/g,letter=>letter.toLowerCase());
const clean=(value:number)=>Math.round(value*1e6)/1e6;

/** "Sample Towers · Main project's own records": the name of the main project's own records opened on their own. */
export const ownRecordsName=(mainName:string):string=>placeName(mainName,MAIN_OWN_RECORDS_LABEL);

/** The full name of a nested line when it is opened: "Main · Location", or "Main · Main project's own records". */
export function lineName(mainName:string,line:{isMainOwn:boolean;node:Placed}):string{
  return line.isMainOwn?ownRecordsName(mainName):line.node.projectName;
}

/** The name a single (not grouped) line carries: the project name, with "(removed)" after an archived location. */
export function projectLineLabel(node:Placed):string{
  return node.place?.kind==='removed'?`${node.projectName}${REMOVED_SUFFIX}`:node.projectName;
}

/**
 * Groups project lines (MaterialNode.projects, CompanyLoadGroupNode.projects) under their main project. Entries are in the
 * same order as before, by name with "No project" last; a main project takes the place of its own name.
 */
export function groupByMainProject<N extends Placed>(nodes:readonly N[]):ProjectEntry<N>[]{
  const entries:ProjectEntry<N>[]=[];
  const mains=new Map<string,{label:string;locations:N[];own:N|null}>();
  for(const node of nodes){
    const place=node.place;
    if(!place||place.kind==='removed'){entries.push({kind:'single',key:node.projectKey,label:projectLineLabel(node),node});continue;}
    const main=mains.get(place.mainKey)??{label:place.mainName,locations:[],own:null};
    mains.set(place.mainKey,main);
    if(place.kind==='main_own')main.own=node;else main.locations.push(node);
  }
  for(const [key,main] of mains){
    const locations=[...main.locations].sort((a,b)=>{const left=nocase(a.place!.locationName),right=nocase(b.place!.locationName);return left<right?-1:left>right?1:a.projectKey.localeCompare(b.projectKey);});
    const lines:GroupedLine<N>[]=locations.map(node=>({label:node.place!.locationName,isMainOwn:false,node}));
    if(main.own)lines.push({label:MAIN_OWN_RECORDS_LABEL,isMainOwn:true,node:main.own});
    // One line only (a filter, a drill level or the records themselves show one location or only the own records): it is not
    // the whole project, so it is a single line under its full name, never a "Main project" card or a "Total · <Main>" row.
    if(lines.length===1){const only=lines[0]!;entries.push({kind:'single',key:only.node.projectKey,label:only.isMainOwn?ownRecordsName(main.label):only.node.projectName,node:only.node});continue;}
    entries.push({kind:'main',key,label:main.label,lines});
  }
  const last=(entry:ProjectEntry<N>)=>Number(entry.kind==='single'&&entry.key===NO_PROJECT_KEY);
  return entries.sort((a,b)=>last(a)-last(b)||byLabel(a.label,b.label)||a.key.localeCompare(b.key));
}

const addMeasure=(measure:Measure|null,add:Measure|null):Measure|null=>add?{quantity:clean((measure?.quantity??0)+add.quantity),recordCount:(measure?.recordCount??0)+add.recordCount}:measure;
const sortUnits=<T extends {unitSymbol:string;unitKey:string}>(values:Iterable<T>)=>[...values].sort((a,b)=>byLabel(a.unitSymbol,b.unitSymbol)||a.unitKey.localeCompare(b.unitKey));

/** A main project's figures on Company Totals: the sum of its nested lines, per unit. Value adds priced records only. */
export function sumProjectNodes(nodes:readonly Pick<ProjectNode,'units'|'value'|'inclusion'>[]):{units:UnitMeasures[];value:RecordedValue;inclusion:InclusionCounts}{
  const units=new Map<string,UnitMeasures>();
  let value:RecordedValue={totalCents:null,pricedCount:0,unpricedCount:0};
  let inclusion=emptyInclusion();
  for(const node of nodes){
    for(const unit of node.units){
      const current=units.get(unit.unitKey)??{unitKey:unit.unitKey,unitSymbol:unit.unitSymbol,delivered:null,used:null,transported:null};
      units.set(unit.unitKey,{...current,delivered:addMeasure(current.delivered,unit.delivered),used:addMeasure(current.used,unit.used),transported:addMeasure(current.transported,unit.transported)});
    }
    value={totalCents:node.value.totalCents==null?value.totalCents:(value.totalCents??0)+node.value.totalCents,pricedCount:value.pricedCount+node.value.pricedCount,unpricedCount:value.unpricedCount+node.value.unpricedCount};
    inclusion={total:inclusion.total+node.inclusion.total,included:inclusion.included+node.inclusion.included,inDraft:inclusion.inDraft+node.inclusion.inDraft,open:inclusion.open+node.inclusion.open,includedIn:[...new Set([...inclusion.includedIn,...node.inclusion.includedIn])].sort()};
  }
  return {units:sortUnits(units.values()),value,inclusion};
}

/** A main project's figures on Company Load Totals: the sum of its nested lines (one item), per unit; cancelled loads beside it. */
export function sumLoadProjects(nodes:readonly Pick<CompanyLoadProjectNode,'units'|'loadCount'|'cancelledCount'>[]):{loadCount:number;units:UnitQuantity[];cancelledCount:number}{
  const units=new Map<string,UnitQuantity>();
  let loadCount=0,cancelledCount=0;
  for(const node of nodes){
    loadCount+=node.loadCount;cancelledCount+=node.cancelledCount;
    for(const unit of node.units){const current=units.get(unit.unitKey)??{unitKey:unit.unitKey,unitSymbol:unit.unitSymbol,quantity:0,loadCount:0};units.set(unit.unitKey,{...current,quantity:clean(current.quantity+unit.quantity),loadCount:current.loadCount+unit.loadCount});}
  }
  return {loadCount,units:sortUnits(units.values()),cancelledCount};
}

/**
 * The Project filter's choices (plan item 13: "Project filter on a main = family"). A main project with sub-projects is one
 * choice covering its family, and its own records are a choice of their own ("Main · Main project's own records", the main
 * project's id); each location stays a choice ("Main · Location"); a removed location says so.
 */
export function projectFilterChoices(rows:readonly Placed[]):{id:string;label:string}[]{
  const choices=new Map<string,{id:string;label:string}>();
  for(const row of rows){
    const place=row.place;
    if(place&&place.kind!=='removed'){
      choices.set(familyProjectKey(place.mainKey),{id:familyProjectKey(place.mainKey),label:place.mainName});
      if(place.kind==='location')choices.set(row.projectKey,{id:row.projectKey,label:row.projectName});
      else choices.set(row.projectKey,{id:row.projectKey,label:ownRecordsName(place.mainName)});
      continue;
    }
    choices.set(row.projectKey,{id:row.projectKey,label:projectLineLabel(row)});
  }
  return [...choices.values()];
}
