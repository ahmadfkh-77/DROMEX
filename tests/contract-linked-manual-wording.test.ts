import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';

import {SqliteContractQuantitiesRepository} from '../src/data/repositories/SqliteContractQuantitiesRepository';
import {SqliteLoadRepository} from '../src/data/repositories/SqliteLoadRepository';
import type {CompanyTotalsData} from '../src/domain/companyTotals';
import {applyContractSwitches,buildCompanyDailyReport} from '../src/domain/companyDailyReport';
import {buildContractReport} from '../src/domain/contractReport';
import {
  computeContractUsage,contractChoiceDetail,contractChoiceHeading,contractChoiceIssue,contractChoiceSummary,contractCountedLabel,
  contractDailyEmpty,contractDailyHint,contractFinishHelp,contractLinkFieldLabel,contractLinkHelp,contractLinkHistoryField,
  contractLinkOptionDetail,contractLinkRemovedInfo,contractLoadPreview,contractMovePendingHelper,contractOverHelp,contractReasonHelp,
  contractRemovedMaterialMessage,contractTotalsHelp,contractTotalsTargets,contractWarningHelp,dailyContractProgress,dailyContractTargetTable,
  summarizeContractProject,type ContractDayEntry,type ContractItem,type ContractLoad,type ContractSiteEntry,
} from '../src/domain/contractQuantities';
import {correctionBaseline,correctionChanges} from '../src/domain/loadCorrection';
import {loadCorrectionLines} from '../src/domain/loadCorrectionPage';
import {emptyLoadDraft} from '../src/domain/loads';
import {companyDailyReportSheets} from '../src/services/companyDailyReportWorkbook';
import {buildContractReportHtml} from '../src/services/contractReportTemplate';
import {contractProgressHtml} from '../src/services/dailyReportSectionsTemplate';
import {buildTotalsHtml} from '../src/services/totalsTemplate';
import {SEED_TIME,type SqliteTestDatabase,migratedDatabaseWithProject} from './support/sqliteTestDatabase';

/**
 * A Linked manual target counts only what was logged by hand (DEC-556, DEC-559): nothing may say a linked load counts toward it.
 * Wording from output/phase1b-linked-manual-load-entry-mockup.html. Automatic targets keep every sentence.
 */
const DAY='2026-12-10';
const item=(over:Partial<ContractItem>={}):ContractItem=>({id:'c',projectId:'road',name:'Culvert drain line',unitId:'u_m',unitSymbol:'m',quantity:100,unitPriceUsd:null,materialIds:['pipe'],status:'in_progress',completedOn:null,cancelledAt:null,trackingMode:'linked_manual',...over});
const automatic=(over:Partial<ContractItem>={})=>item({id:'a',name:'Pipe supply',trackingMode:'automatic',...over});
const site=(itemId:string,amount:number,day=DAY):ContractSiteEntry=>({id:`${itemId}-${amount}`,contractItemId:itemId,kind:'entry',entryDate:day,amount,note:null,createdAt:`${day}T08:00:00.000Z`});
const load=(over:Partial<ContractLoad>={}):ContractLoad=>({id:'l',source:'company',reference:'L-1',materialId:'pipe',unitId:'u_pcs',unitSymbol:'pcs',quantity:44,date:DAY,status:'Active',contractItemId:'c',...over});
const byHand=(used:number,over:Partial<ContractItem>={})=>{const target=item(over);return{item:target,usage:computeContractUsage(target,[],[],[site('c',used)])};};
const counted=(used:number,over:Partial<ContractItem>={})=>{const target=automatic(over);return{item:target,usage:computeContractUsage(target,[load({contractItemId:'a',unitId:target.unitId,unitSymbol:target.unitSymbol,quantity:used})],[])};};
const LISTED='This load will be listed under Delivered records. Used does not change.';
const same={loadUnitId:'u_m',loadUnitSymbol:'m',loadQuantity:18};
const other={loadUnitId:'u_pcs',loadUnitSymbol:'pcs',loadQuantity:12};

describe('the target choice on Make Receipt and New Supplier Load',()=>{
  it('heads the block LINKED TO TARGET only once a Linked manual target is chosen',()=>{
    expect(contractChoiceHeading(item(),true)).toBe('LINKED TO TARGET');
    expect(contractChoiceHeading(item(),false)).toBe('Linked to target');
    for(const chosen of [null,automatic()]){
      expect(contractChoiceHeading(chosen,true)).toBe('TARGET');
      expect(contractChoiceHeading(chosen,false)).toBe('Counts toward target');
    }
  });
  it('says logged by hand for a Linked manual target, and keeps over target and Complete',()=>{
    const open=byHand(62),over=byHand(110),done=byHand(96,{status:'complete',completedOn:DAY});
    expect(contractChoiceDetail(open.item,open.usage,'option')).toBe('62 of 100 m logged by hand · 62.0%');
    expect(contractChoiceDetail(over.item,over.usage,'option')).toBe('110 of 100 m logged by hand · over target');
    expect(contractChoiceDetail(over.item,over.usage,'chosen')).toBe('110 of 100 m logged by hand · 110.0%');
    expect(contractChoiceDetail(done.item,done.usage,'chosen')).toBe('96 of 100 m logged by hand · 96.0% · Complete');
    const plain=counted(62);
    expect(contractChoiceDetail(plain.item,plain.usage,'option')).toBe('62 of 100 m used · 62.0%');
  });
  it('shows neutral chips and one grey sentence, in the same unit or not, with no preview of Used',()=>{
    const target=byHand(92);
    for(const value of [same,other,{...other,loadQuantity:null}])
      expect(contractLoadPreview(target.item,target.usage,value)).toEqual({unitBad:false,countedSuffix:null,notes:[{tone:'quiet',text:LISTED}]});
  });
  it('says a finished Linked manual target is marked Complete',()=>{
    const done=byHand(96,{status:'complete',completedOn:DAY});
    expect(contractLoadPreview(done.item,done.usage,{...same,loadQuantity:3}).notes).toEqual([{tone:'quiet',text:`This target is marked Complete. ${LISTED}`}]);
  });
  it('keeps every Automatic sentence',()=>{
    const target=counted(92);
    expect(contractLoadPreview(target.item,target.usage,same)).toEqual({unitBad:false,countedSuffix:'· same unit, counted',notes:[{tone:'red',text:'This load takes Pipe supply over target: 110 of 100 m · 110.0%. You can still confirm.'}]});
    expect(contractLoadPreview(target.item,target.usage,other)).toEqual({unitBad:true,countedSuffix:null,notes:[{tone:'amber',text:'Unit differs. This load is in pcs and the item counts m. The load is saved but not counted; it is listed under Not counted, unit differs. Nothing is converted.'}]});
    expect(contractLoadPreview(target.item,target.usage,{...same,loadQuantity:1}).notes).toEqual([{tone:'amber',text:'After this load: 93 of 100 m · 93.0%. You can still confirm.'}]);
    const low=counted(40);
    expect(contractLoadPreview(low.item,low.usage,{...same,loadQuantity:12}).notes).toEqual([{tone:'quiet',text:'After this load: 52 of 100 m · 52.0%.'}]);
    const over=counted(105);
    expect(contractLoadPreview(over.item,over.usage,{...same,loadQuantity:2}).notes[0]).toEqual({tone:'red',text:'Pipe supply is already over target. This load will add 2 m (now 107 of 100 m · 107.0%). You can still confirm.'});
    const done=counted(40,{status:'complete',completedOn:DAY});
    expect(contractLoadPreview(done.item,done.usage,{...same,loadQuantity:null}).notes).toEqual([{tone:'amber',text:'This item is finished. The load will still count as used, and the item will be flagged.'}]);
  });
  it('asks to link, not to count, when a choice is Linked manual',()=>{
    expect(contractChoiceIssue([automatic(),item()],undefined)).toBe('Choose the target to link this load to, or Not linked.');
    expect(contractChoiceIssue([automatic(),automatic({id:'b'})],undefined)).toBe('Choose the target this load counts toward, or Not linked.');
  });
  it('adds delivered record to the review line of a Linked manual target only',()=>{
    expect(contractChoiceSummary(item())).toBe('Culvert drain line · delivered record');
    expect(contractChoiceSummary(automatic())).toBe('Pipe supply');
  });
  it('is what the screen component renders, with the LINKED MANUAL badge',()=>{
    const choice=readFileSync(join(__dirname,'..','src/ui/components/ContractItemChoice.tsx'),'utf8');
    for(const call of ['contractChoiceHeading(','contractChoiceDetail(','contractLoadPreview(','contractChoiceSummary(','<ContractModeBadge'])expect(choice).toContain(call);
  });
});

describe('correcting a company load',()=>{
  const linked={trackingMode:'linked_manual' as const},auto={trackingMode:'automatic' as const};
  it('names the line, the sheet and the field after the chosen target',()=>{
    expect(contractLinkFieldLabel(linked,[linked])).toBe('Linked to target');
    expect(contractLinkFieldLabel(null,[auto,linked])).toBe('Target');
    expect(contractLinkFieldLabel(null,[auto])).toBe('Counts toward target');
    expect(contractLinkFieldLabel(auto,[auto,linked])).toBe('Counts toward target');
  });
  it('words the option, the help and the item info',()=>{
    expect(contractLinkOptionDetail(item())).toBe('100 m target · logged by hand');
    expect(contractLinkOptionDetail(automatic({quantity:200,unitSymbol:'pcs'}))).toBe('200 pcs target');
    expect(contractLinkHelp(linked,[linked])).toBe("Optional. This load is listed under this target's Delivered records. Used does not change. Only targets of this project that use this item are listed.");
    expect(contractLinkHelp(null,[auto,linked])).toBe('Optional. The target to link this load to. Only targets of this project that use this item are listed.');
    expect(contractLinkHelp(auto,[auto,linked])).toBe("Optional. The project's target this load counts toward. Only targets of this project that use this item are listed.");
    expect(contractLinkRemovedInfo(linked)).toBe('Changing the item removes the target link. Choose it again under Linked to target if it should stay listed there.');
    expect(contractLinkRemovedInfo(auto)).toBe('Changing the item removes the target link. Choose it again under Counts toward target if the load still counts.');
  });
  it('picks the history field from the modes moved between',()=>{
    expect(contractLinkHistoryField(null,'linked_manual')).toBe('Linked to target');
    expect(contractLinkHistoryField('linked_manual',null)).toBe('Linked to target');
    expect(contractLinkHistoryField('linked_manual','linked_manual')).toBe('Linked to target');
    expect(contractLinkHistoryField('automatic','linked_manual')).toBe('Target');
    expect(contractLinkHistoryField('linked_manual','automatic')).toBe('Target');
    expect(contractLinkHistoryField(null,'automatic')).toBe('Counts toward target');
    expect(contractLinkHistoryField(undefined,undefined)).toBe('Counts toward target');
  });

  const databases:SqliteTestDatabase[]=[];
  beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-10-24T10:00:00'));});
  afterEach(()=>{vi.useRealTimers();for(const database of databases.splice(0))database.close();});

  it('saves the new field in the history, and the page line and review use it',async()=>{
    const db=await migratedDatabaseWithProject(databases);
    db.raw.exec(`
      INSERT INTO company_settings (id,company_name,updated_at) VALUES ('company','DROMEX','${SEED_TIME}');
      INSERT INTO tax_settings (id,vat_rate_basis_points,updated_at) VALUES ('tax',1000,'${SEED_TIME}');
      INSERT INTO categories (id,name,created_at,updated_at) VALUES ('cat','Aggregates','${SEED_TIME}','${SEED_TIME}');
      INSERT INTO catalog_items (id,category_id,name,default_unit_id,loads_enabled,quarry_enabled,created_at,updated_at) VALUES ('asphalt','cat','Asphalt','unit_ton',1,1,'${SEED_TIME}','${SEED_TIME}');
      INSERT INTO truck_profiles (id,plate,is_active,created_at,updated_at) VALUES ('truck','B123',1,'${SEED_TIME}','${SEED_TIME}');
      INSERT INTO driver_profiles (id,name,is_active,created_at,updated_at,person_role) VALUES ('driver','Omar',1,'${SEED_TIME}','${SEED_TIME}','driver');
    `);
    const loads=new SqliteLoadRepository(db as never),contracts=new SqliteContractQuantitiesRepository(db as never);
    const target=await contracts.createItem('road',{name:'Culvert drain line',unitId:'unit_ton',quantity:'100',unitPriceUsd:'',materialIds:['asphalt'],trackingMode:'linked_manual'});
    const confirmed=await loads.confirmLoad({...emptyLoadDraft,vat:{mode:'none',ratePercent:''},recordDate:'2026-10-20',customerId:'customer',projectId:'road',itemId:'asphalt',driverId:'driver',driverName:'Omar',truckId:'truck',truckPlate:'B123',quantityMethod:'direct',directQuantity:'12',directUnitId:'unit_ton'});
    const saved=await loads.correctLoad(confirmed.id,{...correctionBaseline(confirmed),correctionReason:'Link it',contractItemId:target.id});
    expect(saved.correctionHistory.at(-1)!.changes).toEqual([{field:'Linked to target',originalValue:'Not linked',newValue:'Culvert drain line'}]);
    const context=await loads.getCorrectionContext(confirmed.id);
    expect(context.contractTargetMode).toBe('linked_manual');
    expect(correctionChanges(saved,correctionBaseline(saved),context.options,undefined,{was:'Culvert drain line',now:null,wasMode:'linked_manual'}).map(change=>change.field)).toEqual(['Linked to target']);
    const line=loadCorrectionLines(saved,correctionBaseline(saved),context.options,{label:'Culvert drain line · 100 t',signature:target.id,title:'Linked to target'}).find(value=>value.key==='target')!;
    expect(line.label).toBe('Linked to target');
  });
});

describe('the target page, its sheets and its errors',()=>{
  it('says entries, not loads, on a Linked manual or Manual target',()=>{
    for(const mode of ['linked_manual','manual'] as const){
      expect(contractWarningHelp(mode)).toBe('Entries can still be logged; going over is allowed and will be shown as over target.');
      expect(contractOverHelp(mode)).toBe('All entries are kept and counted.');
      expect(contractReasonHelp(mode,'tracking')).toBe('Required because this target already has linked loads, adjustments or entries. It is kept in the history.');
      expect(contractReasonHelp(mode,'edit')).toBe('Required because this target already has linked loads, adjustments or entries. The old values stay in the history.');
    }
    expect(contractFinishHelp('linked_manual')).toBe('The work for this target is done. Entries can still be logged later and will be counted. Loads added later are only listed under Delivered records.');
    expect(contractFinishHelp('manual')).toBe('The work for this target is done. Entries can still be logged later and will be counted.');
  });
  it('keeps the Automatic sentences',()=>{
    expect(contractWarningHelp('automatic')).toBe('Loads can still be recorded; going over is allowed and will be shown as over target.');
    expect(contractOverHelp('automatic')).toBe('All loads are kept and counted.');
    expect(contractFinishHelp('automatic')).toBe('The work for this item is done. Loads can still be added later and will be counted.');
    expect(contractReasonHelp('automatic','tracking')).toBe('Required because loads, adjustments or entries already count. It is kept in the history.');
    expect(contractReasonHelp('automatic','edit')).toBe('Required because loads or adjustments already count. The old values stay in the history.');
    expect(contractRemovedMaterialMessage('automatic','Asphalt')).toBe('Asphalt has loads counted in this target. Move or remove those loads first.');
    expect(contractRemovedMaterialMessage('linked_manual','Asphalt')).toBe('Asphalt has loads linked to this target. Move or remove those loads first.');
  });
  it('does not promise counting before a Move destination is picked, when a choice is Linked manual',()=>{
    const from=automatic({name:'Base course'});
    expect(contractMovePendingHelper(from,[automatic(),item()])).toBe('The load stops counting in Base course and moves to the target you choose. Both histories keep the reason.');
    expect(contractMovePendingHelper(from,[automatic()])).toBeNull();
    expect(contractMovePendingHelper(item(),[item()])).toBeNull();
  });
  it('is what the screens render',()=>{
    const read=(path:string)=>readFileSync(join(__dirname,'..','src',path),'utf8');
    const page=read('ui/screens/ContractItemScreen.tsx');
    for(const call of ['contractWarningHelp(mode)','contractOverHelp(mode)'])expect(page).toContain(call);
    const sheets=read('ui/components/contracts/ContractItemSheets.tsx');
    for(const call of ['contractFinishHelp(','contractMovePendingHelper('])expect(sheets).toContain(call);
    expect(read('ui/screens/ContractItemFormScreen.tsx').split('contractReasonHelp(').length-1).toBe(2);
    const form=read('ui/components/LoadCorrectionForm.tsx');
    for(const call of ['contractLinkFieldLabel(','contractLinkOptionDetail','contractLinkHelp(','contractLinkRemovedInfo('])expect(form).toContain(call);
    expect(read('ui/screens/ReportsScreen.tsx')).toContain('contractDailyHint(contractProgress?.hasLinkedManual)');
    expect(read('ui/screens/ReportsScreen.tsx')).toContain('contractDailyEmpty(contractProgress.hasLinkedManual)');
    expect(read('ui/components/totals/TotalsExplorer.tsx')).toContain('contractTotalsHelp(');
  });
});

describe('Daily Report, Totals and exports',()=>{
  const quiet=(target:ContractItem):ContractDayEntry=>({item:target,loads:[],adjustments:[]});
  const project={name:'Road',customerName:'Cedar',location:'Here'};

  it('words the Daily Report hint and empty line by whether the project has a Linked manual target',()=>{
    expect(contractDailyHint(true)).toBe('As of this work date. Automatic targets count their linked loads. Linked manual targets count what was logged by hand. Units are never converted.');
    expect(contractDailyHint(undefined)).toBe('Automatically calculated from the loads linked to each target, as of this work date. A load in another unit is never converted and is not counted.');
    const linked=dailyContractProgress([quiet(item())],DAY),plain=dailyContractProgress([quiet(automatic())],DAY);
    expect(linked.hasLinkedManual).toBe(true);expect(plain.hasLinkedManual).toBeUndefined();
    expect(contractDailyEmpty(linked.hasLinkedManual)).toBe('No quantity target changed on this date.');
    expect(contractProgressHtml(linked,false)).toContain('No quantity target changed on this date<');
    expect(contractProgressHtml(plain,false)).toContain('No quantity target received a load on this date<');
  });
  it('words the Totals export help and tile',()=>{
    expect(contractTotalsHelp(false)).toBe('Adds, beside each material that has a target in this project, the target quantity, what counts toward it and the % complete. Counted can be lower than Delivered when some loads are not linked to the target.');
    expect(contractTotalsHelp(true)).toBe('Adds, beside each material that has a target in this project, the target quantity, what counts toward it and the % complete. A Linked manual target shows what was logged by hand, not its loads.');
    expect(contractCountedLabel('linked_manual')).toBe('Logged by hand');expect(contractCountedLabel(undefined)).toBe('Counted');
    const data:CompanyTotalsData={usageHiddenReason:null,usage:[],deliveries:[{source:'supplier_delivery',itemKey:'id:pipe',itemName:'Pipe',projectKey:'road',projectName:'Road',supplierKey:'s',supplierName:'S',unitKey:'u_m',unitSymbol:'m',quantity:10,recordCount:1,valueCents:null,pricedCount:0,inclusion:{total:1,included:0,inDraft:0,open:1,includedIn:[]}} as never]};
    const html=(target:ContractItem)=>buildTotalsHtml({companyName:'DROMEX',logo:null,title:'Project Totals',scope:'project',filters:['All dates'],generatedAt:'2026-12-10T10:00:00',includePrices:false,data,targets:contractTotalsTargets([quiet(target)],null)});
    expect(html(item())).toContain('<span class="figure-label">Logged by hand</span>');
    expect(html(item())).not.toContain('<span class="figure-label">Counted</span>');
    expect(html(automatic())).toContain('<span class="figure-label">Counted</span>');
  });
  it('prints not added to Used beneath the delivered figure of a Linked manual row in the Quantity Targets PDF',()=>{
    const html=(target:ContractItem,loads:ContractLoad[])=>{
      const usage=computeContractUsage(target,loads,[],[]);
      const report=buildContractReport([{item:target,usage,materials:[{id:'pipe',name:'Concrete pipe'}]} as never],summarizeContractProject([{item:target,usage}]),project,{includePrices:false});
      return buildContractReportHtml(report,{companyName:'DROMEX',logoUri:null} as never);
    };
    expect(html(item(),[load()])).toContain('44 pcs Concrete pipe</span><br/><span class="muted">not added to Used</span>');
    expect(html(item(),[])).not.toContain('not added to Used');
    expect(html(automatic(),[load({contractItemId:'a'})])).not.toContain('not added to Used');
  });
  it('adds the site entries sentence to the Excel data dictionary when a target is tracked that way',()=>{
    const out={id:'l1',status:'Active' as const,time:`${DAY}T07:40:00`,loadNumber:'ASP-1',itemName:'Asphalt',unitSymbol:'t',quantity:22,projectId:'road',projectName:'Road',siteId:null,siteName:null,truckPlate:'T-12',driverName:'Samir',bitumenKg:1100,bitumenApplies:true};
    const meaning=(target:ContractItem)=>{
      const report=applyContractSwitches(buildCompanyDailyReport(DAY,{loadsOut:[out],supplierLoads:[],fills:[],dumps:[]}),{road:{rows:dailyContractTargetTable([quiet(target)],DAY)}},{road:true});
      return String(companyDailyReportSheets(report).find(sheet=>sheet.name==='Data Dictionary')!.rows.find(row=>row.Sheet==='Contract target')!.Meaning);
    };
    const base='Only for projects whose Contract target switch was ON. The figures of Contract Quantities as of the end of the day: loads linked to the target in its own unit plus reasoned adjustments; other units are never converted.';
    expect(meaning(automatic())).toBe(base);
    expect(meaning(item())).toBe(`${base} A Linked manual or Manual target uses its site entries instead of loads.`);
  });
});

describe('correction page target line',()=>{
  it('is rebuilt when the target title arrives, even if the label stays Not linked',()=>{
    const source=readFileSync(join(__dirname,'..','src','ui','components','LoadCorrectionForm.tsx'),'utf8');
    expect(source).toMatch(/const lines=useMemo\([^\n]*target\?\.title/);
  });
});
