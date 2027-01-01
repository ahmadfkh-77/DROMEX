import type {CatalogRepository} from '../data/repositories/CatalogRepository';
import type {FuelRepository} from '../data/repositories/FuelRepository';
import type {LoadRepository} from '../data/repositories/LoadRepository';
import type {ProfileRepository} from '../data/repositories/ProfileRepository';
import type {QuarryRepository} from '../data/repositories/QuarryRepository';
import {quickAddItemUsage,quickAddKey,quickAddProblem,quickAddRoles,type QuickAddDraft,type QuickAddedRecord} from '../domain/quickAdd';

/** A record that is already saved but that the picker did not offer. `note` says why, in the sheet. */
export type QuickAddSaved=QuickAddedRecord&{note:string;action:string};
export type QuickAddCatalog={categories:{id:string;name:string}[];units:{id:string;name:string;symbol:string}[]};

/** DEC-601. Saves quick-added records through the repositories the full screens already use. */
export interface QuickAddService{
  loadCatalog():Promise<QuickAddCatalog>;
  /** Looks in the whole saved list, not only what the picker offered. Throws when the record is saved but inactive. */
  findSaved(draft:QuickAddDraft):Promise<QuickAddSaved|null>;
  /** Makes a found record usable in this picker: a catalog item is switched on for it. */
  useSaved(saved:QuickAddSaved,draft:QuickAddDraft):Promise<QuickAddedRecord>;
  create(draft:QuickAddDraft):Promise<QuickAddedRecord>;
}

export type QuickAddRepositories={
  load:Pick<LoadRepository,'createPerson'|'createTruck'|'createMachine'|'getDirectoryProfiles'>;
  catalog:Pick<CatalogRepository,'listCategories'|'listItems'|'listUnits'|'createItem'|'updateItem'>;
  profiles:Pick<ProfileRepository,'listCustomers'|'createCustomer'>;
  quarry:Pick<QuarryRepository,'createSupplier'|'getSetup'>;
  fuel:Pick<FuelRepository,'createCompanySite'>;
};

const USE_NAMES={loads:'Receipts',quarry:'Suppliers',dailyReports:'Daily Reports'} as const;

export function makeQuickAddService({load,catalog,profiles,quarry,fuel}:QuickAddRepositories):QuickAddService{
  const pick=(draft:QuickAddDraft,records:readonly {id:string;label:string;isActive:boolean}[],list:string):QuickAddSaved|null=>{
    const same=records.filter(record=>quickAddKey(draft.kind,record.label)===quickAddKey(draft.kind,draft.name));
    const active=same.find(record=>record.isActive);
    if(active)return {id:active.id,label:active.label,note:`It is in ${list}. Choose the saved one instead of adding a copy.`,action:'Choose saved'};
    if(same[0])throw new Error(`${same[0].label} is already saved but inactive. Reactivate it in ${list} instead of adding a copy.`);
    return null;
  };
  return {
    async loadCatalog(){
      const[categories,units]=await Promise.all([catalog.listCategories(),catalog.listUnits()]);
      return {categories:categories.filter(value=>value.isActive).map(({id,name})=>({id,name})),units};
    },
    async findSaved(draft){
      if(draft.kind==='truck')return pick(draft,(await load.getDirectoryProfiles()).trucks.map(value=>({id:value.id,label:value.plate,isActive:value.isActive})),'Trucks');
      if(draft.kind==='machine')return pick(draft,(await load.getDirectoryProfiles()).machines.map(value=>({id:value.id,label:value.name,isActive:value.isActive})),'Machines');
      if(draft.kind==='customer')return pick(draft,(await profiles.listCustomers()).map(value=>({id:value.id,label:value.name,isActive:value.isActive})),'Customers');
      if(draft.kind==='supplier')return pick(draft,(await quarry.getSetup()).suppliers.map(value=>({id:value.id,label:value.name,isActive:true})),'Suppliers');
      if(draft.kind==='item'&&draft.itemUse){
        const[items,categories]=await Promise.all([catalog.listItems(),catalog.listCategories()]);
        const same=items.filter(item=>quickAddKey('item',item.name)===quickAddKey('item',draft.name));
        const item=same.find(value=>value.categoryId===draft.categoryId)??same[0];
        if(!item)return null;
        const category=categories.find(value=>value.id===item.categoryId)?.name??'the Catalog';
        return item.usageAreas.includes(draft.itemUse)
          ?{id:item.id,label:item.name,note:`It is in the Catalog under ${category}. Choose the saved one instead of adding a copy.`,action:'Choose saved'}
          :{id:item.id,label:item.name,note:`It is in the Catalog under ${category}, but not switched on for ${USE_NAMES[draft.itemUse]}.`,action:'Switch on and choose'};
      }
      return null;
    },
    async useSaved(saved,draft){
      if(draft.kind==='item'&&draft.itemUse){
        const item=(await catalog.listItems()).find(value=>value.id===saved.id);
        if(!item)throw new Error('This item is no longer active in the Catalog.');
        if(!item.usageAreas.includes(draft.itemUse))await catalog.updateItem(item.id,{categoryId:item.categoryId,name:item.name,internalCode:item.internalCode??undefined,description:item.description??undefined,defaultUnitId:item.defaultUnitId??undefined,defaultReceiptPriceUsd:item.defaultReceiptPriceUsd,usageAreas:quickAddItemUsage(item.usageAreas,draft.itemUse)});
      }
      return {id:saved.id,label:saved.label};
    },
    async create(draft){
      const problem=quickAddProblem(draft);if(problem)throw new Error(problem);
      const name=draft.name.trim().replace(/\s+/g,' ');
      if(quickAddRoles(draft.kind).length){const person=await load.createPerson({name,role:draft.role!,phone:draft.phone,groupId:draft.groupId??null});return {id:person.id,label:person.name};}
      switch(draft.kind){
        case 'truck':{const truck=await load.createTruck({plate:name,makeModel:draft.makeModel,groupId:draft.groupId??null});return {id:truck.id,label:truck.plate};}
        case 'machine':{const machine=await load.createMachine({name,groupId:draft.groupId??null});return {id:machine.id,label:machine.name};}
        case 'item':{const item=await catalog.createItem({categoryId:draft.categoryId!,name,defaultUnitId:draft.unitId,usageAreas:[draft.itemUse!]});return {id:item.id,label:item.name};}
        case 'customer':{const customer=await profiles.createCustomer({type:draft.customerType??'individual',name,phone:draft.phone});return {id:customer.id,label:customer.name};}
        case 'supplier':{const supplier=await quarry.createSupplier({name,phone:draft.phone});return {id:supplier.id,label:supplier.name};}
        case 'site':{const site=await fuel.createCompanySite(name);return {id:site.id,label:site.name};}
        default:throw new Error('This record cannot be added here.');
      }
    },
  };
}
