/**
 * DEC-601. "+ New …" on a saved-record picker: a small sheet adds the record to its ordinary saved list
 * (People, Trucks, Machines, Catalog, Customers, Suppliers, Company Sites) and chooses it on the form.
 * These are the rules the sheet and the pickers share; the records themselves are written by the
 * existing repository methods, so no table or migration is involved.
 */
import type {UsageArea} from './catalog';
import type {DirectoryGroupKind} from './customDirectories';
import type {GroupRecordKind} from './directoryGroups';
import type {PersonRole} from './people';

/** `crew` is a Driver / Operator picker: the sheet asks which of the two the new person is. */
export type QuickAddKind='driver'|'operator'|'worker'|'crew'|'truck'|'machine'|'item'|'customer'|'supplier'|'site';

export const quickAddNouns:Record<QuickAddKind,string>={
  driver:'driver',operator:'operator',worker:'worker',crew:'driver or operator',truck:'truck',machine:'machine',
  item:'item',customer:'customer',supplier:'supplier',site:'company site',
};

/** The sheet's eyebrow: the saved list the record goes into. */
export const quickAddListNames:Record<QuickAddKind,string>={
  driver:'PEOPLE',operator:'PEOPLE',worker:'PEOPLE',crew:'PEOPLE',truck:'TRUCKS',machine:'MACHINES',
  item:'CATALOG',customer:'CUSTOMERS',supplier:'SUPPLIERS',site:'COMPANY SITES',
};

/** The link beside the picker's label, e.g. "+ New driver". */
export function quickAddLinkLabel(kind:QuickAddKind):string{return `+ New ${kind==='crew'?'person':kind==='site'?'site':quickAddNouns[kind]}`;}

/** The fixed role of a person picker; `crew` lets the sheet choose between driver and operator. */
export function quickAddRoles(kind:QuickAddKind):PersonRole[]{
  if(kind==='driver'||kind==='operator'||kind==='worker')return [kind];
  if(kind==='crew')return ['driver','operator'];
  return [];
}

/** Which directory-group list (DEC-563) the record belongs to, or null when the list has no groups. */
export function quickAddGroupKind(kind:QuickAddKind):GroupRecordKind|null{
  if(quickAddRoles(kind).length)return 'person';
  if(kind==='truck'||kind==='machine')return kind;
  return null;
}

/**
 * The groups a new record may go into: people groups of the person's role (a person's group must be of
 * their role), truck groups, or machine groups. Everything else has none.
 */
export function quickAddGroupChoices<G extends {id:string;belongsTo:DirectoryGroupKind}>(kind:QuickAddKind,role:PersonRole|null,groups:readonly G[]):G[]{
  const belongsTo:DirectoryGroupKind|null=quickAddGroupKind(kind)==='person'?role:kind==='truck'||kind==='machine'?kind:null;
  return belongsTo?groups.filter(group=>group.belongsTo===belongsTo):[];
}

/** Whether a picker heading gets a "+ Add to …" row: only a group a new record of this picker may go into. */
export function quickAddFitsGroup<G extends {id:string;belongsTo:DirectoryGroupKind}>(kind:QuickAddKind,groups:readonly G[],groupId:string):boolean{
  const roles=quickAddRoles(kind);
  return (roles.length?roles:[null]).some(role=>quickAddGroupChoices(kind,role,groups).some(group=>group.id===groupId));
}

/** The role the sheet starts on: the picker's own role, or for a Driver / Operator picker the role of the tapped group. */
export function quickAddStartRole<G extends {id:string;belongsTo:DirectoryGroupKind}>(kind:QuickAddKind,groups:readonly G[],tappedGroupId:string|null|undefined):PersonRole|null{
  const roles=quickAddRoles(kind);
  return roles.find(role=>quickAddStartGroup(kind,role,groups,tappedGroupId)!==null)??roles[0]??null;
}

/**
 * The group the sheet starts on: the open group the user tapped "+ Add to …" under, when the new record
 * may go there; otherwise No group (null).
 */
export function quickAddStartGroup<G extends {id:string;belongsTo:DirectoryGroupKind}>(kind:QuickAddKind,role:PersonRole|null,groups:readonly G[],tappedGroupId:string|null|undefined):string|null{
  if(!tappedGroupId)return null;
  return quickAddGroupChoices(kind,role,groups).some(group=>group.id===tappedGroupId)?tappedGroupId:null;
}

/** The comparison key: capitals and extra spaces are ignored; a truck plate also ignores the spaces inside it. */
export function quickAddKey(kind:QuickAddKind,text:string):string{
  const trimmed=text.trim().replace(/\s+/g,' ');
  return kind==='truck'?trimmed.replace(/\s/g,'').toLocaleUpperCase('en-US'):trimmed.toLocaleLowerCase('en-US');
}

/** A record already offered by the picker under the same name (or plate). Choosing it avoids a second copy. */
export function findQuickAddMatch<O extends {id:string;label:string}>(kind:QuickAddKind,text:string,existing:readonly O[]):O|null{
  const key=quickAddKey(kind,text);
  if(!key)return null;
  return existing.find(option=>quickAddKey(kind,option.label)===key)??null;
}

/**
 * The category the item sheet starts on. Item pickers group by category; the tapped group is matched
 * by id first and then by name (some screens key their groups by the category name).
 */
export function quickAddStartCategory<C extends {id:string;name:string}>(categories:readonly C[],tapped:{id?:string|null;label?:string|null}|null|undefined):string{
  if(!tapped)return '';
  const byId=categories.find(category=>category.id===tapped.id);
  if(byId)return byId.id;
  const name=(tapped.label??tapped.id??'').trim().toLocaleLowerCase('en-US');
  return categories.find(category=>category.name.trim().toLocaleLowerCase('en-US')===name)?.id??'';
}

/** The usage areas a quick-added item gets: the picker's own area, added to any the item already has. */
export function quickAddItemUsage(existing:readonly UsageArea[],use:UsageArea):UsageArea[]{
  return existing.includes(use)?[...existing]:[...existing,use];
}

/** The saved record handed back to the picker, which chooses it. */
export type QuickAddedRecord={id:string;label:string};

/** What the sheet sends to be saved. */
export type QuickAddDraft={
  kind:QuickAddKind;
  name:string;
  role?:PersonRole;
  phone?:string;
  makeModel?:string;
  groupId?:string|null;
  categoryId?:string;
  unitId?:string;
  itemUse?:UsageArea;
  customerType?:'individual'|'company';
};

/** Checks the sheet before saving; returns a message for the first problem, or null. */
export function quickAddProblem(draft:QuickAddDraft):string|null{
  if(!draft.name.trim())return draft.kind==='truck'?'Enter the truck plate.':'Enter the name.';
  if(draft.name.trim().length>120)return 'Keep the name under 120 characters.';
  const roles=quickAddRoles(draft.kind);
  if(roles.length&&!(draft.role&&roles.includes(draft.role)))return 'Choose the role.';
  if(draft.kind==='item'){
    if(!draft.categoryId)return 'Choose the category.';
    if(!draft.unitId)return 'Choose the unit.';
    if(!draft.itemUse)return 'This picker cannot add items.';
  }
  return null;
}
