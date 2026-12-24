import type {SQLiteDatabase} from 'expo-sqlite';

import type {FuelType} from '../../domain/fuel';
import type {ConstructionTotal,DeliveryTotal,FuelTotal,ProjectFuelFill,ProjectTotalsData,UsageMovement,UsageTotal} from '../../domain/projectTotals';
import {wallMaterialLabels} from '../../domain/walls';
import {projectScopeSql,type ProjectScope} from './projectPlace';
import type {ContributingRecord,ContributingRecordQuery,ProjectTotalsRepository,TotalsDateRange} from './ProjectTotalsRepository';

/**
 * DEC-481. Project Totals, computed by grouped SQL over the canonical tables:
 *
 * - Supplier deliveries: quarry_purchases, Active only, by delivery date.
 * - Company deliveries: loads (receipts), Active and not archived, the receipt's billed quantity in its own
 *   unit (the direct unit, or the conversion's output unit), by confirmation date.
 * - Recorded usage: each Daily Report's saved material lines (Used or Transported), by work date.
 * - Fuel: Active equipment fills whose destination is this project, by fill date.
 * - Construction: wall consumption records by used-on date; Lift actual Stone and actual Ready Mix by
 *   their own phase dates (estimates are never counted); legacy foundation material records by their
 *   consumption date.
 *
 * Grouping keys are stable ids ("id:<item>", unit ids); a normalized name or a unit symbol is used only
 * for a legacy row that has no id. Names come from the current catalog or supplier record when it still
 * exists -- archived included -- otherwise from the record's own snapshot.
 *
 * Step D (D4). Every method takes an optional `scope`: 'own' (the default, today's behaviour) is the project's own records;
 * 'family' is the main project and its non-archived sub-projects (R1, projectScopeSql). In 'family' scope every row is also
 * grouped by, and carries, its own `projectId`, so each record is counted once, in its own location, and the rows of the
 * locations add up to the whole (R2, R3). In 'own' scope the rows are exactly as before (no `projectId`).
 */
type Row=Record<string,unknown>;
const text=(value:unknown)=>typeof value==='string'?value:value==null?'':String(value);
const number=(value:unknown)=>Math.round(Number(value??0)*1e6)/1e6;
const symbols:Record<string,string>={m3:'m³',tonnes:'t',litres:'L',kg:'kg',bag:'bag'};

/** "(? = '' OR expr >= ?) AND (? = '' OR expr <= ?)" plus its four parameters. */
function within(expression:string,range:TotalsDateRange):[string,string[]]{
  return [`(? = '' OR ${expression} >= ?) AND (? = '' OR ${expression} <= ?)`,[range.fromDate,range.fromDate,range.toDate,range.toDate]];
}
/** A stable-id key where one exists, otherwise a normalized legacy name. */
const keyOf=(idColumn:string,nameColumn:string)=>`CASE WHEN ${idColumn} IS NOT NULL THEN 'id:' || ${idColumn} ELSE 'name:' || lower(trim(${nameColumn})) END`;
/** Turns a key back into a WHERE condition on the same columns. */
function matchKey(key:string,idColumn:string,nameColumn:string):[string,string[]]{
  if(key.startsWith('id:'))return [`${idColumn} = ?`,[key.slice(3)]];
  return [`${idColumn} IS NULL AND lower(trim(${nameColumn})) = ?`,[key.startsWith('name:')?key.slice(5):key]];
}
function matchUnit(key:string,idExpression:string,symbolExpression:string):[string,string[]]{
  if(key.startsWith('symbol:'))return [`${idExpression} IS NULL AND ${symbolExpression} = ?`,[key.slice(7)]];
  return [`${idExpression} = ?`,[key]];
}
/** R1: the project condition on `column` and its parameters, for the chosen scope. */
function scoped(column:string,projectId:string,scope:ProjectScope):[string,string[]]{
  const condition=projectScopeSql(column,projectId,scope);
  return [condition.sql,condition.params];
}
/** In 'family' scope: the extra SELECT column and GROUP BY term that keep each location's rows apart. Nothing in 'own' scope. */
function perProject(column:string,scope:ProjectScope):{select:string;group:string}{
  return scope==='family'?{select:`, ${column} project_id`,group:`, ${column}`}:{select:'',group:''};
}
/** The row's own project, only in 'family' scope, so 'own' rows stay exactly as they were. */
const projectOf=(row:Row,scope:ProjectScope):{projectId?:string}=>scope==='family'?{projectId:text(row.project_id)}:{};

// Phase 2. A direct load that used a conversion is counted in the conversion's output unit, like a weighbridge load.
const LOAD_UNIT="CASE WHEN l.quantity_method = 'direct' AND COALESCE(l.conversion_rule,'Entered directly') = 'Entered directly' THEN l.direct_unit_id ELSE c.output_unit_id END";
const MATERIALS="json_each(CASE WHEN json_valid(r.materials_json) AND json_type(r.materials_json) = 'array' THEN r.materials_json ELSE '[]' END)";
const MATERIAL_OK="json_extract(m.value,'$.movement') IN ('used','transported') AND json_type(m.value,'$.quantity') IN ('integer','real')";

export class SqliteProjectTotalsRepository implements ProjectTotalsRepository{
  constructor(private readonly db:SQLiteDatabase){}

  async getProjectTotals(projectId:string,range:TotalsDateRange,scope:ProjectScope='own'):Promise<ProjectTotalsData>{
    const [deliveries,usage,fuel,construction]=await Promise.all([this.deliveries(projectId,range,scope),this.usage(projectId,range,scope),this.fuel(projectId,range,scope),this.construction(projectId,range,scope)]);
    return {deliveries,usage,fuel,construction};
  }

  private async deliveries(projectId:string,range:TotalsDateRange,scope:ProjectScope):Promise<DeliveryTotal[]>{
    const [supplierDates,supplierParams]=within("date(q.confirmed_at,'localtime')",range);
    const [supplierProject,supplierProjectParams]=scoped('q.project_id',projectId,scope);
    const supplierBy=perProject('q.project_id',scope);
    const supplierRows=await this.db.getAllAsync<Row>(`SELECT ${keyOf('q.item_id','q.item_name')} item_key, COALESCE(MAX(ci.name), MAX(q.item_name)) item_name,
        ${keyOf('q.supplier_id','q.supplier_name')} supplier_key, COALESCE(MAX(s.name), MAX(q.supplier_name)) supplier_name,
        COALESCE(q.unit_id, 'symbol:' || COALESCE(q.unit_symbol,'m³')) unit_key, MAX(COALESCE(q.unit_symbol,'m³')) unit_symbol,
        SUM(q.quantity_cubic_metres) quantity, COUNT(*) record_count${supplierBy.select}
      FROM quarry_purchases q LEFT JOIN catalog_items ci ON ci.id = q.item_id LEFT JOIN suppliers s ON s.id = q.supplier_id
      WHERE ${supplierProject} AND q.status = 'Active' AND ${supplierDates}
      GROUP BY item_key, supplier_key, unit_key${supplierBy.group}`,...supplierProjectParams,...supplierParams);
    const [loadDates,loadParams]=within("date(l.confirmed_at,'localtime')",range);
    const [loadProject,loadProjectParams]=scoped('l.project_id',projectId,scope);
    const loadBy=perProject('l.project_id',scope);
    const companyRows=await this.db.getAllAsync<Row>(`SELECT ${keyOf('l.item_id','l.item_name')} item_key, COALESCE(MAX(ci.name), MAX(l.item_name)) item_name,
        COALESCE(${LOAD_UNIT}, 'symbol:' || l.output_unit_symbol) unit_key, MAX(l.output_unit_symbol) unit_symbol,
        COALESCE((SELECT NULLIF(trim(cs.company_name),'') FROM company_settings cs WHERE cs.id = 'company'), NULLIF(trim(MAX(l.company_name)),'')) supplier_name,
        SUM(l.billed_quantity) quantity, COUNT(*) record_count${loadBy.select}
      FROM loads l LEFT JOIN conversion_options c ON c.id = l.conversion_id LEFT JOIN catalog_items ci ON ci.id = l.item_id
      WHERE ${loadProject} AND l.status = 'Active' AND l.is_archived = 0 AND ${loadDates}
      GROUP BY item_key, unit_key${loadBy.group}`,...loadProjectParams,...loadParams);
    return [
      ...supplierRows.map((row):DeliveryTotal=>({source:'supplier_delivery',itemKey:text(row.item_key),itemName:text(row.item_name),supplierKey:text(row.supplier_key),supplierName:text(row.supplier_name),unitKey:text(row.unit_key),unitSymbol:text(row.unit_symbol),quantity:number(row.quantity),recordCount:Number(row.record_count),...projectOf(row,scope)})),
      ...companyRows.map((row):DeliveryTotal=>({source:'company_delivery',itemKey:text(row.item_key),itemName:text(row.item_name),supplierKey:'company',supplierName:text(row.supplier_name)||'Company deliveries',unitKey:text(row.unit_key),unitSymbol:text(row.unit_symbol),quantity:number(row.quantity),recordCount:Number(row.record_count),...projectOf(row,scope)})),
    ];
  }

  private async usage(projectId:string,range:TotalsDateRange,scope:ProjectScope):Promise<UsageTotal[]>{
    const [dates,params]=within('r.work_date',range);
    const [project,projectParams]=scoped('r.project_id',projectId,scope);
    const by=perProject('r.project_id',scope);
    const rows=await this.db.getAllAsync<Row>(`SELECT json_extract(m.value,'$.movement') movement,
        ${keyOf("json_extract(m.value,'$.itemId')","json_extract(m.value,'$.itemName')")} item_key,
        COALESCE(MAX(ci.name), MAX(json_extract(m.value,'$.itemName'))) item_name,
        COALESCE(json_extract(m.value,'$.unitId'), 'symbol:' || json_extract(m.value,'$.unitSymbol')) unit_key,
        MAX(json_extract(m.value,'$.unitSymbol')) unit_symbol,
        SUM(json_extract(m.value,'$.quantity')) quantity, COUNT(*) record_count${by.select}
      FROM daily_project_reports r JOIN ${MATERIALS} m LEFT JOIN catalog_items ci ON ci.id = json_extract(m.value,'$.itemId')
      WHERE ${project} AND ${dates} AND ${MATERIAL_OK}
      GROUP BY movement, item_key, unit_key${by.group}`,...projectParams,...params);
    return rows.map(row=>({movement:text(row.movement) as UsageMovement,itemKey:text(row.item_key),itemName:text(row.item_name),unitKey:text(row.unit_key),unitSymbol:text(row.unit_symbol),quantity:number(row.quantity),recordCount:Number(row.record_count),...projectOf(row,scope)}));
  }

  private async fuel(projectId:string,range:TotalsDateRange,scope:ProjectScope):Promise<FuelTotal[]>{
    const [dates,params]=within("date(confirmed_at,'localtime')",range);
    const [project,projectParams]=scoped('project_id',projectId,scope);
    const by=perProject('project_id',scope);
    const rows=await this.db.getAllAsync<Row>(`SELECT fuel_type, COALESCE(equipment_name,'Unknown equipment') equipment_name, SUM(litres) litres, COUNT(*) record_count${by.select}
      FROM fuel_movements WHERE ${project} AND movement_type = 'fill' AND status = 'Active' AND ${dates}
      GROUP BY fuel_type, COALESCE(equipment_name,'Unknown equipment')${by.group}`,...projectParams,...params);
    return rows.map(row=>({fuelType:text(row.fuel_type) as FuelType,equipmentName:text(row.equipment_name),litres:number(row.litres),recordCount:Number(row.record_count),...projectOf(row,scope)}));
  }

  private async construction(projectId:string,range:TotalsDateRange,scope:ProjectScope):Promise<ConstructionTotal[]>{
    // Wall consumption records: one grouped query per recorded measure, each in its own recorded unit.
    const wallMeasures:{key:string;label:string;quantity:string;unit:string}[]=[
      {key:'ready_mix',label:wallMaterialLabels.ready_mix,quantity:"CASE WHEN wc.material_type = 'ready_mix' THEN wc.finished_volume_m3 END",unit:"'m3'"},
      {key:'site_mix',label:wallMaterialLabels.site_mix,quantity:"CASE WHEN wc.material_type = 'site_mix' THEN wc.finished_volume_m3 END",unit:"'m3'"},
      {key:'stone',label:wallMaterialLabels.stone,quantity:'wc.stone_quantity',unit:'wc.stone_unit'},
      {key:'rebar',label:wallMaterialLabels.rebar,quantity:'wc.total_rebar_kg',unit:"'kg'"},
      {key:'cement',label:'Cement (site mix)',quantity:'wc.cement_bags',unit:"'bag'"},
      {key:'sand',label:'Sand (site mix)',quantity:'wc.sand_quantity',unit:'wc.sand_unit'},
      {key:'gravel',label:'Gravel (site mix)',quantity:'wc.gravel_quantity',unit:'wc.gravel_unit'},
      {key:'water',label:'Water (site mix)',quantity:'wc.water_litres',unit:"'litres'"},
      {key:'admixture',label:'Admixture (site mix)',quantity:'wc.admixture_quantity',unit:'wc.admixture_unit'},
    ];
    const results:ConstructionTotal[]=[];
    const push=(rows:Row[],source:ConstructionTotal['source'],key:string,label:string)=>{for(const row of rows){const unit=text(row.unit);if(!unit)continue;results.push({source,materialKey:key,materialLabel:label,unitKey:unit,unitSymbol:symbols[unit]??unit,quantity:number(row.quantity),recordCount:Number(row.record_count),...projectOf(row,scope)});}};
    const [wallDates,wallParams]=within('wc.used_on',range);
    const [wallProject,wallProjectParams]=scoped('w.project_id',projectId,scope);
    const wallBy=perProject('w.project_id',scope);
    for(const measure of wallMeasures){
      const rows=await this.db.getAllAsync<Row>(`SELECT ${measure.unit} unit, SUM(${measure.quantity}) quantity, COUNT(*) record_count${wallBy.select}
        FROM wall_consumptions wc JOIN walls w ON w.id = wc.wall_id
        WHERE ${wallProject} AND ${measure.quantity} IS NOT NULL AND ${wallDates} GROUP BY unit${wallBy.group}`,...wallProjectParams,...wallParams);
      push(rows,'wall_consumption',measure.key,measure.label);
    }
    // A Lift belongs to its wall's project, or to its foundation's when it has no wall: one derived column, so the scope helper applies.
    const lifts=(quantity:string,day:string)=>`(SELECT ${quantity} quantity, ${day} work_day, COALESCE(w.project_id, f.project_id) lift_project_id
      FROM construction_lifts cl LEFT JOIN walls w ON w.id = cl.wall_id LEFT JOIN foundations f ON f.id = cl.foundation_id) x`;
    const [liftProject,liftProjectParams]=scoped('x.lift_project_id',projectId,scope);
    const liftBy=perProject('x.lift_project_id',scope);
    const groupLifts=liftBy.group?` GROUP BY ${liftBy.group.slice(2)}`:'';
    const [stoneDates,stoneParams]=within('x.work_day',range);
    push(await this.db.getAllAsync<Row>(`SELECT 'm3' unit, SUM(x.quantity) quantity, COUNT(*) record_count${liftBy.select}
      FROM ${lifts('cl.stone_actual_quantity_m3','cl.stone_work_date')}
      WHERE ${liftProject} AND x.quantity IS NOT NULL AND ${stoneDates}${groupLifts} HAVING COUNT(*) > 0`,...liftProjectParams,...stoneParams),'lift_stone','stone',wallMaterialLabels.stone);
    const [concreteDates,concreteParams]=within('x.work_day',range);
    push(await this.db.getAllAsync<Row>(`SELECT 'm3' unit, SUM(x.quantity) quantity, COUNT(*) record_count${liftBy.select}
      FROM ${lifts('cl.concrete_actual_ready_mix_m3','cl.concrete_work_date')}
      WHERE ${liftProject} AND x.quantity IS NOT NULL AND ${concreteDates}${groupLifts} HAVING COUNT(*) > 0`,...liftProjectParams,...concreteParams),'lift_ready_mix','ready_mix',wallMaterialLabels.ready_mix);
    const [legacyDates,legacyParams]=within('consumption_date',range);
    const [legacyProject,legacyProjectParams]=scoped('project_id',projectId,scope);
    const legacyBy=perProject('project_id',scope);
    const legacy=await this.db.getAllAsync<Row>(`SELECT material_type, quantity_unit unit, SUM(quantity) quantity, COUNT(*) record_count${legacyBy.select} FROM foundations
      WHERE ${legacyProject} AND material_type IS NOT NULL AND quantity IS NOT NULL AND quantity_unit IS NOT NULL AND ${legacyDates}
      GROUP BY material_type, quantity_unit${legacyBy.group}`,...legacyProjectParams,...legacyParams);
    for(const row of legacy){const key=text(row.material_type) as keyof typeof wallMaterialLabels;push([row],'foundation_legacy',key,wallMaterialLabels[key]??key);}
    return results;
  }

  async listFuelFills(projectId:string,range:TotalsDateRange,scope:ProjectScope='own'):Promise<ProjectFuelFill[]>{
    const [dates,params]=within("date(confirmed_at,'localtime')",range);
    const [project,projectParams]=scoped('project_id',projectId,scope);
    const rows=await this.db.getAllAsync<Row>(`SELECT id, project_id, confirmed_at, COALESCE(equipment_name,'Unknown equipment') equipment_name, fuel_type, litres, price_per_litre_usd_cents, consumption_cost_usd_cents
      FROM fuel_movements WHERE ${project} AND movement_type = 'fill' AND status = 'Active' AND ${dates} ORDER BY confirmed_at, id`,...projectParams,...params);
    return rows.map(row=>({id:text(row.id),confirmedAt:text(row.confirmed_at),equipmentName:text(row.equipment_name),fuelType:text(row.fuel_type) as FuelType,litres:number(row.litres),
      pricePerLitreCents:row.price_per_litre_usd_cents==null?null:Number(row.price_per_litre_usd_cents),costCents:row.consumption_cost_usd_cents==null?null:Number(row.consumption_cost_usd_cents),...projectOf(row,scope)}));
  }

  async listContributingRecords(projectId:string,query:ContributingRecordQuery,limit=100,scope:ProjectScope='own'):Promise<ContributingRecord[]>{
    if(query.kind==='usage'){
      const [dates,dateParams]=within('r.work_date',query);
      const [item,itemParams]=matchKey(query.itemKey,"json_extract(m.value,'$.itemId')","json_extract(m.value,'$.itemName')");
      const [unit,unitParams]=matchUnit(query.unitKey,"json_extract(m.value,'$.unitId')","json_extract(m.value,'$.unitSymbol')");
      const [project,projectParams]=scoped('r.project_id',projectId,scope);
      const rows=await this.db.getAllAsync<Row>(`SELECT r.id, r.work_date, SUM(json_extract(m.value,'$.quantity')) quantity, MAX(json_extract(m.value,'$.unitSymbol')) unit_symbol
        FROM daily_project_reports r JOIN ${MATERIALS} m
        WHERE ${project} AND ${dates} AND ${MATERIAL_OK} AND json_extract(m.value,'$.movement') = ? AND ${item} AND ${unit}
        GROUP BY r.id ORDER BY r.work_date DESC LIMIT ?`,...projectParams,...dateParams,query.movement,...itemParams,...unitParams,limit);
      return rows.map(row=>({id:text(row.id),reference:'Daily Report',date:text(row.work_date),party:null,quantity:number(row.quantity),unitSymbol:text(row.unit_symbol),source:'report_material'}));
    }
    const records:ContributingRecord[]=[];
    if(query.source!=='company_delivery'&&query.supplierKey!=='company'){
      const [dates,dateParams]=within("date(q.confirmed_at,'localtime')",query);
      const [item,itemParams]=matchKey(query.itemKey,'q.item_id','q.item_name');
      const [unit,unitParams]=matchUnit(query.unitKey,'q.unit_id',"COALESCE(q.unit_symbol,'m³')");
      const [supplier,supplierParams]=query.supplierKey?matchKey(query.supplierKey,'q.supplier_id','q.supplier_name'):['1 = 1',[]];
      const [project,projectParams]=scoped('q.project_id',projectId,scope);
      const rows=await this.db.getAllAsync<Row>(`SELECT q.id, q.purchase_number, q.confirmed_at, date(q.confirmed_at,'localtime') day, q.supplier_name, q.quantity_cubic_metres, COALESCE(q.unit_symbol,'m³') unit_symbol
        FROM quarry_purchases q WHERE ${project} AND q.status = 'Active' AND ${dates} AND ${item} AND ${unit} AND ${supplier}
        ORDER BY q.confirmed_at DESC LIMIT ?`,...projectParams,...dateParams,...itemParams,...unitParams,...supplierParams,limit);
      records.push(...rows.map((row):ContributingRecord=>({id:text(row.id),reference:text(row.purchase_number),date:text(row.day),party:text(row.supplier_name),quantity:number(row.quantity_cubic_metres),unitSymbol:text(row.unit_symbol),source:'supplier_delivery'})));
    }
    if(query.source!=='supplier_delivery'&&(!query.supplierKey||query.supplierKey==='company')){
      const [dates,dateParams]=within("date(l.confirmed_at,'localtime')",query);
      const [item,itemParams]=matchKey(query.itemKey,'l.item_id','l.item_name');
      const [unit,unitParams]=matchUnit(query.unitKey,LOAD_UNIT,'l.output_unit_symbol');
      const [project,projectParams]=scoped('l.project_id',projectId,scope);
      const rows=await this.db.getAllAsync<Row>(`SELECT l.id, l.transaction_number, l.confirmed_at, date(l.confirmed_at,'localtime') day, l.driver_name, l.billed_quantity, l.output_unit_symbol
        FROM loads l LEFT JOIN conversion_options c ON c.id = l.conversion_id
        WHERE ${project} AND l.status = 'Active' AND l.is_archived = 0 AND ${dates} AND ${item} AND ${unit}
        ORDER BY l.confirmed_at DESC LIMIT ?`,...projectParams,...dateParams,...itemParams,...unitParams,limit);
      records.push(...rows.map((row):ContributingRecord=>({id:text(row.id),reference:text(row.transaction_number),date:text(row.day),party:text(row.driver_name),quantity:number(row.billed_quantity),unitSymbol:text(row.output_unit_symbol),source:'company_delivery'})));
    }
    return records.sort((a,b)=>b.date.localeCompare(a.date)||b.reference.localeCompare(a.reference,undefined,{numeric:true})).slice(0,limit);
  }
}
