import {useCallback,useEffect,useState} from 'react';
import {ActivityIndicator,StyleSheet,Text,TouchableOpacity,View} from 'react-native';

import type {ContractQuantitiesRepository} from '../../data/repositories/ContractQuantitiesRepository';
import type {WholeDetail,WholeTargetRepository,WholeUnlinkedSub} from '../../data/repositories/WholeTargetRepository';
import {localDateKey} from '../../domain/fuel';
import {REOPEN_WHOLE_FIRST} from '../../domain/wholeTargets';
import {AppButton,AppPage,Feedback,PageHeader} from '../components/AppPrimitives';
import {LinkSubSheet} from '../components/contracts/WholeLinkSheets';
import {contractAmount,contractDay} from '../components/contracts/ContractParts';
import {historyDay,wholeHistoryText} from '../components/contracts/historyText';
import {Bar,Figures,Fold,MemberLine,MoneyBlock,needsLook,Note,Row,styles,targetFigures,wholePill} from '../components/contracts/WholeParts';
import {CancelWholeSheet,errorText,FinishWholeSheet,ReopenWholeSheet,TotalModeSheet} from '../components/contracts/WholeTargetSheets';
import {useNews} from '../sharing';
import {colors} from '../theme';

type Sheet=null|'finish'|'reopen'|'mode'|'cancel';

/** DEC-586, mockup screen 5. One whole-project target: figures and warnings first; Per sub-project and History start closed. */
export function WholeTargetScreen({repository,contracts,wholeTargetId,onBack,onEdit}:{repository:WholeTargetRepository;contracts:ContractQuantitiesRepository;wholeTargetId:string;onBack:()=>void;onEdit:()=>void}){
  const[detail,setDetail]=useState<WholeDetail|null>(null);
  const[error,setError]=useState<string|null>(null);const[message,setMessage]=useState<string|null>(null);const[sheet,setSheet]=useState<Sheet>(null);
  const[openSubs,setOpenSubs]=useState(false);const[openHistory,setOpenHistory]=useState(false);
  const[unlinked,setUnlinked]=useState<WholeUnlinkedSub[]>([]);const[linking,setLinking]=useState<WholeUnlinkedSub|null>(null);
  // DEC-590 (B). Every sub-project not in this total is listed each time the page opens, so one added later shows at once.
  const load=useCallback(()=>{setError(null);Promise.all([repository.getWholeTarget(wholeTargetId),repository.listUnlinkedSubProjects(wholeTargetId)]).then(([value,subs])=>{setDetail(value);setUnlinked(subs);}).catch(cause=>setError(errorText(cause,'Could not open the target.')));},[repository,wholeTargetId]);
  useEffect(load,[load]);
  useNews(load);
  const done=(text:string)=>{setSheet(null);setLinking(null);setMessage(text);load();};
  const today=localDateKey(new Date());

  if(error||!detail)return <AppPage><PageHeader eyebrow="WHOLE-PROJECT TARGET" title="Target" onBack={onBack}/>{error?<><Feedback kind="error">{error}</Feedback><AppButton label="Try again" tone="secondary" onPress={load}/></>:<ActivityIndicator size="large" color={colors.brand}/>}</AppPage>;
  const{whole,figures,history}=detail,unit=whole.unitSymbol,cancelled=Boolean(whole.cancelledAt),complete=whole.status==='complete';
  const locations=figures.members.length;
  const props={detail,repository,onClose:()=>setSheet(null),onDone:done};
  return <AppPage>
    <PageHeader eyebrow="WHOLE-PROJECT TARGET" title={whole.name} onBack={onBack}/>
    {message?<Feedback kind="success">{message}</Feedback>:null}
    {cancelled?<Feedback kind="warning">This whole-project target was cancelled. It stays in the history. The sub-project targets were only unlinked.</Feedback>:null}
    <View style={[styles.card,!complete&&needsLook(figures)&&styles.cardNear]}>
      <View style={styles.head}><View style={styles.flex}><Text style={styles.title}>{contractAmount(figures.allowed)} {unit} allowed</Text><Text style={styles.small}>{whole.totalMode==='set'?'Total set, then divided':'Added up from sub-projects'}</Text></View><Text style={styles.pill}>{cancelled?'Cancelled':wholePill(detail)}</Text></View>
      <Bar percent={figures.percentUsed} near={!complete&&figures.warning!=='none'}/>
      <Figures items={targetFigures(figures.allowed,figures.used,unit,figures.overBy)}/>
      {complete&&whole.completedOn?<Note tone="quiet">Finished on {contractDay(whole.completedOn)}.</Note>:null}
      {!complete&&figures.attention.length?<Note tone="amber">{figures.attention.map(value=>`${value.label}: ${value.warning==='near'?'90% of the target is used.':value.warning==='full'?'the target quantity is reached.':'over target.'}`).join('\n')}</Note>:null}
      {!complete&&figures.warning!=='none'?<Note tone={figures.warning==='over'?'red':'amber'}>Whole project: {figures.warning==='near'?'90% of the target is used.':figures.warning==='full'?'the target quantity is reached.':`over target by ${contractAmount(figures.overBy)} ${unit}.`}</Note>:null}
      {whole.totalMode==='set'?<Row label={figures.overAssigned>0?'Sub-projects exceed the total by':'Unassigned'} value={`${contractAmount(figures.overAssigned||figures.unassigned)} ${unit}`}/>:null}
    </View>
    {!cancelled&&unlinked.length?<View style={styles.card}>
      <Text style={styles.rowStrong}>Not linked yet</Text>
      {unlinked.map(sub=>{const count=sub.candidates.length;return <View key={sub.subProjectId} style={[styles.loc,styles.head]}>
        <View style={styles.flex}><Text style={styles.title}>{sub.name}</Text><Text style={styles.small}>{sub.addedOn===today?'Added today · ':''}{count?`${count} target${count===1?'':'s'} in ${unit}`:`No target in ${unit} yet`}</Text></View>
        <TouchableOpacity style={local.link} onPress={()=>setLinking(sub)} accessibilityRole="button" accessibilityLabel={`Link ${sub.name}`}><Text style={local.linkText}>Link</Text></TouchableOpacity>
      </View>;})}
    </View>:null}
    {!cancelled&&unlinked.length?<Note tone="amber">{unlinked.map(sub=>sub.name).join(', ')} {unlinked.length===1?'is':'are'} not in this total yet. {unlinked.length===1?'Its targets are':'Their targets are'} not counted here until linked.{complete?` ${REOPEN_WHOLE_FIRST}`:''}</Note>:null}
    <Fold title="Per sub-project" hint={`${locations} sub-project${locations===1?'':'s'} linked`} open={openSubs} onToggle={()=>setOpenSubs(value=>!value)}/>
    {openSubs?<View style={styles.card}>{figures.members.map(value=><MemberLine key={value.itemId} member={value} unit={unit}/>)}{figures.members.length?<MoneyBlock figures={figures} unit={unit}/>:<Text style={styles.small}>No target is linked.</Text>}</View>:null}
    <Fold title="History" hint={`${history.length} line${history.length===1?'':'s'}`} open={openHistory} onToggle={()=>setOpenHistory(value=>!value)}/>
    {openHistory?<View style={styles.card}>{[...history].reverse().map(line=>{const text=wholeHistoryText(line,unit);return <View key={line.id} style={styles.history}><Text style={styles.rowStrong}>{historyDay(line.createdAt)} · {text.title}</Text>{text.detail?<Text style={styles.small}>{text.detail}</Text>:null}{line.reason?<Text style={styles.small}>{line.reason}</Text>:null}</View>;})}</View>:null}
    {!cancelled?<>
      <View style={styles.row}><View style={styles.flex}><AppButton label="Edit" tone="secondary" onPress={onEdit}/></View><View style={styles.flex}><AppButton label="Change total type" tone="secondary" onPress={()=>setSheet('mode')}/></View></View>
      {complete?<AppButton label="Reopen" tone="navy" onPress={()=>setSheet('reopen')}/>:<AppButton label="Finish" tone="navy" onPress={()=>setSheet('finish')}/>}
      <AppButton label="Cancel target" tone="secondary" onPress={()=>setSheet('cancel')}/>
    </>:null}
    <FinishWholeSheet {...props} visible={sheet==='finish'}/>
    <ReopenWholeSheet {...props} visible={sheet==='reopen'}/>
    <TotalModeSheet {...props} visible={sheet==='mode'}/>
    <CancelWholeSheet {...props} visible={sheet==='cancel'}/>
    <View style={styles.card}><Text style={styles.rowStrong}>A whole-project target holds one target from each sub-project (recommended)</Text>
      <Note tone="quiet">The whole quantity is divided among the sub-projects, so each one has a single figure. The split, the unassigned amount and the warnings assume this. A second target from one sub-project would be counted twice. Several purposes are covered by several whole-project targets.</Note></View>
    <View style={styles.card}><Text style={styles.rowStrong}>Loads count toward the target chosen</Text>
      <Note tone="quiet">A load counts toward the one target chosen when it is recorded, even when several targets share the material.</Note></View>
    <Text style={styles.small}>A sub-project may have a target with no link. A target is in one whole-project target at most.</Text>
    <LinkSubSheet whole={whole} sub={linking} repository={repository} contracts={contracts} visible={Boolean(linking)} onClose={()=>setLinking(null)} onDone={done}/>
  </AppPage>;
}

const local=StyleSheet.create({
  link:{borderWidth:1,borderColor:colors.navy,backgroundColor:colors.surface,borderRadius:11,minHeight:44,paddingHorizontal:14,justifyContent:'center'},
  linkText:{color:colors.navy,fontSize:13,fontWeight:'900'},
});
