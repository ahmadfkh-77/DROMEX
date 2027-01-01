import {useCallback,useEffect,useMemo,useState} from 'react';
import {Alert,StyleSheet,Text,TouchableOpacity,View} from 'react-native';

import type {ConstructionLiftRepository} from '../../data/repositories/ConstructionLiftRepository';
import {concreteEntry} from '../../domain/liftEntry';
import {liftDiagramLiftFrom,type LiftDiagramLift} from '../../domain/constructionLiftDiagram';
import {
  calculateVolumeSnapshot, deriveLiftStatus, rocksUsedM3, validateVolumeDimensions,
  type ConcreteCalculationMethod, type ConcreteMatrixPhase, type ConstructionLift,
} from '../../domain/wallConstructionLift';
import {formatCubicMetres} from '../../domain/walls';
import {AppButton,AppField,Feedback} from '../components/AppPrimitives';
import {ConstructionLiftDiagramView} from '../components/ConstructionLiftDiagramView';
import {DatePickerField} from '../components/DatePickerField';
import {emptyLiftVolumeForm,LiftVolumeCalculator,liftVolumeDimensionsFrom,liftVolumeFormFrom,type LiftVolumeForm} from '../components/LiftVolumeCalculator';
import {LiftConcreteSum} from '../components/LiftConcreteSum';
import {LiftVarianceRow} from '../components/LiftVarianceRow';
import {ParentContextHeader} from '../components/ParentContextHeader';
import {SaveContinueFooter} from '../components/SaveContinueFooter';
import {colors,radius} from '../theme';

const today=()=>new Date().toISOString().slice(0,10);

/**
 * DEC-466. Linked to the exact Stone lift it belongs to (by liftId, never by list position). Shows
 * the estimated matrix requirement alongside whichever calculation method is chosen, so the two
 * figures are always visible together rather than one silently replacing the other.
 */
export function ConcreteMatrixEditorScreen({repository,liftId,trail,onBack,onSaved}:{
  repository:ConstructionLiftRepository;liftId:string;trail:string[];onBack:()=>void;onSaved:(liftId:string)=>void;
}){
  const[lift,setLift]=useState<ConstructionLift|null>(null);
  const[method,setMethod]=useState<ConcreteCalculationMethod>('estimated_matrix');
  const[independent,setIndependent]=useState<LiftVolumeForm>(emptyLiftVolumeForm());
  const[quantity,setQuantity]=useState('');
  const[manualOverride,setManualOverride]=useState(false);
  const[purpose,setPurpose]=useState('structural');
  const[workDate,setWorkDate]=useState(today());
  const[notes,setNotes]=useState('');
  const[busy,setBusy]=useState(false);
  const[error,setError]=useState<string|null>(null);
  const[saved,setSaved]=useState(false);
  const[dirty,setDirty]=useState(false);

  const refresh=useCallback(async()=>{
    const found=await repository.getLift(liftId);
    if(!found)throw new Error('Lift was not found.');
    if(found.stonePhase.actualStoneQuantityM3==null&&found.stonePhase.workDate==null)throw new Error('Record this lift\'s Stone phase before its concrete matrix fill.');
    setLift(found);
    const phase=found.concretePhase;
    setMethod(phase?.calculationMethod??'estimated_matrix');
    if(phase?.independentCalculation)setIndependent(liftVolumeFormFrom(phase.independentCalculation));
    setQuantity(phase?.actualReadyMixQuantityM3==null?'':String(phase.actualReadyMixQuantityM3));
    setManualOverride(phase?.manualOverride??false);
    setPurpose(phase?.purpose||'structural');
    setWorkDate(phase?.workDate??today());
    setNotes(phase?.notes??'');
    setDirty(false);
  },[repository,liftId]);

  useEffect(()=>{void refresh().catch(cause=>setError(cause instanceof Error?cause.message:'Could not load this lift.'));},[refresh]);

  // Everything derived stays above the loading guard: a hook must never sit after an early return, or
  // the hook count changes between the loading render and the loaded one (DEC-469).
  const independentDimensions=method==='independent'?liftVolumeDimensionsFrom(independent):null;
  // Half-typed dimensions are not a calculation yet, so nothing is compared with them.
  const independentSnapshot=independentDimensions&&validateVolumeDimensions(independentDimensions).length===0?calculateVolumeSnapshot(independentDimensions):null;
  // The figure shown beside the comparison and the comparison itself come from the same domain reference (DEC-602).
  const entry=lift?concreteEntry(lift,method,independentSnapshot,quantity):null;
  const estimatedMatrixVolumeM3=entry?.neededM3??0,referenceM3=entry?.referenceM3??null,variance=entry?.variance??null,tooMuchRock=entry?.tooMuchRock??false;

  // The exact same lift the Stone phase drew, now carrying whatever concrete figure is on this form,
  // so the two editors can never appear to describe different lifts.
  const draftPhase:ConcreteMatrixPhase={
    liftId,calculationMethod:method,estimatedMatrixVolumeM3,independentCalculation:independentSnapshot,
    actualReadyMixQuantityM3:entry?.quantityM3??null,manualOverride,purpose,workDate:workDate||null,notes,
  };
  // Memoized so typing in the purpose or notes does not rebuild the whole figure on every keystroke (DEC-469).
  const previewLift=useMemo(()=>lift?({
    ...liftDiagramLiftFrom(lift),
    estimatedConcreteM3:referenceM3??estimatedMatrixVolumeM3,
    actualReadyMixM3:draftPhase.actualReadyMixQuantityM3,variance,
    status:deriveLiftStatus({stonePhase:lift.stonePhase,concretePhase:draftPhase}),
  }):null,[lift,referenceM3,estimatedMatrixVolumeM3,draftPhase.actualReadyMixQuantityM3,variance?.varianceM3,variance?.direction]);

  if(!lift||!previewLift)return <View style={styles.screen}><Text style={styles.detail} accessibilityLiveRegion="polite">{error??'Loading…'}</Text></View>;

  const useEstimated=()=>{setMethod('estimated_matrix');setQuantity(entry?.useEstimatedText??'');setManualOverride(false);setDirty(true);};
  const useIndependent=()=>{if(independentSnapshot){setQuantity(String(independentSnapshot.netVolumeM3));setManualOverride(false);setDirty(true);}};

  async function save(){
    if(!entry||entry.issue){setError(entry?.issue??null);return;}
    setBusy(true);setError(null);
    try{
      await repository.saveConcreteMatrixPhase(liftId,{
        calculationMethod:method,independentDimensions,
        actualReadyMixQuantityM3:entry.quantityM3,manualOverride,purpose,workDate:workDate||null,notes,
      });
      setSaved(true);setDirty(false);onSaved(liftId);
    }catch(cause){setError(cause instanceof Error?cause.message:'The concrete matrix phase could not be saved.');}
    finally{setBusy(false);}
  }

  /** Warn before abandoning unsaved changes, using RN's built-in Alert rather than adding a dialog dependency. */
  function goBack(){
    if(!dirty){onBack();return;}
    Alert.alert('Discard unsaved changes?','This concrete matrix fill has changes that have not been saved.',[
      {text:'Keep Editing',style:'cancel'},
      {text:'Discard Changes',style:'destructive',onPress:onBack},
    ]);
  }

  return <View style={styles.screen}>
    <ParentContextHeader trail={[...trail,'Concrete Fill']}/>
    <Text style={styles.title}>{lift.reference} · Concrete Matrix</Text>
    <LiftConcreteSum netLiftVolumeM3={lift.netLiftVolumeM3} rocksM3={rocksUsedM3(lift.stonePhase)}/>
    {error?<Feedback kind="error">{error}</Feedback>:null}
    {saved?<Feedback kind="success">Concrete fill saved. This lift is now complete.</Feedback>:null}

    <ConstructionLiftDiagramView lift={previewLift} draggable={false}
      caption="The same Stone lift, with the concrete matrix filling around it. Placement is changed in the Stone phase."/>

    <View style={styles.methods}>
      <MethodButton label="Use estimated matrix requirement" active={method==='estimated_matrix'} onPress={()=>{setMethod('estimated_matrix');setDirty(true);}}/>
      <MethodButton label="Calculate independently" active={method==='independent'} onPress={()=>{setMethod('independent');setDirty(true);}}/>
    </View>
    {method==='independent'?<LiftVolumeCalculator label="Independent Ready Mix calculator" helper="Length × fill height × average thickness, less deductions." value={independent} onChange={value=>{setIndependent(value);setDirty(true);}} resultLabel="Ready Mix volume"/>:null}

    <View style={styles.row}>
      {method==='estimated_matrix'?<AppButton label={tooMuchRock?'Correct the rocks first':`Use Estimated ${formatCubicMetres(estimatedMatrixVolumeM3)}`} tone="secondary" disabled={tooMuchRock} onPress={useEstimated}/>:
        <AppButton label={independentSnapshot?`Use Calculated ${formatCubicMetres(independentSnapshot.netVolumeM3)}`:'Enter dimensions above'} tone="secondary" disabled={!independentSnapshot} onPress={useIndependent}/>}
    </View>

    <AppField label="Final Ready Mix quantity (m³) *" value={quantity} onChangeText={value=>{setQuantity(value);setManualOverride(true);setDirty(true);}} keyboardType="decimal-pad"/>
    {entry?.issue?<Text style={styles.issue} accessibilityLiveRegion="polite">{entry.issue}</Text>:null}
    {manualOverride?<Text style={styles.override}>Manual override -- differs from, or was entered without, the selected method.</Text>:null}
    <LiftVarianceRow estimatedLabel={method==='independent'?'Independent calculation':'Concrete needed'} estimatedM3={referenceM3} actualLabel="Final Ready Mix" actualM3={entry?.quantityM3??null} variance={variance}/>

    <AppField label="Purpose" value={purpose} onChangeText={value=>{setPurpose(value);setDirty(true);}} placeholder="Example: structural"/>
    <DatePickerField label="Concrete work date" value={workDate} onChange={value=>{setWorkDate(value);setDirty(true);}}/>
    <AppField label="Notes" value={notes} onChangeText={value=>{setNotes(value);setDirty(true);}} multiline/>

    <SaveContinueFooter saveLabel="Save Concrete Fill" busy={busy} disabled={entry?.quantityM3==null||tooMuchRock} onSave={()=>void save()}/>
    {!saved?<AppButton label="Back" tone="secondary" onPress={goBack}/>:null}
  </View>;
}

function MethodButton({label,active,onPress}:{label:string;active:boolean;onPress:()=>void}){
  return <TouchableOpacity style={[styles.method,active&&styles.methodOn]} onPress={onPress} accessibilityRole="radio" accessibilityState={{checked:active}}>
    <Text style={[styles.methodText,active&&styles.methodTextOn]}>{label}</Text>
  </TouchableOpacity>;
}

const styles=StyleSheet.create({
  screen:{gap:10,padding:14},
  title:{color:colors.ink,fontSize:17,fontWeight:'900'},
  detail:{color:colors.muted,fontSize:12,lineHeight:17},
  override:{color:colors.warning,fontSize:12,fontWeight:'800'},
  issue:{color:colors.danger,fontSize:12,fontWeight:'800',lineHeight:17},
  row:{flexDirection:'row',gap:10},
  methods:{gap:8},
  method:{minHeight:46,justifyContent:'center',borderRadius:radius.sm,borderWidth:1,borderColor:colors.line,paddingHorizontal:12,backgroundColor:colors.surface},
  methodOn:{backgroundColor:colors.navy,borderColor:colors.navy},
  methodText:{color:colors.ink,fontSize:13,fontWeight:'800'},
  methodTextOn:{color:'#FFFFFF'},
});
