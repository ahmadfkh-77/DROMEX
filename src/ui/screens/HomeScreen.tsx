import {useEffect,useState,type ReactNode} from 'react';
import {ActivityIndicator,Animated,Image,Pressable,ScrollView,StyleSheet,Text,TouchableOpacity,View} from 'react-native';
import Storage from 'expo-sqlite/kv-store';
import {appVersionLabel} from '../../appVersion';
import type {BusinessReportRepository} from '../../data/repositories/BusinessReportRepository';
import type {WorkspaceRepository} from '../../data/repositories/WorkspaceRepository';
import type {ProfileRepository} from '../../data/repositories/ProfileRepository';
import type {DashboardRange} from '../../domain/dashboard';
import {attentionGroups,attentionSummary} from '../../domain/attention';
import type {AttentionSnapshot} from '../../domain/workspace';
import {loadAppearance,type Appearance} from '../appearanceStore';
import {CompanyDailyReportCard} from '../components/CompanyDailyReportCard';
import {DashboardOverview} from '../components/DashboardOverview';
import type {CompanyDailyReport} from '../../domain/companyDailyReport';
import {ExpandableMenuSection,MenuAction,useReducedMotion} from '../components/ExpandableMenu';
import {HomeSkyline} from '../components/HomeSkyline';
import {countMeaningfulStoredDrafts} from '../draftRecognition';
import {useNewsCount} from '../sharing';
import {colors} from '../theme';

type HomeProps={/** DEC-505. Diesel in the tank and the batch in use, once diesel batches have started. */fuelBadge?:string|null;/** The batch of bitumen in use, once a bitumen delivery has been recorded. */bitumenBadge?:string|null;onOpenBitumen:()=>void;onOpenStock:()=>void;businessReportRepository:BusinessReportRepository;workspaceRepository:WorkspaceRepository;onMakeReceipt:()=>void;/** DEC-561. Opens the New Supplier Load form from the green button. */onAddSupplierLoad:()=>void;onOpenAttention:()=>void;onOpenDrafts:()=>void;onOpenBackup:()=>void;onOpenCloud:()=>void;/** The sign-in line of a build that has a server (DEC-717). */account?:{body:string;again:boolean}|null;onOpenLoads:(range?:DashboardRange)=>void;onOpenReceiptSetup:()=>void;onOpenDirectory:()=>void;onOpenCustomers:()=>void;onOpenCatalog:()=>void;onOpenReports:(range?:DashboardRange)=>void;onOpenQuarry:()=>void;onOpenProjects:()=>void;onOpenSchedule:()=>void;onOpenFinancials:(range?:DashboardRange)=>void;onOpenWaste:()=>void;onOpenFuel:()=>void;onOpenQuickText:()=>void;onOpenLoadCorrections:()=>void;onOpenSettings:()=>void;onOpenAppearance:()=>void;onOpenTotals:()=>void;onOpenCompanyLoadTotals:()=>void;onOpenDocuments:()=>void;onOpenDocumentSettings:()=>void;onOpenLoadSeries:()=>void;/** Company Daily Report: reads today's records when the Home card is opened. */loadTodayReport:()=>Promise<CompanyDailyReport>;onOpenCompanyDailyReport:()=>void};
type SectionKey='daily'|'stock'|'records'|'finance'|'setup';
type ExpandedSections=Record<SectionKey,boolean>;
const defaults:ExpandedSections={daily:false,stock:false,records:false,finance:false,setup:false};

export function HomeScreen(props:HomeProps&{profileRepository:ProfileRepository}){
  const[expanded,setExpanded]=useState<ExpandedSections>(defaults);const entrance=useState(()=>Array.from({length:9},()=>new Animated.Value(0)))[0];
  const[companyLogoUri,setCompanyLogoUri]=useState<string|null>(null);const[appearance,setAppearance]=useState<Appearance|null>(null);
  const reducedMotion=useReducedMotion();
  useEffect(()=>{let active=true;void loadAppearance().then(value=>{if(active)setAppearance(value);});return()=>{active=false;};},[]);
  useEffect(()=>{let active=true;void props.profileRepository.getCompanySettings().then(settings=>{if(active)setCompanyLogoUri(settings.logoUri);}).catch(()=>{});return()=>{active=false;};},[props.profileRepository]);
  useEffect(()=>{if(reducedMotion){entrance.forEach(value=>value.setValue(1));return;}Animated.stagger(65,entrance.map(value=>Animated.timing(value,{toValue:1,duration:260,useNativeDriver:true}))).start();},[entrance,reducedMotion]);
  const toggle=(key:SectionKey)=>{setExpanded(current=>({...current,[key]:!current[key]}));};
  const motion=(index:number)=>{const value=entrance[index]!;return{opacity:value,transform:[{translateY:value.interpolate({inputRange:[0,1],outputRange:[14,0]})}]};};
  const today=new Date();const weekday=today.toLocaleDateString(undefined,{weekday:'long'});const date=today.toLocaleDateString(undefined,{day:'numeric',month:'long',year:'numeric'});
  return <ScrollView contentContainerStyle={styles.content}>
    <Animated.View style={[styles.header,motion(0)]}><View style={styles.headerLine}><View style={styles.brandColumn}><DromexWordmark logoUri={companyLogoUri}/><Text style={styles.eyebrow}>PLANT MANAGEMENT</Text></View><View style={styles.dateColumn} accessible accessibilityLabel={`${weekday}, ${date}. Application version ${appVersionLabel()}`}><Text style={styles.dateWeekday}>{weekday}</Text><Text style={styles.date}>{date}</Text><Text style={styles.version}>{appVersionLabel()}</Text></View></View>{appearance?<HomeSkyline style={appearance.style} image={appearance.image}/>:null}</Animated.View>
    <Animated.View style={motion(1)}><MotionAction onPress={props.onMakeReceipt} reducedMotion={reducedMotion}><Text style={styles.primaryEyebrow}>NEW OUTGOING LOAD</Text><Text style={styles.primaryActionLabel}>Make Receipt</Text><Text style={styles.primaryActionHint}>Enter the load once, calculate it, preview both documents, and confirm.</Text></MotionAction></Animated.View>
    <Animated.View style={motion(1)}><SupplierLoadAction onAdd={props.onAddSupplierLoad} onView={props.onOpenQuarry} reducedMotion={reducedMotion}/></Animated.View>
    <Animated.View style={motion(2)}><HomeAttention repository={props.workspaceRepository} onOpen={props.onOpenAttention} onDrafts={props.onOpenDrafts}/></Animated.View>
    <Animated.View style={motion(2)}><CompanyDailyReportCard dateLabel={`${weekday}, ${date}`} loadToday={props.loadTodayReport} onOpen={props.onOpenCompanyDailyReport}/></Animated.View>
    <Animated.View style={motion(2)}><Pressable onPress={props.onOpenTotals} style={({pressed})=>[styles.totals,pressed&&styles.totalsPressed]} accessibilityRole="button" accessibilityLabel="Totals. Company-wide quantities by material, project and supplier, and what is on invoices and bills.">
      <View style={styles.actionCopy}><Text style={styles.totalsTitle}>Totals</Text><Text style={styles.totalsHint}>Every material across every project: delivered, used, and what is on invoices and bills.</Text></View>
      <Text style={styles.totalsArrow} importantForAccessibility="no">›</Text>
    </Pressable></Animated.View>
    <Animated.View style={[styles.navZone,motion(3)]}><ExpandableMenuSection title="Daily Operations" hint="Use these while site or plant work is happening." marker="01" refined open={expanded.daily} onToggle={()=>toggle('daily')}>
      <MenuAction refined number="01" title="Project Schedule" body="Plan today, the week, and the 3-week look-ahead with priorities and work status." onPress={props.onOpenSchedule}/><MenuAction refined number="02" title="Waste Dump Tracking" body="Use a separate one-tap counter for each driver and truck combination." onPress={props.onOpenWaste}/><MenuAction refined number="03" title="Daily project reports" body="Record work, people, equipment, loads, waste dumps, notes, and photos." onPress={props.onOpenReports}/><MenuAction refined number="04" title="Quick Text" body="Create full-size company-letterhead documents in 58 or 80 mm." onPress={props.onOpenQuickText}/>
    </ExpandableMenuSection></Animated.View>
    <Animated.View style={motion(4)}><ExpandableMenuSection title="Stock" hint="Fuel, bitumen and any item you add: deliveries, batches and what is left." marker="02" refined open={expanded.stock} onToggle={()=>toggle('stock')}>
      <MenuAction refined number="01" title="Fuel Tracking" body="Record tank readings, deliveries, equipment fills, supplier cost, and current balance." badge={props.fuelBadge??undefined} onPress={props.onOpenFuel}/><MenuAction refined number="02" title="Bitumen Tracking" body="Record bitumen deliveries in kg, see the batches, and which one is in use." badge={props.bitumenBadge??undefined} onPress={props.onOpenBitumen}/><MenuAction refined number="03" title="Stock" body="Add any item from your Catalog and track its batches and what is left." onPress={props.onOpenStock}/>
    </ExpandableMenuSection></Animated.View>
    <Animated.View style={motion(5)}><ExpandableMenuSection title="Records" hint="Find confirmed work and maintain reusable information." marker="03" refined open={expanded.records} onToggle={()=>toggle('records')}>
      <MenuAction refined number="01" title="Load History" body="Open confirmed loads, documents, signatures, payment status, and PDFs." onPress={props.onOpenLoads}/><MenuAction refined number="02" title="Customers" body="Search customers and review project-organized billing and balances." onPress={props.onOpenCustomers}/><MenuAction refined number="03" title="Projects" body="Create projects, manage Active or Completed status, and review details." onPress={props.onOpenProjects}/><MenuAction refined number="04" title="People & equipment" body="Manage workers, drivers, trucks, and machines used in dropdowns." onPress={props.onOpenDirectory}/>
    </ExpandableMenuSection></Animated.View>
    <Animated.View style={motion(6)}><ExpandableMenuSection title="Reports & Finance" hint="Review results, money, exports, and corrections." marker="04" refined open={expanded.finance} onToggle={()=>toggle('finance')}>
      <MenuAction refined number="01" title="Reports center" body="Choose a project, open daily history, and create detailed PDF reports." onPress={props.onOpenReports}/><MenuAction refined number="02" title="Payments & balances" body="Open the financial overview, customers, suppliers, activity, and urgent balances." onPress={props.onOpenFinancials}/><MenuAction refined number="03" title="Correct confirmed loads" body="Correct allowed values while preserving transaction identity and payments." onPress={props.onOpenLoadCorrections}/><MenuAction refined number="04" title="Invoices & Bills" body="Statements, invoices and bills: drafts, issued and cancelled." onPress={props.onOpenDocuments}/><MenuAction refined number="05" title="Company Load Totals" body="Company loads by number series, item and project, with a PDF." onPress={props.onOpenCompanyLoadTotals}/>
    </ExpandableMenuSection></Animated.View>
    <Animated.View style={motion(7)}><ExpandableMenuSection title="Setup" hint="Configure choices used when creating future records." marker="05" refined open={expanded.setup} onToggle={()=>toggle('setup')}>
      <MenuAction refined number="01" title="Item catalog" body="Create categories and items for loads, supplier loads, and reports." onPress={props.onOpenCatalog}/><MenuAction refined number="02" title="Units & Conversions" body="Define measurement units such as tonnes or m³, and the rules that convert one unit into another." onPress={props.onOpenReceiptSetup}/><MenuAction refined number="03" title="Company & VAT" body="Set company identity, logo, contact details, footer, and VAT rate." onPress={props.onOpenSettings}/><MenuAction refined number="04" title="Appearance" body="The picture under your logo on Home." onPress={props.onOpenAppearance}/><MenuAction refined number="05" title="Business documents" body="Business details, numbering and authorized signers for invoices and bills." onPress={props.onOpenDocumentSettings}/><MenuAction refined number="06" title="Load number series" body="How company loads are numbered, by item." onPress={props.onOpenLoadSeries}/><MenuAction refined number="07" title="Backup & Restore" body="Protect everything with an encrypted Google Drive or Apple Files backup." onPress={props.onOpenBackup}/>{props.account?<MenuAction refined number="08" title="Account" body={props.account.body} badge={props.account.again?'SIGN IN AGAIN':undefined} onPress={props.onOpenCloud}/>:<MenuAction refined number="08" title="Account & Cloud" body="Future owner sign-in, verification, pending changes, and synchronization status." onPress={props.onOpenCloud}/>}
    </ExpandableMenuSection></Animated.View>
    <Animated.View style={[styles.dashboardZone,motion(8)]}><DashboardOverview repository={props.businessReportRepository} onOpenLoads={props.onOpenLoads} onOpenReports={props.onOpenReports} onOpenFinancials={props.onOpenFinancials} onOpenFuel={props.onOpenFuel} onOpenQuarry={props.onOpenQuarry}/></Animated.View>
  </ScrollView>;
}


type AttentionStatus='loading'|'error'|'ready';

function HomeAttention({repository,onOpen,onDrafts}:{repository:WorkspaceRepository;onOpen:()=>void;onDrafts:()=>void}){
  const[status,setStatus]=useState<AttentionStatus>('loading');
  const[snapshot,setSnapshot]=useState<AttentionSnapshot|null>(null);
  const[otherDrafts,setOtherDrafts]=useState(0);const news=useNewsCount();
  const[refreshToken,setRefreshToken]=useState(0);
  useEffect(()=>{let active=true;setStatus(status=>status==='ready'?status:'loading');void Promise.all([repository.getAttentionSnapshot(),Storage.getAllKeys()]).then(async([value,keys])=>{const draftKeys=keys.filter(key=>key.startsWith('dromex.draft.'));const stored=await Promise.all(draftKeys.map(key=>Storage.getItem(key)));if(!active)return;setSnapshot(value);setOtherDrafts(countMeaningfulStoredDrafts(draftKeys.map((key,index)=>[key,stored[index]??null])));setStatus('ready');}).catch(()=>{if(active)setStatus('error');});return()=>{active=false;};},[repository,refreshToken,news]);
  const groups=snapshot?attentionGroups(snapshot,otherDrafts):null;
  const total=groups?groups.total:0;
  const drafts=groups?groups.drafts:0;
  const draftsButton=(calm:boolean)=><TouchableOpacity style={[styles.stripDrafts,calm&&styles.stripDraftsCalm]} onPress={onDrafts} accessibilityRole="button" accessibilityLabel={drafts?`Open draft center. ${drafts} draft${drafts===1?'':'s'}`:'Open draft center'}><Text style={styles.stripDraftsText}>Drafts</Text>{drafts?<View style={styles.stripDraftCount}><Text style={styles.stripDraftCountText}>{drafts}</Text></View>:null}</TouchableOpacity>;
  if(status==='loading')return <View style={[styles.strip,styles.stripNeutral]}><View style={[styles.stripDot,styles.stripDotNeutral]}><ActivityIndicator color={colors.navy} size="small"/></View><Text style={styles.stripTitle}>Checking records…</Text></View>;
  if(status==='error')return <View style={[styles.strip,styles.stripDanger]}><View style={[styles.stripDot,styles.stripDotError]}><Text style={styles.stripDotText}>!</Text></View><Text style={styles.stripTitle}>Could not check records</Text><TouchableOpacity style={styles.retryButton} onPress={()=>setRefreshToken(value=>value+1)} accessibilityRole="button"><Text style={styles.retryText}>Retry</Text></TouchableOpacity></View>;
  if(!groups||total===0)return <View style={[styles.strip,styles.stripCalm]}>
    <TouchableOpacity style={styles.stripMain} activeOpacity={.72} onPress={onOpen} accessibilityRole="button" accessibilityLabel="All clear. No urgent record alerts. Open Needs Attention."><View style={[styles.stripDot,styles.stripDotCalm]}><Text style={styles.stripDotText}>✓</Text></View><Text style={styles.stripTitle}>All clear</Text></TouchableOpacity>
    {draftsButton(true)}
    <TouchableOpacity style={styles.stripChevronHit} onPress={onOpen} accessibilityRole="button" accessibilityLabel="Open Needs Attention"><Text style={[styles.chevron,styles.stripChevronCalm]}>›</Text></TouchableOpacity>
  </View>;
  return <View style={[styles.strip,styles.stripUrgent]}>
    <TouchableOpacity style={styles.stripMain} activeOpacity={.72} onPress={onOpen} accessibilityRole="button" accessibilityLabel={`${total} item${total===1?'':'s'} need review. ${attentionSummary(groups)}`}><View style={[styles.stripDot,styles.stripDotUrgent]}><Text style={styles.stripDotText}>{total}</Text></View><Text style={styles.stripTitle}>Need attention</Text></TouchableOpacity>
    {draftsButton(false)}
    <TouchableOpacity style={styles.stripChevronHit} onPress={onOpen} accessibilityRole="button" accessibilityLabel="Open Needs Attention"><Text style={styles.chevron}>›</Text></TouchableOpacity>
  </View>;
}

function DromexWordmark({logoUri}:{logoUri:string|null}){return <Image source={logoUri?{uri:logoUri}:require('../../../output/imagegen/dromex-logo-v2.png')} style={styles.wordmark} resizeMode="contain" accessibilityLabel="DROMEX"/>}

function usePressScale(reducedMotion:boolean){
  const value=useState(()=>new Animated.Value(0))[0];const animate=(toValue:number)=>{if(reducedMotion){value.setValue(toValue);return;}Animated.spring(value,{toValue,useNativeDriver:true,speed:28,bounciness:2}).start();};
  return{animate,scale:value.interpolate({inputRange:[0,1],outputRange:[1,.955]})};
}

function MotionAction({onPress,reducedMotion,children}:{onPress:()=>void;reducedMotion:boolean;children:ReactNode}){
  const{animate,scale}=usePressScale(reducedMotion);
  return <Pressable onPress={onPress} onPressIn={()=>animate(1)} onPressOut={()=>animate(0)} accessibilityRole="button"><Animated.View style={[styles.primaryAction,{transform:[{scale}]}]}>{children}</Animated.View></Pressable>;
}

/** DEC-561. One green card with two tap targets: the new load, and the Suppliers page on its bottom line. */
function SupplierLoadAction({onAdd,onView,reducedMotion}:{onAdd:()=>void;onView:()=>void;reducedMotion:boolean}){
  const{animate,scale}=usePressScale(reducedMotion);
  return <Animated.View style={[styles.supplierAction,{transform:[{scale}]}]}>
    <Pressable onPress={onAdd} onPressIn={()=>animate(1)} onPressOut={()=>animate(0)} style={styles.supplierMain} accessibilityRole="button" accessibilityLabel="Add Supplier Load. Record material delivered by a supplier."><Text style={styles.primaryEyebrow}>NEW INCOMING LOAD</Text><Text style={styles.primaryActionLabel}>Add Supplier Load</Text><Text style={styles.primaryActionHint}>Record material delivered by a supplier.</Text></Pressable>
    <Pressable onPress={onView} onPressIn={()=>animate(1)} onPressOut={()=>animate(0)} style={styles.supplierFoot} accessibilityRole="button" accessibilityLabel="View suppliers, history and payments"><Text style={styles.supplierFootText}>View suppliers, history and payments</Text><Text style={styles.supplierFootArrow} importantForAccessibility="no">›</Text></Pressable>
  </Animated.View>;
}

const styles=StyleSheet.create({content:{padding:20,paddingBottom:40,gap:16},header:{gap:16},headerLine:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',gap:12},wordmark:{width:168,height:87,alignSelf:'flex-start'},primaryAction:{backgroundColor:colors.brand,borderRadius:19,padding:21,gap:6,shadowColor:'#8E2E1B',shadowOpacity:.28,shadowRadius:12,shadowOffset:{width:0,height:6},elevation:6},supplierAction:{backgroundColor:'#2E6B3A',borderRadius:19,shadowColor:'#194222',shadowOpacity:.3,shadowRadius:12,shadowOffset:{width:0,height:6},elevation:6},supplierMain:{minHeight:48,padding:21,paddingBottom:14,gap:6},supplierFoot:{minHeight:52,flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:10,paddingHorizontal:21,paddingVertical:8,borderTopWidth:1,borderTopColor:'rgba(255,252,246,.4)',backgroundColor:'rgba(0,0,0,.13)',borderBottomLeftRadius:19,borderBottomRightRadius:19},supplierFootText:{flex:1,color:'#FFFCF6',fontSize:14,fontWeight:'800'},supplierFootArrow:{color:'#FFFCF6',fontSize:24,fontWeight:'800'},primaryEyebrow:{color:'#FFFCF6',fontSize:11,fontWeight:'700',letterSpacing:1.2},primaryActionLabel:{color:'#FFFCF6',fontSize:26,fontWeight:'900'},primaryActionHint:{color:'#FFFCF6',fontSize:13,lineHeight:18,fontWeight:'500'},attentionGroup:{gap:8},retryButton:{minHeight:48,minWidth:48,paddingHorizontal:14,alignItems:'center',justifyContent:'center',borderRadius:10,backgroundColor:colors.navy},retryText:{color:'#FFF',fontWeight:'700',fontSize:12},navZone:{marginTop:12},totals:{minHeight:72,flexDirection:'row',alignItems:'center',gap:12,backgroundColor:colors.navy,borderRadius:16,paddingHorizontal:18,paddingVertical:14},totalsPressed:{opacity:.9},totalsTitle:{color:'#FFF8ED',fontSize:19,fontWeight:'800'},totalsHint:{color:'#D5E4EF',fontSize:13,lineHeight:18},totalsArrow:{color:'#F2A184',fontSize:28,fontWeight:'700'},dashboardZone:{marginTop:16},actionCopy:{flex:1,gap:3},chevron:{color:colors.brand,fontSize:27,fontWeight:'900'},brandColumn:{alignItems:'center',justifyContent:'flex-start',flexShrink:0,paddingBottom:2},eyebrow:{width:168,textAlign:'center',color:colors.brand,fontWeight:'700',fontSize:11,lineHeight:14,letterSpacing:1.6,marginTop:6},dateColumn:{flexShrink:1,alignItems:'flex-end',gap:2},dateWeekday:{color:colors.navy,fontSize:16,fontWeight:'800'},date:{color:colors.muted,fontSize:13},version:{color:colors.muted,fontSize:10,fontWeight:'700',marginTop:3},strip:{minHeight:58,borderRadius:16,flexDirection:'row',alignItems:'center',paddingLeft:14,paddingRight:4,gap:8},stripUrgent:{backgroundColor:'#FFF3D8',borderWidth:1,borderColor:'#F0D9A6'},stripCalm:{backgroundColor:'#E5F3EC',borderWidth:1,borderColor:'#CFE3D6',minHeight:52},stripNeutral:{backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line},stripDanger:{backgroundColor:'#FCE8E6',borderWidth:1,borderColor:'#F3C4BF'},stripMain:{flex:1,minHeight:48,flexDirection:'row',alignItems:'center',gap:12},stripDot:{minWidth:34,height:34,borderRadius:17,alignItems:'center',justifyContent:'center',paddingHorizontal:6},stripDotUrgent:{backgroundColor:colors.brand},stripDotCalm:{backgroundColor:colors.success},stripDotNeutral:{backgroundColor:colors.line},stripDotError:{backgroundColor:colors.danger},stripDotText:{color:'#FFF',fontSize:16,fontWeight:'900'},stripTitle:{color:colors.ink,fontSize:14,fontWeight:'800',flexShrink:1},stripDrafts:{minHeight:44,minWidth:48,borderRadius:12,backgroundColor:colors.surface,borderWidth:1,borderColor:'#E7CF93',paddingHorizontal:9,flexDirection:'row',alignItems:'center',justifyContent:'center',gap:5},stripDraftsCalm:{borderColor:'#CFE3D6'},stripDraftsText:{color:colors.navy,fontSize:12,fontWeight:'800'},stripDraftCount:{backgroundColor:colors.navy,borderRadius:999,paddingHorizontal:7,paddingVertical:1},stripDraftCountText:{color:'#FFF',fontSize:11,fontWeight:'800'},stripChevronHit:{minWidth:40,minHeight:48,alignItems:'center',justifyContent:'center'},stripChevronCalm:{color:colors.success}});
