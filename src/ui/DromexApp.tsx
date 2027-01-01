import {useCallback,useEffect,useMemo,useState,useSyncExternalStore,type ReactNode} from 'react';
import {Animated,AppState,Platform,SafeAreaView,StatusBar,StyleSheet,Text,TouchableOpacity,View} from 'react-native';
import {topInset} from './statusBarInset';
import {useSQLiteContext} from 'expo-sqlite';
import Storage from 'expo-sqlite/kv-store';

import {SqliteBusinessReportRepository} from '../data/repositories/SqliteBusinessReportRepository';
import {SqliteBackupRepository} from '../data/repositories/SqliteBackupRepository';
import {SqliteCatalogRepository} from '../data/repositories/SqliteCatalogRepository';
import {SqliteCloudRepository} from '../data/repositories/SqliteCloudRepository';
import {SqliteConstructionLiftRepository} from '../data/repositories/SqliteConstructionLiftRepository';
import {SqliteCustomDirectoryRepository} from '../data/repositories/SqliteCustomDirectoryRepository';
import {SqliteDirectoryGroupRepository} from '../data/repositories/SqliteDirectoryGroupRepository';
import {DirectoryGroupsProvider} from './components/DirectoryGroupsContext';
import {QuickAddProvider} from './components/QuickAdd';
import {makeQuickAddService} from './quickAddService';
import {SqliteSupervisorRepository} from '../data/repositories/SqliteSupervisorRepository';
import {SqliteProjectTotalsRepository} from '../data/repositories/SqliteProjectTotalsRepository';
import {SqliteBusinessDocumentRepository} from '../data/repositories/SqliteBusinessDocumentRepository';
import {SqliteDayRecordsRepository} from '../data/repositories/SqliteDayRecordsRepository';
import {SqliteAttendanceRepository} from '../data/repositories/SqliteAttendanceRepository';
import {AttendanceScreen} from './screens/AttendanceScreen';
import {SqliteCompanyTotalsRepository} from '../data/repositories/SqliteCompanyTotalsRepository';
import {SqliteDocumentSignerRepository} from '../data/repositories/SqliteDocumentSignerRepository';
import {SqliteLoadNumberSeriesRepository} from '../data/repositories/SqliteLoadNumberSeriesRepository';
import type {RecordSnapshot} from '../domain/businessDocuments';
import type {UsageRecord} from '../data/repositories/CompanyTotalsRepository';
import type {DocumentStart} from './documentFlow';
import type {ExplorerLevel} from './components/totals/TotalsExplorer';
import {CompanyTotalsScreen} from './screens/CompanyTotalsScreen';
import {CompanyLoadTotalsScreen} from './screens/CompanyLoadTotalsScreen';
import {CompanyDailyReportScreen,todayKey,type DayRecordRef} from './screens/CompanyDailyReportScreen';
import {loadCompanyDailyReport} from '../services/companyDailyReportLoader';
import {LoadNumberSeriesScreen} from './screens/LoadNumberSeriesScreen';
import {BusinessDocumentSettingsScreen} from './screens/documents/BusinessDocumentSettingsScreen';
import {DocumentReviewScreen} from './screens/documents/DocumentReviewScreen';
import {DocumentScreen} from './screens/documents/DocumentScreen';
import {DocumentsScreen,type DocumentParty} from './screens/documents/DocumentsScreen';
import {SignersScreen} from './screens/documents/SignersScreen';
import {SqliteFinancialRepository} from '../data/repositories/SqliteFinancialRepository';
import {SqliteFuelRepository} from '../data/repositories/SqliteFuelRepository';
import {SqliteBitumenRepository} from '../data/repositories/SqliteBitumenRepository';
import {BitumenScreen} from './screens/BitumenScreen';
import {SqliteStockRepository} from '../data/repositories/SqliteStockRepository';
import {StockScreen} from './screens/StockScreen';
import {bitumenHomeBadge} from '../domain/bitumen';
import {SqliteLoadRepository} from '../data/repositories/SqliteLoadRepository';
import {SqlitePavementRepository} from '../data/repositories/SqlitePavementRepository';
import {SqliteProfileRepository} from '../data/repositories/SqliteProfileRepository';
import {SqliteProjectReportRepository} from '../data/repositories/SqliteProjectReportRepository';
import {SqliteQuarryRepository} from '../data/repositories/SqliteQuarryRepository';
import {SqliteContractQuantitiesRepository} from '../data/repositories/SqliteContractQuantitiesRepository';
import {SqliteQuickTextRepository} from '../data/repositories/SqliteQuickTextRepository';
import {SqliteScheduleRepository} from '../data/repositories/SqliteScheduleRepository';
import {SqliteWasteRepository} from '../data/repositories/SqliteWasteRepository';
import {SqliteWallRepository} from '../data/repositories/SqliteWallRepository';
import {SqliteWorkspaceRepository} from '../data/repositories/SqliteWorkspaceRepository';
import type {DashboardRange} from '../domain/dashboard';
import type {CloudAccountSnapshot} from '../domain/cloud';
import type {Project} from '../domain/loads';
import type {GlobalSearchResult,GlobalSearchRoute} from '../domain/workspace';
import {CreateActionSheet,type CreateAction} from './components/CreateActionSheet';
import {AttentionScreen} from './screens/AttentionScreen';
import {AccountCloudScreen} from './screens/AccountCloudScreen';
import {AccountScreen,LockedAccount,SignInFirst,SignInReminder} from './screens/AccountScreen';
import {LockOver,LockPage} from './screens/LockScreen';
import {useAccount} from './useAccount';
import {useScreenLock} from './useScreenLock';
import {spoken} from '../data/sharing/spoken';
import {SharingContext,useSharing} from './sharing';
import {SharingBar} from './components/SharingSign';
import {TestAppLine} from './components/TestAppLine';
import {SharingScreen} from './screens/SharingScreen';
import {deviceWord} from '../services/account/serverDoor';
import {accountMenu} from '../domain/account';
import {BackupRestoreScreen} from './screens/BackupRestoreScreen';
import {BluetoothPrinterScreen} from './screens/BluetoothPrinterScreen';
import {CatalogScreen} from './screens/CatalogScreen';
import {CustomDirectoriesScreen} from './screens/CustomDirectoriesScreen';
import {CustomersScreen} from './screens/CustomersScreen';
import {DraftCenterScreen,type DraftRoute} from './screens/DraftCenterScreen';
import {FinancialsScreen} from './screens/FinancialsScreen';
import {FuelTrackingScreen} from './screens/FuelTrackingScreen';
import {fuelHomeBadge} from '../domain/fuelBatchViews';
import {AppearanceScreen} from './screens/AppearanceScreen';
import {GlobalSearchScreen} from './screens/GlobalSearchScreen';
import {HomeScreen} from './screens/HomeScreen';
import {LoadCorrectionsScreen} from './screens/LoadCorrectionsScreen';
import {LoadHistoryScreen} from './screens/LoadHistoryScreen';
import {MakeReceiptScreen} from './screens/MakeReceiptScreen';
import {ContractItemFormScreen} from './screens/ContractItemFormScreen';
import {ContractItemScreen} from './screens/ContractItemScreen';
import {ContractQuantitiesScreen} from './screens/ContractQuantitiesScreen';
import {SqliteWholeTargetRepository} from '../data/repositories/SqliteWholeTargetRepository';
import {WholeTargetFormScreen} from './screens/WholeTargetFormScreen';
import {WholeTargetScreen} from './screens/WholeTargetScreen';
import {PeopleEquipmentScreen} from './screens/PeopleEquipmentScreen';
import {PavementCalculatorScreen} from './screens/PavementCalculatorScreen';
import {ProjectCommandCenterScreen} from './screens/ProjectCommandCenterScreen';
import {ProjectsScreen} from './screens/ProjectsScreen';
import {ProjectTotalsScreen} from './screens/ProjectTotalsScreen';
import {QuarryPurchasesScreen} from './screens/QuarryPurchasesScreen';
import {QuickTextScreen} from './screens/QuickTextScreen';
import {ReceiptSetupScreen} from './screens/ReceiptSetupScreen';
import {ReportsScreen} from './screens/ReportsScreen';
import {ScheduleScreen} from './screens/ScheduleScreen';
import {SettingsScreen} from './screens/SettingsScreen';
import {HeaderCompaniesProvider} from './components/useExportHeader';
import {CompanySetupsScreen} from './screens/CompanySetupsScreen';
import {ProjectCompanyScreen} from './screens/ProjectCompanyScreen';
import {SqliteCompanyHeaderRepository} from '../data/repositories/SqliteCompanyHeaderRepository';
import {SupervisorsScreen} from './screens/SupervisorsScreen';
import {PdfSettingsScreen} from './screens/PdfSettingsScreen';
import {WasteDumpScreen} from './screens/WasteDumpScreen';
import {WallConstructionScreen} from './screens/WallConstructionScreen';
import {WorkspaceHubScreen} from './screens/WorkspaceHubScreen';
import {ProjectTreeProvider,useProjectTree} from './components/ProjectPicker';
import {familyFromProjects,placeName} from '../domain/projectPlace';
import {wholeFamily} from '../domain/projectLoadRecords';
import {colors} from './theme';

type Screen='home'|'projects'|'recordsHub'|'moreHub'|'projectCommand'|'projectTotals'|'contractQuantities'|'contractItem'|'contractItemForm'|'wholeTarget'|'wholeTargetForm'|'search'|'drafts'|'attention'|'backup'|'cloud'|'sharing'|'printer'|'makeReceipt'|'loads'|'loadCorrections'|'receiptSetup'|'pdfSettings'|'supervisors'|'directory'|'customDirectories'|'customers'|'catalog'|'schedule'|'pavement'|'walls'|'reports'|'quarry'|'waste'|'fuel'|'bitumen'|'stock'|'quickText'|'financials'|'settings'|'companySetups'|'projectCompany'|'companyTotals'|'companyLoadTotals'|'documents'|'documentReview'|'document'|'documentSettings'|'signers'|'loadSeries'|'appearance'|'companyDailyReport'|'dailyAttendance';
type EntryIntent=CreateAction|null;
const noNews=()=>()=>{};
const activeProjectKey='dromex.active-project.v1';

export function DromexApp(){
  const database=useSQLiteContext();
  /** DEC-715. What the pages read says "Waiting for number (K7Q4M)" where the server still has to give one. */
  const db=useMemo(()=>spoken(database),[database]);
  const backupRepository=useMemo(()=>new SqliteBackupRepository(database),[database]);
  const catalogRepository=useMemo(()=>new SqliteCatalogRepository(db),[db]);
  const cloudRepository=useMemo(()=>new SqliteCloudRepository(db),[db]);
  const businessReportRepository=useMemo(()=>new SqliteBusinessReportRepository(db),[db]);
  const profileRepository=useMemo(()=>new SqliteProfileRepository(db),[db]);
  const loadRepository=useMemo(()=>new SqliteLoadRepository(db),[db]);
  const pavementRepository=useMemo(()=>new SqlitePavementRepository(db),[db]);
  const projectReportRepository=useMemo(()=>new SqliteProjectReportRepository(db),[db]);
  const quarryRepository=useMemo(()=>new SqliteQuarryRepository(db),[db]);
  const contractRepository=useMemo(()=>new SqliteContractQuantitiesRepository(db),[db]);
  const[contractItemId,setContractItemId]=useState<string|null>(null);
  const wholeTargetRepository=useMemo(()=>new SqliteWholeTargetRepository(db),[db]);
  // DEC-586. The whole-project target on screen, and a sub-project whose targets were opened from its main project.
  const[wholeTargetId,setWholeTargetId]=useState<string|null>(null);const[targetsSub,setTargetsSub]=useState<Project|null>(null);
  const financialRepository=useMemo(()=>new SqliteFinancialRepository(db),[db]);
  const fuelRepository=useMemo(()=>new SqliteFuelRepository(db),[db]);
  const quickAddService=useMemo(()=>makeQuickAddService({load:loadRepository,catalog:catalogRepository,profiles:profileRepository,quarry:quarryRepository,fuel:fuelRepository}),[loadRepository,catalogRepository,profileRepository,quarryRepository,fuelRepository]);
  const bitumenRepository=useMemo(()=>new SqliteBitumenRepository(db,Storage),[db]);
  const stockRepository=useMemo(()=>new SqliteStockRepository(db),[db]);
  const wasteRepository=useMemo(()=>new SqliteWasteRepository(db),[db]);
  const quickTextRepository=useMemo(()=>new SqliteQuickTextRepository(db),[db]);
  const scheduleRepository=useMemo(()=>new SqliteScheduleRepository(db),[db]);
  const workspaceRepository=useMemo(()=>new SqliteWorkspaceRepository(db),[db]);
  const wallRepository=useMemo(()=>new SqliteWallRepository(db),[db]);
  const constructionLiftRepository=useMemo(()=>new SqliteConstructionLiftRepository(db),[db]);
  const customDirectoryRepository=useMemo(()=>new SqliteCustomDirectoryRepository(db),[db]);
  const directoryGroupRepository=useMemo(()=>new SqliteDirectoryGroupRepository(db),[db]);
  const supervisorRepository=useMemo(()=>new SqliteSupervisorRepository(db),[db]);
  const projectTotalsRepository=useMemo(()=>new SqliteProjectTotalsRepository(db),[db]);
  const companyTotalsRepository=useMemo(()=>new SqliteCompanyTotalsRepository(db),[db]);
  const dayRecordsRepository=useMemo(()=>new SqliteDayRecordsRepository(db),[db]);
  const attendanceRepository=useMemo(()=>new SqliteAttendanceRepository(db),[db]);
  const[dailyDay,setDailyDay]=useState(todayKey);
  /** Company Daily Report: reads one day from the existing repositories; it never writes. */
  const loadDailyReport=useCallback((day:string)=>loadCompanyDailyReport(day,{totals:companyTotalsRepository,fuel:fuelRepository,waste:wasteRepository,bitumen:bitumenRepository,contract:contractRepository,attendance:attendanceRepository,stock:stockRepository,dayRecords:dayRecordsRepository}),[companyTotalsRepository,fuelRepository,wasteRepository,bitumenRepository,contractRepository,attendanceRepository,stockRepository,dayRecordsRepository]);
  const documentRepository=useMemo(()=>new SqliteBusinessDocumentRepository(db),[db]);
  const signerRepository=useMemo(()=>new SqliteDocumentSignerRepository(db),[db]);
  const companyHeaderRepository=useMemo(()=>new SqliteCompanyHeaderRepository(db),[db]);
  const seriesRepository=useMemo(()=>new SqliteLoadNumberSeriesRepository(db),[db]);
  const[screen,setScreen]=useState<Screen>('home');
  const[history,setHistory]=useState<Screen[]>([]);
  const[activeProject,setActiveProject]=useState<Project|null>(null);
  const[commandProject,setCommandProject]=useState<Project|null>(null);
  const[createOpen,setCreateOpen]=useState(false);
  // DEC-585. The project tree every picker reads; it is read again on each screen change and after a project change.
  const[projectList,setProjectList]=useState<Project[]>([]);const[projectsVersion,setProjectsVersion]=useState(0);
  const loadTree=useCallback(async()=>{const all=await loadRepository.listProjects();setProjectList(all);return all;},[loadRepository]);
  const placed=(project:Project|null)=>{const parent=project?.parentProjectId?projectList.find(value=>value.id===project.parentProjectId):undefined;return project&&parent?{...project,name:placeName(parent.name,project.name)}:project;};
  const commandPlace=useMemo(()=>placed(commandProject),[commandProject,projectList]); // eslint-disable-line react-hooks/exhaustive-deps
  const[entryIntent,setEntryIntent]=useState<EntryIntent>(null);
  // DEC-561. True only for the Suppliers visit started by the Home button; every navigation drops it.
  const[homeSupplierLoad,setHomeSupplierLoad]=useState(false);
  const[projectPanel,setProjectPanel]=useState<'issues'|'photos'|null>(null);
  const[searchTarget,setSearchTarget]=useState<GlobalSearchResult|null>(null);
  const[scheduleProjectId,setScheduleProjectId]=useState<string|null>(null);
  const[pavementProjectId,setPavementProjectId]=useState<string|null>(null);
  const[wallProjectId,setWallProjectId]=useState<string|null>(null);
  const[fuelProjectId,setFuelProjectId]=useState<string|null>(null);const[fuelBatchId,setFuelBatchId]=useState<string|null>(null);
  // DEC-505. The compact diesel figure on Home, refreshed whenever Home is shown.
  const[fuelBadge,setFuelBadge]=useState<string|null>(null);const[bitumenBadge,setBitumenBadge]=useState<string|null>(null);const[bitumenBatchId,setBitumenBatchId]=useState<string|null>(null);const[stockBatchId,setStockBatchId]=useState<string|null>(null);
  useEffect(()=>{if(screen!=='customers')return;let live=true;void companyHeaderRepository.getProjectCompany().then(value=>{if(live)setProjectCompanyCustomerId(value?.customerId??null);}).catch(()=>{if(live)setProjectCompanyCustomerId(null);});return()=>{live=false;};},[screen,companyHeaderRepository]);
  /** DEC-717. No session in a build without a server: the menus and the app are then exactly as before. */
  const{session,account,door,known}=useAccount(db);
  const lock=useScreenLock(session);
  /** DEC-738. The reminder leads straight to the form for signing in again. */
  const[renewSignIn,setRenewSignIn]=useState(false);
  useEffect(()=>{session?.lookAtClock();},[session,screen,history.length]);
  useEffect(()=>{if(screen!=='cloud')setRenewSignIn(false);},[screen]);
  /** DEC-734. None in a build without a server, and nothing happens on a device that does not share. */
  const sharing=useSharing(database,session,known);
  const news=useSyncExternalStore(sharing?.subscribe??noNews,()=>sharing?.current.news??0);
  useEffect(()=>{if(screen!=='home')return;let live=true;void fuelRepository.getBatchOverview().then(value=>{if(live)setFuelBadge(fuelHomeBadge(value));}).catch(()=>{if(live)setFuelBadge(null);});return()=>{live=false;};},[screen,fuelRepository,news]);
  useEffect(()=>{if(screen!=='home')return;let live=true;void bitumenRepository.syncUse().catch(()=>null).then(()=>bitumenRepository.getOverview()).then(value=>{if(live)setBitumenBadge(bitumenHomeBadge(value));}).catch(()=>{if(live)setBitumenBadge(null);});return()=>{live=false;};},[screen,bitumenRepository,news]);
  const[dashboardRange,setDashboardRange]=useState<DashboardRange|null>(null);
  const[correctionLoadId,setCorrectionLoadId]=useState<string|null>(null);
  const[cloudSnapshot,setCloudSnapshot]=useState<CloudAccountSnapshot|null>(null);
  // What was brought in from elsewhere stands on the page that opens now.
  useEffect(()=>{sharing?.looked();},[sharing,screen,history.length]);
  const openSharing=()=>{if(screen!=='sharing')navigate('sharing');};
  const accountLine=session?accountMenu(account,deviceWord):null;
  const[documentStart,setDocumentStart]=useState<DocumentStart|null>(null);
  const[documentId,setDocumentId]=useState<string|null>(null);
  const[documentsParty,setDocumentsParty]=useState<DocumentParty|null>(null);
  const[customerFocusId,setCustomerFocusId]=useState<string|null>(null);
  const[projectCompanyPick,setProjectCompanyPick]=useState<string|null>(null);const[projectCompanyCustomerId,setProjectCompanyCustomerId]=useState<string|null>(null);
  const[companyLevel,setCompanyLevel]=useState<ExplorerLevel>({});
  const[projectLevel,setProjectLevel]=useState<ExplorerLevel>({});

  useEffect(()=>{let mounted=true;void Promise.all([Storage.getItem(activeProjectKey),loadRepository.listProjects()]).then(([saved,projects])=>{if(!mounted||!saved)return;const project=projects.find(value=>value.id===saved&&value.status==='active');if(project)setActiveProject(project);else void Storage.removeItem(activeProjectKey);}).catch(()=>{});return()=>{mounted=false;};},[loadRepository]);

  const navigate=(next:Screen)=>{setHomeSupplierLoad(false);setHistory(current=>[...current,screen]);setScreen(next);};
  /** Moves on without keeping the current screen in Back history (a saved review becomes its draft). */
  const replaceWith=(next:Screen)=>setScreen(next);
  /** DEC-500. Opens the original record behind a total or a document line. */
  const openOriginalRecord=(record:RecordSnapshot)=>{if(record.recordType==='company_load')setSearchTarget({id:record.recordId,kind:'Load',title:record.loadNumber??record.reference,subtitle:record.itemName,date:record.recordedAt,route:'loads',projectId:record.projectId});else setSearchTarget({id:record.recordId,kind:'Supplier Load',title:record.reference,subtitle:`${record.partyName} · ${record.itemName}`,date:record.recordedAt,route:'quarry',projectId:record.projectId});navigate(record.recordType==='company_load'?'loads':'quarry');};
  const openUsageReport=(usage:UsageRecord)=>{setSearchTarget({id:usage.reportId,kind:'Daily Report',title:usage.workDate,subtitle:usage.projectName,date:usage.workDate,route:'reports',projectId:usage.projectId});navigate('reports');};
  const startDocument=(start:DocumentStart)=>{setDocumentStart(start);navigate('documentReview');};
  const openDocument=(id:string)=>{setDocumentId(id);navigate('document');};
  const openDocuments=(party:DocumentParty|null)=>{setDocumentsParty(party);navigate('documents');};
  const goRoot=(next:Screen)=>{setTargetsSub(null);setHomeSupplierLoad(false);setCustomerFocusId(null);setHistory([]);setDashboardRange(null);setSearchTarget(null);setEntryIntent(null);setScreen(next);};
  // DEC-738. After signing in again the app opens as always, not at the page that was open when it closed.
  useEffect(()=>{if(session&&known&&!door.open)goRoot('home');},[session,known,door.open]);
  const goBack=(fallback:Screen='home')=>{setHomeSupplierLoad(false);const next=[...history];const destination=next.pop()??fallback;setHistory(next);setEntryIntent(null);setSearchTarget(null);setDashboardRange(null);setScreen(destination);};
  const openDayRecord=(ref:DayRecordRef)=>{const route=ref.kind==='company_load'?'loads':'quarry';setSearchTarget({id:ref.id,kind:ref.kind==='company_load'?'Load':'Supplier Load',title:ref.title,subtitle:ref.subtitle,date:ref.date,route,projectId:ref.projectId});navigate(route);};
  const openDashboardRoute=(next:Extract<Screen,'loads'|'reports'|'financials'>,range?:DashboardRange)=>{setDashboardRange(range??null);navigate(next);};
  const loadProjects=useCallback(()=>loadRepository.listProjects(),[loadRepository]);
  const chooseActiveProject=(project:Project|null)=>{const active=project?.status==='active'?project:null;setActiveProject(active);if(active)void Storage.setItem(activeProjectKey,active.id);else void Storage.removeItem(activeProjectKey);};
  const openProject=(project:Project,panel:'issues'|'photos'|null=null)=>{setTargetsSub(null);setCommandProject(project);if(project.status==='active')chooseActiveProject(project);setProjectPanel(panel);navigate('projectCommand');};
  const projectForId=async(projectId:string|null)=>{if(!projectId)return null;const projects=await loadRepository.listProjects();return projects.find(value=>value.id===projectId)??null;};
  const openCreateAction=(action:CreateAction)=>{setCreateOpen(false);setEntryIntent(action);setSearchTarget(null);if(action==='receipt')navigate('makeReceipt');else if(action==='dailyReport')navigate('reports');else if(action==='waste')navigate('waste');else if(action==='quarry')navigate('quarry');else if(action==='fuelDelivery'||action==='equipmentFill'){setFuelProjectId(null);navigate('fuel');}else if(action==='quickText')navigate('quickText');else if(action==='schedule'){setScheduleProjectId(activeProject?.id??null);navigate('schedule');}else if(activeProject){setCommandProject(activeProject);setProjectPanel(action==='issue'?'issues':'photos');navigate('projectCommand');}else navigate('projects');};
  const openSearchResult=(result:GlobalSearchResult)=>{setSearchTarget(result);void (async()=>{if(result.route==='projects'&&result.projectId){const project=await projectForId(result.projectId);if(project){openProject(project,result.kind==='Project Issue'?'issues':null);return;}}if(result.route==='schedule')setScheduleProjectId(result.projectId);if(result.route==='walls')setWallProjectId(result.projectId);navigate(result.route as Screen);})();};
  const openAttentionRoute=(route:GlobalSearchRoute|'drafts')=>{if(route==='drafts')navigate('drafts');else navigate(route as Screen);};
  const continueDraft=(route:DraftRoute,projectId:string|null)=>{void (async()=>{const project=await projectForId(projectId);if(project?.status==='active')chooseActiveProject(project);setEntryIntent(route==='dailyReport'?'dailyReport':route==='quarry'?'quarry':route==='fuel'?null:route==='quickText'?'quickText':'receipt');navigate(route==='receipt'?'makeReceipt':route==='dailyReport'?'reports':route==='quarry'?'quarry':route==='fuel'?'fuel':'quickText');})();};

  let content:ReactNode;
  if(screen==='home')content=<HomeScreen fuelBadge={fuelBadge} bitumenBadge={bitumenBadge} onOpenBitumen={()=>navigate('bitumen')} onOpenStock={()=>navigate('stock')} businessReportRepository={businessReportRepository} workspaceRepository={workspaceRepository} profileRepository={profileRepository} onMakeReceipt={()=>navigate('makeReceipt')} onAddSupplierLoad={()=>{navigate('quarry');setHomeSupplierLoad(true);}} onOpenAttention={()=>navigate('attention')} onOpenDrafts={()=>navigate('drafts')} onOpenBackup={()=>navigate('backup')} onOpenCloud={()=>navigate('cloud')} account={accountLine} onOpenLoads={range=>openDashboardRoute('loads',range)} onOpenReceiptSetup={()=>navigate('receiptSetup')} onOpenDirectory={()=>navigate('directory')} onOpenCustomers={()=>navigate('customers')} onOpenCatalog={()=>navigate('catalog')} onOpenReports={range=>openDashboardRoute('reports',range)} onOpenQuarry={()=>navigate('quarry')} onOpenProjects={()=>navigate('projects')} onOpenSchedule={()=>{setScheduleProjectId(null);navigate('schedule');}} onOpenFinancials={range=>openDashboardRoute('financials',range)} onOpenWaste={()=>navigate('waste')} onOpenFuel={()=>navigate('fuel')} onOpenQuickText={()=>navigate('quickText')} onOpenLoadCorrections={()=>{setCorrectionLoadId(null);navigate('loadCorrections');}} onOpenSettings={()=>navigate('companySetups')} onOpenAppearance={()=>navigate('appearance')} onOpenTotals={()=>{setCompanyLevel({});navigate('companyTotals');}} onOpenCompanyLoadTotals={()=>navigate('companyLoadTotals')} onOpenDocuments={()=>openDocuments(null)} onOpenDocumentSettings={()=>navigate('documentSettings')} loadTodayReport={()=>loadDailyReport(todayKey())} onOpenCompanyDailyReport={()=>{setDailyDay(todayKey());navigate('companyDailyReport');}} onOpenLoadSeries={()=>navigate('loadSeries')}/>;
  else if(screen==='recordsHub'||screen==='moreHub')content=<WorkspaceHubScreen kind={screen==='recordsHub'?'records':'more'} account={accountLine} routes={{onSearch:()=>navigate('search'),onDrafts:()=>navigate('drafts'),onLoads:()=>navigate('loads'),onCustomers:()=>navigate('customers'),onProjects:()=>navigate('projects'),onDirectory:()=>navigate('directory'),onCatalog:()=>navigate('catalog'),onSchedule:()=>{setScheduleProjectId(null);navigate('schedule');},onPavement:()=>{setPavementProjectId(null);navigate('pavement');},onWalls:()=>{setWallProjectId(null);navigate('walls');},onWaste:()=>navigate('waste'),onQuarry:()=>navigate('quarry'),onFuel:()=>{setFuelProjectId(null);navigate('fuel');},onQuickText:()=>navigate('quickText'),onFinancials:()=>navigate('financials'),onCorrections:()=>{setCorrectionLoadId(null);navigate('loadCorrections');},onReports:()=>navigate('reports'),onReceiptSetup:()=>navigate('receiptSetup'),onPdfSettings:()=>navigate('pdfSettings'),onPrinter:()=>navigate('printer'),onSettings:()=>navigate('companySetups'),onAppearance:()=>navigate('appearance'),onBackup:()=>navigate('backup'),onCloud:()=>navigate('cloud'),onAttention:()=>navigate('attention'),onTotals:()=>{setCompanyLevel({});navigate('companyTotals');},onCompanyLoadTotals:()=>navigate('companyLoadTotals'),onDocuments:()=>openDocuments(null),onDocumentSettings:()=>navigate('documentSettings'),onLoadSeries:()=>navigate('loadSeries')}}/>;
  else if(screen==='search')content=<GlobalSearchScreen repository={workspaceRepository} onBack={()=>goBack('home')} onOpen={openSearchResult}/>;
  else if(screen==='drafts')content=<DraftCenterScreen repository={loadRepository} onBack={()=>goBack('moreHub')} onContinue={continueDraft}/>;
  else if(screen==='attention')content=<AttentionScreen repository={workspaceRepository} onBack={()=>goBack('home')} onOpen={openAttentionRoute}/>;
  else if(screen==='backup')content=<BackupRestoreScreen repository={backupRepository} onBack={()=>goBack('moreHub')} onRestored={()=>{setActiveProject(null);setCommandProject(null);setHistory([]);setScreen('home');}}/>;
  else if(screen==='cloud')content=session?<AccountScreen session={session} account={account} door={door} renew={renewSignIn} onOpenSharing={openSharing} onBack={()=>goBack('moreHub')}/>:<AccountCloudScreen repository={cloudRepository} onBack={()=>goBack('moreHub')} onChanged={setCloudSnapshot}/>;
  else if(screen==='sharing'&&sharing)content=<SharingScreen engine={sharing} backups={backupRepository} onBack={()=>goBack('moreHub')} onOpenAccount={()=>navigate('cloud')}/>;
  else if(screen==='printer')content=<BluetoothPrinterScreen onBack={()=>goBack('moreHub')}/>;
  else if(screen==='projectCommand'&&commandProject){const project=commandProject;content=<ProjectCommandCenterScreen key={project.id} project={project} repository={workspaceRepository} financialRepository={financialRepository} loadRepository={loadRepository} contracts={contractRepository} onProjectUpdated={updated=>{setProjectsVersion(value=>value+1);setCommandProject(updated);if(activeProject?.id===updated.id)chooseActiveProject(updated);}} initialPanel={projectPanel} onBack={()=>{
    // DEC-585. A sub-project opened from its main project returns to it; both pages are the same screen with a different project.
    if(!project.parentProjectId||history[history.length-1]!=='projectCommand'){goBack('projects');return;}
    void projectForId(project.parentProjectId).then(parent=>{if(parent){setCommandProject(parent);if(parent.status==='active')chooseActiveProject(parent);setProjectPanel(null);}goBack('projects');}).catch(()=>goBack('projects'));}} routes={{onOpenSubProject:child=>openProject(child),onSchedule:()=>{setScheduleProjectId(project.id);navigate('schedule');},onPavement:()=>{setPavementProjectId(project.id);navigate('pavement');},onWalls:()=>{setWallProjectId(project.id);navigate('walls');},onDailyReport:()=>{setEntryIntent('dailyReport');navigate('reports');},onReceipt:()=>{setEntryIntent('receipt');navigate('makeReceipt');},onWaste:()=>navigate('waste'),onFuel:()=>{setFuelProjectId(project.id);setEntryIntent('equipmentFill');navigate('fuel');},onQuarry:()=>{setEntryIntent('quarry');navigate('quarry');},onQuickText:()=>{setEntryIntent('quickText');navigate('quickText');},onLoads:()=>{setSearchTarget({id:'',kind:'Project',title:project.name,subtitle:'',date:null,route:'loads',projectId:project.id});navigate('loads');},onReports:()=>navigate('reports'),onManageProject:()=>navigate('projects'),onTotals:()=>navigate('projectTotals'),onContracts:()=>navigate('contractQuantities')}}/>;}
  else if(screen==='contractQuantities'&&commandProject)content=<ContractQuantitiesScreen key={(targetsSub??commandProject).id} project={placed(targetsSub)??commandPlace!} contracts={contractRepository} wholeTargets={wholeTargetRepository} onNewWhole={()=>{setWholeTargetId(null);navigate('wholeTargetForm');}} onOpenWhole={id=>{setWholeTargetId(id);navigate('wholeTarget');}} onOpenSubTargets={id=>void projectForId(id).then(setTargetsSub)} onBack={()=>{if(targetsSub)setTargetsSub(null);else goBack('projectCommand');}} onAdd={()=>{setContractItemId(null);navigate('contractItemForm');}} onOpenItem={id=>{setContractItemId(id);navigate('contractItem');}}/>;
  else if(screen==='contractItem'&&commandProject&&contractItemId)content=<ContractItemScreen key={contractItemId} project={placed(targetsSub)??commandPlace!} contracts={contractRepository} wholeTargets={wholeTargetRepository} onOpenWhole={id=>{setWholeTargetId(id);navigate('wholeTarget');}} contractItemId={contractItemId} onBack={()=>goBack('contractQuantities')} onEdit={()=>navigate('contractItemForm')}
    onEditLoad={load=>{if(load.source==='company'){setCorrectionLoadId(load.id);navigate('loadCorrections');}else{setSearchTarget({id:load.id,kind:'Supplier Load',title:load.reference,subtitle:`${load.partyName} · ${load.materialName}`,date:load.confirmedAt,route:'quarry',projectId:commandProject.id});navigate('quarry');}}}
    onOpenLoad={load=>{setSearchTarget(load.source==='company'?{id:load.id,kind:'Load',title:load.reference,subtitle:load.materialName,date:load.confirmedAt,route:'loads',projectId:commandProject.id}:{id:load.id,kind:'Supplier Load',title:load.reference,subtitle:`${load.partyName} · ${load.materialName}`,date:load.confirmedAt,route:'quarry',projectId:commandProject.id});navigate(load.source==='company'?'loads':'quarry');}}/>;
  else if(screen==='contractItemForm'&&commandProject)content=<ContractItemFormScreen key={contractItemId??'new'} project={placed(targetsSub)??commandPlace!} contracts={contractRepository} wholeTargets={wholeTargetRepository} contractItemId={contractItemId} onBack={()=>goBack('contractQuantities')} onSaved={()=>goBack('contractQuantities')}/>;
  else if(screen==='wholeTarget'&&wholeTargetId)content=<WholeTargetScreen key={wholeTargetId} repository={wholeTargetRepository} contracts={contractRepository} wholeTargetId={wholeTargetId} onBack={()=>goBack('contractQuantities')} onEdit={()=>navigate('wholeTargetForm')}/>;
  else if(screen==='wholeTargetForm'&&commandProject){const mainId=commandProject.parentProjectId??commandProject.id;content=<WholeTargetFormScreen key={wholeTargetId??'new'} projectId={mainId} projectName={projectList.find(value=>value.id===mainId)?.name??commandProject.name} wholeTargetId={wholeTargetId} repository={wholeTargetRepository} contracts={contractRepository} onBack={()=>goBack('contractQuantities')} onSaved={()=>goBack('contractQuantities')}/>;}
  else if(screen==='projectTotals'&&commandProject)content=<ProjectTotalsScreen project={commandPlace!} family={wholeFamily(familyFromProjects(projectList,commandProject.id))} repository={projectTotalsRepository} contracts={contractRepository} profiles={profileRepository} totals={companyTotalsRepository} documents={documentRepository} series={seriesRepository} headers={companyHeaderRepository} onOpenCompanySetups={()=>navigate('companySetups')} level={projectLevel} onLevel={setProjectLevel} onBack={()=>{setProjectLevel({});goBack('projectCommand');}} onOpenRecord={openOriginalRecord} onOpenReport={openUsageReport} onCreateDocument={startDocument}/>;
  else if(screen==='companyTotals')content=<CompanyTotalsScreen profiles={profileRepository} totals={companyTotalsRepository} documents={documentRepository} series={seriesRepository} headers={companyHeaderRepository} onOpenCompanySetups={()=>navigate('companySetups')} level={companyLevel} onLevel={setCompanyLevel} onBack={()=>{setCompanyLevel({});goBack('home');}} onOpenRecord={openOriginalRecord} onOpenReport={openUsageReport} onCreateDocument={startDocument} onOpenCompanyLoadTotals={()=>navigate('companyLoadTotals')} onOpenDocuments={()=>openDocuments(null)}/>;
  else if(screen==='companyDailyReport')content=<CompanyDailyReportScreen onOpenIssue={projectId=>void loadRepository.listProjects().then(projects=>{const project=projects.find(value=>value.id===projectId);if(project)openProject(project,'issues');})} onOpenReport={ref=>{setSearchTarget({id:ref.id,kind:'Daily Report',title:ref.projectName,subtitle:'Daily report',date:null,route:'reports',projectId:ref.projectId});navigate('reports');}} onEditAttendance={()=>navigate('dailyAttendance')} profiles={profileRepository} day={dailyDay} onDayChange={setDailyDay} loadDay={loadDailyReport} onBack={()=>goBack('home')} onOpenRecord={openDayRecord}/>;
  else if(screen==='dailyAttendance')content=<AttendanceScreen repository={attendanceRepository} day={dailyDay} onDayChange={setDailyDay} onBack={()=>goBack('companyDailyReport')}/>;
  else if(screen==='companyLoadTotals')content=<CompanyLoadTotalsScreen totals={companyTotalsRepository} series={seriesRepository} profiles={profileRepository} onBack={()=>goBack('home')} onOpenRecord={openOriginalRecord}/>;
  else if(screen==='documents')content=<DocumentsScreen documents={documentRepository} totals={companyTotalsRepository} party={documentsParty} onBack={()=>goBack('home')} onOpenDocument={openDocument} onCreate={startDocument} onOpenSettings={()=>navigate('documentSettings')}/>;
  else if(screen==='documentReview'&&documentStart)content=<DocumentReviewScreen documents={documentRepository} start={documentStart} onBack={()=>goBack('home')} onOpenRecord={openOriginalRecord} onCreated={id=>{setDocumentId(id);setDocumentStart(null);replaceWith('document');}}/>;
  else if(screen==='document'&&documentId)content=<DocumentScreen documents={documentRepository} signers={signerRepository} documentId={documentId} onBack={()=>goBack('home')} onOpenRecord={openOriginalRecord} onOpenSettings={()=>navigate('documentSettings')} onOpenSigners={()=>navigate('signers')}/>;
  else if(screen==='documentSettings')content=<BusinessDocumentSettingsScreen documents={documentRepository} onBack={()=>goBack('moreHub')} onOpenSigners={()=>navigate('signers')}/>;
  else if(screen==='signers')content=<SignersScreen repository={signerRepository} onBack={()=>goBack('documentSettings')}/>;
  else if(screen==='loadSeries')content=<LoadNumberSeriesScreen repository={seriesRepository} catalog={catalogRepository} onBack={()=>goBack('moreHub')}/>;
  else if(screen==='makeReceipt')content=<ReceiptEntrance><MakeReceiptScreen repository={loadRepository} contracts={contractRepository} groups={directoryGroupRepository} seriesRepository={seriesRepository} initialProjectId={activeProject?.id} onBack={()=>goBack('home')} onOpenSetup={()=>navigate('receiptSetup')} onOpenDirectory={()=>navigate('directory')} onOpenProjects={()=>navigate('projects')} onOpenCompanySetups={()=>navigate('companySetups')} headers={companyHeaderRepository}/></ReceiptEntrance>;
  else if(screen==='loads'){const projectName=searchTarget?.projectId?(commandProject?.id===searchTarget.projectId?commandPlace!.name:activeProject?.id===searchTarget.projectId?placed(activeProject)!.name:''):'';const loadFamily=projectName&&searchTarget?.projectId?familyFromProjects(projectList,searchTarget.projectId):null;content=<LoadHistoryScreen repository={loadRepository} supplierRepository={quarryRepository} headers={companyHeaderRepository} onOpenCompanySetups={()=>navigate('companySetups')} onOpenSupplierLoad={load=>{setSearchTarget({id:load.id,kind:'Supplier Load',title:load.purchaseNumber,subtitle:`${load.supplierName} · ${load.itemName}`,date:load.confirmedAt,route:'quarry',projectId:load.projectId});navigate('quarry');}} initialFromDate={dashboardRange?.fromDate} initialToDate={dashboardRange?.toDate} initialProjectName={projectName} initialProjectId={projectName?searchTarget?.projectId??'':''} initialProjectFamily={loadFamily?.isWhole?loadFamily:null} initialLoadId={searchTarget?.route==='loads'?searchTarget.id:null} onCorrectLoad={load=>{setCorrectionLoadId(load.id);navigate('loadCorrections');}} onBack={()=>goBack('recordsHub')} documents={documentRepository} onOpenDocument={openDocument} signers={signerRepository}/>;}
  else if(screen==='loadCorrections')content=<LoadCorrectionsScreen repository={loadRepository} signers={signerRepository} contracts={contractRepository} initialLoadId={correctionLoadId} onBack={()=>goBack('recordsHub')}/>;
  else if(screen==='receiptSetup')content=<ReceiptSetupScreen repository={loadRepository} onBack={()=>goBack('moreHub')}/>;
  else if(screen==='directory')content=<PeopleEquipmentScreen repository={loadRepository} groups={directoryGroupRepository} onOpenCustomDirectories={()=>navigate('customDirectories')} onBack={()=>goBack('recordsHub')}/>;
  else if(screen==='customDirectories')content=<CustomDirectoriesScreen repository={customDirectoryRepository} loads={loadRepository} groups={directoryGroupRepository} onBack={()=>goBack('directory')}/>;
  else if(screen==='customers')content=<CustomersScreen repository={profileRepository} financialRepository={financialRepository} onBack={()=>goBack('recordsHub')} onOpenDocuments={customer=>openDocuments({side:'customer',partyId:customer.id,partyName:customer.name})} totals={companyTotalsRepository} onOpenRecord={openOriginalRecord} initialCustomerId={customerFocusId} onFocusCustomer={setCustomerFocusId} projectCompanyCustomerId={projectCompanyCustomerId} onOpenProjectCompany={customerId=>{setProjectCompanyPick(customerId);navigate('projectCompany');}}/>;
  else if(screen==='catalog')content=<CatalogScreen repository={catalogRepository} seriesRepository={seriesRepository} onBack={()=>goBack('moreHub')}/>;
  else if(screen==='reports')content=<ReportsScreen documents={documentRepository} repository={projectReportRepository} businessReportRepository={businessReportRepository} onOpenPdfSettings={()=>navigate('pdfSettings')} initialBusinessFilters={dashboardRange?{fromDate:dashboardRange.fromDate,toDate:dashboardRange.toDate}:undefined} initialProjectId={searchTarget?.route==='reports'?searchTarget.projectId:activeProject?.id} initialReportId={searchTarget?.route==='reports'?searchTarget.id:null} startNewReport={entryIntent==='dailyReport'} onBack={()=>goBack('moreHub')}/>;
  else if(screen==='quarry')content=<QuarryPurchasesScreen repository={quarryRepository} fuel={fuelRepository} contracts={contractRepository} stock={stockRepository} onOpenStockBatch={batchId=>{setStockBatchId(batchId);navigate('stock');}} bitumen={bitumenRepository} onOpenBitumenBatch={batchId=>{setBitumenBatchId(batchId);navigate('bitumen');}} initialProjectId={activeProject?.id} startEntry={entryIntent==='quarry'} startFromHome={homeSupplierLoad} initialPurchaseId={searchTarget?.kind==='Supplier Load'||searchTarget?.kind==='Quarry Purchase'?searchTarget.id:null} onBack={()=>goBack('recordsHub')} onOpenDocuments={supplier=>openDocuments({side:'supplier',partyId:supplier.id,partyName:supplier.name})} onOpenFuelBatch={batchId=>{setFuelBatchId(batchId);navigate('fuel');}} documents={documentRepository} onOpenDocument={openDocument}/>;
  else if(screen==='projects')content=<ProjectsScreen repository={loadRepository} activityRepository={workspaceRepository} onBack={()=>goBack('home')} onOpenProject={project=>openProject(project,entryIntent==='issue'?'issues':entryIntent==='photo'?'photos':null)} onProjectStatusChange={(project,status)=>{if(activeProject?.id===project.id&&status==='completed')chooseActiveProject(null);if(commandProject?.id===project.id)setCommandProject({...commandProject,status});}}/>;
  else if(screen==='schedule')content=<ScheduleScreen repository={scheduleRepository} initialProjectId={scheduleProjectId??(searchTarget?.route==='schedule'?searchTarget.projectId:null)} onBack={()=>{setScheduleProjectId(null);goBack('recordsHub');}}/>;
  else if(screen==='pavement')content=<PavementCalculatorScreen repository={pavementRepository} initialProjectId={pavementProjectId} onBack={()=>{setPavementProjectId(null);goBack('recordsHub');}}/>;
  else if(screen==='walls')content=<WallConstructionScreen repository={wallRepository} liftRepository={constructionLiftRepository} initialProjectId={wallProjectId} onBack={()=>{setWallProjectId(null);goBack('recordsHub');}}/>;
  else if(screen==='financials')content=<FinancialsScreen repository={financialRepository} initialFromDate={dashboardRange?.fromDate} initialToDate={dashboardRange?.toDate} onBack={()=>goBack('recordsHub')}/>;
  else if(screen==='waste')content=<WasteDumpScreen repository={wasteRepository} initialProjectId={searchTarget?.route==='waste'?searchTarget.projectId:activeProject?.id} initialDumpId={searchTarget?.route==='waste'?searchTarget.id:null} onBack={()=>goBack('recordsHub')}/>;
  else if(screen==='bitumen')content=<BitumenScreen repository={bitumenRepository} initialBatchId={bitumenBatchId} onOpenLoad={item=>{setSearchTarget({id:item.loadId,kind:'Load',title:item.loadNumber??'Load',subtitle:item.itemName,date:item.confirmedAt,route:'loads',projectId:null});navigate('loads');}} onBack={()=>{setBitumenBatchId(null);goBack('home');}}/>;
  else if(screen==='stock')content=<StockScreen repository={stockRepository} initialBatchId={stockBatchId} onOpenSupplierLoad={(id,number)=>{setSearchTarget({id,kind:'Supplier Load',title:number,subtitle:'',date:null,route:'quarry',projectId:null});navigate('quarry');}} fuelBadge={fuelBadge} bitumenBadge={bitumenBadge} onOpenFuel={()=>navigate('fuel')} onOpenBitumen={()=>navigate('bitumen')} onOpenCatalog={()=>navigate('catalog')} onBack={()=>goBack('home')}/>;
  else if(screen==='fuel')content=<FuelTrackingScreen repository={fuelRepository} initialProjectId={fuelProjectId??activeProject?.id} lockedProjectId={fuelProjectId} initialBatchId={fuelBatchId} initialTab={entryIntent==='fuelDelivery'?'delivery':entryIntent==='equipmentFill'?'fill':undefined} onBack={()=>{setFuelProjectId(null);setFuelBatchId(null);goBack('recordsHub');}}/>;
  else if(screen==='quickText')content=<QuickTextScreen repository={quickTextRepository} initialProjectId={activeProject?.id} initialDocumentId={searchTarget?.route==='quickText'?searchTarget.id:null} onBack={()=>goBack('recordsHub')}/>;
  else if(screen==='companySetups')content=<CompanySetupsScreen profiles={profileRepository} headers={companyHeaderRepository} onBack={()=>goBack('moreHub')} onOpenPlant={()=>navigate('settings')} onOpenProject={()=>navigate('projectCompany')} onOpenBackup={()=>navigate('backup')}/>;
  else if(screen==='appearance')content=<AppearanceScreen onBack={()=>goBack('home')}/>;
  else if(screen==='settings')content=<SettingsScreen repository={profileRepository} headers={companyHeaderRepository} signers={signerRepository} onBack={()=>goBack('companySetups')}/>;
  else if(screen==='projectCompany')content=<ProjectCompanyScreen profiles={profileRepository} headers={companyHeaderRepository} signers={signerRepository} initialCustomerId={projectCompanyPick} onBack={()=>{setProjectCompanyPick(null);goBack('companySetups');}}/>;
  else if(screen==='pdfSettings')content=<PdfSettingsScreen repository={profileRepository} onOpenSupervisors={()=>navigate('supervisors')} onBack={()=>goBack('moreHub')}/>;
  else if(screen==='supervisors')content=<SupervisorsScreen repository={supervisorRepository} onBack={()=>goBack('pdfSettings')}/>;
  else content=<ProjectsScreen repository={loadRepository} activityRepository={workspaceRepository} onBack={()=>goRoot('home')} onOpenProject={openProject}/>;

  const recordsActive=(['recordsHub','companyTotals','companyLoadTotals','documents','documentReview','document','loads','loadCorrections','customers','directory','customDirectories','schedule','pavement','walls','quarry','waste','fuel','quickText','financials'] as Screen[]).includes(screen);
  const moreActive=(['moreHub','reports','catalog','documentSettings','signers','loadSeries','receiptSetup','pdfSettings','supervisors','printer','settings','appearance','companySetups','projectCompany','search','drafts','attention','backup','cloud','sharing'] as Screen[]).includes(screen);
  // DEC-738. Nothing of the app is shown before somebody is signed in.
  if(session&&!known)return <SafeAreaView style={styles.safeArea}/>;
  if(session&&account?.state==='locked')return <LockedAccount session={session}/>;
  if(session&&!door.open)return <SignInFirst session={session} account={account} because={door.because}/>;
  // DEC-739. Then the PIN or password, each time the app is opened.
  if(session&&lock&&!lock.inside)return <LockPage lock={lock} session={session}/>;
  if(cloudSnapshot?.configured&&!cloudSnapshot.signedIn)return <SafeAreaView style={styles.safeArea}><StatusBar barStyle="dark-content" backgroundColor={colors.background}/><CloudAutoSync repository={cloudRepository} onSnapshot={setCloudSnapshot}/><AccountCloudScreen repository={cloudRepository} onChanged={setCloudSnapshot}/></SafeAreaView>;
  return <SafeAreaView style={styles.safeArea}><SharingContext.Provider value={sharing}><ProjectTreeProvider load={loadTree} reloadKey={`${screen}:${history.length}:${commandProject?.id??''}:${projectsVersion}`}><StatusBar barStyle="dark-content" backgroundColor={colors.background}/><CloudAutoSync repository={cloudRepository} onSnapshot={setCloudSnapshot}/><TestAppLine/><SharingBar onOpen={openSharing}/>{activeProject?<ProjectContextBar project={activeProject} onOpen={()=>{setCommandProject(activeProject);setProjectPanel(null);navigate('projectCommand');}} onChange={()=>goRoot('projects')} onClear={()=>chooseActiveProject(null)}/>:null}<View style={styles.shell}>{session&&screen==='home'?<SignInReminder door={door} onSignIn={()=>{setRenewSignIn(true);navigate('cloud');}}/>:null}<HeaderCompaniesProvider headers={companyHeaderRepository} openSetups={()=>navigate('companySetups')}><QuickAddProvider service={quickAddService}><DirectoryGroupsProvider repository={directoryGroupRepository}>{content}</DirectoryGroupsProvider></QuickAddProvider></HeaderCompaniesProvider></View><View style={styles.nav}><NavButton mark="⌂" label="Home" active={screen==='home'} onPress={()=>goRoot('home')}/><NavButton mark="P" label="Projects" active={screen==='projects'||screen==='projectCommand'} onPress={()=>goRoot('projects')}/><CreateNavButton onPress={()=>setCreateOpen(true)}/><NavButton mark="R" label="Records" active={recordsActive} onPress={()=>goRoot('recordsHub')}/><NavButton mark="•••" label="More" active={moreActive} onPress={()=>goRoot('moreHub')}/></View><CreateActionSheet visible={createOpen} activeProject={activeProject} onClose={()=>setCreateOpen(false)} onSelectProject={chooseActiveProject} onOpenProjects={()=>{setCreateOpen(false);goRoot('projects');}} loadProjects={loadProjects} onSelect={openCreateAction}/></ProjectTreeProvider></SharingContext.Provider>{session&&lock&&lock.state!=='open'?<LockOver lock={lock} session={session}/>:null}</SafeAreaView>;
}

function CloudAutoSync({repository,onSnapshot}:{repository:SqliteCloudRepository;onSnapshot:(snapshot:CloudAccountSnapshot)=>void}){useEffect(()=>{let active=true;let running=false;const check=async(sync:boolean)=>{if(running)return;running=true;try{let snapshot=await repository.getSnapshot();if(sync&&snapshot.configured&&snapshot.signedIn&&snapshot.emailVerified)snapshot=await repository.synchronize();if(active)onSnapshot(snapshot);}catch{if(active)onSnapshot(await repository.getSnapshot());}finally{running=false;}};void check(true);const interval=setInterval(()=>void check(true),60_000);const subscription=AppState.addEventListener('change',state=>{if(state==='active')void check(true);});return()=>{active=false;clearInterval(interval);subscription.remove();};},[onSnapshot,repository]);return null;}

function ReceiptEntrance({children}:{children:ReactNode}){const progress=useState(()=>new Animated.Value(0))[0];useEffect(()=>{const animation=Animated.spring(progress,{toValue:1,useNativeDriver:true,speed:18,bounciness:3});animation.start();return()=>animation.stop();},[progress]);return <View style={styles.receiptStage}><Animated.View style={[styles.receiptPage,{opacity:progress.interpolate({inputRange:[0,.18,1],outputRange:[.35,.8,1]}),transform:[{translateY:progress.interpolate({inputRange:[0,1],outputRange:[90,0]})},{scale:progress.interpolate({inputRange:[0,1],outputRange:[.94,1]})}]}]}>{children}</Animated.View></View>;}
function ProjectContextBar({project,onOpen,onChange,onClear}:{project:Project;onOpen:()=>void;onChange:()=>void;onClear:()=>void}){const{nameOf}=useProjectTree();return <View style={styles.contextBar}><TouchableOpacity style={styles.contextMain} onPress={onOpen}><Text style={styles.contextEyebrow}>ACTIVE PROJECT</Text><Text style={styles.contextName} numberOfLines={1}>{nameOf(project.id,project.name)}</Text></TouchableOpacity><TouchableOpacity style={styles.contextChange} onPress={onChange}><Text style={styles.contextChangeText}>Change</Text></TouchableOpacity><TouchableOpacity style={styles.contextClear} onPress={onClear}><Text style={styles.contextClearText}>×</Text></TouchableOpacity></View>;}
function NavButton({mark,label,active,onPress}:{mark:string;label:string;active:boolean;onPress:()=>void}){return <TouchableOpacity style={styles.navButton} onPress={onPress} accessibilityRole="button"><Text style={[styles.navMark,active&&styles.navMarkActive]}>{mark}</Text><Text style={[styles.navLabel,active&&styles.navLabelActive]}>{label}</Text>{active?<View style={styles.navIndicator}/>:null}</TouchableOpacity>;}
function CreateNavButton({onPress}:{onPress:()=>void}){return <TouchableOpacity style={styles.createNav} onPress={onPress} accessibilityRole="button" accessibilityLabel="Create a new record"><View style={styles.createCircle}><Text style={styles.createPlus}>+</Text></View><Text style={styles.createLabel}>Create</Text></TouchableOpacity>;}

const styles=StyleSheet.create({safeArea:{flex:1,backgroundColor:colors.background,paddingTop:topInset(Platform.OS,StatusBar.currentHeight)},shell:{flex:1},contextBar:{minHeight:49,backgroundColor:colors.navy,flexDirection:'row',alignItems:'center',paddingLeft:14,borderBottomWidth:3,borderBottomColor:colors.brand},contextMain:{flex:1,minWidth:0,paddingVertical:7},contextEyebrow:{color:'#F2A184',fontSize:7,fontWeight:'900',letterSpacing:.8},contextName:{color:'#FFF8ED',fontSize:13,fontWeight:'900',marginTop:1},contextChange:{paddingHorizontal:10,paddingVertical:9},contextChangeText:{color:'#FFF8ED',fontSize:10,fontWeight:'900'},contextClear:{width:38,height:38,alignItems:'center',justifyContent:'center'},contextClearText:{color:'#F2A184',fontSize:23,fontWeight:'700'},receiptStage:{flex:1,backgroundColor:colors.brand,overflow:'hidden'},receiptPage:{flex:1,backgroundColor:colors.background,borderTopLeftRadius:24,borderTopRightRadius:24,overflow:'hidden'},nav:{minHeight:72,flexDirection:'row',backgroundColor:colors.surface,borderTopWidth:StyleSheet.hairlineWidth,borderTopColor:colors.line},navButton:{flex:1,alignItems:'center',justifyContent:'center',gap:2},navMark:{color:colors.muted,fontSize:13,fontWeight:'900',minHeight:17},navMarkActive:{color:colors.brand},navLabel:{color:colors.muted,fontSize:9,fontWeight:'800'},navLabelActive:{color:colors.brandDark},navIndicator:{width:27,height:3,borderRadius:2,backgroundColor:colors.brand,marginTop:2},createNav:{flex:1,alignItems:'center',justifyContent:'flex-end',paddingBottom:8},createCircle:{width:54,height:54,borderRadius:27,backgroundColor:colors.brand,borderWidth:4,borderColor:colors.surface,alignItems:'center',justifyContent:'center',marginTop:-18,shadowColor:'#8E2E1B',shadowOpacity:.3,shadowRadius:7,shadowOffset:{width:0,height:4},elevation:7},createPlus:{color:'#FFF',fontSize:31,fontWeight:'600',lineHeight:34},createLabel:{color:colors.brandDark,fontSize:9,fontWeight:'900',marginTop:2}});
