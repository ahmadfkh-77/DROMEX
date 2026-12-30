/**
 * The phone's Home, arranged for a wide window. Narrow windows get exactly the phone's ScrollView. Wide windows place
 * the same parts in columns and add two read-only panels from records the app already reads.
 */
import {Children,useEffect,useState,type ReactNode} from 'react';
import {ActivityIndicator,Pressable,ScrollView,StyleSheet,Text,View,type StyleProp,type ViewStyle} from 'react-native';
import {appVersionLabel} from '../../../../src/appVersion';
import {homeFigures,localDay,type CompanyDailyReport,type DayTile} from '../../../../src/domain/companyDailyReport';
import type {ConfirmedLoad} from '../../../../src/domain/loads';
import type {Appearance} from '../../../../src/ui/appearanceStore';
import {tileText} from '../../../../src/ui/components/CompanyDailyReportCard';
import {EnteredOn,LoadOrderChoice} from '../../../../src/ui/components/LoadOrderChoice';
import {HomeSkyline} from '../../../../src/ui/components/HomeSkyline';
import {useNewsCount} from '../../../../src/ui/sharing';
import {colors} from '../../../../src/ui/theme';
import {useLoadOrder} from '../../../../src/ui/useLoadOrder';
import {useLaptopWide} from './LaptopSidebar';
import {homeSlots,recentLoadRows} from './model';

type Actions={onMakeReceipt:()=>void;onAddSupplierLoad:()=>void;onOpenQuarry:()=>void;onOpenCompanyDailyReport:()=>void;loadTodayReport:()=>Promise<CompanyDailyReport>;listRecentLoads:()=>Promise<ConfirmedLoad[]>};
const tileLabel:Record<DayTile['key'],string>={loadsOut:'Loads out',supplierLoads:'Supplier loads',fuel:'Fuel given',waste:'Waste trips'};

/** Reads when Home opens, and again when records of another device arrived. What is shown stays until then. */
function useRead<T>(read:()=>Promise<T>){
  const[state,setState]=useState<{value?:T;failed?:boolean}>({});
  const news=useNewsCount();
  useEffect(()=>{let active=true;void read().then(value=>{if(active)setState({value});}).catch(()=>{if(active)setState(before=>before.value===undefined?{failed:true}:before);});return()=>{active=false;};},[news]);
  return state;
}

export function DesktopHome({children,contentStyle,screen,appearance}:{children:ReactNode;contentStyle:StyleProp<ViewStyle>;screen:Actions;appearance:Appearance|null}){
  const wide=useLaptopWide();
  if(!wide)return <ScrollView contentContainerStyle={contentStyle}>{children}</ScrollView>;
  const parts=homeSlots(Children.toArray(children));
  const now=new Date();
  return <ScrollView contentContainerStyle={styles.page}>
    <View style={styles.header}>
      <Text style={styles.title} accessibilityRole="header">Home</Text>
      <View style={styles.dateColumn}><Text style={styles.weekday}>{now.toLocaleDateString(undefined,{weekday:'long'})}</Text><Text style={styles.date}>{now.toLocaleDateString(undefined,{day:'numeric',month:'long',year:'numeric'})}</Text><Text style={styles.version}>{appVersionLabel()}</Text></View>
    </View>
    {appearance?<View style={styles.banner}><HomeSkyline style={appearance.style} image={appearance.image}/></View>:null}
    <View style={styles.row}>
      <Action color={colors.brand} eyebrow="NEW OUTGOING LOAD" label="Make Receipt" hint="Enter the load once, calculate it, preview both documents, and confirm." onPress={screen.onMakeReceipt}/>
      <Action color="#2E6B3A" eyebrow="NEW INCOMING LOAD" label="Add Supplier Load" hint="Record material delivered by a supplier." onPress={screen.onAddSupplierLoad}/>
    </View>
    {parts.attention}
    <View style={[styles.row,styles.top]}>
      <RecentLoads read={screen.listRecentLoads}/>
      <View style={styles.side}>
        <Today read={screen.loadTodayReport} onOpen={screen.onOpenCompanyDailyReport}/>
        <Pressable onPress={screen.onOpenQuarry} style={styles.suppliers} accessibilityRole="button" accessibilityLabel="View suppliers, history and payments"><Text style={styles.suppliersText}>View suppliers, history and payments</Text><Text style={styles.suppliersText}>›</Text></Pressable>
      </View>
    </View>
    {parts.totals}
    <View style={[styles.groups,styles.top]}>{parts.groups.map((group,index)=><View key={index} style={styles.group}>{group}</View>)}</View>
    {parts.dashboard}
  </ScrollView>;
}

function Action({color,eyebrow,label,hint,onPress}:{color:string;eyebrow:string;label:string;hint:string;onPress:()=>void}){
  return <Pressable onPress={onPress} style={({pressed})=>[styles.action,{backgroundColor:color},pressed&&styles.pressed]} accessibilityRole="button" accessibilityLabel={`${label}. ${hint}`}>
    <Text style={styles.actionEyebrow}>{eyebrow}</Text><Text style={styles.actionLabel}>{label}</Text><Text style={styles.actionHint}>{hint}</Text>
  </Pressable>;
}

function RecentLoads({read}:{read:()=>Promise<ConfirmedLoad[]>}){
  const{value,failed}=useRead(read);
  const[order,choose]=useLoadOrder();
  const rows=value?recentLoadRows(value,localDay(new Date().toISOString()),order.by):[];
  return <View style={styles.recent}>
    <View style={styles.recentHead}><Text style={styles.heading} accessibilityRole="header">Recent loads</Text>{rows.length>1?<LoadOrderChoice order={order} onChange={choose}/>:null}</View>
    {failed?<Text style={styles.muted}>Could not read the loads.</Text>:!value?<ActivityIndicator color={colors.navy}/>:!rows.length?<Text style={styles.muted}>No loads recorded yet.</Text>:rows.map(row=><View key={row.id} style={styles.load}>
      <View style={styles.loadNumber}><Text style={styles.strong}>{row.number}</Text><Text style={styles.muted}>{row.when}</Text><EnteredOn text={row.entered}/></View>
      <View style={styles.flex}><Text style={styles.cell}>{row.who}</Text><Text style={styles.muted}>{row.where}</Text></View>
      <View style={styles.flex}><Text style={styles.cell}>{row.what}</Text>{row.cancelled?<Text style={styles.cancelled}>Cancelled</Text>:null}</View>
      <View style={styles.figuresColumn}><Text style={styles.strong}>{row.quantity}</Text><Text style={styles.cell}>{row.total}</Text></View>
    </View>)}
  </View>;
}

function Today({read,onOpen}:{read:()=>Promise<CompanyDailyReport>;onOpen:()=>void}){
  const{value,failed}=useRead(read);
  const figures=value?homeFigures(value):[];
  return <View style={styles.today}>
    <Text style={styles.todayTitle} accessibilityRole="header">Today</Text><Text style={styles.todayNote}>Company Daily Report</Text>
    {failed?<Text style={styles.todayNote}>Could not read today's records. Open the preview to try again.</Text>:!value?<ActivityIndicator color="#FFFFFF"/>:!figures.length?<Text style={styles.todayNote}>Nothing recorded today.</Text>:
      <View style={styles.figures}>{figures.map(tile=><View key={tile.key} style={styles.figure}><Text style={styles.figureValue}>{tileText(tile)}</Text><Text style={styles.figureLabel}>{tileLabel[tile.key]}</Text></View>)}</View>}
    <Pressable onPress={onOpen} style={styles.open} accessibilityRole="button" accessibilityLabel="Open today's preview"><Text style={styles.openText}>Open today's preview</Text></Pressable>
  </View>;
}

const styles=StyleSheet.create({
  page:{padding:24,paddingBottom:40,gap:16},
  header:{flexDirection:'row',justifyContent:'space-between',alignItems:'flex-end',gap:16},title:{color:colors.navy,fontSize:28,fontWeight:'900'},
  dateColumn:{alignItems:'flex-end'},weekday:{color:colors.navy,fontSize:16,fontWeight:'800'},date:{color:colors.muted,fontSize:13},version:{color:colors.muted,fontSize:10,fontWeight:'700'},
  banner:{width:'100%',maxWidth:720,alignSelf:'center'},
  row:{flexDirection:'row',gap:16},top:{alignItems:'flex-start'},
  action:{flex:1,borderRadius:19,padding:21,gap:6},pressed:{opacity:.9},actionEyebrow:{color:'#FFFCF6',fontSize:11,fontWeight:'700',letterSpacing:1.2},actionLabel:{color:'#FFFCF6',fontSize:26,fontWeight:'900'},actionHint:{color:'#FFFCF6',fontSize:13,lineHeight:18},
  recent:{flex:2,minWidth:0,backgroundColor:'#FFFFFF',borderRadius:16,padding:17,gap:4},heading:{color:colors.ink,fontSize:18,fontWeight:'900',marginBottom:6},
  recentHead:{flexDirection:'row',flexWrap:'wrap',justifyContent:'space-between',alignItems:'center',gap:10,marginBottom:6},
  load:{flexDirection:'row',gap:10,paddingVertical:9,borderTopWidth:1,borderTopColor:colors.line},loadNumber:{width:168},flex:{flex:1,minWidth:0},figuresColumn:{alignItems:'flex-end',minWidth:86},
  strong:{color:colors.ink,fontSize:13,fontWeight:'800'},cell:{color:colors.ink,fontSize:13,textAlign:'left'},muted:{color:colors.muted,fontSize:12,textAlign:'left'},cancelled:{color:colors.danger,fontSize:12,fontWeight:'800'},
  side:{flex:1,minWidth:0,gap:16},
  today:{backgroundColor:colors.navy,borderRadius:16,borderBottomWidth:3,borderBottomColor:colors.brand,padding:16,gap:8},todayTitle:{color:'#FFFFFF',fontSize:18,fontWeight:'900'},todayNote:{color:'#CFDCEA',fontSize:12},
  figures:{flexDirection:'row',flexWrap:'wrap',gap:8},figure:{flexGrow:1,minWidth:90,backgroundColor:'rgba(255,255,255,0.1)',borderRadius:10,padding:8,alignItems:'center'},figureValue:{color:'#FFFFFF',fontSize:19,fontWeight:'900'},figureLabel:{color:'#CFDCEA',fontSize:10.5,fontWeight:'700',textTransform:'uppercase'},
  open:{minHeight:48,borderRadius:12,backgroundColor:colors.brand,alignItems:'center',justifyContent:'center'},openText:{color:'#FFFFFF',fontWeight:'800',fontSize:15},
  suppliers:{minHeight:52,borderRadius:12,backgroundColor:'#2E6B3A',flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:10,paddingHorizontal:16,paddingVertical:8},suppliersText:{color:'#FFFCF6',fontSize:14,fontWeight:'800',flexShrink:1},
  groups:{flexDirection:'row',flexWrap:'wrap',gap:12},group:{flexBasis:380,flexGrow:1},
});
