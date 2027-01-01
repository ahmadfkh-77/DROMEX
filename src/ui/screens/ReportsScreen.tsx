import {formatFuelPriceUsd} from "../../domain/fuel";
import {useExportHeader} from '../components/useExportHeader';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {ProjectPicker,SUB_PROJECT_ISSUE,useProjectTree} from '../components/ProjectPicker';
import type {BusinessDocumentRepository} from '../../data/repositories/BusinessDocumentRepository';
import {deriveInclusion,inclusionLabel,type DocumentLink} from '../../domain/businessDocuments';
import {loadNumberLabel} from '../../domain/loadNumberSeries';
import {MAIN_OWN_RECORDS_LABEL} from '../../domain/projectPlace';
import {completionFileName,completionNotReadyText,completionPlaces,completionReadiness} from '../../domain/projectCompletionScope';
import { ActivityIndicator, Alert, Animated, Image, LayoutAnimation, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';

import type { ProjectReportRepository } from '../../data/repositories/ProjectReportRepository';
import type { BusinessReportRepository } from '../../data/repositories/BusinessReportRepository';
import {consultingAgencyDisplayLabel,documentHeaderConfigured,resolveConsultingAgencySelectorOptions,type DocumentHeaderConfigured} from '../../domain/profiles';
import {activeBusinessFilterCount,businessReportLabels,emptyBusinessReportFilters,filterBusinessReportData,type BusinessReportFilters,type BusinessReportKind} from '../../domain/businessReports';
import type {WorkbookLocale,WorkbookProgress} from '../../services/businessWorkbook';
import {exportAndShareDailyReportWorkbook} from '../../services/dailyReportWorkbook';
import {
  addPresence, consultantSignoffState, emptyDailyReport, netWorkMinutes, safetyEquipment, splitPresence,
  type DailyProjectReport, type DailyProjectReportDraft, type DailyReportMaterial,
  type LinkedFoundationActivity, type LinkedFuelFill, type LinkedProjectLoad, type LinkedQuarryLoad, type LinkedWallWork, type LinkedWasteDump, type ProjectReportSetup, type ReportProject, type SafetyParticipantType, type WorkerSafetyStatus,
} from '../../domain/projectReports';
import {liftsLeftOut} from '../../domain/liftEntry';
import {describeWallConsumptionQuantity,formatCubicMetres,formatVolumeCalculation,supportsVolumeCalculation,wallConsumptionPurposeLabel,wallMaterialLabels,wallSystemLabels} from '../../domain/walls';
import {baseStatusLabels} from '../../domain/wallBase';
import {describeFoundationQuantity,hasLegacyMaterialRecord} from '../../domain/foundations';
import {CONTRACT_SECTION_PREFERENCE_KEY,CONTRACT_WHOLE_PROJECT_PREFERENCE_KEY,WALL_SECTION_PREFERENCE_KEY,describeContractSectionPreference,describeContractWholeProjectPreference,describeFoundationSectionPreference,describeWallSectionPreference,parseFoundationSectionPreference,parseSectionPreference,serializeFoundationSectionPreference,serializeSectionPreference,FOUNDATION_SECTION_PREFERENCE_KEY} from '../../domain/reportSectionPreferences';
import {contractDailyEmpty,contractDailyHint,contractTrackingLabel,type ContractDayReport} from '../../domain/contractQuantities';
import { RecordSelect } from '../components/RecordSelect';
import { SearchableSelect } from '../components/SearchableSelect';
import type { GroupRecordKind } from '../../domain/directoryGroups';
import { presenceRecordId } from '../../domain/groupedPicker';
import {CustomResourcePicker} from '../components/CustomResourcePicker';
import {SupervisorSignoffPicker} from '../components/SupervisorSignoffPicker';
import {CollapsibleFilterCard} from '../components/CollapsibleFilterCard';
import {DatePickerField,todayIso} from '../components/DatePickerField';
import {TimePickerField} from '../components/TimePickerField';
import {SignaturePad} from '../components/SignaturePad';
import {useReducedMotion} from '../components/ExpandableMenu';
import { capturePersistentImage, pickPersistentImage } from '../../services/media';
import { exportAndShareProjectCompletion, exportAndShareProjectReport } from '../../services/documentExport';
import {exportBusinessWorkbook} from '../../services/businessWorkbookExport';
import Storage from 'expo-sqlite/kv-store';
import {useNewsCount,usePhotosElsewhere} from '../sharing';
import {ArrivedAfterSharing} from '../components/ArrivedAfterSharing';
import {rememberSharedReport} from '../sharedReport';
import { colors } from '../theme';

const HISTORY_PAGE=20;

export function ReportsScreen({ repository,businessReportRepository,onBack,onOpenPdfSettings,initialBusinessFilters,initialProjectId,initialReportId,startNewReport=false,documents }: { repository: ProjectReportRepository;businessReportRepository:BusinessReportRepository;onOpenPdfSettings:()=>void;onBack: () => void;initialBusinessFilters?:Partial<BusinessReportFilters>;initialProjectId?:string|null;initialReportId?:string|null;startNewReport?:boolean;
  /** DEC-500. Shows each linked load's document status from the shared links (never printed on the report). */
  documents?:BusinessDocumentRepository }) {
  const [setup, setSetup] = useState<ProjectReportSetup | null>(null);
  const [setupStatus, setSetupStatus] = useState<'loading' | 'error' | 'ready'>('loading');
  const [setupError, setSetupError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);
  const [project, setProject] = useState<ReportProject | null>(null);
  // Phase 5. The Header company for the Daily Report and Completion PDFs, remembered per project when ticked.
  const exportHeader = useExportHeader(project?.id);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [reports, setReports] = useState<DailyProjectReport[]>([]);
  // Step D (D6). On a main project with locations the history lists every location's reports; `reports` stays this project's own.
  const [familyReports, setFamilyReports] = useState<DailyProjectReport[]>([]);
  const [placeFilter, setPlaceFilter] = useState('all');
  const [draft, setDraft] = useState<DailyProjectReportDraft | null>(null);
  const [linkedLoads, setLinkedLoads] = useState<LinkedProjectLoad[]>([]);
  const [loadLinks, setLoadLinks] = useState<Record<string, DocumentLink[]>>({});
  const [linkedQuarryLoads,setLinkedQuarryLoads]=useState<LinkedQuarryLoad[]>([]);
  const [linkedFuelFills,setLinkedFuelFills]=useState<LinkedFuelFill[]>([]);
  const [linkedWasteDumps, setLinkedWasteDumps] = useState<LinkedWasteDump[]>([]);
  const [linkedWallWork,setLinkedWallWork]=useState<LinkedWallWork[]>([]);
  // DEC-470. Foundations with activity on this date but no wall linked yet: without fetching these,
  // the PDF and workbook could never show a foundation that has no wall.
  const [linkedFoundationActivity,setLinkedFoundationActivity]=useState<LinkedFoundationActivity[]>([]);
  // DEC-471. A stored app preference, not a per-report column: the Owner can keep foundation data out
  // of issued exports while that workflow is still being finished. Defaults to included.
  const [includeFoundationSection,setIncludeFoundationSection]=useState(true);
  // DEC-537. Quantity Target progress as of the work date, read live like every other linked section, and three more stored switches
  // of the same kind (Wall Construction, Quantity Targets, the whole-project row). All default to included.
  const [contractProgress,setContractProgress]=useState<ContractDayReport|null>(null);
  const [includeWallSection,setIncludeWallSection]=useState(true);
  const [includeContractSection,setIncludeContractSection]=useState(true);
  const [includeContractWholeProject,setIncludeContractWholeProject]=useState(true);
  const [error, setError] = useState<string | null>(null); const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [exporting,setExporting]=useState<BusinessReportKind|null>(null);
  const [exportProgress,setExportProgress]=useState<WorkbookProgress|null>(null);
  const exportController=useRef<AbortController|null>(null);
  const initializedProject=useRef<string|null>(null);
  const initializedReport=useRef<string|null>(null);
  const [workbookLocale,setWorkbookLocale]=useState<WorkbookLocale>('en');
  const [dailyExportingId,setDailyExportingId]=useState<string|null>(null);
  const [businessFilters,setBusinessFilters]=useState<BusinessReportFilters>(()=>({...emptyBusinessReportFilters,...initialBusinessFilters}));
  const [businessFilterOptions,setBusinessFilterOptions]=useState<{customers:{id:string;label:string}[];suppliers:{id:string;label:string}[];items:{id:string;label:string}[]}>({customers:[],suppliers:[],items:[]});
  const [menuOpen,setMenuOpen]=useState<Set<string>>(()=>new Set());
  const toggleMenu=(key:string)=>{setMenuOpen(current=>{const next=new Set(current);if(next.has(key))next.delete(key);else next.add(key);return next;});};
  const [historyVisible,setHistoryVisible]=useState(HISTORY_PAGE);
  const [pdfChoiceId,setPdfChoiceId]=useState<string|null>(null);
  const [pdfChoicePrices,setPdfChoicePrices]=useState(false);
  const reducedMotion=useReducedMotion();
  const refreshSetup = useCallback(async () => {
    setSetupStatus('loading'); setSetupError(null);
    try {
      const result = await repository.getSetup();
      if (!mountedRef.current) return;
      setSetup(result); setSetupStatus('ready');
    } catch (cause) {
      if (!mountedRef.current) return;
      setSetupError(cause instanceof Error ? cause.message : 'Could not load reports.'); setSetupStatus('error');
    }
  }, [repository]);
  useEffect(() => { void refreshSetup(); }, [refreshSetup]);
  const tree=useProjectTree();
  useEffect(()=>{if(!setup||!initialProjectId||initializedProject.current===initialProjectId)return;const selected=setup.projects.find(value=>value.id===initialProjectId);if(!selected)return;initializedProject.current=initialProjectId;setSelectedProjectId(selected.id);setProject(selected);if(startNewReport&&selected.status==='active')void openNewReport(selected);},[initialProjectId,setup,startNewReport]);
  useEffect(() => {
    void businessReportRepository.getReportData().then(data => {
      const itemNames=new Set<string>();
      [...data.loads,...data.quarryPurchases,...data.materials].forEach(row=>{const value=String(row.Item??'').trim();if(value)itemNames.add(value);});
      setBusinessFilterOptions({
        customers:data.customers.map(row=>({id:String(row['Customer ID']??''),label:String(row.Customer??'Unnamed customer')})).filter(value=>value.id),
        suppliers:data.suppliers.map(row=>({id:String(row['Supplier ID']??''),label:String(row.Supplier??'Unnamed supplier')})).filter(value=>value.id),
        items:[...itemNames].sort((a,b)=>a.localeCompare(b)).map(value=>({id:value,label:value})),
      });
    }).catch(()=>setBusinessFilterOptions({customers:[],suppliers:[],items:[]}));
  },[businessReportRepository]);
  // The lists follow what arrives from other devices; the report that is being written stays as it is.
  const news=useNewsCount(),[sharedTimes,setSharedTimes]=useState(0);
  useEffect(() => { if (project) void repository.listReports(project.id).then(setReports); }, [project, repository, news]);
  const wholeProject = Boolean(project) && tree.hasSubProjects(project!.id);
  useEffect(() => { setPlaceFilter('all'); if (project && wholeProject) void repository.listReports(project.id, 'family').then(setFamilyReports); else setFamilyReports([]); }, [project, wholeProject, repository, reports]);
  useEffect(()=>{setHistoryVisible(HISTORY_PAGE);setPdfChoiceId(null);},[project?.id]);
  useEffect(()=>{if(!initialReportId||initializedReport.current===initialReportId)return;const report=reports.find(value=>value.id===initialReportId);if(report){initializedReport.current=initialReportId;editReport(report);}},[initialReportId,reports]);
  useEffect(() => {
    if (draft?.projectId && draft.workDate) void repository.listLinkedLoads(draft.projectId, draft.workDate).then(setLinkedLoads);
    else setLinkedLoads([]);
  }, [draft?.projectId,draft?.workDate,repository,news]);
  useEffect(()=>{if(draft?.projectId&&draft.workDate)void repository.listLinkedQuarryLoads(draft.projectId,draft.workDate).then(setLinkedQuarryLoads);else setLinkedQuarryLoads([]);},[draft?.projectId,draft?.workDate,repository,news]);
  // DEC-500. Document status of each linked load, read from the shared links; shown in the editor only.
  useEffect(()=>{if(!documents)return;const keys=[...linkedLoads.map(load=>`company_load:${load.id}`),...linkedQuarryLoads.map(load=>`supplier_load:${load.id}`)];if(!keys.length){setLoadLinks({});return;}let active=true;documents.inclusionFor(keys).then(found=>{if(active)setLoadLinks(found);}).catch(()=>{});return()=>{active=false;};},[documents,linkedLoads,linkedQuarryLoads]);
  useEffect(()=>{if(draft?.projectId&&draft.workDate)void repository.listLinkedFuelFills(draft.projectId,draft.workDate).then(setLinkedFuelFills);else setLinkedFuelFills([]);},[draft?.projectId,draft?.workDate,repository,news]);
  useEffect(()=>{if(draft?.projectId&&draft.workDate)void repository.listLinkedWallWork(draft.projectId,draft.workDate).then(setLinkedWallWork);else setLinkedWallWork([]);},[draft?.projectId,draft?.workDate,repository,news]);
  useEffect(()=>{if(draft?.projectId&&draft.workDate)void repository.listLinkedFoundationActivity(draft.projectId,draft.workDate).then(setLinkedFoundationActivity);else setLinkedFoundationActivity([]);},[draft?.projectId,draft?.workDate,repository,news]);
  useEffect(()=>{void Storage.getItem(FOUNDATION_SECTION_PREFERENCE_KEY).then(value=>setIncludeFoundationSection(parseFoundationSectionPreference(value))).catch(()=>setIncludeFoundationSection(true));},[]);
  useEffect(()=>{if(draft?.projectId&&draft.workDate)void repository.listLinkedContractProgress(draft.projectId,draft.workDate).then(setContractProgress).catch(()=>setContractProgress(null));else setContractProgress(null);},[draft?.projectId,draft?.workDate,repository,news]);
  useEffect(()=>{
    void Storage.getItem(WALL_SECTION_PREFERENCE_KEY).then(value=>setIncludeWallSection(parseSectionPreference(value))).catch(()=>setIncludeWallSection(true));
    void Storage.getItem(CONTRACT_SECTION_PREFERENCE_KEY).then(value=>setIncludeContractSection(parseSectionPreference(value))).catch(()=>setIncludeContractSection(true));
    void Storage.getItem(CONTRACT_WHOLE_PROJECT_PREFERENCE_KEY).then(value=>setIncludeContractWholeProject(parseSectionPreference(value))).catch(()=>setIncludeContractWholeProject(true));
  },[]);
  useEffect(() => {
    if (draft?.projectId && draft.workDate) void repository.listLinkedWasteDumps(draft.projectId, draft.workDate).then(setLinkedWasteDumps);
    else setLinkedWasteDumps([]);
  }, [draft?.projectId, draft?.workDate, repository, news]);
  useEffect(() => {
    if (!draft || draft.id) return;
    const timer = setTimeout(() => void Storage.setItem(`dromex.draft.daily-report.${draft.projectId}.v1`, JSON.stringify(draft)), 450);
    return () => clearTimeout(timer);
  }, [draft]);

  async function openNewReport(selectedProject: ReportProject) {
    setError(null); setMessage(null);
    // DEC-585. A main project with sub-projects opens its history only; each location has its own report.
    if(tree.needsSubProject(selectedProject.id))return;
    // DEC-417: a new report inherits the project's current agency as a snapshot, taken once, right
    // now. Not gated on showConsultingAgency -- the switch itself still defaults to Off; inheriting
    // a name never turns the header on by itself.
    const empty = emptyDailyReport(
      selectedProject.id,
      selectedProject.consultingAgencyId ? { id: selectedProject.consultingAgencyId, nameEn: selectedProject.consultingAgencyNameEn ?? '', nameAr: selectedProject.consultingAgencyNameAr ?? null } : null,
    );
    try {
      const stored = await Storage.getItem(`dromex.draft.daily-report.${selectedProject.id}.v1`);
      if (!stored) { setDraft(empty); return; }
      const restored = JSON.parse(stored) as Partial<DailyProjectReportDraft>;
      setDraft({ ...empty, ...restored, id: null, projectId: selectedProject.id });
      setMessage('Your unsaved daily report draft was restored.');
    } catch {
      setDraft(empty);
    }
  }

  // Step D (D6). A report of another place opens in that place, exactly as picking it in the project box does.
  function openFromHistory(report: DailyProjectReport) {
    if (!project || report.projectId === project.id) { editReport(report); return; }
    const next = setup?.projects.find((value) => value.id === report.projectId);
    if (!next) { setError('This report belongs to a project that is no longer available here.'); return; }
    setReports([]); setMessage(null); setError(null); setProject(next); editReport(report);
  }
  function editReport(report: DailyProjectReport) {
    const { createdAt: _createdAt, updatedAt: _updatedAt, ...editable } = report;
    setError(null); setMessage(null); setDraft(editable);
  }
  async function save() {
    if (!draft) return; setBusy(true); setError(null); setMessage(null);
    try {
      const wasNew = !draft.id;
      const saved = await repository.saveReport(draft);
      if (wasNew) await Storage.removeItem(`dromex.draft.daily-report.${saved.projectId}.v1`);
      setDraft(null);
      const [nextReports, nextSetup] = await Promise.all([repository.listReports(saved.projectId), repository.getSetup()]);
      setReports(nextReports); setSetup(nextSetup); setMessage('Daily project report saved.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save the report.'); }
    finally { setBusy(false); }
  }
  /** The company a report PDF prints: the chosen Header company's name, logo and contact details; the ministry, agency and custom headers of the report stay as set in PDF Settings. */
  async function reportCompany() {
    const chosen = await exportHeader.resolve();
    return chosen ? { ...setup!.company, name: chosen.list.companyName, logoUri: chosen.list.logoUri, address: chosen.header.address, phone: chosen.header.phone, email: chosen.header.email } : setup!.company;
  }
  /** DEC-537. Stores one of the three issued-output switches; the on-screen sections are never hidden by them. */
  function toggleSectionPreference(kind:SectionPreferenceKind,value:boolean){
    const [setter,key]=kind==='wall'?[setIncludeWallSection,WALL_SECTION_PREFERENCE_KEY]:kind==='contract'?[setIncludeContractSection,CONTRACT_SECTION_PREFERENCE_KEY]:[setIncludeContractWholeProject,CONTRACT_WHOLE_PROJECT_PREFERENCE_KEY];
    setter(value);void Storage.setItem(key,serializeSectionPreference(value));
  }
  /** Every record a Daily Report is made of, in the order in which it is exported. */
  const recordsOf=(report:Pick<DailyProjectReport,'projectId'|'workDate'>)=>Promise.all([repository.listLinkedLoads(report.projectId,report.workDate),repository.listLinkedQuarryLoads(report.projectId,report.workDate),repository.listLinkedWasteDumps(report.projectId,report.workDate),repository.listLinkedFuelFills(report.projectId,report.workDate),repository.listLinkedWallWork(report.projectId,report.workDate),repository.listLinkedFoundationActivity(report.projectId,report.workDate)]);
  async function shareReport(report: DailyProjectReport,includePrices=false) {
    if (!project) return;
    // Step D (D6). A report of another place exports with its own project, never the main project's.
    const owner = (setup?.projects.find((value) => value.id === report.projectId) ?? project)!;
    setBusy(true); setError(null); setMessage(null);
    try { const [loads,quarry,waste,fuel,wallWork,foundationActivity,progress] = await Promise.all([repository.listLinkedLoads(owner.id, report.workDate),repository.listLinkedQuarryLoads(owner.id,report.workDate),repository.listLinkedWasteDumps(owner.id, report.workDate),repository.listLinkedFuelFills(owner.id,report.workDate),repository.listLinkedWallWork(owner.id,report.workDate),repository.listLinkedFoundationActivity(owner.id,report.workDate),repository.listLinkedContractProgress(owner.id,report.workDate)]); await exportAndShareProjectReport(report, owner, loads, quarry, waste, fuel, await reportCompany(),includePrices,wallWork,includeFoundationSection?foundationActivity:[],{includeWall:includeWallSection,contractProgress:includeContractSection?progress:null,includeWholeProject:includeContractWholeProject}); await rememberSharedReport(report.id,[loads,quarry,waste,fuel,wallWork,foundationActivity]); setSharedTimes(value=>value+1); setMessage(includePrices?'PDF with prices created.':'PDF without prices created.'); setPdfChoiceId(null); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not export project report.'); }
    finally { setBusy(false); }
  }
  async function shareReportExcel(report: DailyProjectReport) {
    if (!project || !setup) return;
    // Step D (D6). A report of another place exports with its own project, never the main project's.
    const owner = (setup?.projects.find((value) => value.id === report.projectId) ?? project)!;
    if(dailyExportingId){exportController.current?.abort();setExportProgress(current=>current?{...current,message:'Cancelling and removing incomplete output'}:current);return;}const controller=new AbortController();exportController.current=controller;setDailyExportingId(report.id);setExportProgress({stage:'preparing',completed:0,total:Math.max(1,report.photos.length),percent:1,message:'Preparing daily report'});setBusy(true); setError(null); setMessage(null);
    try { const [loads,quarry,waste,fuel,wallWork,foundationActivity,progress] = await Promise.all([repository.listLinkedLoads(owner.id, report.workDate),repository.listLinkedQuarryLoads(owner.id,report.workDate),repository.listLinkedWasteDumps(owner.id, report.workDate),repository.listLinkedFuelFills(owner.id,report.workDate),repository.listLinkedWallWork(owner.id,report.workDate),repository.listLinkedFoundationActivity(owner.id,report.workDate),repository.listLinkedContractProgress(owner.id,report.workDate)]); await exportAndShareDailyReportWorkbook(report, owner, loads, quarry, waste, fuel, setup.company,{locale:workbookLocale,signal:controller.signal,onProgress:setExportProgress},wallWork,includeFoundationSection?foundationActivity:[],{includeWall:includeWallSection,contractProgress:includeContractSection?progress:null,includeWholeProject:includeContractWholeProject}); await rememberSharedReport(report.id,[loads,quarry,waste,fuel,wallWork,foundationActivity]); setSharedTimes(value=>value+1); setMessage(`Daily report Excel created in ${workbookLocale==='ar'?'Arabic RTL':'English LTR'}.`); }
    catch (cause) { if(cause instanceof Error&&cause.name==='AbortError')setMessage('Daily report Excel export cancelled. No incomplete workbook was kept.');else setError(cause instanceof Error ? cause.message : 'Could not export the daily report Excel workbook.'); }
    finally { if(exportController.current===controller)exportController.current=null;setDailyExportingId(null);setExportProgress(null);setBusy(false); }
  }
  async function shareCompletion() {
    if (!project) return;
    // Step D. A main project with locations prints the whole project, once the main project and every location are completed.
    // The project list names a location "Main · Location"; the PDF and its file name use the bare location name, as the screen does.
    const bare = (value: { id: string; name: string; status: 'active' | 'completed' }) => ({ id: value.id, status: value.status, name: tree.byId.get(value.id)?.name ?? value.name });
    const locations = tree.hasSubProjects(project.id) ? setup?.projects.filter(value => value.id !== project.id && tree.mainIdOf(value.id) === project.id).map(bare) ?? [] : [];
    const whole = locations.length > 0;
    if (whole ? !completionReadiness(project, locations).ready : project.status !== 'completed') return;
    setBusy(true); setError(null); setMessage(null);
    try {
      const scope = whole ? 'family' as const : 'own' as const;
      const [allReports, loads, waste, contractFinal] = await Promise.all([repository.listReports(project.id, scope), repository.listProjectLoads(project.id, scope), repository.listProjectWasteDumps(project.id, scope), repository.listProjectContractFinal(project.id)]);
      // DEC-599. A whole project prints every location's targets in the D5 groups, not only the main project's own.
      const contractWhole = whole && includeContractSection ? await repository.listProjectContractWhole(project.id) : null;
      const mainId = tree.mainIdOf(project.id), mainName = mainId !== project.id ? tree.byId.get(mainId)?.name ?? null : null;
      const places = whole ? completionPlaces(project.id, MAIN_OWN_RECORDS_LABEL, [...locations].sort((a, b) => a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1).map(value => ({ id: value.id, name: value.name })), [...allReports, ...loads, ...waste].some(value => value.projectId === project.id)) : undefined;
      const fileName = whole ? completionFileName(project, { kind: 'whole' }) : mainName ? completionFileName({ name: tree.byId.get(project.id)?.name ?? project.name }, { kind: 'location', mainName }) : undefined;
      await exportAndShareProjectCompletion(project, allReports, loads, waste, await reportCompany(), { report: includeContractSection ? contractFinal : null, includeWholeProject: includeContractWholeProject, whole: contractWhole }, { places, fileName });
      setMessage('Completed project PDF created and ready to share.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not export the completed project report.'); }
    finally { setBusy(false); }
  }
  async function shareBusinessReport(kind:BusinessReportKind){if(exporting){exportController.current?.abort();setExportProgress(current=>current?{...current,message:'Cancelling and removing incomplete output'}:current);return;}const controller=new AbortController();exportController.current=controller;setExporting(kind);setExportProgress({stage:'preparing',completed:0,total:1,percent:1,message:'Loading report records'});setError(null);setMessage(null);try{const data=filterBusinessReportData(await businessReportRepository.getReportData(),businessFilters);if(controller.signal.aborted)throw Object.assign(new Error('Workbook export cancelled.'),{name:'AbortError'});await exportBusinessWorkbook(kind,data,{locale:workbookLocale,signal:controller.signal,onProgress:setExportProgress});setMessage(`${businessReportLabels[kind]} created in ${workbookLocale==='ar'?'Arabic RTL':'English LTR'} with ${activeBusinessFilterCount(businessFilters)} active filter${activeBusinessFilterCount(businessFilters)===1?'':'s'}.`);}catch(cause){if(cause instanceof Error&&cause.name==='AbortError')setMessage('Excel export cancelled. No incomplete workbook was kept.');else setError(cause instanceof Error?cause.message:'Could not create the workbook.');}finally{if(exportController.current===controller)exportController.current=null;setExporting(null);setExportProgress(null);}}

  if (setupStatus === 'error') return <ScrollView contentContainerStyle={styles.content}><Header eyebrow="OPERATIONS" title="Reports" onBack={onBack}/><View style={styles.errorState}><Text style={styles.errorStateTitle}>Could not load reports</Text><Text style={styles.errorStateText}>{setupError}</Text><TouchableOpacity style={styles.retryButton} onPress={()=>void refreshSetup()} accessibilityRole="button"><Text style={styles.retryButtonText}>Retry</Text></TouchableOpacity></View></ScrollView>;
  if (!setup) return <ScrollView contentContainerStyle={styles.content}><Header eyebrow="OPERATIONS" title="Reports" onBack={onBack}/><View style={styles.centerState}><ActivityIndicator size="large" color={colors.brand}/><Text style={styles.helper}>Loading reports…</Text></View></ScrollView>;
  if (draft && project) return <DailyReportEditor setup={setup} project={project} draft={draft} onOpenPdfSettings={onOpenPdfSettings} reports={reports} loadLinks={loadLinks} linkedLoads={linkedLoads} linkedQuarryLoads={linkedQuarryLoads} linkedFuelFills={linkedFuelFills} linkedWasteDumps={linkedWasteDumps} linkedWallWork={linkedWallWork} linkedFoundationActivity={linkedFoundationActivity} includeFoundationSection={includeFoundationSection} onToggleFoundationSection={value=>{setIncludeFoundationSection(value);void Storage.setItem(FOUNDATION_SECTION_PREFERENCE_KEY,serializeFoundationSectionPreference(value));}} contractProgress={contractProgress} includeWallSection={includeWallSection} includeContractSection={includeContractSection} includeContractWholeProject={includeContractWholeProject} onToggleSectionPreference={toggleSectionPreference} busy={busy} error={error} reducedMotion={reducedMotion} onChange={setDraft} onSave={() => void save()} onBack={() => setDraft(null)} onOpenReport={editReport}/>;
  if (project) {
    const familyId=tree.mainIdOf(project.id),inFamily=tree.hasSubProjects(familyId),needsSub=tree.needsSubProject(project.id);
    const wholeLocations=wholeProject?setup.projects.filter(value=>value.id!==project.id&&tree.mainIdOf(value.id)===project.id).map(value=>({status:value.status,name:tree.byId.get(value.id)?.name??value.name})):[],wholeReady=completionReadiness(project,wholeLocations);
    const placeName=(id:string)=>id===project.id?MAIN_OWN_RECORDS_LABEL:tree.byId.get(id)?.name??'';
    const places=wholeProject?[...[...tree.byId.values()].filter(value=>value.parentProjectId===project.id).map(value=>value.id).sort((a,b)=>placeName(a).toLowerCase()<placeName(b).toLowerCase()?-1:1),...(familyReports.some(value=>value.projectId===project.id)?[project.id]:[])]:[];
    const listed=wholeProject?familyReports.filter(value=>placeFilter==='all'||value.projectId===placeFilter):reports;
    const visibleReports=listed.slice(0,historyVisible);
    const remaining=listed.length-visibleReports.length;
    return (
    <ScrollView contentContainerStyle={styles.content}>
      <Header eyebrow="PROJECT REPORTS" title={project.name} onBack={() => { setProject(null); setReports([]); setMessage(null); }} />
      <IdentityCard project={project} subtitle={`${listed.length} report${listed.length===1?'':'s'} on file`}/>
      <WorkbookLanguagePicker locale={workbookLocale} onChange={setWorkbookLocale}/>
      {inFamily?<ProjectPicker previousId={familyId} label="Project" options={setup.projects.filter(value=>tree.mainIdOf(value.id)===familyId).map(value=>({id:value.id,label:value.id===familyId?`${value.name} · all locations`:value.name,detail:`${value.customerName} · ${value.status}`}))} selectedId={project.id} onSelect={id=>{const next=setup.projects.find(value=>value.id===id);if(next&&next.id!==project.id){setReports([]);setMessage(null);setError(null);setProject(next);}}}/>:null}
      {error ? <Text style={styles.error}>{error}</Text> : null}{message ? <Text style={styles.success}>{message}</Text> : null}
      {needsSub&&project.status === 'active'?<Text style={styles.helper}>{SUB_PROJECT_ISSUE}</Text>:null}
      {project.status === 'active' && !needsSub ? <TouchableOpacity style={styles.primary} onPress={() => void openNewReport(project)} accessibilityRole="button"><Text style={styles.primaryText}>Make Daily Report</Text><Text style={styles.primaryHint}>The project is selected automatically · draft autosaves locally</Text></TouchableOpacity> : null}{project.status === 'completed' || wholeProject ? <>{project.status === 'completed' ? <Text style={styles.notice}>This project is completed. Its reports remain available, but a new report cannot be created until the project is reactivated.</Text> : null}{wholeProject ? <Text style={wholeReady.ready ? styles.helper : styles.notice}>{wholeReady.ready ? `All ${wholeLocations.length} location${wholeLocations.length === 1 ? '' : 's'} and the main project are completed.` : completionNotReadyText(wholeReady.waiting)}</Text> : null}{exportHeader.picker}<SectionSwitch value={includeContractSection} onChange={value=>toggleSectionPreference('contract',value)} label="Include Quantity Targets" hint={describeContractSectionPreference(includeContractSection)}/><SectionSwitch value={includeContractWholeProject} disabled={!includeContractSection} onChange={value=>toggleSectionPreference('contractWhole',value)} label="Include whole-project completion" hint={describeContractWholeProjectPreference(includeContractWholeProject)}/><TouchableOpacity style={[styles.completionExport, wholeProject && !wholeReady.ready && {opacity:.45}]} disabled={busy || (wholeProject && !wholeReady.ready)} onPress={()=>void shareCompletion()} accessibilityRole="button" accessibilityState={{disabled: busy || (wholeProject && !wholeReady.ready)}}><Text style={styles.completionExportTitle}>{busy?'Creating final PDF…':'Create Full Project PDF'}</Text><Text style={styles.completionExportHint}>{wholeProject ? 'Whole project: every location in one report, with the location on every day, load and dump' : 'Start-to-finish summary, daily timeline, loads, waste, working time, issues, people, equipment, and photos'}</Text></TouchableOpacity></> : null}
      <View style={styles.historyHeading}><Text style={styles.sectionTitle}>Report history</Text><Text style={styles.historyCount}>{listed.length}</Text></View>
      {wholeProject?<View style={styles.placeChips}>{[{id:'all',label:'All locations'},...places.map(id=>({id,label:placeName(id)}))].map(chip=><TouchableOpacity key={chip.id} style={[styles.placeChip,placeFilter===chip.id&&styles.placeChipOn]} onPress={()=>{setPlaceFilter(chip.id);setHistoryVisible(HISTORY_PAGE);}} accessibilityRole="button" accessibilityState={{selected:placeFilter===chip.id}}><Text style={[styles.placeChipText,placeFilter===chip.id&&styles.placeChipTextOn]}>{chip.label}</Text></TouchableOpacity>)}</View>:null}
      {visibleReports.length ? <>{visibleReports.map((report) => {
        const exportingThis=dailyExportingId===report.id;
        const choosingPdf=pdfChoiceId===report.id;
        return <View key={report.id} style={styles.reportCard}>
          <TouchableOpacity onPress={() => openFromHistory(report)} disabled={busy} accessibilityRole="button">
            <View style={styles.reportCardHeader}><Text style={styles.reportCardTitle}>{report.workDate}</Text><Text style={styles.openText}>Open</Text></View>
            {wholeProject?<Text style={styles.reportPlace}>{placeName(report.projectId)}</Text>:null}
            <Text style={styles.reportDescription} numberOfLines={3}>{report.workDescription||'No work description recorded'}</Text>
            <View style={styles.reportCounts}><Text style={styles.reportCountText}>{report.workers.length} workers</Text><Text style={styles.reportCountText}>{report.drivers.length} drivers</Text><Text style={styles.reportCountText}>{(report.operators??[]).length} operators</Text><Text style={styles.reportCountText}>{report.materials.length} materials</Text><Text style={styles.reportCountText}>{report.photos.length} photos</Text></View>
            <Text style={styles.helper}>Saved {new Date(report.updatedAt).toLocaleString()}</Text>
          </TouchableOpacity>
          <ArrivedAfterSharing report={report.id} again={[report.updatedAt,news,sharedTimes].join()} read={()=>recordsOf(report)}/>
          {exportingThis?<View style={styles.exportProgressTrack}><View style={[styles.exportProgressFill,{width:`${Math.max(2,exportProgress?.percent??2)}%`}]}/></View>:null}
          <View style={styles.reportActionRow}>
            <TouchableOpacity style={styles.generatePdfButton} disabled={busy} onPress={()=>{setPdfChoiceId(choosingPdf?null:report.id);setPdfChoicePrices(false);}} accessibilityRole="button" accessibilityState={{expanded:choosingPdf}}><Text style={styles.generatePdfButtonText}>Generate PDF</Text></TouchableOpacity>
            <TouchableOpacity style={styles.excelButton} disabled={busy&&!exportingThis} onPress={()=>void shareReportExcel(report)} accessibilityRole="button"><Text style={exportingThis?styles.cancelExport:styles.excelButtonText}>{exportingThis?`${exportProgress?.percent??1}% · Cancel`:'Excel + Photos'}</Text></TouchableOpacity>
          </View>
          {exportingThis?<Text style={styles.helper}>{exportProgress?.message}</Text>:null}
          {choosingPdf?<View style={styles.pdfChoicePanel}>
            <PdfChoiceCard label="No Prices" recommended selected={!pdfChoicePrices} onPress={()=>setPdfChoicePrices(false)}/>
            <PdfChoiceCard label="With Prices" selected={pdfChoicePrices} onPress={()=>setPdfChoicePrices(true)}/>
            <Text style={styles.pdfChoiceExplain}>No Prices removes prices, VAT, and financial totals from the generated document only. Stored records are not changed.</Text>
            {exportHeader.picker}
            <TouchableOpacity style={styles.pdfChoiceConfirm} disabled={busy} onPress={()=>void shareReport(report,pdfChoicePrices)} accessibilityRole="button"><Text style={styles.pdfChoiceConfirmText}>{busy?'Creating…':`Generate ${pdfChoicePrices?'With':'No'} Prices PDF`}</Text></TouchableOpacity>
          </View>:null}
        </View>;
      })}{remaining>0?<TouchableOpacity style={styles.showMore} onPress={()=>setHistoryVisible(current=>current+HISTORY_PAGE)} accessibilityRole="button"><Text style={styles.showMoreText}>Show {Math.min(remaining,HISTORY_PAGE)} More ({remaining} remaining)</Text></TouchableOpacity>:null}</> : <View style={styles.empty}><Text style={styles.cardTitle}>No daily reports yet</Text><Text style={styles.helper}>Choose Make Daily Report to record the first workday.</Text></View>}
    </ScrollView>
  );}

  const active = setup.projects.filter((value) => value.status === 'active'); const completed = setup.projects.filter((value) => value.status === 'completed');
  const selectedProject = setup.projects.find((value) => value.id === selectedProjectId) ?? null;
  const filterCount=activeBusinessFilterCount(businessFilters);const updateBusinessFilter=<K extends keyof BusinessReportFilters>(key:K,value:BusinessReportFilters[K])=>setBusinessFilters(current=>({...current,[key]:value}));
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Header eyebrow="OPERATIONS" title="Reports" onBack={onBack} />
      <Text style={styles.helper}>Choose a project for daily reports and project history. Export options below clearly show what can be generated now.</Text>
      {error?<Text style={styles.error}>{error}</Text>:null}{message?<Text style={styles.success}>{message}</Text>:null}
      <View style={styles.projectSelector}>
        <View style={styles.projectSelectorHeader}><View style={styles.projectSelectorCopy}><Text style={styles.projectSelectorEyebrow}>PROJECT ACCESS</Text><Text style={styles.projectSelectorTitle}>Select a project</Text><Text style={styles.projectSelectorHint}>Search once, then open its complete daily-report history.</Text></View><DoubleDiagonalMark contrast /></View>
        <View style={styles.projectSelectorBody}>
        <ProjectPicker
          label="Project *"
          options={setup.projects.map((value) => ({ id: value.id, label: value.name, detail: `${value.customerName} · ${value.status}` }))}
          selectedId={selectedProjectId}
          onSelect={setSelectedProjectId}
          placeholder="Search project name or customer"
        />
        {selectedProject?<View style={styles.selectedProjectPreview}><View style={styles.selectedProjectCopy}><Text style={styles.selectedProjectName}>{selectedProject.name}</Text><Text style={styles.selectedProjectMeta}>{selectedProject.customerName}</Text><Text style={styles.selectedProjectMeta}>{selectedProject.location}</Text></View><Text style={[styles.selectedProjectStatus,selectedProject.status==='active'?styles.selectedProjectActive:styles.selectedProjectCompleted]}>{selectedProject.status==='active'?'ACTIVE':'COMPLETED'}</Text></View>:<View style={styles.projectSelectorEmpty}><Text style={styles.projectSelectorEmptyTitle}>No project selected</Text><Text style={styles.helper}>Use the searchable field above to choose one.</Text></View>}
        <TouchableOpacity style={[styles.openProject, !selectedProject && styles.openProjectDisabled]} disabled={!selectedProject} onPress={() => selectedProject && setProject(selectedProject)} accessibilityRole="button">
          <Text style={styles.openProjectText}>{selectedProject?'Open Project Reports':'Select a Project First'}</Text><Text style={styles.openProjectArrow}>›</Text>
        </TouchableOpacity>
        </View>
      </View>
      <ReportMenu title="Active Projects" summary={`${active.length} active project${active.length===1?'':'s'}`} tone="cream" open={menuOpen.has('active')} onToggle={()=>toggleMenu('active')}>{active.length ? active.map((value) => <ProjectCard key={value.id} project={value} onPress={() => setProject(value)} />) : <View style={styles.empty}><Text style={styles.cardTitle}>No active projects</Text><Text style={styles.helper}>Add a project from Home → Projects first.</Text></View>}</ReportMenu>
      <ReportMenu title="Completed Projects" summary={`${completed.length} completed project${completed.length===1?'':'s'}`} tone="orange" open={menuOpen.has('completed')} onToggle={()=>toggleMenu('completed')}>{completed.length ? completed.map((value) => <ProjectCard key={value.id} project={value} onPress={() => setProject(value)} />) : <Text style={styles.helper}>No completed projects.</Text>}</ReportMenu>
      <ReportMenu title="Report Generation" summary={`${filterCount?`${filterCount} active Excel filter${filterCount===1?'':'s'} · `:''}PDF reports and six Excel workbooks`} tone="navy" open={menuOpen.has('generation')} onToggle={()=>toggleMenu('generation')}><ExportOption title="Daily Project Report" description="Work, people, equipment, materials, delivered loads, waste dumps, notes, time, photos, and project context." format="PDF · Available from a project" ready /><ExportOption title="Completed Project Report" description="Start-to-finish totals, daily timeline, loads, waste, time, issues, people, equipment, and photos." format="PDF · Available from a completed project" ready /><Text style={styles.businessExportHeading}>BUSINESS REPORT WORKBOOKS</Text><WorkbookLanguagePicker locale={workbookLocale} onChange={setWorkbookLocale}/><CollapsibleFilterCard title="Filter Excel generation" summary={filterCount?`${filterCount} filter${filterCount===1?'':'s'} applied to every Excel workbook`:'All records · no Excel filters applied'} defaultOpen><View style={styles.dateRow}><View style={styles.flex}><DatePickerField label="From date" value={businessFilters.fromDate} onChange={value=>updateBusinessFilter('fromDate',value)} maxDate={businessFilters.toDate||todayIso()} allowClear/></View><View style={styles.flex}><DatePickerField label="To date" value={businessFilters.toDate} onChange={value=>updateBusinessFilter('toDate',value)} minDate={businessFilters.fromDate||undefined} maxDate={todayIso()} allowClear/></View></View><SearchableSelect label="Project" options={setup.projects.map(value=>({id:value.id,label:value.name,detail:value.customerName}))} selectedId={businessFilters.projectId} onSelect={value=>updateBusinessFilter('projectId',value)} placeholder="All projects" allowClear/><SearchableSelect label="Customer" options={businessFilterOptions.customers} selectedId={businessFilters.customerId} onSelect={value=>updateBusinessFilter('customerId',value)} placeholder="All customers" allowClear/><SearchableSelect label="Supplier" options={businessFilterOptions.suppliers} selectedId={businessFilters.supplierId} onSelect={value=>updateBusinessFilter('supplierId',value)} placeholder="All suppliers" allowClear/><SearchableSelect label="Item" options={businessFilterOptions.items} selectedId={businessFilters.item} onSelect={value=>updateBusinessFilter('item',value)} placeholder="All items" allowClear/><Text style={styles.label}>Payment status</Text><View style={styles.chips}>{['','Unpaid','Partially Paid','Paid','Overpaid','Unpriced'].map(value=><TouchableOpacity key={value||'all'} style={[styles.chip,businessFilters.paymentStatus===value&&styles.chipSelected]} onPress={()=>updateBusinessFilter('paymentStatus',value)}><Text style={[styles.chipText,businessFilters.paymentStatus===value&&styles.chipTextSelected]}>{value||'All'}</Text></TouchableOpacity>)}</View><View style={styles.filterFooter}><Text style={styles.filterScope}>{filterCount?`${filterCount} active Excel filter${filterCount===1?'':'s'}`:'Every record will be exported to Excel'}</Text>{filterCount?<TouchableOpacity onPress={()=>setBusinessFilters(emptyBusinessReportFilters)}><Text style={styles.clearFilter}>Clear All</Text></TouchableOpacity>:null}</View></CollapsibleFilterCard>{(['loads','customers','quarry','fuel','projects','analysis'] as BusinessReportKind[]).map(kind=><BusinessWorkbookOption key={kind} kind={kind} busy={exporting===kind} disabled={exporting!==null} progress={exporting===kind?exportProgress:null} onPress={()=>void shareBusinessReport(kind)}/>)}</ReportMenu>
    </ScrollView>
  );
}

function IdentityCard({project,workDate,subtitle}:{project:ReportProject;workDate?:string;subtitle?:string}){
  const period=project.startDate||project.endDate?`Operates ${project.startDate??'—'} to ${project.endDate??'ongoing'}`:'No operating-period restriction set';
  return <View style={styles.identityCard}>
    <View style={styles.identityTop}><View style={styles.flex}><Text style={styles.identityProject} numberOfLines={2}>{project.name}</Text><Text style={styles.identityMeta} numberOfLines={2}>{project.customerName} · {project.location}</Text></View><Text style={[styles.identityStatus,project.status==='active'?styles.identityStatusActive:styles.identityStatusCompleted]}>{project.status==='active'?'ACTIVE':'COMPLETED'}</Text></View>
    {workDate?<Text style={styles.identityDate}>Report date: {workDate}</Text>:null}
    <Text style={styles.identityPeriod}>{period}</Text>
    {subtitle?<Text style={styles.identitySubtitle}>{subtitle}</Text>:null}
  </View>;
}

function PdfChoiceCard({label,recommended,selected,onPress}:{label:string;recommended?:boolean;selected:boolean;onPress:()=>void}){
  return <TouchableOpacity style={[styles.pdfChoiceCard,selected&&styles.pdfChoiceCardSelected]} onPress={onPress} accessibilityRole="button" accessibilityState={{selected}}>
    <Text style={[styles.pdfChoiceLabel,selected&&styles.pdfChoiceLabelSelected]}>{label}</Text>
    {recommended?<Text style={styles.pdfChoiceRecommended}>RECOMMENDED · DEFAULT</Text>:null}
  </TouchableOpacity>;
}

function RotatingMark({open,color,reducedMotion,size=24}:{open:boolean;color:string;reducedMotion:boolean;size?:number}){
  const rotate=useState(()=>new Animated.Value(open?1:0))[0];
  useEffect(()=>{Animated.timing(rotate,{toValue:open?1:0,duration:reducedMotion?0:200,useNativeDriver:true}).start();},[open,reducedMotion,rotate]);
  return <Animated.Text style={[styles.rotatingMark,{color,fontSize:size,transform:[{rotate:rotate.interpolate({inputRange:[0,1],outputRange:['0deg','45deg']})}]}]}>+</Animated.Text>;
}

type BadgeTone='neutral'|'warning';
function LedgerSection({number,title,badge,badgeTone='neutral',open,onToggle,reducedMotion,children}:{number:string;title:string;badge?:string;badgeTone?:BadgeTone;open:boolean;onToggle:()=>void;reducedMotion:boolean;children:React.ReactNode}){
  return <View style={styles.ledgerWrap}>
    <View style={styles.ledgerTab}><Text style={styles.ledgerTabText}>{number}</Text></View>
    <TouchableOpacity activeOpacity={.75} style={[styles.ledgerHeader,open&&styles.ledgerHeaderOpen]} onPress={onToggle} accessibilityRole="button" accessibilityState={{expanded:open}}>
      <Text style={styles.ledgerTitle} numberOfLines={2}>{title}</Text>
      {badge?<View style={[styles.sectionBadge,badgeTone==='warning'&&styles.sectionBadgeWarning]}><Text style={[styles.sectionBadgeText,badgeTone==='warning'&&styles.sectionBadgeWarningText]} numberOfLines={1}>{badge}</Text></View>:null}
      <RotatingMark open={open} color="#FFF8ED" reducedMotion={reducedMotion}/>
    </TouchableOpacity>
    {open?<View style={styles.ledgerBody}>{children}</View>:null}
  </View>;
}

function summarizePpe(safetyPeople:{name:string;type:SafetyParticipantType;label:string}[],workerSafety:{workerName:string;participantType?:SafetyParticipantType;status:WorkerSafetyStatus}[]){
  let compliant=0,missing=0,notChecked=0;
  for(const person of safetyPeople){const safety=workerSafety.find(v=>v.workerName===person.name&&(v.participantType??'worker')===person.type);const status=safety?.status??'not_checked';if(status==='compliant')compliant++;else if(status==='missing')missing++;else notChecked++;}
  return {compliant,missing,notChecked,total:safetyPeople.length};
}

type SectionPreferenceKind='wall'|'contract'|'contractWhole';
const targetQty=(value:number)=>String(Number(value.toFixed(3)));

/** DEC-537. The include checkbox of a Daily Report section, drawn like the Foundation Construction one. */
function SectionSwitch({value,onChange,label,hint,disabled=false}:{value:boolean;onChange:(value:boolean)=>void;label:string;hint:string;disabled?:boolean}){
  return <TouchableOpacity style={[styles.foundationToggle,disabled&&{opacity:.5}]} onPress={()=>onChange(!value)} disabled={disabled}
    accessibilityRole="switch" accessibilityState={{checked:value,disabled}} accessibilityLabel={label}>
    <View style={[styles.foundationToggleBox,value&&styles.foundationToggleBoxOn]}>{value?<Text style={styles.foundationToggleMark}>✓</Text>:null}</View>
    <View style={styles.flex}>
      <Text style={styles.foundationToggleLabel}>{label}</Text>
      <Text style={styles.foundationToggleHint}>{hint}</Text>
    </View>
  </TouchableOpacity>;
}

function DailyReportEditor({ setup, project, draft, reports, loadLinks={}, linkedLoads, linkedQuarryLoads, linkedFuelFills, linkedWasteDumps, linkedWallWork, linkedFoundationActivity, includeFoundationSection, onToggleFoundationSection, contractProgress, includeWallSection, includeContractSection, includeContractWholeProject, onToggleSectionPreference, busy, error, reducedMotion, onChange, onSave, onBack, onOpenReport, onOpenPdfSettings }: { contractProgress:ContractDayReport|null; includeWallSection:boolean; includeContractSection:boolean; includeContractWholeProject:boolean; onToggleSectionPreference:(kind:SectionPreferenceKind,value:boolean)=>void; loadLinks?:Record<string,DocumentLink[]>; onOpenPdfSettings:()=>void; linkedWallWork:LinkedWallWork[]; linkedFoundationActivity:LinkedFoundationActivity[]; includeFoundationSection:boolean; onToggleFoundationSection:(value:boolean)=>void; setup: ProjectReportSetup; project: ReportProject; draft: DailyProjectReportDraft; reports:DailyProjectReport[]; linkedLoads: LinkedProjectLoad[]; linkedQuarryLoads:LinkedQuarryLoad[]; linkedFuelFills:LinkedFuelFill[]; linkedWasteDumps: LinkedWasteDump[]; busy: boolean; error: string | null; reducedMotion:boolean; onChange: (draft: DailyProjectReportDraft) => void; onSave: () => void; onBack: () => void; onOpenReport:(report:DailyProjectReport)=>void }) {
  const [materialItemId, setMaterialItemId] = useState(''); const [materialUnitId, setMaterialUnitId] = useState('');
  const [materialQuantity, setMaterialQuantity] = useState(''); const [materialMovement, setMaterialMovement] = useState<'used' | 'transported'>('used');
  const [mediaError,setMediaError]=useState<string|null>(null);
  const photosElsewhere=usePhotosElsewhere(draft.id?[{table:'daily_project_reports',id:draft.id}]:[]);
  const [openSections,setOpenSections]=useState<Set<string>>(()=>new Set());
  const toggleSection=(key:string)=>{if(!reducedMotion)LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);setOpenSections(current=>{const next=new Set(current);if(next.has(key))next.delete(key);else next.add(key);return next;});};
  const minutes = useMemo(() => netWorkMinutes(draft), [draft]);
  const safetyPeople=[...draft.workers.map(name=>({name,type:'worker' as const,label:'Worker'})),...draft.drivers.map(name=>({name,type:'driver' as const,label:'Truck Driver'})),...(draft.operators??[]).map(name=>({name,type:'operator' as const,label:'Operator'}))];
  const ppeSummary=useMemo(()=>summarizePpe(safetyPeople,draft.workerSafety??[]),[safetyPeople,draft.workerSafety]);
  const duplicateReport=useMemo(()=>reports.find(r=>r.workDate===draft.workDate&&r.id!==draft.id)??null,[reports,draft.workDate,draft.id]);
  const update = <K extends keyof DailyProjectReportDraft>(key: K, value: DailyProjectReportDraft[K]) => onChange({ ...draft, [key]: value });
  function updateSafety(participantType:SafetyParticipantType,workerName:string,changes:{status?:WorkerSafetyStatus;missingItems?:string[];notes?:string}){const current=(draft.workerSafety??[]).find(value=>value.workerName===workerName&&(value.participantType??'worker')===participantType)??{workerName,participantType,status:'not_checked' as const,missingItems:[],notes:''};const next={...current,...changes};update('workerSafety',[...(draft.workerSafety??[]).filter(value=>!(value.workerName===workerName&&(value.participantType??'worker')===participantType)),next]);}
  function addMaterial() {
    const item = setup.items.find((value) => value.id === materialItemId); const unit = setup.units.find((value) => value.id === materialUnitId); const quantity = Number(materialQuantity.replace(',', '.'));
    if (!item || !unit || !/^\d+([.,]\d+)?$/.test(materialQuantity.trim())||!Number.isFinite(quantity)||!(quantity > 0)){setMediaError('Select an item and unit, then enter a quantity greater than zero.');return;}
    const material: DailyReportMaterial = { id: `material_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, itemId: item.id, itemName: item.name, unitId: unit.id, unitName: unit.name, unitSymbol: unit.symbol, quantity, movement: materialMovement };
    setMediaError(null);update('materials', [...draft.materials, material]); setMaterialQuantity('');
  }
  async function addPhoto(source:'camera'|'library') { if(draft.photos.length>=20){setMediaError('A report can contain up to 20 photos.');return;} try{setMediaError(null);const uri=source==='camera'?await capturePersistentImage('project-reports'):await pickPersistentImage('project-reports');if(uri)update('photos',[...draft.photos,uri]);}catch(cause){setMediaError(cause instanceof Error?cause.message:'Could not add photo.');} }

  const peopleCount=draft.workers.length+draft.drivers.length+(draft.operators??[]).length+(draft.customResources??[]).reduce((sum,group)=>sum+group.entries.length,0)+draft.truckPlates.length+draft.machines.length;
  const notesFilledCount=[draft.notes,draft.problemsDelaysIncidents,draft.weatherSiteConditions,draft.nextWorkPlanned].filter(value=>value.trim()).length;
  const loadsCount=linkedLoads.length+linkedQuarryLoads.length;
  const wallRecordCount=linkedWallWork.reduce((sum,wall)=>sum+wall.entries.length,0);
  const sectionsWithEntries=[Boolean(draft.workDescription.trim()),peopleCount>0,ppeSummary.compliant+ppeSummary.missing>0,draft.materials.length>0,loadsCount>0,Boolean(contractProgress?.targets.length),linkedFuelFills.length>0,linkedWasteDumps.length>0,wallRecordCount>0,linkedFoundationActivity.length>0,notesFilledCount>0,draft.photos.length>0,minutes!=null].filter(Boolean).length;
  const ppeBadge=ppeSummary.total===0?'No entries':ppeSummary.missing>0?`${ppeSummary.missing} missing PPE`:ppeSummary.notChecked===ppeSummary.total?'Not checked':ppeSummary.compliant===ppeSummary.total?`${ppeSummary.compliant} compliant`:`${ppeSummary.compliant} compliant · ${ppeSummary.notChecked} not checked`;
  const signoffState=useMemo(()=>consultantSignoffState(draft),[draft]);
  const hasConsultantData=Boolean(draft.consultantName.trim())||draft.consultantSignaturePaths.length>0;
  const signoffBadge=signoffState==='disabled'?(hasConsultantData?'Off · data saved':'Off'):signoffState==='complete'?'Complete':'Incomplete';
  // DEC-402. One badge for the whole section: how many of the three are on, and whether any of
  // those cannot actually draw anything yet.
  const headerStates=useMemo(()=>({
    ministry:{on:draft.showMinistryHeader,state:documentHeaderConfigured(setup.company,'ministry')},
    // DEC-417: this report's own snapshot, not the (now-retired) global company value.
    consultingAgency:{on:draft.showConsultingAgency,state:{english:Boolean(draft.consultingAgencyNameEn?.trim()),arabic:Boolean(draft.consultingAgencyNameAr?.trim()),logo:false}},
    customHeader:{on:draft.showCustomHeader,state:documentHeaderConfigured(setup.company,'customHeader')},
  }),[draft.showMinistryHeader,draft.showConsultingAgency,draft.consultingAgencyNameEn,draft.consultingAgencyNameAr,draft.showCustomHeader,setup.company]);
  const headersOn=Object.values(headerStates).filter(value=>value.on);
  const headersOnButUnconfigured=headersOn.some(value=>!value.state.english&&!value.state.arabic&&!value.state.logo);
  const headerBadge=headersOn.length===0?'All off':headersOnButUnconfigured?`${headersOn.length} on · needs setup`:`${headersOn.length} on`;
  const consultingAgency=(setup.company.consultingAgencyName??'').trim();
  function removeConsultantData(){Alert.alert('Remove Sign-off Data Permanently','This deletes the saved consultant name and signature from this report. This cannot be undone.',[{text:'Cancel',style:'cancel'},{text:'Remove Permanently',style:'destructive',onPress:()=>onChange({...draft,consultantName:'',consultantSignaturePaths:[]})}]);}

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Header eyebrow="DAILY REPORT" title={project.name} onBack={onBack} />
      <IdentityCard project={project} workDate={draft.workDate}/>
      <View style={styles.progressStrip}><Text style={styles.progressStripText}>Sections with entries: <Text style={styles.progressStripNumber}>{sectionsWithEntries}</Text> of 13</Text></View>
      {duplicateReport?<View style={styles.duplicateWarning}><Text style={styles.duplicateWarningTitle}>A report already exists for {draft.workDate}</Text><Text style={styles.duplicateWarningText}>Saving will not create a second report for this project and date — the repository keeps one report per day. Open the existing report instead to continue editing it.</Text><TouchableOpacity style={styles.duplicateWarningButton} onPress={()=>onOpenReport(duplicateReport)} accessibilityRole="button"><Text style={styles.duplicateWarningButtonText}>Open Existing Report</Text></TouchableOpacity></View>:null}
      {error ? <View style={styles.errorBox}>{error.split('\n').map((line,index)=><Text key={index} style={styles.errorLine}>{line}</Text>)}</View> : null}

      <LedgerSection number="01" title="Work Information" badge={draft.workDescription.trim()?'Added':'Required — no entry'} badgeTone={draft.workDescription.trim()?'neutral':'warning'} open={openSections.has('work')} onToggle={()=>toggleSection('work')} reducedMotion={reducedMotion}>
        <DatePickerField label="Work date *" value={draft.workDate} onChange={(value) => update('workDate', value)} minDate={project.startDate??undefined} maxDate={project.endDate??todayIso()} />
        <Field label="Description of work performed *" value={draft.workDescription} onChangeText={(value) => update('workDescription', value)} multiline placeholder="What happened on the project today?" required/>
      </LedgerSection>

      <LedgerSection number="02" title="People and Equipment" badge={peopleCount>0?`${peopleCount} present`:'No entries'} open={openSections.has('people')} onToggle={()=>toggleSection('people')} reducedMotion={reducedMotion}>
        <Text style={styles.sectionHint}>Choose saved records from a dropdown or type names and plates manually. Both methods can be combined; all fields are optional.</Text>
        <PresenceField label="Workers" options={setup.presenceOptions.workers} kind="person" values={draft.workers} onChange={(value) => update('workers', value)} />
        <PresenceField label="Drivers" options={setup.presenceOptions.drivers} kind="person" values={draft.drivers} onChange={(value) => update('drivers', value)} />
        <PresenceField label="Operators" options={setup.presenceOptions.operators} kind="person" values={draft.operators??[]} onChange={(value) => update('operators', value)} />
        <PresenceField label="Truck plates" options={setup.presenceOptions.truckPlates} kind="truck" values={draft.truckPlates} onChange={(value) => update('truckPlates', value)} />
        <PresenceField label="Machines" options={setup.presenceOptions.machines} kind="machine" values={draft.machines} onChange={(value) => update('machines', value)} />
        <Text style={styles.sectionHint}>Additional resources from your own directories. Each choice is saved into this report as it reads today.</Text>
        <CustomResourcePicker options={setup.customDirectories} value={draft.customResources??[]} onChange={(value) => update('customResources', value)} />
      </LedgerSection>

      <LedgerSection number="03" title="Worker Safety / PPE" badge={ppeBadge} badgeTone={ppeSummary.missing>0?'warning':'neutral'} open={openSections.has('ppe')} onToggle={()=>toggleSection('ppe')} reducedMotion={reducedMotion}>
        <Text style={styles.sectionHint}>Workers, truck drivers and operators start as Not Checked. Record compliance or missing safety equipment without blocking the report.</Text>
        {safetyPeople.length?safetyPeople.map(person=>{const safety=(draft.workerSafety??[]).find(value=>value.workerName===person.name&&(value.participantType??'worker')===person.type)??{workerName:person.name,participantType:person.type,status:'not_checked' as const,missingItems:[],notes:''};return <View key={`${person.type}:${person.name}`} style={styles.safetyWorker}><View style={styles.safetyWorkerHeader}><Text style={styles.recordName}>{person.name}</Text><View style={styles.roleBadge}><Text style={styles.roleBadgeText}>{person.label}</Text></View></View><View style={styles.ppeChips}><PpeChoice label="Compliant" tone="success" selected={safety.status==='compliant'} onPress={()=>updateSafety(person.type,person.name,{status:'compliant',missingItems:[]})}/><PpeChoice label="Missing PPE" tone="warning" selected={safety.status==='missing'} onPress={()=>updateSafety(person.type,person.name,{status:'missing'})}/><PpeChoice label="Not Checked" tone="neutral" selected={safety.status==='not_checked'} onPress={()=>updateSafety(person.type,person.name,{status:'not_checked',missingItems:[]})}/></View>{safety.status==='missing'?<><Text style={styles.fieldLabel}>Missing equipment</Text><View style={styles.chipWrap}>{safetyEquipment.map(item=><Choice key={item} label={item} selected={safety.missingItems.includes(item)} onPress={()=>updateSafety(person.type,person.name,{missingItems:safety.missingItems.includes(item)?safety.missingItems.filter(value=>value!==item):[...safety.missingItems,item]})}/>)}</View></>:null}<Field label="Safety notes" value={safety.notes} onChangeText={notes=>updateSafety(person.type,person.name,{notes})} placeholder="Optional observation"/></View>}):<Text style={styles.helper}>Add the present workers or drivers above first.</Text>}
      </LedgerSection>

      <LedgerSection number="04" title="Materials" badge={draft.materials.length?`${draft.materials.length} material${draft.materials.length===1?'':'s'}`:'No entries'} open={openSections.has('materials')} onToggle={()=>toggleSection('materials')} reducedMotion={reducedMotion}>
        <Text style={styles.sectionHint}>Add each item and unit separately; different units are never combined.</Text>
        {draft.materials.map((material) => <View key={material.id} style={styles.materialRow}><View style={styles.flex}><Text style={styles.recordName}>{material.itemName}</Text><Text style={styles.materialQuantity}>{material.quantity}{' '}<Text style={styles.materialUnit}>{material.unitSymbol}</Text></Text><View style={styles.roleBadge}><Text style={styles.roleBadgeText}>{material.movement==='used'?'Used':'Transported'}</Text></View></View><TouchableOpacity style={styles.removeWrap} onPress={() => update('materials', draft.materials.filter((value) => value.id !== material.id))} accessibilityRole="button"><Text style={styles.remove}>Remove</Text></TouchableOpacity></View>)}
        <SearchableSelect label="Item" options={setup.items.map((item) => ({ id: item.id, label: item.name, detail: item.categoryName }))} selectedId={materialItemId} onSelect={setMaterialItemId} placeholder="Select daily-report item" />
        <SearchableSelect label="Unit" options={setup.units.map((unit) => ({ id: unit.id, label: `${unit.name} (${unit.symbol})` }))} selectedId={materialUnitId} onSelect={setMaterialUnitId} />
        <View style={styles.twoColumns}><View style={styles.flex}><Field label="Quantity" value={materialQuantity} onChangeText={setMaterialQuantity} keyboardType="decimal-pad" /></View><View style={styles.flex}><Text style={styles.fieldLabel}>Movement</Text><View style={styles.chipWrap}><Choice label="Used" selected={materialMovement === 'used'} onPress={() => setMaterialMovement('used')} /><Choice label="Transported" selected={materialMovement === 'transported'} onPress={() => setMaterialMovement('transported')} /></View></View></View>
        {mediaError?<Text style={styles.error}>{mediaError}</Text>:null}
        <TouchableOpacity style={styles.secondary} onPress={addMaterial} accessibilityRole="button"><Text style={styles.secondaryText}>Add material</Text></TouchableOpacity>
      </LedgerSection>

      <LedgerSection number="05" title="Loads Delivered" badge={loadsCount?`${loadsCount} load${loadsCount===1?'':'s'}`:'No loads'} open={openSections.has('loads')} onToggle={()=>toggleSection('loads')} reducedMotion={reducedMotion}>
        <Text style={styles.sectionHint}>Automatically linked, read-only deliveries for this project and work date.</Text>
        <View style={styles.sourceGroupHeading}><View style={[styles.sourceDot,styles.sourceDotCompany]}/><Text style={styles.sourceGroupTitle}>DROMEX / Company Loads · {linkedLoads.length}</Text></View>
        {linkedLoads.length ? linkedLoads.map((load) => <LoadRow key={load.id} source="company" name={load.itemName} quantity={load.quantity} unit={load.unitSymbol} reference={`${loadNumberLabel(load.loadNumber)} · Transaction ${load.transactionNumber}`} driver={load.driverName} truck={load.truckPlate} total={load.finalTotalUsd} status={loadLinks[`company_load:${load.id}`]?inclusionLabel(deriveInclusion(loadLinks[`company_load:${load.id}`]!)):undefined}/>) : <Text style={styles.helper}>No matching receipt loads for this date.</Text>}
        <View style={styles.sourceGroupHeading}><View style={[styles.sourceDot,styles.sourceDotSupplier]}/><Text style={styles.sourceGroupTitle}>Supplier Loads · {linkedQuarryLoads.length}</Text></View>
        {linkedQuarryLoads.length?linkedQuarryLoads.map(load=><LoadRow key={load.id} status={loadLinks[`supplier_load:${load.id}`]?inclusionLabel(deriveInclusion(loadLinks[`supplier_load:${load.id}`]!)):undefined} source="supplier" name={load.itemName} quantity={load.quantity} unit={load.unitSymbol} reference={`${load.purchaseNumber} · ${load.supplierName}`} deliveryLabel={load.deliveryLabel} truck={load.truckPlate??undefined} time={new Date(load.confirmedAt).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})} ticket={load.supplierTicketNumber??undefined} notes={load.notes??undefined} total={load.finalTotalUsd}/>):<Text style={styles.helper}>No active supplier loads linked to this project and date.</Text>}
      </LedgerSection>

      {/* DEC-537. Quantity Targets: read-only progress as of this work date, with the two stored switches for issued output. */}
      <LedgerSection number="06" title="Quantity Targets" badge={contractProgress?.summary.itemCount?(contractProgress.targets.length?`${contractProgress.targets.length} target${contractProgress.targets.length===1?'':'s'}`:'No targets today'):'No targets'} open={openSections.has('contracts')} onToggle={()=>toggleSection('contracts')} reducedMotion={reducedMotion}>
        <Text style={styles.sectionHint}>{contractDailyHint(contractProgress?.hasLinkedManual)}</Text>
        <SectionSwitch value={includeContractSection} onChange={value=>onToggleSectionPreference('contract',value)} label="Include in PDF and Excel exports" hint={describeContractSectionPreference(includeContractSection)}/>
        <SectionSwitch value={includeContractWholeProject} disabled={!includeContractSection} onChange={value=>onToggleSectionPreference('contractWhole',value)} label="Include whole-project completion" hint={describeContractWholeProjectPreference(includeContractWholeProject)}/>
        {contractProgress?.summary.itemCount?<>
          {contractProgress.targets.length?contractProgress.targets.map(target=>{
            const {item,usage}=target;const tone=usage.warning==='over'?colors.danger:usage.warning==='near'?colors.warning:colors.brand;
            return <View key={item.id} style={styles.recordRow}>
              <View style={styles.recordTop}><Text style={styles.recordName}>{item.name}  <Text style={{fontSize:10,fontWeight:'900',color:usage.tracking==='manual'?'#D9571F':usage.tracking==='linked_manual'?'#B7791F':'#1E7B4B'}}>{contractTrackingLabel(usage.tracking)}</Text></Text><Text style={[styles.recordStrongValue,{color:tone}]}>{usage.percentUsed.toFixed(1)}%</Text></View>
              <View style={{height:8,borderRadius:4,backgroundColor:'#ECE7DD',overflow:'hidden'}}><View style={{height:8,width:`${Math.min(100,Math.max(0,usage.percentUsed))}%`,backgroundColor:tone}}/></View>
              <Text style={styles.recordMeta}>Used today {targetQty(target.usedToday)} {item.unitSymbol} · Total used {targetQty(usage.used)} {item.unitSymbol}</Text>
              <Text style={styles.recordMeta}>Target {targetQty(item.quantity)} {item.unitSymbol} · {usage.overContract?`over by ${targetQty(usage.overBy)} ${item.unitSymbol}`:`${targetQty(usage.remaining)} ${item.unitSymbol} remaining`}</Text>
              {target.notCountedToday?<Text style={styles.recordMeta}>{target.notCountedToday} load{target.notCountedToday===1?'':'s'} in another unit not counted</Text>:null}
            </View>;
          }):<Text style={styles.helper}>{contractDailyEmpty(contractProgress.hasLinkedManual)}</Text>}
          {contractProgress.summary.overallPercentUsed!==null?<View style={styles.recordRow}>
            <View style={styles.recordTop}><Text style={styles.recordName}>Whole project · {contractProgress.summary.itemCount} target{contractProgress.summary.itemCount===1?'':'s'}</Text><Text style={styles.recordStrongValue}>{contractProgress.summary.overallPercentUsed.toFixed(1)}%</Text></View>
            <Text style={styles.recordMeta}>{contractProgress.summary.overallBasis==='value'?'Weighted by target value, because every target has a price.':'Average of the targets, because not every target has a price.'}</Text>
          </View>:null}
        </>:<Text style={styles.helper}>No quantity targets recorded for this project.</Text>}
      </LedgerSection>

      <LedgerSection number="07" title="Fuel Used" badge={linkedFuelFills.length?`${linkedFuelFills.length} fill${linkedFuelFills.length===1?'':'s'}`:'No fills'} open={openSections.has('fuel')} onToggle={()=>toggleSection('fuel')} reducedMotion={reducedMotion}>
        <Text style={styles.sectionHint}>Automatically linked from active equipment fills for this project and work date. Costs use the immutable price saved on each fill.</Text>
        <View style={styles.totalsCard}><Text style={styles.totalsValue}>{linkedFuelFills.reduce((sum,fill)=>sum+fill.litres,0).toFixed(2)} L</Text><Text style={styles.totalsLabel}>TOTAL FUEL · ${linkedFuelFills.reduce((sum,fill)=>sum+(fill.consumptionCostUsd??0),0).toFixed(2)}</Text></View>
        {linkedFuelFills.some(fill=>fill.consumptionCostUsd==null)?<Text style={styles.notice}>{linkedFuelFills.filter(fill=>fill.consumptionCostUsd==null).reduce((sum,fill)=>sum+fill.litres,0).toFixed(2)} L is unpriced and excluded from the cost total.</Text>:null}
        {linkedFuelFills.length?linkedFuelFills.map(fill=><View key={fill.id} style={styles.recordRow}><View style={styles.recordTop}><Text style={styles.recordName}>{fill.equipmentName}</Text><Text style={styles.recordStrongValue}>{fill.litres.toFixed(2)}{' '}<Text style={styles.materialUnit}>L</Text></Text></View><Text style={styles.recordMeta}>{new Date(fill.confirmedAt).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})} · {fill.pricePerLitreUsd==null?'Unpriced':`${formatFuelPriceUsd(fill.pricePerLitreUsd)}/L · $${fill.consumptionCostUsd?.toFixed(2)}`}</Text>{fill.odometerReading?<Text style={styles.recordMeta}>Odometer {fill.odometerReading}</Text>:null}{fill.notes?<Text style={styles.recordMeta}>{fill.notes}</Text>:null}</View>):<Text style={styles.helper}>No active fuel fills linked to this project and date.</Text>}
      </LedgerSection>

      <LedgerSection number="08" title="Waste Dumps" badge={linkedWasteDumps.length?`${linkedWasteDumps.length} dump${linkedWasteDumps.length===1?'':'s'}`:'No dumps'} open={openSections.has('waste')} onToggle={()=>toggleSection('waste')} reducedMotion={reducedMotion}>
        <Text style={styles.sectionHint}>Automatically linked from active Waste Dump records for this project and work date. Cancelled dumps are excluded.</Text>
        <View style={styles.totalsCard}><Text style={styles.totalsValue}>{linkedWasteDumps.length}</Text><Text style={styles.totalsLabel}>TOTAL DUMPS</Text></View>
        {linkedWasteDumps.length ? linkedWasteDumps.map((dump) => <View key={dump.id} style={styles.recordRow}><Text style={styles.recordName}>{dump.materialType}</Text><Text style={styles.recordMeta}>{dump.dumpLocation} · {new Date(dump.dumpedAt).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</Text><Text style={styles.recordMeta}>{[dump.driverName,dump.truckPlate].filter(Boolean).join(' · ') || 'No driver or truck selected'}</Text></View>) : <Text style={styles.helper}>No completed waste dumps linked to this project and date.</Text>}
      </LedgerSection>

      <LedgerSection number="09" title="Wall Construction" badge={wallRecordCount?`${wallRecordCount} record${wallRecordCount===1?'':'s'} · ${linkedWallWork.length} wall${linkedWallWork.length===1?'':'s'}`:'No wall work'} open={openSections.has('walls')} onToggle={()=>toggleSection('walls')} reducedMotion={reducedMotion}>
        <Text style={styles.sectionHint}>Automatically linked from Wall Construction records for this project whose used-on date is this work date. Corrections made on the wall appear here and in later exports.</Text>
        {/* DEC-537. Same stored switch as Foundation Construction: only issued output changes, never the records. */}
        <SectionSwitch value={includeWallSection} onChange={value=>onToggleSectionPreference('wall',value)} label="Include in PDF and Excel exports" hint={describeWallSectionPreference(includeWallSection)}/>
        {linkedWallWork.length?linkedWallWork.map(wall=><View key={wall.wallId} style={styles.wallGroup}>
          <View style={styles.recordTop}><Text style={styles.recordName}>{wall.wallName}</Text><Text style={styles.recordMeta}>{wallSystemLabels[wall.system]}</Text></View>
          {wall.entries.map(entry=>{const purpose=wallConsumptionPurposeLabel(entry);return <View key={entry.id} style={styles.wallEntry}>
            <View style={styles.recordTop}><Text style={styles.wallEntryTitle}>{wallMaterialLabels[entry.type]}{purpose?` · ${purpose}`:''}</Text><Text style={styles.recordStrongValue}>{describeWallConsumptionQuantity(entry)}</Text></View>
            {supportsVolumeCalculation(entry.type)?<Text style={entry.volume?styles.recordMeta:styles.wallCalcMissing}>{entry.volume?`Calculated ${formatVolumeCalculation(entry)}`:formatVolumeCalculation(entry)}</Text>:null}
            {entry.correctionHistory.length?<Text style={styles.recordMeta}>Corrected: {entry.correctionHistory[entry.correctionHistory.length-1]!.reason}</Text>:null}
            {entry.notes?<Text style={styles.recordMeta}>{entry.notes}</Text>:null}
          </View>;})}
        </View>):<Text style={styles.helper}>No wall construction recorded for this project and date.</Text>}
      </LedgerSection>

      {/* DEC-470. Foundations get their own section rather than riding along inside Wall Construction:
          a foundation exists before any wall does, and one may never have a wall at all. */}
      <LedgerSection number="10" title="Foundation Construction" badge={linkedFoundationActivity.length?`${linkedFoundationActivity.length} foundation${linkedFoundationActivity.length===1?'':'s'}`:'No foundation work'} open={openSections.has('foundations')} onToggle={()=>toggleSection('foundations')} reducedMotion={reducedMotion}>
        <Text style={styles.sectionHint}>Foundations with activity on this work date that have no wall linked to them yet. The structural envelope is capacity, not consumption: actual Stone and concrete are recorded through Lifts.</Text>
        {/* DEC-471. Excluding the section only affects issued output; the records stay exactly as entered. */}
        <TouchableOpacity style={styles.foundationToggle} onPress={()=>onToggleFoundationSection(!includeFoundationSection)}
          accessibilityRole="switch" accessibilityState={{checked:includeFoundationSection}}
          accessibilityLabel="Include Foundation Construction in the PDF and Excel exports">
          <View style={[styles.foundationToggleBox,includeFoundationSection&&styles.foundationToggleBoxOn]}>{includeFoundationSection?<Text style={styles.foundationToggleMark}>✓</Text>:null}</View>
          <View style={styles.flex}>
            <Text style={styles.foundationToggleLabel}>Include in PDF and Excel exports</Text>
            <Text style={styles.foundationToggleHint}>{describeFoundationSectionPreference(includeFoundationSection)}</Text>
          </View>
        </TouchableOpacity>
        {linkedFoundationActivity.length?linkedFoundationActivity.map(activity=><View key={activity.foundation.id} style={styles.wallGroup}>
          <View style={styles.recordTop}><Text style={styles.recordName}>{activity.foundation.reference}</Text><Text style={styles.recordMeta}>{activity.constructionSectionName||'No Construction Section'}</Text></View>
          <Text style={styles.recordMeta}>Structural envelope {formatCubicMetres(activity.foundation.netVolumeM3)} · {baseStatusLabels[activity.foundationStatusAsOf]}{activity.foundation.location.trim()?` · ${activity.foundation.location}`:''}</Text>
          {activity.lifts?.lifts.length?<Text style={styles.recordMeta}>
            {activity.lifts.lifts.length} lift{activity.lifts.lifts.length===1?'':'s'} · Stone {formatCubicMetres(activity.lifts.reconciliation.totalRocksUsedM3)} · concrete needed {formatCubicMetres(activity.lifts.reconciliation.totalEstimatedConcreteM3)} · Ready Mix {formatCubicMetres(activity.lifts.reconciliation.totalActualReadyMixM3)} · remaining {formatCubicMetres(activity.lifts.reconciliation.remainingUnallocatedVolumeM3)}{liftsLeftOut(activity.lifts.reconciliation).map(note=>`\n${note}`).join('')}
          </Text>:<Text style={styles.recordMeta}>No Lifts recorded on or before this date.</Text>}
          {hasLegacyMaterialRecord(activity.foundation)?<Text style={styles.recordMeta}>Legacy foundation material record: {describeFoundationQuantity(activity.foundation)}</Text>:null}
          {activity.foundationEvents.length?<Text style={styles.recordMeta}>{activity.foundationEvents.join(' · ')}</Text>:null}
        </View>):<Text style={styles.helper}>No foundation activity recorded for this project and date.</Text>}
      </LedgerSection>

      <LedgerSection number="11" title="Site Notes" badge={notesFilledCount?`${notesFilledCount} of 4 added`:'No entries'} open={openSections.has('notes')} onToggle={()=>toggleSection('notes')} reducedMotion={reducedMotion}>
        <NoteCard label="General notes" value={draft.notes} onChangeText={(value) => update('notes', value)} />
        <NoteCard label="Problems, delays, or incidents" value={draft.problemsDelaysIncidents} onChangeText={(value) => update('problemsDelaysIncidents', value)} attention/>
        <NoteCard label="Weather and site conditions" value={draft.weatherSiteConditions} onChangeText={(value) => update('weatherSiteConditions', value)} />
        <NoteCard label="Next work planned" value={draft.nextWorkPlanned} onChangeText={(value) => update('nextWorkPlanned', value)} />
      </LedgerSection>

      <LedgerSection number="12" title="Photos" badge={draft.photos.length?`${draft.photos.length} photo${draft.photos.length===1?'':'s'}`:'No photos'} open={openSections.has('photos')} onToggle={()=>toggleSection('photos')} reducedMotion={reducedMotion}>
        <Text style={styles.sectionHint}>Optional camera or library photos. Maximum 20.</Text>
        {photosElsewhere?<Text style={styles.sectionHint}>{photosElsewhere}</Text>:null}
        {mediaError?<Text style={styles.error}>{mediaError}</Text>:null}<View style={styles.photoActions}><TouchableOpacity style={styles.secondary} onPress={()=>void addPhoto('camera')} accessibilityRole="button"><Text style={styles.secondaryText}>Take photo</Text></TouchableOpacity><TouchableOpacity style={styles.secondary} onPress={()=>void addPhoto('library')} accessibilityRole="button"><Text style={styles.secondaryText}>Choose photo</Text></TouchableOpacity></View><View style={styles.photoGrid}>{draft.photos.map((uri,index)=><View key={uri} style={styles.photoItem}><Image source={{uri}} style={styles.photo}/><TouchableOpacity style={styles.removePhotoWrap} onPress={()=>update('photos',draft.photos.filter((_,photoIndex)=>photoIndex!==index))} accessibilityRole="button"><Text style={styles.remove}>Remove</Text></TouchableOpacity></View>)}</View>
      </LedgerSection>

      <LedgerSection number="13" title="Working Time" badge={minutes!=null?`Net ${Math.floor(minutes/60)}h ${minutes%60}m`:'No entries'} open={openSections.has('time')} onToggle={()=>toggleSection('time')} reducedMotion={reducedMotion}>
        <Text style={styles.sectionHint}>Optional times for {draft.workDate}. Every daily report keeps its own start, end, and break. Tap a time to scroll to it.</Text>
        <View style={styles.twoColumns}><View style={styles.flex}><TimePickerField label="Start time" value={draft.workStartTime} onChange={(value) => update('workStartTime', value)} placeholder="For example 07:00" /></View><View style={styles.flex}><TimePickerField label="End time" value={draft.workEndTime} onChange={(value) => update('workEndTime', value)} placeholder="For example 17:00" /></View></View>
        <Field label="Break for this day (minutes)" value={draft.breakMinutes} onChangeText={(value) => update('breakMinutes', value)} keyboardType="number-pad" placeholder="For example 60" />
        <View style={styles.totalsCard}><Text style={styles.totalsValue}>{minutes != null ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : '—'}</Text><Text style={styles.totalsLabel}>NET WORKING TIME</Text></View>
      </LedgerSection>

      <LedgerSection number="14" title="Consultant Sign-off" badge={signoffBadge} badgeTone={signoffState==='incomplete'?'warning':'neutral'} open={openSections.has('consultant')} onToggle={()=>toggleSection('consultant')} reducedMotion={reducedMotion}>
        <Text style={styles.sectionHint}>Optional. When on, the consultant can add their name and digital signature here, before or after generating the PDF. Turning this off never deletes name or signature data already saved — it only hides it from the next PDF.</Text>
        <View style={styles.chipWrap} accessibilityRole="radiogroup" accessibilityLabel="Consultant sign-off on this report"><Choice label="Off" selected={!draft.consultantSignoffEnabled} onPress={()=>update('consultantSignoffEnabled',false)}/><Choice label="On" selected={draft.consultantSignoffEnabled} onPress={()=>update('consultantSignoffEnabled',true)}/></View>
        {draft.consultantSignoffEnabled?<Text style={styles.sectionHint} accessibilityRole="text">On the PDF, the consultant name and signature appear at the end, just before Photo Evidence. The consulting agency is a separate header controlled in PDF Headers below.{consultingAgency?'':' No consulting agency name is configured, so no agency line is printed — add one in More → Settings → Consulting agency.'}</Text>:null}
        {draft.consultantSignoffEnabled?<>
          <Field label="Consultant name" value={draft.consultantName} onChangeText={(value)=>update('consultantName',value)} placeholder="Consultant's full name"/>
          <Text style={styles.fieldLabel}>Consultant signature</Text>
          <SignaturePad value={draft.consultantSignaturePaths} onChange={(paths)=>update('consultantSignaturePaths',paths)} hint="Consultant signs here"/>
          {signoffState==='incomplete'?<Text style={styles.notice} accessibilityRole="text">Sign-off is on but not complete yet. Where the signature would print — at the end of the report, before Photo Evidence — the PDF will show "Consultant sign-off incomplete" until both a name and a signature are saved. No signature image is printed while it is incomplete.</Text>:null}
        </>:hasConsultantData?<View style={styles.duplicateWarning}><Text style={styles.duplicateWarningTitle}>Sign-off is off, but saved data remains</Text><Text style={styles.duplicateWarningText}>The consultant name and/or signature already saved for this report are kept and will not appear on the PDF while sign-off is off. Remove them permanently only if you are sure.</Text><TouchableOpacity style={styles.duplicateWarningButton} onPress={removeConsultantData} accessibilityRole="button"><Text style={styles.duplicateWarningButtonText}>Remove Sign-off Data Permanently</Text></TouchableOpacity></View>:null}
      </LedgerSection>

      {/* DEC-402. One section, three independent controls: three separate numbered sections would
          make the common case, all headers off, longer to scroll past rather than shorter. */}
      <LedgerSection number="15" title="PDF Headers" badge={headerBadge} badgeTone={headersOnButUnconfigured?'warning':'neutral'} open={openSections.has('headers')} onToggle={()=>toggleSection('headers')} reducedMotion={reducedMotion}>
        <Text style={styles.sectionHint}>Optional. These print at the top of page one only, never on later pages, and each is off by default so every other report stays unbranded. The values themselves are saved once in PDF Settings and shared by every project.</Text>
        <HeaderControl
          label="Show Ministry"
          hint="Ministry name and logo, beside your company logo."
          on={draft.showMinistryHeader}
          onChange={(value)=>update('showMinistryHeader',value)}
          state={documentHeaderConfigured(setup.company,'ministry')}
          hasLogoSlot
          onOpenPdfSettings={onOpenPdfSettings}
        />
        <ConsultingAgencyHeaderControl
          on={draft.showConsultingAgency}
          onChange={(value)=>update('showConsultingAgency',value)}
          nameEn={draft.consultingAgencyNameEn}
          nameAr={draft.consultingAgencyNameAr}
          agencyId={draft.consultingAgencyId}
          project={project}
          savedAgencies={setup.consultingAgencies}
          onSelectAgency={(agency)=>onChange({...draft,consultingAgencyId:agency?.id??null,consultingAgencyNameEn:agency?.nameEn??null,consultingAgencyNameAr:agency?.nameAr??null})}
        />
        <HeaderControl
          label="Show Custom Header"
          hint="Any extra line this report needs, such as a contract reference."
          on={draft.showCustomHeader}
          onChange={(value)=>update('showCustomHeader',value)}
          state={documentHeaderConfigured(setup.company,'customHeader')}
          onOpenPdfSettings={onOpenPdfSettings}
        />
      </LedgerSection>

      {/* DEC-479. Saved supervisors who sign off this report, in order. Independent of the Consultant
          Sign-off above and of every PDF header: none of them reads or changes this section. */}
      <LedgerSection number="16" title="Supervisor Sign-off" badge={(draft.supervisorSignoffs??[]).length?`${(draft.supervisorSignoffs??[]).length} supervisor${(draft.supervisorSignoffs??[]).length===1?'':'s'}`:'None'} open={openSections.has('supervisors')} onToggle={()=>toggleSection('supervisors')} reducedMotion={reducedMotion}>
        <Text style={styles.sectionHint}>Optional. Prints at the very end of the PDF. Each supervisor signs off by name or with their saved signature, copied into this report now so later profile changes never alter it.</Text>
        <SupervisorSignoffPicker supervisors={setup.supervisors} value={draft.supervisorSignoffs??[]} onChange={(value)=>update('supervisorSignoffs',value)}/>
      </LedgerSection>

      <View style={styles.reviewCard}>
        <Text style={styles.reviewTitle}>Final Review</Text>
        <Text style={styles.reviewLine}>Work description: {draft.workDescription.trim()?'Added':'Missing — required'}</Text>
        <Text style={styles.reviewLine}>{peopleCount} people/equipment entries · PPE: {ppeBadge}</Text>
        <Text style={styles.reviewLine}>{draft.materials.length} material{draft.materials.length===1?'':'s'} · {loadsCount} load{loadsCount===1?'':'s'} linked</Text>
        <Text style={styles.reviewLine}>{linkedFuelFills.length} fuel fill{linkedFuelFills.length===1?'':'s'} · {linkedWasteDumps.length} waste dump{linkedWasteDumps.length===1?'':'s'} · {wallRecordCount} wall record{wallRecordCount===1?'':'s'}</Text>
        <Text style={styles.reviewLine}>{notesFilledCount} of 4 note areas · {draft.photos.length} photo{draft.photos.length===1?'':'s'}</Text>
        <TouchableOpacity style={styles.save} disabled={busy} onPress={onSave} accessibilityRole="button"><Text style={styles.saveText}>{busy ? 'Saving…' : draft.id ? 'Save Changes' : 'Save Daily Report'}</Text></TouchableOpacity>
      </View>
    </ScrollView>
  );
}

function LoadRow({source,name,quantity,unit,reference,driver,truck,deliveryLabel,time,ticket,notes,total,status}:{source:'company'|'supplier';name:string;quantity:number;unit:string;reference:string;driver?:string;truck?:string;deliveryLabel?:string;time?:string;ticket?:string;notes?:string;total?:number|null;status?:string}){
  const accent=source==='company'?colors.brand:colors.navy;
  const showDriverTruck=source==='company'&&Boolean(driver&&truck);
  return <View style={[styles.loadRow,{borderLeftColor:accent}]}>
    <View style={styles.recordTop}><Text style={styles.recordName}>{name}</Text><Text style={styles.recordStrongValue}>{quantity}{' '}<Text style={styles.materialUnit}>{unit}</Text></Text></View>
    <Text style={styles.recordMeta}>{reference}{time?` · ${time}`:''}</Text>
    {status?<Text style={styles.recordMeta}>Invoices & Bills: {status}</Text>:null}
    {source==='supplier'&&deliveryLabel?<Text style={styles.recordMeta}>{deliveryLabel==='Supplier Delivering'?`Supplier Delivering${truck?` · ${truck}`:''}`:`${deliveryLabel}${truck?` · ${truck}`:''}`}</Text>:null}
    {showDriverTruck?<Text style={styles.recordMeta}>{driver} · {truck}</Text>:null}
    {ticket?<Text style={styles.recordMeta}>Ticket {ticket}</Text>:null}
    {notes?<Text style={styles.recordMeta}>{notes}</Text>:null}
    {total!=null?<Text style={styles.recordStrongValue}>${total.toFixed(2)}</Text>:null}
  </View>;
}

function NoteCard({label,value,onChangeText,attention}:{label:string;value:string;onChangeText:(value:string)=>void;attention?:boolean}){
  return <View style={[styles.noteCard,attention&&styles.noteCardAttention]}>
    <Text style={styles.fieldLabel}>{label}</Text>
    <TextInput style={styles.noteInput} value={value} onChangeText={onChangeText} multiline placeholderTextColor="#89939B"/>
  </View>;
}

function PpeChoice({label,tone,selected,onPress}:{label:string;tone:'success'|'warning'|'neutral';selected:boolean;onPress:()=>void}){
  const toneStyle=tone==='success'?styles.ppeChipSuccess:tone==='warning'?styles.ppeChipWarning:styles.ppeChipNeutral;
  return <TouchableOpacity style={[styles.ppeChip,selected&&toneStyle]} onPress={onPress} accessibilityRole="button" accessibilityState={{selected}}><Text style={[styles.ppeChipText,selected&&styles.ppeChipTextSelected]}>{label}</Text></TouchableOpacity>;
}

function Header({ eyebrow, title, onBack }: { eyebrow: string; title: string; onBack: () => void }) { return <View style={styles.header}><TouchableOpacity onPress={onBack} style={styles.back} accessibilityRole="button"><Text style={styles.backText}>Back</Text></TouchableOpacity><View style={styles.flex}><Text style={styles.eyebrow}>{eyebrow}</Text><Text style={styles.title}>{title}</Text></View></View>; }
function ProjectCard({ project, onPress }: { project: ReportProject; onPress: () => void }) { return <TouchableOpacity style={styles.reportCard} onPress={onPress} accessibilityRole="button"><View style={styles.reportCardHeader}><Text style={styles.reportCardTitle}>{project.name}</Text><Text style={styles.openText}>Open</Text></View><Text style={styles.helper}>{project.customerName}</Text><Text style={styles.helper}>{project.location}</Text></TouchableOpacity>; }
function DoubleDiagonalMark({contrast=false}:{contrast?:boolean}){return <View style={styles.doubleMark} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><View style={[styles.diagonalMark,styles.diagonalOrange]}/><View style={[styles.diagonalMark,styles.diagonalNavy,contrast&&styles.diagonalContrast]}/></View>}
function ExportOption({title,description,format,ready=false}:{title:string;description:string;format:string;ready?:boolean}){return <View style={styles.exportOption}><View style={styles.exportHeader}><Text style={styles.exportTitle}>{title}</Text><Text style={[styles.statusBadge,ready?styles.ready:styles.planned]}>{ready?'READY':'PLANNED'}</Text></View><Text style={styles.helper}>{description}</Text><Text style={styles.exportFormat}>{format}</Text></View>;}
function WorkbookLanguagePicker({locale,onChange}:{locale:WorkbookLocale;onChange:(locale:WorkbookLocale)=>void}){return <View style={styles.languageCard}><View style={styles.flex}><Text style={styles.languageTitle}>Excel language</Text><Text style={styles.helper}>Labels and direction change; saved names and notes remain exactly as entered.</Text></View><View style={styles.languageChoices}><TouchableOpacity style={[styles.languageChoice,locale==='en'&&styles.languageChoiceSelected]} onPress={()=>onChange('en')}><Text style={[styles.languageChoiceText,locale==='en'&&styles.languageChoiceTextSelected]}>English LTR</Text></TouchableOpacity><TouchableOpacity style={[styles.languageChoice,locale==='ar'&&styles.languageChoiceSelected]} onPress={()=>onChange('ar')}><Text style={[styles.languageChoiceText,locale==='ar'&&styles.languageChoiceTextSelected]}>العربية RTL</Text></TouchableOpacity></View></View>}
function BusinessWorkbookOption({kind,busy,disabled,progress,onPress}:{kind:BusinessReportKind;busy:boolean;disabled:boolean;progress:WorkbookProgress|null;onPress:()=>void}){const descriptions:Record<BusinessReportKind,string>={loads:'Confirmed load quantities, sales, VAT, payments, balances, and signatures.',customers:'Customer rollups, payment events, and carried-forward opening balances.',quarry:'Supplier rollups, purchase details, quantities, VAT, balances, and payments.',fuel:'Current balance, chronological movements, financial details, and equipment totals.',projects:'Project summaries, daily-report index, people/equipment context, and materials.',analysis:'All analysis-ready raw sheets, executive summary, and data dictionary in one file.'};return <TouchableOpacity activeOpacity={.7} disabled={disabled&&!busy} style={[styles.workbookOption,disabled&&!busy&&styles.workbookDisabled]} onPress={onPress}><View style={styles.workbookIcon}><Text style={styles.workbookIconText}>X</Text></View><View style={styles.flex}><Text style={styles.workbookTitle}>{businessReportLabels[kind]}</Text><Text style={styles.workbookDescription}>{descriptions[kind]}</Text>{busy?<><View style={styles.exportProgressTrack}><View style={[styles.exportProgressFill,{width:`${Math.max(2,progress?.percent??2)}%`}]}/></View><Text style={styles.workbookFormat}>{progress?.percent??1}% · {progress?.message??'Preparing workbook'}</Text><Text style={styles.cancelExport}>Tap to cancel safely</Text></>:<Text style={styles.workbookFormat}>XLSX · Offline · Shareable</Text>}</View><Text style={styles.workbookArrow}>{busy?'×':'›'}</Text></TouchableOpacity>}
function ReportMenu({title,summary,tone,open,onToggle,children}:{title:string;summary:string;tone:'cream'|'orange'|'navy';open:boolean;onToggle:()=>void;children:React.ReactNode}){return <View style={styles.reportMenu}><TouchableOpacity activeOpacity={.72} style={[styles.reportMenuHeader,tone==='cream'?styles.reportMenuCream:tone==='orange'?styles.reportMenuOrange:styles.reportMenuNavy]} onPress={onToggle} accessibilityRole="button" accessibilityState={{expanded:open}}>{title==='Active Projects'?<DoubleDiagonalMark/>:null}<View style={styles.flex}><Text style={[styles.reportMenuTitle,tone!=='cream'&&styles.reportMenuTitleLight]}>{title}</Text><Text style={[styles.reportMenuSummary,tone!=='cream'&&styles.reportMenuSummaryLight]}>{summary}</Text></View><Text style={[styles.reportMenuMark,tone!=='cream'&&styles.reportMenuMarkLight]}>{open?'×':'+'}</Text></TouchableOpacity>{open?<View style={styles.reportMenuBody}>{children}</View>:null}</View>}
function Field({ label, required, ...props }: { label: string; required?:boolean; value: string; onChangeText: (value: string) => void; placeholder?: string; multiline?: boolean; keyboardType?: 'default' | 'decimal-pad' | 'number-pad' }) { return <View style={styles.field}><Text style={[styles.fieldLabel,required&&!props.value.trim()&&styles.fieldLabelRequired]}>{label}</Text><TextInput style={[styles.input, props.multiline && styles.multiline]} placeholderTextColor="#89939B" {...props} /></View>; }
function PresenceField({ label, kind, options, values, onChange }: { label: string; kind: GroupRecordKind; options: { id: string; label: string; detail?: string }[]; values: string[]; onChange: (values: string[]) => void }) {
  const [text, setText] = useState(values.join(', ')); const [focused, setFocused] = useState(false);
  useEffect(() => { if (!focused) setText(values.join(', ')); }, [focused, values]);
  const lowerLabel = label.toLocaleLowerCase('en-US');
  return <View style={styles.presenceField}><View style={styles.presenceFieldHeading}><Text style={styles.presenceFieldLabel}>{label}</Text><View style={styles.roleBadge}><Text style={styles.roleBadgeText}>{values.length}</Text></View></View><RecordSelect kind={kind} recordIdOf={(id) => presenceRecordId(kind, id)} label={`Add saved ${lowerLabel}`} options={options} selectedId="" onSelect={(id) => { const selected = options.find((option) => option.id === id); if (selected) onChange(addPresence(values, selected.label)); }} placeholder={options.length ? `Choose ${lowerLabel}` : `No saved ${lowerLabel} yet`} /><View style={styles.field}><Text style={styles.fieldLabel}>{`Or type ${lowerLabel}`}</Text><TextInput style={[styles.input, styles.multiline]} value={text} onFocus={() => setFocused(true)} onBlur={() => { setFocused(false); onChange(splitPresence(text)); }} onChangeText={(value) => { setText(value); onChange(splitPresence(value)); }} multiline placeholder="Separate entries with commas or new lines" placeholderTextColor="#89939B" /></View></View>;
}
function Choice({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) { return <TouchableOpacity style={[styles.drChip, selected && styles.drChipSelected]} onPress={onPress} accessibilityRole="button" accessibilityState={{selected}}><Text style={[styles.drChipText, selected && styles.drChipTextSelected]}>{label}</Text></TouchableOpacity>; }

/**
 * One header switch plus the truth about whether it can actually draw anything (DEC-402). When a
 * value is missing it offers the settings screen rather than only naming the problem, because the
 * configuration lives somewhere else entirely.
 */
function HeaderControl({label,hint,on,onChange,state,hasLogoSlot=false,onOpenPdfSettings}:{label:string;hint:string;on:boolean;onChange:(value:boolean)=>void;state:DocumentHeaderConfigured;hasLogoSlot?:boolean;onOpenPdfSettings:()=>void}){
  const nothingConfigured=!state.english&&!state.arabic&&!state.logo;
  const parts=[state.english?'English':null,state.arabic?'Arabic':null,hasLogoSlot&&state.logo?'logo':null].filter(Boolean) as string[];
  const summary=parts.length?`Will print: ${parts.join(' and ')}.`:'Nothing is configured for this header yet.';
  return (
    <View style={styles.headerControl}>
      <Text style={styles.headerControlLabel}>{label}</Text>
      <Text style={styles.sectionHint}>{hint}</Text>
      <View style={styles.chipWrap} accessibilityRole="radiogroup" accessibilityLabel={`${label} on this report`}>
        <Choice label="Off" selected={!on} onPress={()=>onChange(false)}/>
        <Choice label="On" selected={on} onPress={()=>onChange(true)}/>
      </View>
      <View style={styles.headerStateRow}>
        <HeaderStatePill label="English" set={state.english}/>
        <HeaderStatePill label="Arabic" set={state.arabic}/>
        {hasLogoSlot?<HeaderStatePill label="Logo" set={state.logo}/>:null}
      </View>
      {on?(nothingConfigured
        ?<>
          <Text style={styles.notice} accessibilityRole="text">This header is on, but nothing is configured for it yet, so this report's PDF will not show it.</Text>
          <TouchableOpacity style={styles.headerSettingsButton} onPress={onOpenPdfSettings} accessibilityRole="button" accessibilityLabel={`Open PDF Settings to configure ${label}`}>
            <Text style={styles.headerSettingsButtonText}>Open PDF Settings</Text>
          </TouchableOpacity>
        </>
        :<Text style={styles.sectionHint} accessibilityRole="text">{summary}</Text>)
        :null}
    </View>
  );
}

/**
 * DEC-417. Unlike Ministry and Custom Header, this control's value is per-report history, not a
 * shared global value: a new report inherits the project's current agency once at creation, and a
 * deliberate override here changes only this report. Selecting an agency never enables Consultant
 * Sign-off, and enabling that sign-off never selects or displays an agency (DEC-399, unchanged).
 */
function ConsultingAgencyHeaderControl({ on, onChange, nameEn, nameAr, agencyId, project, savedAgencies, onSelectAgency }: {
  on: boolean; onChange: (value: boolean) => void;
  nameEn: string | null; nameAr: string | null; agencyId: string | null;
  project: ReportProject; savedAgencies: { id: string; nameEn: string; nameAr: string | null; isActive: boolean }[];
  onSelectAgency: (agency: { id: string; nameEn: string; nameAr: string | null } | null) => void;
}) {
  const state: DocumentHeaderConfigured = { english: Boolean(nameEn?.trim()), arabic: Boolean(nameAr?.trim()), logo: false };
  const nothingSelected = !state.english && !state.arabic;
  const isInherited = agencyId === (project.consultingAgencyId ?? null);
  const currentOption = agencyId
    ? (agencyId === project.consultingAgencyId
      ? { id: project.consultingAgencyId!, nameEn: project.consultingAgencyNameEn ?? '', nameAr: project.consultingAgencyNameAr ?? null, isActive: project.consultingAgencyIsActive ?? true }
      // Any id that differs from the project's own current agency was chosen from savedAgencies
      // this session, which lists active agencies only.
      : { id: agencyId, nameEn: nameEn ?? '', nameAr: nameAr ?? null, isActive: true })
    : null;
  const pickerOptions = resolveConsultingAgencySelectorOptions(savedAgencies, currentOption);
  const provenance = agencyId
    ? `${isInherited ? 'Inherited from project' : 'Overridden for this report'}: ${consultingAgencyDisplayLabel({ nameEn: nameEn ?? '', nameAr })}${currentOption && !currentOption.isActive ? ' (inactive)' : ''}`
    : `${isInherited ? 'Inherited from project' : 'Overridden for this report'}: No consulting agency`;

  return (
    <View style={styles.headerControl}>
      <Text style={styles.headerControlLabel}>Show Consulting Agency</Text>
      <Text style={styles.sectionHint}>The supervising organisation. Independent of Consultant Sign-off: turning that off never hides this.</Text>
      <View style={styles.chipWrap} accessibilityRole="radiogroup" accessibilityLabel="Show Consulting Agency on this report">
        <Choice label="Off" selected={!on} onPress={() => onChange(false)} />
        <Choice label="On" selected={on} onPress={() => onChange(true)} />
      </View>
      <View style={styles.headerStateRow}>
        <HeaderStatePill label="English" set={state.english} />
        <HeaderStatePill label="Arabic" set={state.arabic} />
      </View>
      <Text style={styles.sectionHint} accessibilityRole="text">{provenance}</Text>
      {on && nothingSelected ? (
        <Text style={styles.notice} accessibilityRole="text">This header is on, but no consulting agency is selected for this report, so the PDF will not show it. Choose one below, or leave it as "No consulting agency."</Text>
      ) : null}
      <SearchableSelect
        label="Agency for this report"
        options={pickerOptions.map((option) => ({ id: option.id, label: consultingAgencyDisplayLabel(option) + (option.isActive ? '' : ' (Inactive)') }))}
        selectedId={agencyId ?? ''}
        onSelect={(id) => {
          if (!id) { onSelectAgency(null); return; }
          const chosen = pickerOptions.find((option) => option.id === id);
          if (chosen) onSelectAgency({ id: chosen.id, nameEn: chosen.nameEn, nameAr: chosen.nameAr });
        }}
        placeholder="No consulting agency"
        allowClear
      />
    </View>
  );
}

function HeaderStatePill({label,set}:{label:string;set:boolean}){
  return <View style={[styles.headerStatePill,set&&styles.headerStatePillOn]} accessibilityRole="text" accessibilityLabel={`${label} ${set?'is set':'is not set'} in PDF Settings`}>
    <View style={[styles.headerStateDot,set&&styles.headerStateDotOn]}/>
    <Text style={[styles.headerStatePillText,set&&styles.headerStatePillTextOn]}>{label} · {set?'Set':'Not set'}</Text>
  </View>;
}

const styles = StyleSheet.create({
  headerControl:{backgroundColor:'#FFFFFF',borderRadius:13,borderWidth:1,borderColor:'#DDD7CC',padding:13,gap:8},
  headerControlLabel:{color:'#17212B',fontSize:15,fontWeight:'800'},
  headerStateRow:{flexDirection:'row',flexWrap:'wrap',gap:8},
  headerStatePill:{flexDirection:'row',alignItems:'center',gap:6,paddingHorizontal:10,paddingVertical:5,borderRadius:14,borderWidth:1,borderColor:'#DDD7CC'},
  headerStatePillOn:{backgroundColor:'#E5F3EC',borderColor:'transparent'},
  headerStateDot:{width:6,height:6,borderRadius:3,backgroundColor:'#65717D'},
  headerStateDotOn:{backgroundColor:'#287A55'},
  headerStatePillText:{color:'#65717D',fontSize:11,fontWeight:'900'},
  headerStatePillTextOn:{color:'#287A55'},
  headerSettingsButton:{minHeight:48,borderRadius:12,borderWidth:1,borderColor:'#173F67',backgroundColor:'#FFFFFF',alignItems:'center',justifyContent:'center',paddingHorizontal:16},
  headerSettingsButtonText:{color:'#173F67',fontWeight:'800',fontSize:14},
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' }, centerState:{alignItems:'center',justifyContent:'center',paddingVertical:60,gap:10}, content: { padding: 20, paddingBottom: 42, gap: 16 },
  errorState:{backgroundColor:'#FCE8E6',borderRadius:16,padding:20,gap:12,borderLeftWidth:4,borderLeftColor:colors.danger},errorStateTitle:{color:colors.ink,fontSize:17,fontWeight:'700'},errorStateText:{color:colors.danger,fontSize:13,lineHeight:19,fontWeight:'600'},retryButton:{minHeight:48,alignItems:'center',justifyContent:'center',backgroundColor:colors.ink,borderRadius:11,paddingHorizontal:16},retryButtonText:{color:'#FFF',fontWeight:'700'},
  header: { flexDirection: 'row', alignItems: 'center', gap: 14 }, back: { minHeight:48,minWidth:48,justifyContent:'center',backgroundColor: colors.surface, paddingHorizontal:14, borderRadius: 10 }, backText: { color: colors.ink, fontWeight: '700' }, eyebrow: { color: colors.brand, fontSize: 11, fontWeight: '700', letterSpacing: 1.4 }, title: { color: colors.ink, fontSize: 28, fontWeight: '900' },
  helper: { color: colors.muted, fontSize: 13, lineHeight: 19 }, sectionTitle: { color: colors.ink, fontSize: 19, fontWeight: '700', marginTop: 4 }, sectionHint:{color:colors.muted,fontSize:12,lineHeight:18}, cardTitle: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  identityCard:{backgroundColor:colors.navy,borderRadius:16,padding:17,gap:6},identityTop:{flexDirection:'row',alignItems:'flex-start',gap:10},identityProject:{color:'#FFF8ED',fontWeight:'900',fontSize:19,flexShrink:1},identityMeta:{color:'#D5E4EF',fontSize:12,lineHeight:17},identityStatus:{flexShrink:0,fontSize:10,fontWeight:'700',letterSpacing:.6,paddingHorizontal:8,paddingVertical:5,borderRadius:9,overflow:'hidden'},identityStatusActive:{color:colors.success,backgroundColor:'#E5F3EC'},identityStatusCompleted:{color:colors.warning,backgroundColor:'#FFF3D8'},identityDate:{color:'#F2A184',fontSize:13,fontWeight:'700'},identityPeriod:{color:'#D5E4EF',fontSize:11,lineHeight:16},identitySubtitle:{color:'#D5E4EF',fontSize:11,lineHeight:16},
  progressStrip:{backgroundColor:'#F5F2EC',borderRadius:11,paddingVertical:10,paddingHorizontal:14},progressStripText:{color:colors.ink,fontSize:13,fontWeight:'600'},progressStripNumber:{fontWeight:'900',color:colors.brandDark},
  duplicateWarning:{backgroundColor:'#FFF3D8',borderRadius:13,padding:14,gap:8,borderLeftWidth:4,borderLeftColor:colors.warning},duplicateWarningTitle:{color:colors.ink,fontWeight:'700',fontSize:14},duplicateWarningText:{color:colors.ink,fontSize:12,lineHeight:18},duplicateWarningButton:{minHeight:48,justifyContent:'center',alignItems:'center',backgroundColor:colors.ink,borderRadius:11},duplicateWarningButtonText:{color:'#FFF',fontWeight:'700'},
  errorBox:{backgroundColor:'#FCE8E6',borderRadius:10,padding:12,gap:4},errorLine:{color:colors.danger,fontWeight:'600',fontSize:13,lineHeight:18},
  projectContext: { backgroundColor: '#202D37', borderRadius: 16, padding: 17, gap: 4 }, projectContextTitle: { color: '#FFF', fontWeight: '900', fontSize: 17 },
  primary: { minHeight:48,backgroundColor: colors.brand, borderRadius: 16, padding: 18, gap: 4 }, primaryText: { color: '#FFF', fontWeight: '900', fontSize: 20 }, primaryHint: { color: '#F7D9D1', fontSize: 13 },
  reportCard: { backgroundColor: colors.surface, borderRadius: 15, padding: 16, gap: 8 }, reportCardHeader:{flexDirection:'row',alignItems:'flex-start',gap:10},reportCardTitle:{flex:1,minWidth:0,color:colors.ink,fontSize:16,fontWeight:'700'}, exportOption:{backgroundColor:colors.surface,borderRadius:15,padding:16,gap:7,overflow:'hidden'},exportHeader:{flexDirection:'row',alignItems:'flex-start',gap:8},exportTitle:{flex:1,minWidth:0,color:colors.ink,fontSize:16,fontWeight:'900'},statusBadge:{flexShrink:0,alignSelf:'flex-start',fontSize:9,fontWeight:'900',letterSpacing:.7,paddingHorizontal:8,paddingVertical:5,borderRadius:10,overflow:'hidden'},ready:{color:colors.success,backgroundColor:'#E5F3EC'},planned:{color:'#8A5B12',backgroundColor:'#FFF3D8'},exportFormat:{color:colors.brandDark,fontSize:12,fontWeight:'900',flexShrink:1}, empty: { borderWidth: 1, borderColor: colors.line, borderStyle: 'dashed', borderRadius: 15, padding: 16, gap: 5 },
  placeChips:{flexDirection:'row',flexWrap:'wrap',gap:6},placeChip:{borderRadius:999,borderWidth:1,borderColor:'#C9D6E0',backgroundColor:'#EEF3F8',paddingHorizontal:12,paddingVertical:7},placeChipOn:{backgroundColor:colors.navy,borderColor:colors.navy},placeChipText:{color:colors.navy,fontSize:12,fontWeight:'800'},placeChipTextOn:{color:'#FFF'},reportPlace:{color:colors.navy,fontSize:12,fontWeight:'800'},
  historyHeading:{flexDirection:'row',alignItems:'center',justifyContent:'space-between'},historyCount:{color:colors.brandDark,backgroundColor:'#FBE9E4',paddingHorizontal:10,paddingVertical:6,borderRadius:13,fontWeight:'700',fontSize:11},
  reportCounts:{flexDirection:'row',flexWrap:'wrap',gap:8},reportCountText:{color:colors.muted,fontSize:11,fontWeight:'600',backgroundColor:'#F5F2EC',paddingHorizontal:8,paddingVertical:4,borderRadius:8},
  openText: { flexShrink:0,color:colors.brandDark,fontWeight:'700',backgroundColor:'#E8F3FB',paddingHorizontal:9,paddingVertical:5,borderRadius:10,overflow:'hidden',fontSize:11 }, reportDescription: { color: colors.ink, fontSize: 14, lineHeight: 20 }, notice: { color: colors.warning, backgroundColor: '#FFF3D8', padding: 13, borderRadius: 11, lineHeight: 19 },
  sectionCard: { backgroundColor: colors.surface, borderRadius: 16, padding: 17, gap: 12 }, field: { gap: 6 }, label: { color: colors.ink, fontSize: 13, fontWeight: '800' }, fieldLabel: { color: colors.ink, fontSize: 13, fontWeight: '600' }, fieldLabelRequired:{color:colors.warning}, input: { minHeight:48,borderWidth: 1, borderColor: colors.line, borderRadius: 11, paddingHorizontal: 13, paddingVertical: 11, color: colors.ink, backgroundColor: '#FCFBF8' }, multiline: { minHeight: 72, textAlignVertical: 'top' },
  twoColumns: { flexDirection: 'row', gap: 10 }, flex: { flex: 1 },
  presenceField:{gap:8,paddingBottom:12,borderBottomWidth:StyleSheet.hairlineWidth,borderBottomColor:colors.line},presenceFieldHeading:{flexDirection:'row',alignItems:'center',justifyContent:'space-between'},presenceFieldLabel:{color:colors.ink,fontSize:14,fontWeight:'700'},
  recordName:{color:colors.ink,fontSize:16,fontWeight:'700'},roleBadge:{backgroundColor:'#F5F2EC',borderRadius:9,paddingHorizontal:9,paddingVertical:4},roleBadgeText:{color:colors.navy,fontSize:11,fontWeight:'600'},
  safetyWorker:{gap:10,padding:13,borderRadius:13,backgroundColor:'#F5F2EC',borderLeftWidth:3,borderLeftColor:colors.brand},safetyWorkerHeader:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8},
  ppeChips:{flexDirection:'row',flexWrap:'wrap',gap:8},ppeChip:{minHeight:48,minWidth:96,flexGrow:1,alignItems:'center',justifyContent:'center',borderWidth:1,borderColor:colors.line,borderRadius:12,paddingHorizontal:10,backgroundColor:colors.surface},ppeChipText:{color:colors.muted,fontWeight:'600',fontSize:13},ppeChipTextSelected:{color:'#FFF'},ppeChipSuccess:{backgroundColor:colors.success,borderColor:colors.success},ppeChipWarning:{backgroundColor:colors.warning,borderColor:colors.warning},ppeChipNeutral:{backgroundColor:colors.muted,borderColor:colors.muted},
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 }, chip: { borderWidth: 1, borderColor: colors.line, paddingHorizontal: 10, paddingVertical: 9, borderRadius: 18 }, chipSelected: { backgroundColor: '#FBE9E4', borderColor: colors.brand }, chipText: { color: colors.muted, fontWeight: '800', fontSize: 12 }, chipTextSelected: { color: colors.brandDark },
  chipWrap:{flexDirection:'row',flexWrap:'wrap',gap:8}, drChip: { minHeight:48,justifyContent:'center',borderWidth: 1, borderColor: colors.line, paddingHorizontal: 12, borderRadius: 18 }, drChipSelected: { backgroundColor: '#FBE9E4', borderColor: colors.brand }, drChipText: { color: colors.muted, fontWeight: '600', fontSize: 12 }, drChipTextSelected: { color: colors.brandDark },
  materialRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line }, materialQuantity:{color:colors.ink,fontSize:18,fontWeight:'900',marginTop:3},materialUnit:{fontSize:13,fontWeight:'600',color:colors.muted},
  removeWrap:{minHeight:48,minWidth:48,alignItems:'center',justifyContent:'center'},remove: { color: colors.danger, fontWeight: '600' }, secondary: { minHeight:48,justifyContent:'center',borderWidth: 1, borderColor: colors.ink, borderRadius: 11, padding: 12, alignItems: 'center' }, secondaryText: { color: colors.ink, fontWeight: '700' },
  sourceGroupHeading:{flexDirection:'row',alignItems:'center',gap:8,marginTop:4},sourceDot:{width:10,height:10,borderRadius:5},sourceDotCompany:{backgroundColor:colors.brand},sourceDotSupplier:{backgroundColor:colors.navy},sourceGroupTitle:{color:colors.navy,fontSize:12,fontWeight:'700',letterSpacing:.4},
  loadRow:{backgroundColor:colors.surface,borderRadius:12,padding:13,gap:4,borderWidth:1,borderColor:'#D7E2E8',borderLeftWidth:3},recordTop:{flexDirection:'row',justifyContent:'space-between',alignItems:'flex-start',gap:8},recordStrongValue:{color:colors.ink,fontSize:16,fontWeight:'700'},recordMeta:{color:colors.muted,fontSize:12,lineHeight:17},
  recordRow:{backgroundColor:colors.surface,borderRadius:12,padding:13,gap:4,borderLeftWidth:3,borderLeftColor:colors.brand},
  wallGroup:{backgroundColor:colors.surface,borderRadius:12,padding:13,gap:8,borderLeftWidth:3,borderLeftColor:colors.result},wallEntry:{gap:3,borderTopWidth:1,borderTopColor:colors.line,paddingTop:8},wallEntryTitle:{flex:1,color:colors.ink,fontSize:14,fontWeight:'700'},wallCalcMissing:{color:colors.muted,fontSize:12,fontStyle:'italic'},
  totalsCard:{backgroundColor:'#F5F2EC',borderRadius:13,padding:14,alignItems:'flex-start',gap:2},totalsValue:{color:colors.ink,fontSize:22,fontWeight:'900'},totalsLabel:{color:colors.navy,fontSize:11,fontWeight:'700',letterSpacing:.4},
  noteCard:{backgroundColor:colors.surface,borderRadius:12,padding:13,gap:8,borderLeftWidth:3,borderLeftColor:colors.navy},noteCardAttention:{borderLeftColor:colors.danger,backgroundColor:'#FCE8E6'},noteInput:{minHeight:64,color:colors.ink,fontSize:14,lineHeight:20,textAlignVertical:'top'},
  save: { minHeight:48,backgroundColor: colors.ink, borderRadius: 13, padding: 16, alignItems: 'center' }, saveText: { color: '#FFF', fontWeight: '900', fontSize: 16 }, error: { color: colors.danger, backgroundColor: '#FCE8E6', padding: 12, borderRadius: 10, fontWeight: '700' }, success: { color: colors.success, backgroundColor: '#E5F3EC', padding: 12, borderRadius: 10, fontWeight: '700' },
  reviewCard:{backgroundColor:'#F5F2EC',borderRadius:16,padding:17,gap:9,borderWidth:1,borderColor:'#E3D6C2'},reviewTitle:{color:colors.ink,fontSize:17,fontWeight:'700'},reviewLine:{color:colors.ink,fontSize:13,lineHeight:19,fontWeight:'500'},
  projectSelector:{borderRadius:17,overflow:'hidden',borderWidth:1,borderColor:'#D9D0C3',backgroundColor:'#FFF8ED'},projectSelectorHeader:{backgroundColor:'#173F67',padding:17,flexDirection:'row',alignItems:'center',gap:14},projectSelectorCopy:{flex:1,minWidth:0,gap:3},projectSelectorEyebrow:{color:'#F2A184',fontSize:11,fontWeight:'700',letterSpacing:1.3},projectSelectorTitle:{color:'#FFF8ED',fontSize:21,fontWeight:'900'},projectSelectorHint:{color:'#D5E4EF',fontSize:11,lineHeight:16},projectSelectorBody:{padding:16,gap:12,backgroundColor:'#FFF8ED'},selectedProjectPreview:{backgroundColor:colors.surface,borderRadius:13,padding:14,borderLeftWidth:4,borderLeftColor:colors.brand,flexDirection:'row',alignItems:'flex-start',gap:10},selectedProjectCopy:{flex:1,minWidth:0,gap:2},selectedProjectName:{color:colors.ink,fontSize:16,fontWeight:'700'},selectedProjectMeta:{color:colors.muted,fontSize:12,lineHeight:17},selectedProjectStatus:{fontSize:11,fontWeight:'700',letterSpacing:.7,paddingHorizontal:8,paddingVertical:5,borderRadius:10,overflow:'hidden'},selectedProjectActive:{color:colors.success,backgroundColor:'#E5F3EC'},selectedProjectCompleted:{color:colors.warning,backgroundColor:'#FFF3D8'},projectSelectorEmpty:{borderWidth:1,borderStyle:'dashed',borderColor:colors.line,borderRadius:12,padding:13,gap:3},projectSelectorEmptyTitle:{color:colors.ink,fontWeight:'700'},openProject:{minHeight:48,backgroundColor:'#173F67',borderRadius:12,paddingHorizontal:15,paddingVertical:14,alignItems:'center',justifyContent:'center',flexDirection:'row',gap:9},openProjectDisabled:{opacity:.35},openProjectText:{color:'#FFF',fontWeight:'700',fontSize:15},openProjectArrow:{color:colors.brand,fontSize:25,fontWeight:'900',lineHeight:19},doubleMark:{width:43,height:31,flexDirection:'row',alignItems:'center',justifyContent:'center',gap:4},diagonalMark:{width:11,height:28,borderRadius:2,transform:[{skewX:'-18deg'}]},diagonalOrange:{backgroundColor:colors.brand},diagonalNavy:{backgroundColor:'#173F67'},diagonalContrast:{borderWidth:1,borderColor:'#FFF8ED'},
  generatePdfButton:{minHeight:48,flex:1,alignItems:'center',justifyContent:'center',backgroundColor:colors.ink,borderRadius:11},generatePdfButtonText:{color:'#FFF',fontWeight:'700'},excelButton:{minHeight:48,flex:1,alignItems:'center',justifyContent:'center',borderWidth:1,borderColor:colors.success,borderRadius:11},excelButtonText:{color:colors.success,fontWeight:'700'},reportActionRow:{flexDirection:'row',gap:8},
  pdfChoicePanel:{gap:9,backgroundColor:'#F5F2EC',borderRadius:12,padding:12},pdfChoiceCard:{minHeight:48,justifyContent:'center',borderWidth:1,borderColor:colors.line,borderRadius:11,padding:12,backgroundColor:colors.surface},pdfChoiceCardSelected:{borderColor:colors.ink,backgroundColor:'#FFF'},pdfChoiceLabel:{color:colors.muted,fontWeight:'700',fontSize:14},pdfChoiceLabelSelected:{color:colors.ink},pdfChoiceRecommended:{color:colors.success,fontSize:10,fontWeight:'700',marginTop:3,letterSpacing:.4},pdfChoiceExplain:{color:colors.muted,fontSize:11,lineHeight:16},pdfChoiceConfirm:{minHeight:48,alignItems:'center',justifyContent:'center',backgroundColor:colors.brand,borderRadius:11},pdfChoiceConfirmText:{color:'#FFF',fontWeight:'700'},
  showMore:{minHeight:48,alignItems:'center',justifyContent:'center',borderWidth:1,borderColor:colors.ink,borderRadius:11},showMoreText:{color:colors.ink,fontWeight:'700'},
  photoActions:{flexDirection:'row',gap:8},photoGrid:{flexDirection:'row',flexWrap:'wrap',gap:10},photoItem:{width:'47%',gap:5},photo:{width:'100%',height:110,borderRadius:9,backgroundColor:'#EEE'},removePhotoWrap:{minHeight:48,justifyContent:'center',alignItems:'center'},
  businessExportHeading:{color:colors.brand,fontSize:10,fontWeight:'900',letterSpacing:1.1,marginTop:5},workbookOption:{backgroundColor:colors.surface,borderWidth:1,borderColor:'#D9D0C3',borderRadius:13,padding:13,flexDirection:'row',alignItems:'center',gap:11},workbookDisabled:{opacity:.42},workbookIcon:{width:36,height:36,borderRadius:10,backgroundColor:'#E5F3EC',alignItems:'center',justifyContent:'center',borderLeftWidth:3,borderLeftColor:colors.success},workbookIconText:{color:colors.success,fontSize:17,fontWeight:'900'},workbookTitle:{color:colors.ink,fontSize:14,fontWeight:'900'},workbookDescription:{color:colors.muted,fontSize:10,lineHeight:15,marginTop:2},workbookFormat:{color:colors.success,fontSize:9,fontWeight:'900',letterSpacing:.45,marginTop:5},workbookArrow:{color:colors.brand,fontSize:25,fontWeight:'900'},
  completionExport:{minHeight:48,backgroundColor:colors.brand,borderRadius:14,padding:16,gap:5},completionExportTitle:{color:'#FFF',fontWeight:'900',fontSize:17},completionExportHint:{color:'#F7D9D1',fontSize:12,lineHeight:18},
  reportMenu:{borderRadius:15,overflow:'hidden'},reportMenuHeader:{padding:16,flexDirection:'row',alignItems:'center',gap:12},reportMenuCream:{backgroundColor:'#FFF8ED',borderWidth:1,borderColor:'#E8DED0'},reportMenuOrange:{backgroundColor:colors.brand},reportMenuNavy:{backgroundColor:'#173F67'},reportMenuTitle:{color:'#173F67',fontSize:19,fontWeight:'900'},reportMenuTitleLight:{color:colors.background},reportMenuSummary:{color:colors.muted,fontSize:11,marginTop:3},reportMenuSummaryLight:{color:'#E8E2D7'},reportMenuMark:{color:'#173F67',fontSize:28,fontWeight:'700',width:28,textAlign:'center'},reportMenuMarkLight:{color:colors.background},reportMenuBody:{backgroundColor:'#FFF8ED',padding:12,gap:10,borderTopWidth:3,borderTopColor:'#173F67'},
  dateRow:{flexDirection:'row',gap:10},filterFooter:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:10,paddingTop:4},filterScope:{color:colors.muted,fontSize:11,fontWeight:'700'},clearFilter:{color:colors.brandDark,fontSize:12,fontWeight:'900'},exportProgressTrack:{height:7,borderRadius:4,backgroundColor:'#DCE6E0',overflow:'hidden',marginTop:8},exportProgressFill:{height:'100%',borderRadius:4,backgroundColor:colors.success},cancelExport:{color:colors.danger,fontSize:10,fontWeight:'900',marginTop:3},languageCard:{backgroundColor:'#F2EEE6',borderRadius:13,padding:13,gap:10,borderLeftWidth:3,borderLeftColor:colors.brand},languageTitle:{color:colors.ink,fontWeight:'900',fontSize:14},languageChoices:{flexDirection:'row',gap:8},languageChoice:{flex:1,borderWidth:1,borderColor:colors.line,borderRadius:10,paddingVertical:10,paddingHorizontal:8,alignItems:'center',backgroundColor:colors.surface},languageChoiceSelected:{backgroundColor:'#173F67',borderColor:'#173F67'},languageChoiceText:{color:colors.muted,fontSize:12,fontWeight:'900'},languageChoiceTextSelected:{color:'#FFF'},
  ledgerWrap:{marginTop:16,position:'relative'},ledgerTab:{position:'absolute',top:-10,left:14,zIndex:2,minWidth:34,height:26,borderRadius:7,backgroundColor:'#FFF8ED',alignItems:'center',justifyContent:'center',paddingHorizontal:6,borderWidth:1,borderColor:'#E3D6C2'},ledgerTabText:{color:colors.navy,fontSize:12,fontWeight:'700'},
  ledgerHeader:{minHeight:64,backgroundColor:colors.navy,borderRadius:15,paddingHorizontal:16,paddingTop:16,paddingBottom:14,flexDirection:'row',alignItems:'center',gap:10},ledgerHeaderOpen:{borderBottomLeftRadius:0,borderBottomRightRadius:0},ledgerTitle:{flex:1,color:'#FFF8ED',fontSize:16,fontWeight:'700'},
  sectionBadge:{backgroundColor:'rgba(255,248,237,0.18)',borderRadius:9,paddingHorizontal:9,paddingVertical:5,maxWidth:130},sectionBadgeText:{color:'#FFF8ED',fontSize:11,fontWeight:'600'},sectionBadgeWarning:{backgroundColor:'#FFF3D8'},sectionBadgeWarningText:{color:'#8A5B12'},
  rotatingMark:{fontWeight:'700',width:22,textAlign:'center'},
  ledgerBody:{backgroundColor:'#FFF8ED',borderRadius:15,borderTopLeftRadius:0,borderTopRightRadius:0,borderTopWidth:3,borderTopColor:colors.brand,padding:14,gap:12},
foundationToggle:{minHeight:48,flexDirection:'row',alignItems:'center',gap:10,paddingVertical:8},foundationToggleBox:{width:24,height:24,borderRadius:6,borderWidth:2,borderColor:colors.muted,alignItems:'center',justifyContent:'center'},foundationToggleBoxOn:{borderColor:colors.navy,backgroundColor:colors.navy},foundationToggleMark:{color:'#FFFFFF',fontSize:14,fontWeight:'900'},foundationToggleLabel:{color:colors.ink,fontSize:13,fontWeight:'800'},foundationToggleHint:{color:colors.muted,fontSize:11,lineHeight:16}});
