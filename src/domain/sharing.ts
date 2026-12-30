/** DEC-734: the words of sharing. No screen, storage or network here. The design is output/sharing-mockup.html. */

/** What of the sharing engine the sign and the page look at. */
export type SharingState={
  shares:boolean;working:boolean;waiting:number;refused:number;trouble:string|null;lastSharedAt:string|null;
  /** When the oldest save that is not on the server yet was made. */
  waitingSince:string|null;
};
export type SharingSign={kind:'ok'|'wait'|'you';text:string};

const DAY=24*60*60*1000;
/** Only the person can do something about these. */
const FOR_THE_PERSON:ReadonlySet<string>=new Set(['signed_out','update_app','update_server','compare']);
const waitsTooLong=({waiting,waitingSince}:SharingState,now:Date)=>waiting>0&&waitingSince!==null&&now.getTime()-Date.parse(waitingSince)>=DAY;

/** The small sign at the top of every page. */
export function sharingSign(state:SharingState,now:Date):SharingSign{
  const needs=state.refused+(state.trouble!==null&&FOR_THE_PERSON.has(state.trouble)?1:0);
  if(needs>0)return{kind:'you',text:`Needs you: ${needs}`};
  if(state.waiting>0)return{kind:waitsTooLong(state,now)?'you':'wait',text:`${state.waiting} waiting`};
  if(state.trouble==='offline')return{kind:'wait',text:'No internet'};
  return state.trouble!==null?{kind:'wait',text:'Trying again'}:{kind:'ok',text:'All sent'};
}

const records=(count:number)=>count===1?'1 record is':`${count} records are`;

/** What the Sharing page says about it, in one or two sentences. */
export function sharingMessage(state:SharingState,word:string,now:Date):SharingSign{
  const{waiting,refused,trouble}=state;
  if(trouble==='signed_out')return{kind:'you',text:`Sign in again on this ${word}. Until then nothing is sent and nothing new comes in. ${waiting?`${records(waiting)} safe on this ${word}.`:'Your records are safe here.'}`};
  if(trouble==='update_app')return{kind:'you',text:`This app is older than the server. Update DROMEX on this ${word}. Until then your records wait here, safe.`};
  if(trouble==='update_server')return{kind:'you',text:`The server is older than this app and must be updated. Until then your records wait on this ${word}, safe.`};
  if(trouble==='compare')return{kind:'you',text:`The server has other records than this ${word} knows. Compare them before you go on. Nothing is sent or replaced until then.`};
  if(refused)return{kind:'you',text:`${refused===1?'1 change needs':`${refused} changes need`} your answer. ${waiting?`${records(waiting)} waiting to be sent.`:'All other records were sent.'}`};
  if(waiting){
    const long=waitsTooLong(state,now);
    return{kind:long?'you':'wait',text:`${trouble==='offline'?'No internet. ':''}${records(waiting)} safe on this ${word}. ${waiting===1?'It goes':'They go'} by ${waiting===1?'itself':'themselves'} when the ${trouble==='offline'?'internet is back':'server answers'}.${long?' Something has waited for more than a day: connect this device to the internet.':''}`};
  }
  if(trouble==='offline')return{kind:'wait',text:`No internet. Everything on this ${word} was sent before.`};
  if(trouble!==null)return{kind:'wait',text:'The server gave an answer this app does not understand. DROMEX tries again by itself.'};
  return{kind:'ok',text:`Everything on this ${word} is on the server, and everything new is here.`};
}

// Questions

export type WaitingSave={id:string;madeAt:string;title:string};
/**
 * - `theirs`: this save is left out, and what is on the server stays.
 * - `mine`: this save goes again and takes the place of what is there.
 * - `same`: the record added here is the one that is there already. What belongs to it moves over.
 * - `corrected`: the person typed another name or plate.
 * - `another`: two records got the same number. Both stay, and the one from this device gets a new one (OQ-216).
 * - `in_advance`: the money is kept, without counting it for the record that was already paid.
 */
export type SharingChoice='theirs'|'mine'|'same'|'corrected'|'another'|'in_advance';
export type SharingQuestion={
  id:string;
  about:'changed_twice'|'added_twice'|'number_taken'|'name_taken'|'paid_twice'|'still_paid'|'needs_another'|'not_possible';
  /** The table, for words that differ by kind of record. */
  table:string;title:string;madeAt:string;
  differences:Array<{label:string;server:string;mine:string}>;
  choices:SharingChoice[];
  /** What only one record may have, and the person can type anew. */
  correct:{label:string;value:string}|null;
  /** The record on the server this is about, and what else waits for the answer. */
  other:string|null;held:number;
  /** With `number_taken`: a word for the record in the middle of a sentence, and which one of this device it is. */
  thing?:string;recordId?:string;
};
export type SharingAnswer={choice:SharingChoice;/** With `corrected`. */text?:string};

// Records in words

export type Cell=string|number|null;
export type RecordRow=Readonly<Record<string,Cell>>;

const money=(cents:Cell|undefined)=>typeof cents==='number'?`$${(cents/100).toFixed(2)}`:null;
const amount=(value:Cell|undefined,unit:Cell|undefined)=>typeof value==='number'?`${Number(value.toFixed(3))}${unit?` ${unit}`:''}`:null;
const word=(value:Cell|undefined,words:Readonly<Record<string,string>>)=>words[String(value)]??null;

/** What each kind of record is called in the app, and what tells one from another. */
const KINDS:Readonly<Record<string,readonly [name:string,tells?:(row:RecordRow)=>Array<Cell|undefined>]>>={
  loads:['Load',row=>[row.load_number,row.item_name,amount(row.billed_quantity??row.direct_quantity,row.output_unit_symbol??row.direct_unit_symbol)]],
  quarry_purchases:['Supplier Load',row=>[row.item_name,amount(row.quantity_cubic_metres,row.unit_symbol)]],
  fuel_movements:['Fuel',row=>[word(row.movement_type,{fill:'fill',delivery:'delivery',gauge:'reading'}),row.equipment_name??row.supplier_name,amount(row.litres,'L')]],
  fuel_batches:['Diesel batch',row=>[row.batch_number]],
  bitumen_batches:['Bitumen batch',row=>[row.batch_number,amount(row.delivered_kg,'kg')]],
  bitumen_fills:['Bitumen fill',row=>[row.truck_name,amount(row.total_kg,'kg')]],
  bitumen_adjustments:['Bitumen measurement',row=>[amount(row.kg,'kg')]],
  stock_batches:['Stock batch',row=>[row.batch_number,row.quantity]],
  stock_items:['Stock item',row=>[row.item_name]],
  batch_closures:['Closed batch',row=>[row.closed_on]],
  payment_entries:['Payment',row=>[money(row.amount_usd_cents),row.payment_date]],
  account_payments:['Payment',row=>[money(row.amount_usd_cents),row.party_name]],
  opening_balances:['Opening balance',row=>[row.party_name,money(row.original_amount_usd_cents)]],
  business_documents:['Document',row=>[word(row.kind,{customer_invoice:'Invoice',customer_statement:'Statement',supplier_bill:'Bill',supplier_statement:'Statement'}),row.party_name]],
  quick_text_documents:['Quick Text',row=>[row.title]],
  daily_project_reports:['Daily Report',row=>[row.work_date]],
  daily_attendance:['Attendance',row=>[row.subject_name,row.work_date]],
  waste_dumps:['Waste dump',row=>[row.material_type,row.work_date]],
  projects:['Project',row=>[row.name]],project_issues:['Issue',row=>[row.title]],schedule_tasks:['Scheduled work',row=>[row.title]],
  truck_profiles:['Truck',row=>[row.plate?`plate ${row.plate}`:null]],machine_profiles:['Machine',row=>[row.name]],driver_profiles:['Person',row=>[row.name]],
  customers:['Customer',row=>[row.name]],suppliers:['Supplier',row=>[row.name]],catalog_items:['Item',row=>[row.name]],categories:['Category',row=>[row.name]],
  measurement_units:['Unit',row=>[row.name]],conversion_options:['Conversion',row=>[row.name]],company_sites:['Company site',row=>[row.name]],
  fuel_stations:['Fuel station',row=>[row.name]],supervisors:['Supervisor',row=>[row.name]],document_signers:['Signer',row=>[row.name]],consulting_agencies:['Consulting agency',row=>[row.name_en]],
  load_number_series:['Load number series',row=>[row.display_name]],bitumen_grades:['Bitumen grade',row=>[row.name]],custom_directories:['Directory',row=>[row.name]],custom_directory_entries:['Directory entry',row=>[row.name]],
  company_settings:['Company settings'],project_company_profile:['Project Company'],tax_settings:['VAT setting'],steel_settings:['Steel settings'],bitumen_settings:['Bitumen settings'],
  fuel_batch_settings:['Diesel settings'],business_document_settings:['Invoice settings'],party_billing_contacts:['Billing contact',row=>[row.billing_name]],
  contract_items:['Quantity Target',row=>[row.name]],contract_whole_targets:['Quantity Target',row=>[row.name]],contract_item_site_entries:['Quantity entry',row=>[row.amount]],contract_item_adjustments:['Quantity correction',row=>[row.amount]],
  walls:['Wall',row=>[row.name]],wall_bases:['Wall base',row=>[row.reference]],foundations:['Foundation',row=>[row.reference]],construction_sections:['Section',row=>[row.name]],construction_lifts:['Lift',row=>[row.reference]],
  wall_consumptions:['Wall material',row=>[row.material_type,row.used_on]],wall_base_composition_records:['Wall base material',row=>[row.recorded_on]],foundation_composition_records:['Foundation material',row=>[row.recorded_on]],wall_concrete_purposes:['Concrete purpose',row=>[row.label]],
  pavement_calculations:['Pavement calculation',row=>[row.name]],waste_counter_presets:['Waste counter',row=>[row.material_type]],bitumen_item_rules:['Bitumen mix rule'],stock_rules:['Stock mix rule',row=>[row.load_item_name]],
};
/** A save touches more than one table. This is what it was about: the first of these that is in it. */
const MAIN=Object.keys(KINDS);
const PARTS:Readonly<Record<string,string>>={bitumen_use:'Bitumen moved',stock_use:'Stock used',wall_layers:'Wall layers',contract_item_materials:'Materials',daily_attendance_places:'Places',business_document_records:'Records in it',bitumen_fill_portions:'Batches it took from'};

const spoken=(name:string)=>{const text=name.replace(/_(en|usd_cents|basis_points|kg_m2|kg_m3|t_m3|m3|m2|m|mm|kg|usd|json|uri|profile)$/g,'').replace(/^is_/,'').replace(/^contract_item/,'Quantity_Target').replace(/_ar$/,'_(Arabic)').replace(/_/g,' ').trim();return(text.charAt(0).toUpperCase()+text.slice(1)).replace(/\bvat\b/i,'VAT');};
export const kindOf=(table:string)=>KINDS[table]?.[0]??PARTS[table]??spoken(table).replace(/ies$/,'y').replace(/s$/,'');

export function detailsOf(table:string,row:RecordRow):string[]{
  return(KINDS[table]?.[1]?.(row)??[]).filter((value):value is string|number=>value!==null&&value!==undefined&&value!=='').map(value=>typeof value==='string'&&/^\d{4}-\d\d-\d\d$/.test(value)?dayInWords(value):String(value));
}
/** What a person calls a record that has a number, in the middle of a sentence. */
export function thingOf(table:string,row:RecordRow):string{
  if(table==='business_documents')return({customer_invoice:'invoice',supplier_bill:'bill'} as Record<string,string>)[String(row.kind)]??'statement';
  if(table==='quick_text_documents')return'text';
  return table.endsWith('_batches')?'batch':kindOf(table).toLowerCase();
}
/** What was added says more than what changed along with it: a payment, and not the load that is paid now. */
export const mainOf=<T extends {table:string;added?:unknown[]}>(rows:readonly T[]):T|undefined=>[...rows].sort((one,other)=>place(one)-place(other))[0];
const place=({table,added}:{table:string;added?:unknown[]})=>{const at=MAIN.indexOf(table);return at<0?2*MAIN.length:at+(added?.length?0:MAIN.length);};

const MONTHS=['January','February','March','April','May','June','July','August','September','October','November','December'];
export function dayInWords(day:string):string{const [year,month,date]=day.split('-').map(Number);return`${date} ${MONTHS[(month??1)-1]} ${year}`;}
export function timeInWords(moment:string,now:Date):string{
  const at=new Date(moment),two=(value:number)=>String(value).padStart(2,'0'),clock=`${two(at.getHours())}:${two(at.getMinutes())}`;
  return at.toDateString()===now.toDateString()?clock:`${at.getDate()} ${MONTHS[at.getMonth()]} ${clock}`;
}

/** at 20:18, or on 24 December at 20:18; for the middle of a sentence. */
export function whenInWords(moment:string,now:Date):string{
  const words=timeInWords(moment,now),day=words.lastIndexOf(' ');
  return day<0?`at ${words}`:`on ${words.slice(0,day)} at ${words.slice(day+1)}`;
}

/** What nobody typed and nobody misses in a comparison. */
const UNSEEN=/^(id|created_at|updated_at|entered_at|sequence|next_number|payment_status|transaction_number|role_history_json|details_json|legacy_\w+|.*_key|.*history_json)$/;
const LABELS:Readonly<Record<string,string>>={plate:'Plate',make_model:'Make / model',owner_name:'Owner / company',tax_vat_number:'Tax / VAT number',kg:'Kilograms',vat_rate_basis_points:'VAT rate',converted_quantity:'Quantity',billed_quantity:'Quantity billed',quantity_cubic_metres:'Quantity',unit_price_usd_cents:'Price',price_usd_cents:'Price',price_per_litre_usd_cents:'Price per litre',final_total_usd_cents:'Total',confirmed_at:'Date and time',is_active:'In use',is_archived:'Archived',workers_json:'Workers',photos_json:'Photos'};

/** The app keeps these amounts more than once in a record. The first one is shown, and another one only when it says something else. */
const SAME_AMOUNT:readonly(readonly string[])[]=[['converted_quantity','billed_quantity','direct_quantity'],['final_total_usd_cents','subtotal_usd_cents']];
/** The columns in which two versions of a record are different, as a person would say it. */
export function differencesOf(server:RecordRow,mine:RecordRow):Array<{column:string;label:string}>{
  const different=Object.keys(mine).filter(column=>!UNSEEN.test(column)&&(server[column]??null)!==(mine[column]??null));
  const said=(column:string)=>{const group=SAME_AMOUNT.find(names=>names.includes(column)),first=group?.[0];return first!==undefined&&first!==column&&different.includes(first)&&server[first]===server[column]&&mine[first]===mine[column];};
  // A name next to an ID says the same thing twice.
  return different.filter(column=>!said(column)).filter(column=>!(column.endsWith('_id')&&different.some(other=>other===column.replace(/(_profile)?_id$/,'_name'))))
    .map(column=>({column,label:LABELS[column]??spoken(column.replace(/_id$/,''))}));
}
/** Null: the value points to another record, whose name has to be looked up. */
export function valueInWords(column:string,value:Cell):string|null{
  if(value===null||value==='')return'Empty';
  if(column.endsWith('_usd_cents'))return column.startsWith('price_per')?`$${(Number(value)/100).toFixed(5).replace(/(\.\d\d\d*?)0+$/,'$1')}`:money(Number(value));
  if(column.endsWith('_basis_points'))return`${Number(value)/100}%`;
  if(/^(is|show)_|_(enabled|override|required)$/.test(column)&&(value===0||value===1))return value===1?'Yes':'No';
  if(column.endsWith('_json')){try{const read:unknown=JSON.parse(String(value));return Array.isArray(read)?read.length===0?'None':read.every(each=>typeof each==='string'&&each.length<60)?read.join(', '):`${read.length} in the list`:'Filled in';}catch{return'Filled in';}}
  if(typeof value==='string'&&/^\d{4}-\d\d-\d\d$/.test(value))return dayInWords(value);
  if(typeof value==='string'&&/^\d{4}-\d\d-\d\dT/.test(value)){const at=new Date(value);return`${at.getDate()} ${MONTHS[at.getMonth()]} ${at.getFullYear()}, ${String(at.getHours()).padStart(2,'0')}:${String(at.getMinutes()).padStart(2,'0')}`;}
  if(column.endsWith('_id'))return null;
  return String(value);
}

/** "3 photos on Owner phone · 1 photo on Office laptop". Null: there are none. */
export function photosElsewhereText(found:readonly{count:number;place:string|null}[]):string|null{
  return found.length?found.map(({count,place})=>`${count} photo${count===1?'':'s'} on ${place??'the phone whose backup was brought in'}`).join(' · '):null;
}
