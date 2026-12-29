/**
 * What the website may ask of the records (DEC-730): the app's own record
 * classes, and in each the calls its screens make. Nothing else can be asked.
 * `tests/unit/app-site-calls.test.ts` compares this list with the app's source,
 * so a call that is added there and forgotten here is noticed.
 */
export const APP_CALLS = {
  AttendanceRepository: [
    'getSetup', 'listDay', 'saveEntry', 'removeEntry',
  ],
  BitumenRepository: [
    'getSetup', 'getOverview', 'recordDelivery', 'editBatch', 'cancelBatch', 'setUsingBatch', 'closeBatch', 'reopenBatch', 'getCompanyIdentity',
    'getUseSetup', 'saveRule', 'enableSeries', 'syncUse', 'moveLoad', 'getAutoPlaceToday', 'setAutoPlaceToday', 'getLeftOutLoad', 'addLoadToBatch',
    'adjustBatch', 'getFillSetup', 'previewFill', 'recordFill', 'cancelFill', 'addGrade', 'setGradeActive',
  ],
  BusinessDocumentRepository: [
    'getSettings', 'saveSettings', 'setNextDocumentNumber', 'getBillingContact', 'saveBillingContact', 'listEligibleRecords', 'inclusionFor',
    'createDraft', 'removeRecordsFromDraft', 'updateDraft', 'issueDocument', 'cancelDocument', 'getDocument', 'listDocuments',
  ],
  BusinessReportRepository: [
    'getReportData',
  ],
  CatalogRepository: [
    'listCategories', 'listItems', 'listUnits', 'createCategory', 'createItem', 'updateItem',
  ],
  CompanyHeaderRepository: [
    'getPlantExtras', 'savePlantExtras', 'getProjectCompany', 'saveProjectCompany', 'removeProjectCompany', 'getProjectHeaderDefault',
    'setProjectHeaderDefault', 'resolveHeader', 'getLoadNameStatus', 'updateLoadCompanyName', 'listLoadNameUpdates',
  ],
  CompanyTotalsRepository: [
    'getCompanyTotals', 'listRecords', 'listUsageRecords', 'getCompanyLoadTotals', 'listCustomerChoices', 'listCompanyLoads',
  ],
  ConstructionLiftRepository: [
    'listLiftsForFoundation', 'listLiftsForWall', 'getLift', 'createLift', 'correctLift', 'saveStonePhase', 'saveConcreteMatrixPhase',
    'reorderPlannedLifts', 'reconcileFoundation', 'reconcileWall', 'getLegacyCompositeStage',
  ],
  ContractQuantitiesRepository: [
    'getSetup', 'getCompanyIdentity', 'listProject', 'totalsTargets', 'targetTableOn', 'getItem', 'createItem', 'editItem', 'cancelItem',
    'finishItem', 'reopenItem', 'addAdjustment', 'addSiteEntry', 'previewModeChange', 'changeTrackingMode', 'listSiteEntries', 'linkLoad',
    'linkLoads', 'moveLoad', 'unlinkLoad', 'linkableLoads', 'candidatesFor',
  ],
  CustomDirectoryRepository: [
    'listDirectories', 'createDirectory', 'updateDirectory', 'setDirectoryActive', 'moveDirectory', 'listEntries', 'createEntry', 'updateEntry',
    'setEntryActive', 'moveEntry', 'listSelectionOptions',
  ],
  DayRecordsRepository: [
    'listIssues', 'listDailyReports',
  ],
  DirectoryGroupRepository: [
    'listGroupedRecords', 'listGroupMembers', 'setGroupMembers', 'moveRecordsToGroup', 'previewEntryMove', 'moveEntries', 'getTruckCrewHints',
  ],
  DocumentSignerRepository: [
    'listSigners', 'getSigner', 'createSigner', 'updateSigner', 'saveSignature', 'setSignerActive', 'listEvents', 'getDeliverySigner',
    'setDeliverySigner',
  ],
  FinancialRepository: [
    'getOverview', 'getProjectFinancials', 'createOpeningBalance', 'recordPayment', 'cancelPayment', 'cancelOpeningBalance', 'recordAccountPayment',
    'applyUnallocatedPayment', 'cancelAccountPayment',
  ],
  FuelRepository: [
    'getSetup', 'getOverview', 'setCurrentPrice', 'recordDelivery', 'recordFill', 'recordGauge', 'cancelMovement', 'correctFill', 'correctDelivery',
    'createCompanySite', 'renameCompanySite', 'setCompanySiteActive', 'getBatchOverview', 'setUsingDieselBatch', 'closeDieselBatch',
    'reopenDieselBatch', 'startDieselBatches', 'editBatch', 'cancelBatch', 'previewTankFill', 'createFuelStation', 'renameFuelStation',
    'setFuelStationActive', 'getCompanyIdentity',
  ],
  LoadNumberSeriesRepository: [
    'listSeries', 'createSeries', 'updateSeries', 'setSeriesActive', 'assignItem', 'previewNextLoadNumber',
  ],
  LoadRepository: [
    'getSetupOptions', 'createUnit', 'createConversion', 'listMeasurementUnits', 'updateUnit', 'removeUnit', 'setUnitActive', 'listConversionOptions',
    'updateConversion', 'removeConversion', 'setConversionActive', 'createProject', 'createSubProject', 'listProjects', 'updateProjectStatus',
    'updateProjectStartDate', 'updateProjectInformation', 'listConsultingAgencyOptions', 'listPeople', 'createPerson', 'updatePerson',
    'setPersonActive', 'createTruck', 'updateTruck', 'createMachine', 'updateMachine', 'getDirectoryProfiles', 'setTruckActive', 'setMachineActive',
    'getDraft', 'saveDraft', 'clearDraft', 'confirmLoad', 'listLoads', 'getLoad', 'noteCopy', 'finalCopyNotNeeded', 'saveLoadSignature', 'saveLoadSupplierSignature', 'correctLoad',
    'getCorrectionContext', 'cancelLoad',
  ],
  PavementRepository: [
    'getSetup', 'listCalculations', 'saveCalculation',
  ],
  ProfileRepository: [
    'listCustomers', 'createCustomer', 'setCustomerActive', 'setCustomerVat', 'getCompanySettings', 'saveCompanySettings', 'savePdfSettings',
    'getDemoArchiveStatus', 'setDemoRecordsArchived', 'listConsultingAgencies', 'createConsultingAgency', 'updateConsultingAgency',
    'setConsultingAgencyActive',
  ],
  ProjectReportRepository: [
    'getSetup', 'listReports', 'getReportForDate', 'listLinkedLoads', 'listLinkedQuarryLoads', 'listLinkedFuelFills', 'listLinkedContractProgress',
    'listProjectContractFinal', 'listProjectContractWhole', 'listLinkedWasteDumps', 'listLinkedWallWork', 'listLinkedFoundationActivity',
    'listProjectLoads', 'listProjectWasteDumps', 'saveReport',
  ],
  ProjectTotalsRepository: [
    'getProjectTotals', 'listContributingRecords', 'listFuelFills',
  ],
  QuarryRepository: [
    'getSetup', 'createSupplier', 'updateSupplier', 'confirmPurchase', 'confirmDelivery', 'incrementPurchase', 'listPurchases', 'getSteelSettings',
    'saveSteelSettings', 'correctPurchase', 'cancelPurchase', 'reactivatePurchase',
  ],
  QuickTextRepository: [
    'getSetup', 'save', 'list',
  ],
  ScheduleRepository: [
    'getSetup', 'listTasks', 'createTask', 'updateTask', 'setTaskStatus',
  ],
  StockRepository: [
    'getSetup', 'getOverview', 'recordBatch', 'listLinkableLoads', 'recordBatchesFromLoads', 'editBatch', 'cancelBatch', 'recordUse', 'closeBatch',
    'reopenBatch', 'getCompanyIdentity', 'getRulesSetup', 'saveRule', 'setRuleEnabled', 'syncUse', 'adjustLoadUse', 'cancelUse',
  ],
  SupervisorRepository: [
    'listSupervisors', 'createSupervisor', 'updateSupervisor', 'setSupervisorActive', 'saveSupervisorSignature',
  ],
  WallRepository: [
    'getSetup', 'listWalls', 'getWall', 'saveWall', 'addConsumption', 'correctConsumption', 'listConcretePurposes', 'createConcretePurpose',
    'listLayers', 'saveLayers', 'listConstructionSections', 'createConstructionSection', 'renameConstructionSection', 'listFoundations',
    'getFoundation', 'createFoundation', 'changeFoundationStatus', 'correctFoundation', 'correctFoundationCuring', 'linkWallToFoundation',
    'getFoundationComposition', 'setFoundationMode', 'saveStoneCorePosition', 'saveStoneCoreOffsets', 'addFoundationCompositionRecord',
    'cancelFoundationCompositionRecord', 'correctFoundationCompositionRecord',
  ],
  WasteRepository: [
    'getSetup', 'addWasteDump', 'addWasteDumpFromCounter', 'listWasteDumps', 'listWasteHistory', 'getCompanyIdentity', 'listWasteCounters',
    'saveWasteCounter', 'removeWasteCounter', 'updateWasteDump', 'cancelWasteDump', 'getProjectSummary', 'getSiteSummary',
  ],
  WholeTargetRepository: [
    'getWholeView', 'getWholeTarget', 'targetContext', 'wholeFormLocations', 'previewWholeTarget', 'createWholeTarget', 'editWholeTarget',
    'previewTotalMode', 'changeTotalMode', 'previewFinishWhole', 'finishWholeTarget', 'reopenWholeTarget', 'cancelWholeTarget',
    'listUnlinkedSubProjects', 'previewLink', 'linkTarget', 'targetLinkOffer', 'wholeTargetsForNewTarget', 'createTargetAndLink', 'unlinkTarget',
  ],
  WorkspaceRepository: [
    'getProjectWorkspace', 'listProjectActivities', 'getLastRecordedActivityDates', 'createIssue', 'setIssueResolved', 'search',
    'getAttentionSnapshot',
  ],
} as const satisfies Record<string, readonly string[]>;

export type RecordClass = keyof typeof APP_CALLS;

/** Calls of the app that are left out on purpose, and why. */
export const NOT_ON_THE_WEBSITE: Readonly<Record<string, string>> = {
  BackupRepository: 'the server makes its own backups, and nobody may replace all records from a browser',
  CloudRepository: 'the earlier cloud, which is switched off',
  'WorkspaceRepository.addProjectPhoto': 'photos stay on the device where they were added (DEC-719)',
};

export function isAppCall(recordClass: string, method: string): recordClass is RecordClass {
  return Object.hasOwn(APP_CALLS, recordClass) && (APP_CALLS[recordClass as RecordClass] as readonly string[]).includes(method);
}
