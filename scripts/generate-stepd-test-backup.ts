/**
 * A test backup for Step D (DEC-591, phases D0-D5): sub-projects, whole-project screens, reports and Quantity Targets.
 * All names are made up. Records are written through the app's own repositories into a freshly migrated database and
 * packaged like the other test backups. Restoring it REPLACES the phone's data after DROMEX saves a safety backup.
 *
 * Run from the repository root:  npx vite-node scripts/generate-stepd-test-backup.ts
 * (add --force to replace a file made by an earlier run)
 * Output: output/DROMEX-StepD-Test.dromexbackup
 * Restore password: see DEFAULT_PASSWORD below (the same one as the other DROMEX test backups).
 */
import {randomBytes,randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {strToU8,zipSync} from 'fflate';

import {DATABASE_VERSION,migrateDatabase} from '../src/data/database/migrations';
import {SqliteCatalogRepository} from '../src/data/repositories/SqliteCatalogRepository';
import {SqliteContractQuantitiesRepository} from '../src/data/repositories/SqliteContractQuantitiesRepository';
import {SqliteFinancialRepository} from '../src/data/repositories/SqliteFinancialRepository';
import {SqliteFuelRepository} from '../src/data/repositories/SqliteFuelRepository';
import {SqliteLoadRepository} from '../src/data/repositories/SqliteLoadRepository';
import {SqliteProfileRepository} from '../src/data/repositories/SqliteProfileRepository';
import {SqliteProjectReportRepository} from '../src/data/repositories/SqliteProjectReportRepository';
import {SqliteQuarryRepository} from '../src/data/repositories/SqliteQuarryRepository';
import {SqliteWasteRepository} from '../src/data/repositories/SqliteWasteRepository';
import {SqliteWholeTargetRepository} from '../src/data/repositories/SqliteWholeTargetRepository';
import {SqliteWorkspaceRepository} from '../src/data/repositories/SqliteWorkspaceRepository';
import {BACKUP_COUNT_TABLES} from '../src/domain/backup';
import {emptyLoadDraft} from '../src/domain/loads';
import {emptyQuarryPurchaseDraft} from '../src/domain/quarry';
import {emptyFuelDelivery,emptyFuelFill} from '../src/domain/fuel';
import {encryptBackupBytes} from '../src/services/backup/BackupCrypto';

export const DEFAULT_PASSWORD='DROMEX-DEMO-2026';
const DEFAULT_OUTPUT=resolve('output','DROMEX-StepD-Test.dromexbackup');

/* The repositories read the clock for timestamps and for "not in the future", so the generator moves a virtual clock. */
const RealDate=Date;
let clock=new RealDate(2026,8,15,7,0,0).getTime();
class VirtualDate extends RealDate{
  constructor(...args:unknown[]){super(...((args.length?args:[clock+=7]) as [number]));}
  static override now(){return (clock+=7);}
}
const at=(day:string,hour=7,minute=0)=>{const [y,m,d]=day.split('-').map(Number);clock=new RealDate(y!,m!-1,d!,hour,minute).getTime();};
const pad=(n:number)=>String(n).padStart(2,'0');
const addDays=(day:string,n:number)=>{const [y,m,d]=day.split('-').map(Number);const v=new RealDate(y!,m!-1,d!+n);return `${v.getFullYear()}-${pad(v.getMonth()+1)}-${pad(v.getDate())}`;};
/** `count` days spread evenly from `from` to `to`, both included. */
const spread=(from:string,to:string,count:number)=>{const span=Math.round((RealDate.parse(to)-RealDate.parse(from))/86400000);return Array.from({length:count},(_,i)=>addDays(from,Math.round(i*span/(count-1))));};

function adapter(db:DatabaseSync){
  let depth=0;
  return{
    execAsync:async(sql:string)=>{db.exec(sql);},
    getFirstAsync:async(sql:string,...p:unknown[])=>db.prepare(sql).get(...p as never[])??null,
    getAllAsync:async(sql:string,...p:unknown[])=>db.prepare(sql).all(...p as never[]),
    runAsync:async(sql:string,...p:unknown[])=>{const r=db.prepare(sql).run(...p as never[]);return{changes:Number(r.changes),lastInsertRowId:Number(r.lastInsertRowid)};},
    withTransactionAsync:async(action:()=>Promise<void>)=>{if(depth)return action();db.exec('BEGIN');depth++;try{await action();db.exec('COMMIT');}catch(cause){db.exec('ROLLBACK');throw cause;}finally{depth--;}},
  };
}

async function seed(raw:DatabaseSync){
  const db=adapter(raw) as never;
  const profiles=new SqliteProfileRepository(db),catalog=new SqliteCatalogRepository(db),loads=new SqliteLoadRepository(db);
  const quarry=new SqliteQuarryRepository(db),fuel=new SqliteFuelRepository(db),reports=new SqliteProjectReportRepository(db);
  const waste=new SqliteWasteRepository(db),contracts=new SqliteContractQuantitiesRepository(db),wholes=new SqliteWholeTargetRepository(db);
  const work=new SqliteWorkspaceRepository(db),money=new SqliteFinancialRepository(db);
  const START='2026-09-15';
  at(START);

  await profiles.saveCompanySettings({companyName:'DROMEX Test Works (FAKE)',address:'Test Street 1, Beirut',phone:'+961 1 000 000',email:'test@dromex.example',taxVatNumber:'TEST-000-001',receiptFooter:'TEST DATA - NOT A REAL FINANCIAL DOCUMENT',vatRatePercent:11});
  const customer=await profiles.createCustomer({type:'company',name:'Test Cedar Developers',phone:'+961 3 000 111',address:'Zahle'});
  const customer2=await profiles.createCustomer({type:'company',name:'شركة الاختبار للمقاولات',phone:'+961 70 000 222'});
  const suppliers:{id:string}[]=[];
  for(const name of ['Test Quarry North','Test Aggregates South','Test Fuel Supply'])suppliers.push(await quarry.createSupplier({name,phone:'+961 3 000 333'}));
  const drivers:{id:string;name:string}[]=[];
  for(const name of ['Test Driver Karim','Test Driver Samir','Test Driver Nabil','Test Driver Jad'])drivers.push(await loads.createPerson({name,role:'driver'}));
  await loads.createPerson({name:'Test Operator Rami',role:'operator'});
  for(const name of ['Test Worker Ali','Test Worker Hadi','Test Worker Omar'])await loads.createPerson({name,role:'worker'});
  const trucks:{id:string;plate:string}[]=[];
  for(const [plate,model] of [['T 100001','MAN TGS'],['T 100002','Volvo FMX'],['T 100003','Actros'],['T 100004','Iveco']] as const)trucks.push(await loads.createTruck({plate,makeModel:model,capacityKg:26000}));
  const machines:{id:string;name:string}[]=[];
  for(const name of ['Test Excavator 320','Test Roller BW','Test Paver AP'])machines.push(await loads.createMachine({name,machineType:'Plant'}));

  const trip=await loads.createUnit({name:'Trip',symbol:'trips'});
  const category=await catalog.createCategory('Test Materials');
  const item=async(name:string,unit:string)=>({id:(await catalog.createItem({categoryId:category.id,name,defaultUnitId:unit,usageAreas:['loads','quarry','dailyReports']})).id,name,unit});
  const asphalt=await item('Test Asphalt Base','unit_ton'),sand=await item('Test Sand','unit_m3'),gravel=await item('Test Gravel 3/4','unit_ton'),fill=await item('Test Fill Material',trip.id);

  await fuel.setCurrentPrice({fuelType:'diesel',pricePerLitreUsd:'0.95',reason:'Test price'});
  await fuel.setCurrentPrice({fuelType:'gasoline',pricePerLitreUsd:'1.10',reason:'Test price'});
  await fuel.recordGauge({recordDate:START,actualLitres:'8000',reason:'Opening test reading',notes:''});
  for(const day of spread('2026-09-18','2026-12-10',6)){at(day,6);await fuel.recordDelivery({...emptyFuelDelivery,recordDate:day,litres:'2500',supplierId:suppliers[2]!.id,ticketNumber:`FUEL-${day.slice(5)}`,pricePerLitreUsd:'0.95',updateCurrentPrice:false});}

  at(START);
  const main=await loads.createProject({customerId:customer.id,name:'Test Sample Towers',location:'Zahle'});
  const plain=await loads.createProject({customerId:customer2.id,name:'Test Plain Road (no sub-projects)',location:'Aley'});
  const done=await loads.createProject({customerId:customer.id,name:'Test Old Yard (completed)',location:'Beirut'});

  const target=(projectId:string,name:string,material:typeof asphalt,quantity:number,price='')=>contracts.createItem(projectId,{name,unitId:material.unit,quantity:String(quantity),unitPriceUsd:price,materialIds:[material.id]});

  /** Records of one project or location between two dates. `targets` maps a material id to the target its loads count toward. */
  let serial=0;
  const records=async(projectId:string,customerId:string,label:string,from:string,to:string,loadCount:number,targets:Record<string,string>={},loadPlan:Partial<Record<string,number>>={})=>{
    const perDay=4,days=spread(from,to,Math.ceil(loadCount/perDay));
    const made:{id:string;priced:boolean}[]=[];
    const used:Record<string,number>={};
    let n=0;
    for(const [d,day] of days.entries()){
      for(let k=0;k<perDay&&n<loadCount;k++,n++){
        const material=[asphalt,sand,gravel,asphalt,sand,fill][serial++%6]!;
        const driver=drivers[serial%drivers.length]!,truck=trucks[serial%trucks.length]!;
        const quantity=material===fill?1+serial%3:material===sand?8+serial%5:material===asphalt?14+serial%7:12+serial%6;
        const cancel=n%11===5,priced=n%3!==0;
        // loadPlan limits how much of a material counts toward its target; the rest stays Not linked.
        const limit=loadPlan[material.id],targetId=targets[material.id];
        const link=targetId&&(limit==null||(used[material.id]??0)<limit)?targetId:'';
        if(link&&!cancel)used[material.id]=(used[material.id]??0)+quantity;
        at(day,7+k*2,(serial*7)%60);
        const load=await loads.confirmLoad({...emptyLoadDraft,recordDate:day,customerId,projectId,itemId:material.id,contractItemId:link,destinationAddress:`Test site ${label}`,
          driverId:driver.id,driverName:driver.name,truckId:truck.id,truckPlate:truck.plate,quantityMethod:'direct',directQuantity:String(quantity),directUnitId:material.unit,
          unitPriceUsd:priced?String(material===fill?60:material===sand?18:material===asphalt?82:14):''});
        if(cancel)await loads.cancelLoad(load.id,'Test cancellation');else made.push({id:load.id,priced});
      }
      // Supplier loads every day; one of them is cancelled.
      const supplierMaterial=[gravel,sand,asphalt][d%3]!;
      at(day,8,30);
      const purchase=await quarry.confirmPurchase({...emptyQuarryPurchaseDraft,recordDate:day,supplierId:suppliers[d%2]!.id,destinationType:'project',projectId,itemId:supplierMaterial.id,unitId:supplierMaterial.unit,
        quantityCubicMetres:String(10+d%6),deliveryMethod:d%2?'company':'supplier',driverId:d%2?drivers[d%4]!.id:'',truckId:d%2?trucks[d%4]!.id:'',supplierTruckPlate:d%2?'':'S 55501',
        supplierTicketNumber:`${label}-${d+1}`,unitPriceUsd:d%3===0?'':'12',contractItemId:''});
      if(d===2)await quarry.cancelPurchase(purchase.id,'Test cancellation');
      // Fuel fills: diesel machine every day, gasoline truck every third day.
      at(day,16);
      await fuel.recordFill({...emptyFuelFill,recordDate:day,fuelType:'diesel',litres:String(60+d*3%50),equipmentType:'machine',equipmentId:machines[d%3]!.id,destinationType:'project',projectId,pricePerLitreUsd:'0.95',notes:`Test fill ${label}`});
      if(d%3===0)await fuel.recordFill({...emptyFuelFill,recordDate:day,fuelType:'gasoline',litres:String(30+d%20),equipmentType:'truck',equipmentId:trucks[d%4]!.id,destinationType:'project',projectId,pricePerLitreUsd:'1.10',priceOverrideReason:'Test gasoline price'});
      if(d%2===0){
        const dump=await waste.addWasteDump({type:'project',id:projectId},day);
        await waste.updateWasteDump(dump.id,{materialType:d%4?'Rubble':'Excavated soil',dumpLocation:'Test dump yard',truckProfileId:trucks[d%4]!.id,driverProfileId:drivers[d%4]!.id,notes:''});
        if(d===4)await waste.cancelWasteDump(dump.id,'Test cancellation');
      }
      at(day,17);
      await reports.saveReport({id:null,projectId,workDate:day,workDescription:`Test work at ${label}: excavation, base and compaction (day ${d+1}).`,
        workers:['Test Worker Ali','Test Worker Hadi','Test Worker Omar'].slice(0,2+d%2),drivers:[drivers[d%4]!.name],operators:['Test Operator Rami'],truckPlates:[trucks[d%4]!.plate],machines:[machines[d%3]!.name],
        materials:[{id:randomUUID(),itemId:sand.id,itemName:sand.name,unitId:sand.unit,unitName:'Cubic metre',unitSymbol:'m³',quantity:5+d%4,movement:'used'},
          {id:randomUUID(),itemId:gravel.id,itemName:gravel.name,unitId:gravel.unit,unitName:'Metric ton',unitSymbol:'t',quantity:7+d%5,movement:'transported'}],
        photos:[],notes:'Test data',problemsDelaysIncidents:d%5===4?'Test delay: rain for two hours':'',weatherSiteConditions:d%5===4?'Rain':'Clear',workStartTime:'07:00',workEndTime:'16:00',breakMinutes:'60',nextWorkPlanned:'Continue test works',
        consultantSignoffEnabled:false,consultantName:'',consultantSignaturePaths:[],showMinistryHeader:false,showConsultingAgency:false,showCustomHeader:false,consultingAgencyId:null,consultingAgencyNameEn:null,consultingAgencyNameAr:null});
    }
    at(to,15);
    const open=await work.createIssue(projectId,{title:`Open test issue - ${label}`,description:'Water pipe crossing the trench',priority:'High',dueDate:''});
    const closed=await work.createIssue(projectId,{title:`Resolved test issue - ${label}`,description:'Survey point was missing',priority:'Normal',dueDate:''});
    await work.setIssueResolved(closed.id,true);
    void open;
    // Payments on the first priced loads: partial amounts so balances stay visible.
    for(const load of made.filter(value=>value.priced).slice(0,4))await money.recordPayment({targetType:'load',targetId:load.id,amountUsd:'100',paymentDate:to});
  };

  // ---- 1. Records saved on the main project itself, BEFORE it gets sub-projects.
  at(START,8);
  const ownTarget=await target(main.id,'Test Temporary Access Road',asphalt,400,'80');
  await records(main.id,customer.id,'Main','2026-09-18','2026-10-17',56,{[asphalt.id]:ownTarget.id});

  // ---- 2. Three sub-projects (locations).
  const sub=async(name:string)=>(await loads.createSubProject(main.id,{name,location:`${name}, Zahle`,startDate:'2026-10-19'})).id;
  at('2026-10-19');
  const a=await sub('Test Block A'),b=await sub('Test Block B'),z=await sub('Test Block Z (archived)');
  const aAsphalt=await target(a,'Test Asphalt Works',asphalt,600,'82'),bAsphalt=await target(b,'Test Road Paving',asphalt,450,'82'),zAsphalt=await target(z,'Test Asphalt Works',asphalt,200,'82');
  const aSand=await target(a,'Test Sand Bedding',sand,400,'18'),bSand=await target(b,'Test Sand Bedding',sand,40,'18'); // Block B goes over this one.
  const aParking=await target(a,'Test Parking Gravel',gravel,300,'14'); // Not linked to any whole-project target.
  const draft=(name:string,unitId:string,extra:object)=>({name,unitId,newTargets:{trackingMode:'automatic' as const,materialIds:[asphalt.id]},...extra}) as never;
  await wholes.createWholeTarget(main.id,draft('Test Asphalt Works',asphalt.unit,{totalMode:'set',setQuantity:'2000',locations:[{subProjectId:a,itemId:aAsphalt.id},{subProjectId:z,itemId:zAsphalt.id}]}));
  const setWhole=(await wholes.getWholeView(main.id)).set[0]!.whole;
  await wholes.linkTarget(setWhole.id,{itemId:bAsphalt.id});
  await wholes.createWholeTarget(main.id,draft('Test Sand Bedding',sand.unit,{totalMode:'sum',locations:[{subProjectId:a,itemId:aSand.id},{subProjectId:b,itemId:bSand.id}]}));

  await records(a,customer.id,'Block-A','2026-10-21','2026-12-19',76,{[asphalt.id]:aAsphalt.id,[sand.id]:aSand.id,[gravel.id]:aParking.id});
  await records(b,customer.id,'Block-B','2026-10-21','2026-12-19',68,{[asphalt.id]:bAsphalt.id,[sand.id]:bSand.id});
  await records(z,customer.id,'Block-Z','2026-10-22','2026-11-20',24,{[asphalt.id]:zAsphalt.id});

  // ---- 3. A plain project and a completed one.
  at('2026-10-01');
  const plainTarget=await target(plain.id,'Test Plain Road Base',asphalt,500,'82');
  await records(plain.id,customer2.id,'Plain','2026-10-01','2026-12-18',36,{[asphalt.id]:plainTarget.id});
  await records(done.id,customer.id,'Yard','2026-09-20','2026-11-05',20);
  at('2026-11-06');
  await loads.updateProjectStatus(done.id,'completed');

  // Block Z is removed (archived) after its records exist, as Step D leaves archived locations out.
  at('2026-11-25');
  raw.prepare('UPDATE projects SET is_archived=1, updated_at=? WHERE id=?').run(new VirtualDate().toISOString(),z);

  // An account payment applied oldest first.
  at('2026-12-15');
  await money.recordAccountPayment({partyType:'customer',partyId:customer.id,amountUsd:'2500',paymentDate:'2026-12-15',method:'cash',reference:'TEST-PAY-1',note:'Test payment',mode:'overall',selections:[]});

  return{mainProjectId:main.id,plainProjectId:plain.id,locations:{a,b,z}};
}

export async function generateStepDTestBackup(options:{output?:string;password?:string;force?:boolean}={}){
  const output=resolve(options.output??DEFAULT_OUTPUT),password=options.password??DEFAULT_PASSWORD;
  if(existsSync(output)&&!options.force)throw new Error(`${output} already exists. Run with --force to replace it.`);
  const directory=mkdtempSync(join(tmpdir(),'dromex-stepd-test-')),databasePath=join(directory,'database.sqlite');
  try{
    const db=new DatabaseSync(databasePath);
    let ids;
    try{
      globalThis.Date=VirtualDate as DateConstructor;
      await migrateDatabase(adapter(db) as never);
      ids=await seed(db);
      if(!Object.values(db.prepare('PRAGMA integrity_check').get() as object).includes('ok'))throw new Error('Integrity check failed.');
      if(db.prepare('PRAGMA foreign_key_check').all().length)throw new Error('Broken relationships.');
      // Android restores through an in-memory deserializer, so use rollback-journal mode.
      db.exec('PRAGMA wal_checkpoint(FULL); PRAGMA journal_mode = DELETE;');
    }finally{globalThis.Date=RealDate;db.close();}
    const counts:Record<string,number>={};
    const reader=new DatabaseSync(databasePath,{readOnly:true});
    try{for(const table of BACKUP_COUNT_TABLES)counts[table]=Number((reader.prepare(`SELECT COUNT(*) c FROM ${table}`).get() as {c:number}).c);}finally{reader.close();}
    const preferences:Array<[string,string]>=[['dromex.active-project.v1',ids.mainProjectId],['dromex.dashboard.collapsed.v1','false']];
    const appVersion=(JSON.parse(readFileSync(resolve('package.json'),'utf8')) as {version:string}).version;
    const manifest={format:'DROMEX-COMPLETE-BACKUP',formatVersion:1,backupId:randomUUID(),createdAt:new RealDate().toISOString(),appVersion,databaseVersion:DATABASE_VERSION,recordCounts:counts,preferenceCount:preferences.length,media:[]};
    const archive=zipSync({'manifest.json':strToU8(JSON.stringify(manifest)),'database.sqlite':Uint8Array.from(readFileSync(databasePath)),'preferences.json':strToU8(JSON.stringify(preferences))},{level:6});
    const encrypted=await encryptBackupBytes(archive,password,{randomBytes:size=>Uint8Array.from(randomBytes(size))});
    mkdirSync(dirname(output),{recursive:true});
    writeFileSync(output,encrypted);
    return{output,encryptedBytes:encrypted.length,counts,ids};
  }finally{rmSync(directory,{recursive:true,force:true});}
}

if(!process.env.VITEST){
  generateStepDTestBackup({force:process.argv.includes('--force')}).then(result=>console.log(JSON.stringify(result,null,2))).catch(cause=>{console.error(cause);process.exitCode=1;});
}
