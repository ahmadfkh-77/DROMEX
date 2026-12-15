import type {ContractItem,ContractTrackingMode} from '../../domain/contractQuantities';
import type {GeneralLinkMode,GeneralMoveMode,WholeFigures,WholeHistoryKind,WholeMember,WholeTarget,WholeTargetDraft,WholeTotalMode} from '../../domain/wholeTargets';
import type {ContractRowView} from './ContractQuantitiesRepository';

/** A target of one sub-project (or of General) as the whole-project page lists it. */
export type WholeTargetRow=ContractRowView&{projectId:string;/** Null for a General target. */subProjectName:string|null;wholeTargetId:string|null};
export type WholeCard={whole:WholeTarget;figures:WholeFigures};
export type WholeView={
  /** False for a project without sub-projects: show today's page unchanged. */
  hasSubProjects:boolean;
  /** Live whole-project targets added up from sub-projects, and those with a set total. */
  sum:WholeCard[];set:WholeCard[];
  cancelled:WholeTarget[];
  subProjects:{projectId:string;name:string;rows:WholeTargetRow[]}[];
  /** The main project's own targets (before sub-projects). One added to a whole-project total has its wholeTargetId. */
  general:WholeTargetRow[];
  /** Live sub-project targets that are in no whole-project total. */
  notGrouped:WholeTargetRow[];
};
export type WholeHistoryLine={id:string;kind:WholeHistoryKind;reason:string|null;details:Record<string,unknown>;createdAt:string};
export type WholeDetail=WholeCard&{history:WholeHistoryLine[]};

/** For the form: what each sub-project already has under this name and unit. */
export type WholeFormLocation={subProjectId:string;name:string;match:{itemId:string;name:string;quantity:number;used:number;unitPriceUsd:number|null;editNeedsReason:boolean}|null};

/** "These will be created": nothing is saved until createWholeTarget or editWholeTarget is called with the same draft. */
export type WholePreview={
  ok:boolean;errors:string[];
  name:string;unitSymbol:string;totalMode:WholeTotalMode;
  total:number;assigned:number;unassigned:number;overAssigned:number;used:number;
  /** Editing only: the figures as they are now. */
  before:WholeFigures|null;
  creates:{subProjectId:string;subProjectName:string;name:string;unitSymbol:string;quantity:number;unitPriceUsd:number|null;materialIds:string[];materialNames:string[];trackingMode:ContractTrackingMode}[];
  changes:{itemId:string;subProjectName:string;name:string;quantity:{from:number;to:number};unitPriceUsd:{from:number|null;to:number|null};used:number;reason:string|null}[];
  /** Existing sub-project targets that join this whole-project target. */
  links:{itemId:string;subProjectName:string}[];
};

export type WholeFinishPreview=WholeCard&{open:WholeMember[];finished:WholeMember[]};
export type WholeChangePreview={before:WholeFigures;after:WholeFigures};
export type WholeModePreview=WholeChangePreview&{from:WholeTotalMode;to:WholeTotalMode;needsReason:boolean};
export type GeneralCandidate={item:ContractItem;used:number};

export type GeneralLinkOptions={general:ContractItem;used:number;subProjects:{projectId:string;name:string;/** Why this sub-project cannot be chosen; null when it can. */blockedReason:string|null;match:{itemId:string;quantity:number;used:number}|null}[]};
export type TargetFigures={quantity:number;used:number;percentUsed:number};
export type GeneralLinkOutcome={
  location:{before:TargetFigures|null;after:TargetFigures|null};
  /** Null when no whole-project target is involved. */
  whole:{before:WholeFigures;after:WholeFigures}|null;
};
export type GeneralLinkPreview={
  kind:'move'|'merge';subProjectId:string;subProjectName:string;
  general:{itemId:string;name:string;unitSymbol:string;quantity:number;used:number};
  /** The sub-project's matching target, which keeps its price and way of counting. Null for a move. */
  target:{itemId:string;quantity:number;used:number;unitPriceUsd:number|null;tracking:ContractTrackingMode}|null;
  /** The whole-project target the figures are for, and whether the sub-project target joins it now. */
  whole:{id:string;name:string;totalMode:WholeTotalMode;joins:boolean}|null;
  /** Another whole-project target the General one is taken out of by this link. */
  leaves:{id:string;name:string;before:WholeFigures;after:WholeFigures}|null;
  /** For a merge the Owner must pick `extra` or `included`; for a move there is only `move`. */
  outcomes:Partial<Record<GeneralLinkMode,GeneralLinkOutcome>>;
};
export type GeneralUndoPreview={mode:GeneralLinkMode;linkedAt:string;subProjectName:string;blockedReason:string|null;general:{quantity:number;used:number}}&GeneralLinkOutcome;

export type TargetWholeContext={
  whole:{id:string;name:string}|null;
  /** 'general': a main-project target; 'moved': it became this sub-project's target; 'merged': counted inside another and locked. */
  generalState:'general'|'moved'|'merged'|null;
  mergedInto:{id:string;name:string;projectId:string}|null;
  canLinkToSubProject:boolean;
  /** Set when every sub-project would be refused. */
  linkBlockedReason:string|null;
  /** General targets linked into this one (or this one itself when moved), each undoable unless blocked. */
  links:{generalItemId:string;name:string;mode:GeneralLinkMode;quantity:number;used:number;linkedAt:string;blockedReason:string|null}[];
};

/* ── DEC-588. Moving a General target's used amount to sub-projects ── */

/** One move, as the General page and its history list it. */
export type GeneralMoveLine={
  id:string;subProjectId:string;subProjectName:string;targetItemId:string;targetName:string;amount:number;mode:GeneralMoveMode;
  /** The local day of the move (YYYY-MM-DD) and when it was saved. */movedOn:string;createdAt:string;
  /** True when the move created the sub-project's target. */createdTarget:boolean;
  undoneAt:string|null;undoReason:string|null;
  /** Why it cannot be undone now; null when it can (or when it is already undone). */blockedReason:string|null;
};
/** A General target of a project with sub-projects: what it used, what was moved and what is left to move. */
export type GeneralMoveState={
  /** False when the target is not a General target of a project with sub-projects: its page stays as it is today. */
  usedOnly:boolean;
  unitSymbol:string;
  /** Used before any move (its own loads, site entries and adjustments), moved, and left in General. */
  usedAtFirst:number;moved:number;unmoved:number;
  /** The stored quantity, still shown on Daily Reports dated before the first sub-project (`splitOn`). */
  storedQuantity:number;splitOn:string|null;
  /** Null when a move can be made; otherwise why not. */
  moveBlockedReason:string|null;
  moves:GeneralMoveLine[];
};
export type MoveTargetChoice={itemId:string;name:string;quantity:number;used:number;percentUsed:number;unitPriceUsd:number|null;wholeTargetId:string|null;/** Why this target cannot take the move; null when it can. */blockedReason:string|null};
export type MoveDestination={subProjectId:string;name:string;/** Its live targets in the General unit, any name. Empty means one will be created. */targets:MoveTargetChoice[]};
export type GeneralMoveDraft={
  subProjectId:string;
  /** Required when the sub-project has several targets in the unit. */targetItemId?:string;
  amount:string;
  /** Required to save; nothing is chosen for the Owner. */mode?:GeneralMoveMode;
  /** Only when the sub-project has no target in the unit: its limit and optional price. */newTarget?:{quantity:string;unitPriceUsd:string};
};
export type MoveFigures={quantity:number;used:number;percentUsed:number;remaining:number};
export type GeneralMoveOutcome={
  general:{before:number;after:number};
  /** Before is null when the target will be created. */location:{before:MoveFigures|null;after:MoveFigures};
  whole:{before:WholeFigures;after:WholeFigures}|null;
};
export type GeneralMovePreview={
  ok:boolean;errors:string[];
  subProjectId:string;subProjectName:string;unitSymbol:string;generalName:string;unmoved:number;amount:number|null;
  /** The destination target, or null when one will be created (`creates`). */
  target:{itemId:string;name:string;quantity:number;used:number;unitPriceUsd:number|null;/** The only target in the unit there. */only:boolean}|null;
  /** Several targets in the unit and none chosen yet: choose one of these first. */
  choices:MoveTargetChoice[];
  creates:{name:string;quantity:number|null;unitPriceUsd:number|null;materialNames:string[];trackingMode:ContractTrackingMode}|null;
  /** The whole-project total the figures are for, and whether the destination joins it with this move. */
  whole:{id:string;name:string;joins:boolean}|null;
  /** amount × the destination's price; null without a price or an amount. */
  valueUsd:number|null;priceUsd:number|null;
  /** Null until the amount (and, for a new target, its limit) is valid. */
  outcomes:Record<GeneralMoveMode,GeneralMoveOutcome>|null;
};
export type GeneralMoveUndoPreview={
  move:GeneralMoveLine;blockedReason:string|null;
  general:{before:number;after:number};
  location:{before:MoveFigures;after:MoveFigures};
  whole:{before:WholeFigures;after:WholeFigures}|null;
};

export interface WholeTargetRepository{
  /** DEC-588. The General page: used only, moves and what is left to move. */
  generalMoveState(generalItemId:string):Promise<GeneralMoveState>;
  /** DEC-588. Every sub-project with its targets in the General unit. Nothing changes. */
  moveDestinations(generalItemId:string):Promise<MoveDestination[]>;
  previewGeneralMove(generalItemId:string,draft:GeneralMoveDraft):Promise<GeneralMovePreview>;
  /** Saves the move previewed with the same draft. Loads are never rewritten. */
  moveGeneral(generalItemId:string,draft:GeneralMoveDraft):Promise<GeneralMoveLine>;
  previewUndoGeneralMove(moveId:string):Promise<GeneralMoveUndoPreview>;
  /** Undoes a move with a reason; lowers the limit by any extra work; refused once new loads count there since the move. */
  undoGeneralMove(moveId:string,reason:string):Promise<void>;

  getWholeView(projectId:string):Promise<WholeView>;
  getWholeTarget(wholeTargetId:string):Promise<WholeDetail>;
  /** The whole-project target and General links of one target, for its page. */
  targetContext(contractItemId:string):Promise<TargetWholeContext>;
  wholeFormLocations(projectId:string,name:string,unitId:string,wholeTargetId?:string):Promise<WholeFormLocation[]>;
  previewWholeTarget(projectId:string,draft:WholeTargetDraft,wholeTargetId?:string):Promise<WholePreview>;
  createWholeTarget(projectId:string,draft:WholeTargetDraft):Promise<WholeTarget>;
  editWholeTarget(wholeTargetId:string,draft:WholeTargetDraft):Promise<WholeTarget>;
  previewTotalMode(wholeTargetId:string,to:WholeTotalMode,setQuantity?:string):Promise<WholeModePreview>;
  changeTotalMode(wholeTargetId:string,to:WholeTotalMode,input:{setQuantity?:string;reason:string}):Promise<WholeTarget>;
  generalCandidates(wholeTargetId:string):Promise<GeneralCandidate[]>;
  previewAddGeneral(wholeTargetId:string,contractItemId:string):Promise<WholeChangePreview>;
  addGeneralTarget(wholeTargetId:string,contractItemId:string):Promise<void>;
  removeGeneralTarget(wholeTargetId:string,reason:string):Promise<void>;
  linkOptions(generalItemId:string):Promise<GeneralLinkOptions>;
  previewGeneralLink(generalItemId:string,subProjectId:string):Promise<GeneralLinkPreview>;
  linkGeneral(generalItemId:string,subProjectId:string,merge?:'extra'|'included'):Promise<void>;
  previewUndoGeneralLink(generalItemId:string):Promise<GeneralUndoPreview>;
  undoGeneralLink(generalItemId:string,reason:string):Promise<void>;
  previewFinishWhole(wholeTargetId:string):Promise<WholeFinishPreview>;
  finishWholeTarget(wholeTargetId:string,completedOn:string):Promise<WholeTarget>;
  reopenWholeTarget(wholeTargetId:string,reason:string,reopenItemIds?:string[]):Promise<WholeTarget>;
  cancelWholeTarget(wholeTargetId:string,reason:string):Promise<WholeTarget>;
}
