import type {ContractItem,ContractItemDraft,ContractTrackingMode} from '../../domain/contractQuantities';
import type {WholeFigures,WholeHistoryKind,WholeMember,WholeTarget,WholeTargetDraft,WholeTotalMode} from '../../domain/wholeTargets';
import type {ContractRowView} from './ContractQuantitiesRepository';

/** A target of one sub-project as the whole-project page lists it. */
export type WholeTargetRow=ContractRowView&{projectId:string;subProjectName:string;wholeTargetId:string|null};
export type WholeCard={whole:WholeTarget;figures:WholeFigures};
export type WholeView={
  /** False for a project without sub-projects: show today's page unchanged. */
  hasSubProjects:boolean;
  /** Live whole-project targets added up from sub-projects, and those with a set total. */
  sum:WholeCard[];set:WholeCard[];
  cancelled:WholeTarget[];
  subProjects:{projectId:string;name:string;rows:WholeTargetRow[]}[];
  /** Live sub-project targets that are in no whole-project total. */
  notGrouped:WholeTargetRow[];
};
export type WholeHistoryLine={id:string;kind:WholeHistoryKind;reason:string|null;details:Record<string,unknown>;createdAt:string};
export type WholeDetail=WholeCard&{history:WholeHistoryLine[]};

/**
 * For the form: what each sub-project already has under this name and unit. `otherTargets` counts its live targets in this unit under
 * another name: when there is one, the form never creates a target there; it is linked with Link instead (DEC-590 H). `taken` is set when
 * the sub-project's only same-name targets are already in another whole-project total; those are not counted in `otherTargets`.
 * `match.linked` is false for a same-name target in no total yet: the form shows "Link it when I save", off by default, and links it
 * only when that box is ticked (the draft location then carries its `itemId`).
 */
export type WholeFormLocation={subProjectId:string;name:string;match:{itemId:string;name:string;label:string;quantity:number;used:number;unitPriceUsd:number|null;editNeedsReason:boolean;linked:boolean}|null;otherTargets:number;
  taken:{name:string;wholeName:string}|null};

/** DEC-590 (C, F). One sub-project target in a link list: name first, then material and unit. */
export type WholeLinkCandidate={
  itemId:string;name:string;/** "Sub base, t". */detail:string;/** "Sub base - road - Sub base, t". */label:string;
  quantity:number;used:number;/** Same name and unit as the whole-project target: listed first, "Same name - suggested", never linked by itself. */sameName:boolean;
  /** Why it cannot be linked (already in another total), or null. */refusal:string|null;
};
/** DEC-590 (B). A sub-project that has no target in this whole-project total yet. */
export type WholeUnlinkedSub={
  subProjectId:string;name:string;addedOn:string;
  /** Its live targets in the whole-project unit, same name first. Empty means "Create a new target" is offered. */
  candidates:WholeLinkCandidate[];
  /** How a new target would track used: copied from a target already in the total, or null when none is. */
  newTargetTemplate:{trackingMode:ContractTrackingMode;materialIds:string[];materialNames:string[]}|null;
};
/** Link an existing target, or (only when the sub-project has no target in the unit) create one and link it. */
export type WholeLinkInput={itemId:string}|{subProjectId:string;create:{name:string;quantity:string;unitPriceUsd?:string;trackingMode:ContractTrackingMode;materialIds:string[]}};
/** DEC-590 (C). The total before and after; nothing is saved. In add-up mode the target's limit and used are added; in set-total mode the total stays. */
export type WholeLinkPreview={ok:boolean;errors:string[];whole:WholeTarget;before:WholeFigures;after:WholeFigures|null;target:{name:string;label:string;quantity:number;used:number;subProjectName:string}|null};
/** DEC-590 (D). A whole-project target offered to a sub-project target, name first. */
export type WholeLinkOption={wholeTargetId:string;name:string;/** "Sub base, t · 1,500 t" parts. */detail:string;allowed:number;unitSymbol:string;sameName:boolean;refusal:string|null};
/** DEC-590 (D). The target page: its whole-project total, or the totals it can be added to. */
export type TargetLinkOffer={linked:{id:string;name:string}|null;/** False for a main-project target or a cancelled one. */canLink:boolean;options:WholeLinkOption[]};

/** "These will be created": nothing is saved until createWholeTarget or editWholeTarget is called with the same draft. */
export type WholePreview={
  ok:boolean;errors:string[];
  name:string;unitSymbol:string;totalMode:WholeTotalMode;
  total:number;assigned:number;unassigned:number;overAssigned:number;used:number;
  /** Editing only: the figures as they are now. */
  before:WholeFigures|null;
  creates:{subProjectId:string;subProjectName:string;name:string;unitSymbol:string;quantity:number;unitPriceUsd:number|null;materialIds:string[];materialNames:string[];trackingMode:ContractTrackingMode}[];
  changes:{itemId:string;subProjectName:string;name:string;quantity:{from:number;to:number};unitPriceUsd:{from:number|null;to:number|null};used:number;reason:string|null}[];
  /** Existing sub-project targets that join this whole-project target: only those ticked "Link it when I save". */
  links:{itemId:string;subProjectName:string;label:string;quantity:number;used:number}[];
};

export type WholeFinishPreview=WholeCard&{open:WholeMember[];finished:WholeMember[]};
export type WholeChangePreview={before:WholeFigures;after:WholeFigures};
export type WholeModePreview=WholeChangePreview&{from:WholeTotalMode;to:WholeTotalMode;needsReason:boolean};
/** The whole-project target a target is part of, for its page. */
export type TargetWholeContext={whole:{id:string;name:string}|null};

export interface WholeTargetRepository{
  getWholeView(projectId:string):Promise<WholeView>;
  getWholeTarget(wholeTargetId:string):Promise<WholeDetail>;
  /** The whole-project target of one target, for its page. */
  targetContext(contractItemId:string):Promise<TargetWholeContext>;
  wholeFormLocations(projectId:string,name:string,unitId:string,wholeTargetId?:string):Promise<WholeFormLocation[]>;
  previewWholeTarget(projectId:string,draft:WholeTargetDraft,wholeTargetId?:string):Promise<WholePreview>;
  createWholeTarget(projectId:string,draft:WholeTargetDraft):Promise<WholeTarget>;
  editWholeTarget(wholeTargetId:string,draft:WholeTargetDraft):Promise<WholeTarget>;
  previewTotalMode(wholeTargetId:string,to:WholeTotalMode,setQuantity?:string):Promise<WholeModePreview>;
  changeTotalMode(wholeTargetId:string,to:WholeTotalMode,input:{setQuantity?:string;reason:string}):Promise<WholeTarget>;
  previewFinishWhole(wholeTargetId:string):Promise<WholeFinishPreview>;
  finishWholeTarget(wholeTargetId:string,completedOn:string):Promise<WholeTarget>;
  reopenWholeTarget(wholeTargetId:string,reason:string,reopenItemIds?:string[]):Promise<WholeTarget>;
  cancelWholeTarget(wholeTargetId:string,reason:string):Promise<WholeTarget>;

  /* DEC-590. Linking sub-project targets one at a time; nothing is ever linked or merged because targets share a material. */
  /** Every live sub-project with no target in this total, at once including one added later. */
  listUnlinkedSubProjects(wholeTargetId:string):Promise<WholeUnlinkedSub[]>;
  previewLink(wholeTargetId:string,input:WholeLinkInput):Promise<WholeLinkPreview>;
  /** One transaction with history and sync_outbox; a second identical call is refused and writes nothing. */
  linkTarget(wholeTargetId:string,input:WholeLinkInput):Promise<WholeTarget>;
  /** For a target's own page: its total, or the whole-project targets in its unit it can join. */
  targetLinkOffer(contractItemId:string):Promise<TargetLinkOffer>;
  /** For the add-target form of a sub-project: the whole-project targets in that unit, same name first. */
  wholeTargetsForNewTarget(subProjectId:string,unitId:string,name:string):Promise<WholeLinkOption[]>;
  /** Saves a new sub-project target and adds it to the chosen whole-project target in one transaction. */
  createTargetAndLink(subProjectId:string,draft:ContractItemDraft,wholeTargetId:string):Promise<ContractItem>;
  /** Takes a target out of its total, with a reason; the target and its loads do not change. */
  unlinkTarget(contractItemId:string,reason:string):Promise<WholeTarget>;
}
