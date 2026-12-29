import {useCallback,useEffect,useMemo,useState,type ReactNode} from 'react';
import {StyleSheet,Text,View} from 'react-native';

import type {BusinessDocumentRepository} from '../../data/repositories/BusinessDocumentRepository';
import type {CompanyTotalsRepository,UsageRecord} from '../../data/repositories/CompanyTotalsRepository';
import type {ContractQuantitiesRepository} from '../../data/repositories/ContractQuantitiesRepository';
import type {LoadNumberSeriesRepository} from '../../data/repositories/LoadNumberSeriesRepository';
import type {ProjectTotalsRepository} from '../../data/repositories/ProjectTotalsRepository';
import type {ProfileRepository} from '../../data/repositories/ProfileRepository';
import type {RecordSnapshot} from '../../domain/businessDocuments';
import type {CompanyTotalsFilters} from '../../domain/companyTotals';
import {fuelTypeLabels} from '../../domain/fuel';
import type {Project} from '../../domain/loads';
import {constructionSourceLabels,formatTotalQuantity,summarizeConstruction,summarizeFuel,type ConstructionSummary,type FuelSummary,type Measure,type ProjectTotalsData} from '../../domain/projectTotals';
import {wholeFamily} from '../../domain/projectLoadRecords';
import {wholeProjectTitle,type ProjectFamily} from '../../domain/projectPlace';
import {projectTotalsBack,splitSiteTotals} from '../../domain/projectTotalsWhole';
import {ExpandableMenuSection} from '../components/ExpandableMenu';
import {LocationChip} from '../components/LocationChip';
import {AppPage,Feedback,PageHeader} from '../components/AppPrimitives';
import type {CompanyHeaderRepository} from '../../data/repositories/CompanyHeaderRepository';
import {TotalsExplorer,type ExplorerLevel} from '../components/totals/TotalsExplorer';
import type {DocumentStart} from '../documentFlow';
import {useNewsCount} from '../sharing';
import {colors} from '../theme';

const records=(count:number)=>`${count} record${count===1?'':'s'}`;

/**
 * DEC-481 / DEC-500. A project's Totals: Project → Material → Supplier → original records, through the
 * same explorer as Home → Totals, so a document started here is the same document everywhere. Fuel and
 * wall/foundation materials keep their own sections (DEC-481): each fuel type and each construction
 * source is counted on its own and never added to Daily Report use.
 *
 * Step D (D4). Opened on a main project that has sub-projects (`family`), every figure covers the whole project: the main
 * project and its locations, each record counted once in its own location. The explorer splits the materials by location,
 * and Fuel used and the wall/foundation materials each get a closed "Split by location" fold. A sub-project, or a project
 * without sub-projects, is shown exactly as before.
 */
export function ProjectTotalsScreen({project,family,repository,totals,documents,series,profiles,headers,contracts,onOpenCompanySetups,level:savedLevel,onLevel,onBack,onOpenRecord,onOpenReport,onCreateDocument}:{
  /** Step D (D4). The family of a main project with sub-projects; null or omitted keeps the one-project view. */
  family?:ProjectFamily|null;
  /** Phase 1. Lets the Export PDF sheet choose the Header company. */
  headers?:CompanyHeaderRepository;onOpenCompanySetups?:()=>void;
  /** DEC-539. Lets the Export PDF sheet add each target's quantity and % complete; without it the choice is not offered. */
  contracts?:ContractQuantitiesRepository;
  level?:ExplorerLevel;onLevel?:(level:ExplorerLevel)=>void;
  project:Project;repository:ProjectTotalsRepository;totals:CompanyTotalsRepository;documents:BusinessDocumentRepository;series:LoadNumberSeriesRepository;profiles?:ProfileRepository;onBack:()=>void;
  onOpenRecord:(record:RecordSnapshot)=>void;onOpenReport:(usage:UsageRecord)=>void;onCreateDocument:(start:DocumentStart)=>void;
}){
  const[ownLevel,setOwnLevel]=useState<ExplorerLevel>({});
  const level=savedLevel??ownLevel;const setLevel=onLevel??setOwnLevel;
  const[filters,setFilters]=useState<CompanyTotalsFilters|null>(null);
  const[data,setData]=useState<ProjectTotalsData|null>(null);
  const[error,setError]=useState<string|null>(null);
  const whole=wholeFamily(family);
  const scope=whole?'family':'own';
  const[open,setOpen]=useState<Set<string>>(()=>new Set());
  const toggle=(key:string)=>setOpen(current=>{const next=new Set(current);if(next.has(key))next.delete(key);else next.add(key);return next;});
  const onFilters=useCallback((next:CompanyTotalsFilters)=>setFilters(next),[]);
  const news=useNewsCount();
  useEffect(()=>{
    if(!filters)return;
    let active=true;setError(null);
    repository.getProjectTotals(project.id,{fromDate:filters.fromDate,toDate:filters.toDate},scope).then(next=>{if(active)setData(next);}).catch(cause=>{if(active)setError(cause instanceof Error?cause.message:'Fuel and construction totals could not be calculated.');});
    return()=>{active=false;};
  },[repository,project.id,scope,filters?.fromDate,filters?.toDate,news]); // eslint-disable-line react-hooks/exhaustive-deps

  const top=!level.material;
  const showSite=top&&filters&&filters.view!=='delivered'&&!filters.itemKey&&!filters.supplierKey&&!filters.seriesId&&filters.inclusion==='all';
  const fuel=useMemo(()=>data&&showSite?summarizeFuel(data.fuel):[],[data,showSite]);
  const construction=useMemo(()=>data&&showSite?summarizeConstruction(data.construction):[],[data,showSite]);
  const sites=useMemo(()=>data&&showSite?splitSiteTotals(data,whole):null,[data,showSite,whole]);
  const fuelSites=sites?.filter(site=>site.fuel.length)??[],constructionSites=sites?.filter(site=>site.construction.length)??[];

  return <AppPage keyboard>
    <PageHeader eyebrow="PROJECT TOTALS" title={project.name} onBack={()=>{const next=projectTotalsBack(level,Boolean(whole));if(next)setLevel(next);else onBack();}}/>
    {top?<Text style={styles.lead}>Delivered and used are separate records and are never added together. Every total stays in its own unit; nothing is converted.</Text>:null}
    {top&&whole?<Text style={styles.lead}>Whole project: {wholeProjectTitle(whole.main,whole.locations.map(location=>location.name))}, and the main project's own records. Each record is counted once, in its own location.</Text>:null}
    <TotalsExplorer scope={{kind:'project',projectId:project.id,projectName:project.name,customerId:project.customerId,customerName:project.customerName,location:project.location,status:project.status==='completed'?'Completed':'Active',family:whole}} totals={totals} documents={documents} series={series} profiles={profiles} headers={headers} onOpenCompanySetups={onOpenCompanySetups} loadFuelFills={range=>repository.listFuelFills(project.id,range,scope)} loadContractTargets={contracts?asOf=>contracts.totalsTargets(project.id,asOf):undefined} level={level} onLevel={setLevel}
      onOpenRecord={onOpenRecord} onOpenReport={onOpenReport} onCreateDocument={onCreateDocument} onFilters={onFilters}/>

    {error&&showSite?<Feedback kind="error">{error}</Feedback>:null}
    {fuel.length?<Section title="Fuel used" note="Equipment fills to this project. Each fuel type is totalled on its own; diesel and gasoline are never added together.">
      <View style={styles.ledger}>
        <FuelLines fuel={fuel}/>
      </View>
      {fuelSites.length?<SplitFold title="Split by location" count={fuelSites.length} open={open.has('fuel')} onToggle={()=>toggle('fuel')}>
        {fuelSites.map(site=><View key={site.projectId} style={styles.splitSection}>
          <View style={styles.chipRow}><Text style={styles.splitTitle}>{site.label}</Text><LocationChip label={site.label} index={site.chipIndex}/></View>
          <View style={styles.ledger}><FuelLines fuel={site.fuel}/></View>
        </View>)}
      </SplitFold>:null}
    </Section>:null}
    {construction.length?<Section title="Wall and foundation materials used" note="Actual quantities only. Each source is listed on its own and never added together or to Daily Report use, because one pour may be recorded in more than one place.">
      <View style={styles.ledger}>
        <ConstructionLines construction={construction}/>
      </View>
      {constructionSites.length?<SplitFold title="Split by location" count={constructionSites.length} open={open.has('construction')} onToggle={()=>toggle('construction')}>
        {constructionSites.map(site=><View key={site.projectId} style={styles.splitSection}>
          <View style={styles.chipRow}><Text style={styles.splitTitle}>{site.label}</Text><LocationChip label={site.label} index={site.chipIndex}/></View>
          <View style={styles.ledger}><ConstructionLines construction={site.construction}/></View>
        </View>)}
      </SplitFold>:null}
    </Section>:null}
  </AppPage>;
}

function FuelLines({fuel}:{fuel:FuelSummary[]}){
  return <>{fuel.map((type,index)=><View key={type.fuelType} style={[styles.block,index>0&&styles.rule]}>
    <LedgerLine label={`${fuelTypeLabels[type.fuelType]} used`} value={{quantity:type.litres,recordCount:type.recordCount}} unitSymbol="L" strong/>
    {type.equipment.map(equipment=><LedgerLine key={equipment.equipmentName} label={equipment.equipmentName} value={{quantity:equipment.litres,recordCount:equipment.recordCount}} unitSymbol="L" indent/>)}
  </View>)}</>;
}

function ConstructionLines({construction}:{construction:ConstructionSummary[]}){
  return <>{construction.map((group,index)=><View key={`${group.materialKey}-${group.unitKey}`} style={[styles.block,index>0&&styles.rule]}>
    <Text style={styles.groupTitle}>{group.materialLabel} <Text style={styles.groupUnit}>· used, in {group.unitSymbol}</Text></Text>
    {group.sources.map(source=><LedgerLine key={source.source} label={constructionSourceLabels[source.source]} value={source} unitSymbol={group.unitSymbol} indent/>)}
  </View>)}</>;
}

/** Step D (D4). A closed-by-default fold of per-location figures (the Command Center's "Split by location" fold). */
function SplitFold({title,count,open,onToggle,children}:{title:string;count:number;open:boolean;onToggle:()=>void;children:ReactNode}){
  return <ExpandableMenuSection title={title} hint={`${count} section${count===1?'':'s'} · each record counted once, in its own location`} tone="cream" refined polished open={open} onToggle={onToggle}>{children}</ExpandableMenuSection>;
}

function Section({title,note,children}:{title:string;note?:string;children:ReactNode}){
  return <View style={styles.section}>
    <Text style={styles.sectionTitle} accessibilityRole="header">{title}</Text>
    {note?<Text style={styles.sectionNote}>{note}</Text>:null}
    {children}
  </View>;
}

function LedgerLine({label,value,unitSymbol,strong=false,indent=false}:{label:string;value:Measure|null;unitSymbol:string;strong?:boolean;indent?:boolean}){
  const spoken=`${label}: ${value?formatTotalQuantity(value.quantity,unitSymbol):'Not recorded'}`;
  return <View style={styles.line} accessible accessibilityLabel={spoken}>
    <Text style={[styles.lineLabel,strong&&styles.lineStrong,indent&&styles.lineIndent]}>{label}</Text>
    <View style={styles.lineValueBox}>
      {value?<Text style={[styles.lineValue,strong&&styles.lineStrong]}>{formatTotalQuantity(value.quantity,unitSymbol)}</Text>:<Text style={styles.notRecorded}>Not recorded</Text>}
      {value?<Text style={styles.valueCount}>{records(value.recordCount)}</Text>:null}
    </View>
  </View>;
}

const styles=StyleSheet.create({
  lead:{color:'#4F5B66',fontSize:14,lineHeight:20},
  section:{gap:8,marginTop:6},
  sectionTitle:{color:colors.ink,fontSize:17,fontWeight:'800'},
  sectionNote:{color:'#4F5B66',fontSize:13,lineHeight:19},
  ledger:{backgroundColor:colors.surface,borderRadius:16,borderWidth:1,borderColor:'#E3DBCD',overflow:'hidden'},
  block:{paddingHorizontal:16,paddingVertical:8},
  rule:{borderTopWidth:StyleSheet.hairlineWidth,borderTopColor:colors.line},
  groupTitle:{color:colors.ink,fontSize:15,fontWeight:'700',paddingTop:6},
  groupUnit:{color:colors.muted,fontSize:13,fontWeight:'500'},
  line:{minHeight:48,flexDirection:'row',alignItems:'center',gap:10,paddingVertical:6},
  lineLabel:{flex:1,minWidth:0,color:colors.ink,fontSize:14,fontWeight:'500'},
  lineStrong:{fontWeight:'700'},
  lineIndent:{color:'#4F5B66',paddingLeft:12},
  lineValueBox:{alignItems:'flex-end',flexShrink:0,maxWidth:'55%'},
  lineValue:{color:colors.ink,fontSize:15,fontWeight:'600',fontVariant:['tabular-nums']},
  valueCount:{color:'#5A6570',fontSize:12,marginTop:1},
  notRecorded:{color:'#5A6570',fontSize:14,fontStyle:'italic'},
  splitSection:{gap:8,paddingVertical:6},
  chipRow:{flexDirection:'row',flexWrap:'wrap',alignItems:'center',gap:8},
  splitTitle:{flexShrink:1,color:colors.ink,fontSize:15,fontWeight:'800'},
});
