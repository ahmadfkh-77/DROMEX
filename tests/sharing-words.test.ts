import {describe,expect,it} from 'vitest';
import {detailsOf,differencesOf,kindOf,mainOf,sharingMessage,sharingSign,timeInWords,valueInWords,type SharingState} from '../src/domain/sharing';
import {inWords,referenceOf,waitingNumber} from '../src/domain/waitingNumber';

const NOW=new Date('2026-12-24T20:18:00');
const state=(change:Partial<SharingState>={}):SharingState=>({shares:true,working:false,waiting:0,refused:0,trouble:null,lastSharedAt:null,waitingSince:null,...change});

describe('the sign at the top (DEC-734)',()=>{
  it('says in a few words whether something is to do',()=>{
    const sign=(change:Partial<SharingState>)=>sharingSign(state(change),NOW);
    expect(sign({})).toEqual({kind:'ok',text:'All sent'});
    expect(sign({trouble:'offline'})).toEqual({kind:'wait',text:'No internet'});
    expect(sign({trouble:'mistake'})).toEqual({kind:'wait',text:'Trying again'});
    expect(sign({waiting:3,trouble:'offline',waitingSince:'2026-12-24T17:00:00.000Z'})).toEqual({kind:'wait',text:'3 waiting'});
    // A question comes before everything else, also without internet.
    expect(sign({waiting:3,refused:1,trouble:'offline'})).toEqual({kind:'you',text:'Needs you: 1'});
    for(const trouble of ['signed_out','update_app','update_server','compare'])expect(sign({trouble})).toEqual({kind:'you',text:'Needs you: 1'});
    expect(sign({trouble:'signed_out',refused:2})).toEqual({kind:'you',text:'Needs you: 3'});
  });
  it('turns red when something waits for more than a day',()=>{
    const since=(hours:number)=>new Date(NOW.getTime()-hours*3_600_000).toISOString();
    expect(sharingSign(state({waiting:2,waitingSince:since(23)}),NOW).kind).toBe('wait');
    expect(sharingSign(state({waiting:2,waitingSince:since(25)}),NOW)).toEqual({kind:'you',text:'2 waiting'});
    expect(sharingMessage(state({waiting:2,waitingSince:since(25)}),'phone',NOW)).toMatchObject({kind:'you',text:expect.stringContaining('more than a day')});
  });
});

describe('the Sharing page',()=>{
  const says=(change:Partial<SharingState>,word='phone')=>sharingMessage(state(change),word,NOW).text;
  it('uses the sentences of the mockup',()=>{
    expect(says({})).toBe('Everything on this phone is on the server, and everything new is here.');
    expect(says({waiting:3,trouble:'offline',waitingSince:NOW.toISOString()})).toBe('No internet. 3 records are safe on this phone. They go by themselves when the internet is back.');
    expect(says({waiting:1,trouble:'offline',waitingSince:NOW.toISOString()})).toBe('No internet. 1 record is safe on this phone. It goes by itself when the internet is back.');
    expect(says({refused:1})).toBe('1 change needs your answer. All other records were sent.');
    expect(says({trouble:'signed_out',waiting:1},'laptop')).toContain('Sign in again on this laptop.');
  });
});

describe('records in words',()=>{
  it('names a save by what it was about',()=>{
    expect(mainOf([{table:'loads',changed:[{}]},{table:'payment_entries',added:[{}]}] as never)?.table).toBe('payment_entries');
    expect(mainOf([{table:'stock_batches',added:[{}]},{table:'quarry_purchases',added:[{}]}] as never)?.table).toBe('quarry_purchases');
    expect(kindOf('quarry_purchases')).toBe('Supplier Load');
    // Also a table nobody thought of has a name a person can read.
    expect(kindOf('something_new_entries')).toBe('Something new entry');
    expect(detailsOf('loads',{item_name:'Asphalt, Base Course',billed_quantity:12,output_unit_symbol:'t'})).toEqual(['Asphalt, Base Course','12 t']);
    expect(detailsOf('loads',{load_number:'ASP-00048',item_name:'Asphalt, Base Course',billed_quantity:12,output_unit_symbol:'t'})).toEqual(['ASP-00048','Asphalt, Base Course','12 t']);
    expect(detailsOf('truck_profiles',{plate:'G 512340'})).toEqual(['plate G 512340']);
  });
  it('shows what is different, and leaves out what nobody typed',()=>{
    expect(differencesOf({id:'1',end_date:'2026-03-30',updated_at:'a',customer_id:'x',customer_name:'X'},{id:'1',end_date:'2026-04-15',updated_at:'b',customer_id:'y',customer_name:'Y'}))
      .toEqual([{column:'end_date',label:'End date'},{column:'customer_name',label:'Customer name'}]);
    // The app keeps some amounts more than once. A person reads each one once, unless they are really different.
    const load=(quantity:number,billed:number,cents:number,vat:number)=>({converted_quantity:quantity,billed_quantity:billed,direct_quantity:quantity,subtotal_usd_cents:cents,vat_amount_usd_cents:vat,final_total_usd_cents:cents+vat});
    expect(differencesOf(load(4,4,32000,0),load(5,5,40000,0)).map(each=>each.label)).toEqual(['Quantity','Total']);
    expect(differencesOf(load(4,4,32000,3520),load(5,4.5,40000,4400)).map(each=>each.label)).toEqual(['Quantity','Quantity billed','Subtotal','VAT amount','Total']);
    // And each field has the name the app has for it, not the one of the programmer.
    const label=(column:string)=>differencesOf({[column]:'a'},{[column]:'b'}).map(each=>each.label).join();
    for(const [column,name] of [['make_model','Make / model'],['owner_name','Owner / company'],['tax_vat_number','Tax / VAT number'],['logo_uri','Logo'],['ministry_logo_uri','Ministry logo'],['name_ar','Name (Arabic)'],
      ['is_own_company','Own company'],['is_enabled','Enabled'],['contract_item_id','Quantity Target'],['truck_profile_id','Truck'],['driver_profile_id','Driver'],['density_kg_m3','Density'],['kg','Kilograms'],['vat_amount_usd_cents','VAT amount']] as const)expect(label(column),column).toBe(name);
    expect(valueInWords('end_date','2026-04-15')).toBe('15 April 2026');
    expect(valueInWords('unit_price_usd_cents',8000)).toBe('$80.00');
    expect(valueInWords('price_per_litre_usd_cents',110.5)).toBe('$1.105');
    expect(valueInWords('price_per_litre_usd_cents',110)).toBe('$1.10');
    expect(valueInWords('price_per_litre_usd_cents',100)).toBe('$1.00');
    expect(valueInWords('vat_rate_basis_points',1100)).toBe('11%');
    expect(valueInWords('is_active',0)).toBe('No');
    expect(valueInWords('notes',null)).toBe('Empty');
    expect(valueInWords('workers_json','["Omar","Ali"]')).toBe('Omar, Ali');
    expect(valueInWords('supplier_id','s1')).toBeNull();
    expect(timeInWords(NOW.toISOString(),NOW)).toBe('20:18');
    expect(timeInWords(new Date('2026-12-23T08:05:00').toISOString(),NOW)).toBe('23 December 08:05');
  });
});

describe('the temporary reference (DEC-715)',()=>{
  it('is always the same for a record, easy to read, and not the same for another',()=>{
    expect(referenceOf('load_1')).toBe(referenceOf('load_1'));
    const many=new Set(Array.from({length:2000},(_none,at)=>referenceOf(`load_${1766600000000+at}_a${at}`)));
    expect(many.size).toBeGreaterThan(1990);
    for(const reference of many)expect(reference).toMatch(/^[2-9A-HJ-NP-Z]{5}$/);
  });
  it('stands wherever a number still has to come',()=>{
    expect(inWords(`Batch ${waitingNumber('b1')} and ASP-001`)).toBe(`Batch Waiting for number (${referenceOf('b1')}) and ASP-001`);
    expect(inWords('ASP-001')).toBe('ASP-001');
  });
});
