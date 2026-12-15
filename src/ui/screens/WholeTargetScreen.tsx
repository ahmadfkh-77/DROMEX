import {useCallback,useEffect,useState} from 'react';
import {ActivityIndicator,Text,View} from 'react-native';

import type {GeneralCandidate,WholeDetail,WholeTargetRepository} from '../../data/repositories/WholeTargetRepository';
import {AppButton,AppPage,Feedback,PageHeader} from '../components/AppPrimitives';
import {contractAmount,contractDay} from '../components/contracts/ContractParts';
import {historyDay,wholeHistoryText} from '../components/contracts/historyText';
import {Bar,Figures,Fold,MemberLine,MoneyBlock,needsLook,Note,Row,styles,targetFigures,wholePill} from '../components/contracts/WholeParts';
import {AddGeneralSheet,CancelWholeSheet,errorText,FinishWholeSheet,RemoveGeneralSheet,ReopenWholeSheet,TotalModeSheet} from '../components/contracts/WholeTargetSheets';
import {colors} from '../theme';

type Sheet=null|'general'|'removeGeneral'|'finish'|'reopen'|'mode'|'cancel';

/** DEC-586, mockup screen 5. One whole-project target: figures and warnings first; Per sub-project and History start closed. */
export function WholeTargetScreen({repository,wholeTargetId,onBack,onEdit}:{repository:WholeTargetRepository;wholeTargetId:string;onBack:()=>void;onEdit:()=>void}){
  const[detail,setDetail]=useState<WholeDetail|null>(null);const[candidates,setCandidates]=useState<GeneralCandidate[]>([]);
  const[error,setError]=useState<string|null>(null);const[message,setMessage]=useState<string|null>(null);const[sheet,setSheet]=useState<Sheet>(null);
  const[openSubs,setOpenSubs]=useState(false);const[openHistory,setOpenHistory]=useState(false);
  const load=useCallback(()=>{setError(null);repository.getWholeTarget(wholeTargetId).then(async value=>{
    setCandidates(value.whole.cancelledAt?[]:await repository.generalCandidates(wholeTargetId));setDetail(value);
  }).catch(cause=>setError(errorText(cause,'Could not open the target.')));},[repository,wholeTargetId]);
  useEffect(load,[load]);
  const done=(text:string)=>{setSheet(null);setMessage(text);load();};

  if(error||!detail)return <AppPage><PageHeader eyebrow="WHOLE-PROJECT TARGET" title="Target" onBack={onBack}/>{error?<><Feedback kind="error">{error}</Feedback><AppButton label="Try again" tone="secondary" onPress={load}/></>:<ActivityIndicator size="large" color={colors.brand}/>}</AppPage>;
  const{whole,figures,history}=detail,unit=whole.unitSymbol,cancelled=Boolean(whole.cancelledAt),complete=whole.status==='complete';
  const locations=figures.members.filter(value=>!value.isGeneral).length;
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
    <Fold title="Per sub-project" hint={`${locations} sub-project${locations===1?'':'s'}`} open={openSubs} onToggle={()=>setOpenSubs(value=>!value)}/>
    {openSubs?<View style={styles.card}>{figures.members.map(value=><MemberLine key={value.itemId} member={value} unit={unit}/>)}{figures.members.length?<MoneyBlock figures={figures} unit={unit}/>:<Text style={styles.small}>No target is linked.</Text>}</View>:null}
    <Fold title="History" hint={`${history.length} line${history.length===1?'':'s'}`} open={openHistory} onToggle={()=>setOpenHistory(value=>!value)}/>
    {openHistory?<View style={styles.card}>{[...history].reverse().map(line=>{const text=wholeHistoryText(line,unit);return <View key={line.id} style={styles.history}><Text style={styles.rowStrong}>{historyDay(line.createdAt)} · {text.title}</Text>{text.detail?<Text style={styles.small}>{text.detail}</Text>:null}{line.reason?<Text style={styles.small}>{line.reason}</Text>:null}</View>;})}</View>:null}
    {!cancelled?<>
      <View style={styles.row}><View style={styles.flex}><AppButton label="Edit" tone="secondary" onPress={onEdit}/></View><View style={styles.flex}><AppButton label="Change total type" tone="secondary" onPress={()=>setSheet('mode')}/></View></View>
      {candidates.length&&!complete?<>
        <AppButton label="Add General target" tone="secondary" onPress={()=>setSheet('general')}/>
        <Note tone="quiet">You can also move first. A moved amount counts in its sub-project and in this total at once. Move it from the General target's page.</Note>
      </>:null}
      {figures.members.some(value=>value.isGeneral)?<AppButton label="Remove General target" tone="secondary" onPress={()=>setSheet('removeGeneral')}/>:null}
      {complete?<AppButton label="Reopen" tone="navy" onPress={()=>setSheet('reopen')}/>:<AppButton label="Finish" tone="navy" onPress={()=>setSheet('finish')}/>}
      <AppButton label="Cancel target" tone="secondary" onPress={()=>setSheet('cancel')}/>
    </>:null}
    <AddGeneralSheet {...props} candidates={candidates} visible={sheet==='general'}/>
    <RemoveGeneralSheet {...props} visible={sheet==='removeGeneral'}/>
    <FinishWholeSheet {...props} visible={sheet==='finish'}/>
    <ReopenWholeSheet {...props} visible={sheet==='reopen'}/>
    <TotalModeSheet {...props} visible={sheet==='mode'}/>
    <CancelWholeSheet {...props} visible={sheet==='cancel'}/>
  </AppPage>;
}
