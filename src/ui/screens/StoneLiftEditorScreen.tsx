import {useCallback,useEffect,useMemo,useState} from 'react';
import {Alert,StyleSheet,Text,TouchableOpacity,View} from 'react-native';

import type {ConstructionLiftRepository} from '../../data/repositories/ConstructionLiftRepository';
import {liftDiagramLiftFrom,resetLiftStoneOffsets,withPreviewedStone,type LiftDiagramLift} from '../../domain/constructionLiftDiagram';
import {stoneEntry} from '../../domain/liftEntry';
import {calculateVolumeSnapshot,deriveLiftStatus,validateVolumeDimensions,type ConstructionLift,type LiftStoneOffsets,type LiftStonePosition} from '../../domain/wallConstructionLift';
import {formatCubicMetres} from '../../domain/walls';
import {AppButton,AppField,Feedback} from '../components/AppPrimitives';
import {ConstructionLiftDiagramView} from '../components/ConstructionLiftDiagramView';
import {DatePickerField} from '../components/DatePickerField';
import {LiftConcreteSum} from '../components/LiftConcreteSum';
import {emptyLiftVolumeForm,LiftVolumeCalculator,liftVolumeDimensionsFrom,liftVolumeFormFrom,type LiftVolumeForm} from '../components/LiftVolumeCalculator';
import {ParentContextHeader} from '../components/ParentContextHeader';
import {SaveContinueFooter} from '../components/SaveContinueFooter';
import {StonePlacementControls} from '../components/StonePlacementControls';
import {colors} from '../theme';

const today=()=>new Date().toISOString().slice(0,10);

/**
 * DEC-466. Stone only. No Ready Mix field appears here -- the concrete matrix phase is a separate,
 * dedicated screen reached only after this one is saved, so the two phases are never confused.
 */
export function StoneLiftEditorScreen({repository,liftId,trail,onBack,onContinueToConcrete}:{
  repository:ConstructionLiftRepository;liftId:string;trail:string[];onBack:()=>void;onContinueToConcrete:(liftId:string)=>void;
}){
  const[lift,setLift]=useState<ConstructionLift|null>(null);
  const[calculatorOn,setCalculatorOn]=useState(false);
  const[geometry,setGeometry]=useState<LiftVolumeForm>(emptyLiftVolumeForm());
  const[quantity,setQuantity]=useState('');
  const[manualOverride,setManualOverride]=useState(false);
  const[workDate,setWorkDate]=useState(today());
  const[notes,setNotes]=useState('');
  const[position,setPosition]=useState<LiftStonePosition|null>(null);
  const[offsets,setOffsets]=useState<LiftStoneOffsets|null>(null);
  const[busy,setBusy]=useState(false);
  const[error,setError]=useState<string|null>(null);
  const[saved,setSaved]=useState(false);
  const[dirty,setDirty]=useState(false);
  // A change made after saving is not saved yet: Save and Back return until it is (DEC-602).
  const savedAsShown=saved&&!dirty;

  const refresh=useCallback(async()=>{
    const found=await repository.getLift(liftId);
    if(!found)throw new Error('Lift was not found.');
    setLift(found);
    if(found.stonePhase.calculationSnapshot)setGeometry(liftVolumeFormFrom(found.stonePhase.calculationSnapshot));
    setCalculatorOn(!!found.stonePhase.calculationSnapshot);
    setQuantity(found.stonePhase.actualStoneQuantityM3==null?'':String(found.stonePhase.actualStoneQuantityM3));
    setManualOverride(found.stonePhase.manualOverride);
    setWorkDate(found.stonePhase.workDate??today());
    setNotes(found.stonePhase.notes);
    setPosition(found.stonePhase.position);
    setOffsets(found.stonePhase.offsets);
    setDirty(false);
  },[repository,liftId]);

  useEffect(()=>{void refresh().catch(cause=>setError(cause instanceof Error?cause.message:'Could not load this lift.'));},[refresh]);

  // Everything derived stays above the loading guard: a hook must never sit after an early return, or
  // the hook count changes between the loading render and the loaded one (DEC-469).
  const calculationDimensions=calculatorOn?liftVolumeDimensionsFrom(geometry):null;
  const calculationSnapshot=calculationDimensions?calculateVolumeSnapshot(calculationDimensions):lift?.stonePhase.calculationSnapshot??null;
  const calculatorReady=calculationDimensions!=null&&validateVolumeDimensions(calculationDimensions).length===0;
  const calculatedVolume=calculatorReady?calculateVolumeSnapshot(calculationDimensions).netVolumeM3:0;
  // The rocks as this form stands: the final quantity, or the calculator while no final is typed (DEC-602).
  const entry=stoneEntry(lift?.netLiftVolumeM3??0,quantity,calculatorReady?calculatedVolume:null);
  const{quantityM3:actualStoneQuantityM3,rocksM3,tooMuchRock}=entry;
  const rocksEntered=rocksM3!=null;

  // What the drawing shows is the lift as it stands in this form right now, not the last saved copy,
  // so the placement being dragged is always the one that will be saved. `withPreviewedStone`
  // re-derives the estimated concrete matrix from the previewed Stone, and the memo keeps typing in an
  // unrelated field (notes, date) from rebuilding the whole figure (DEC-469).
  const previewLift=useMemo(()=>lift?withPreviewedStone(liftDiagramLiftFrom(lift),{
    calculatedStoneVolumeM3:calculationDimensions?calculatedVolume:lift.stonePhase.calculatedStoneVolumeM3,
    actualStoneQuantityM3,stoneGeometry:calculationSnapshot,position,offsets,rocksEntered,
    status:deriveLiftStatus({stonePhase:{...lift.stonePhase,actualStoneQuantityM3,workDate:workDate||null},concretePhase:lift.concretePhase}),
  }):null,[lift,calculationDimensions,calculatedVolume,actualStoneQuantityM3,calculationSnapshot,position,offsets,workDate,rocksEntered]);

  if(!lift||!previewLift)return <View style={styles.screen}><Text style={styles.detail} accessibilityLiveRegion="polite">{error??'Loading…'}</Text></View>;

  const useCalculated=()=>{setQuantity(String(calculatedVolume));setManualOverride(false);setDirty(true);};
  const hasStone=(actualStoneQuantityM3??0)>0||calculatedVolume>0;

  async function save(continueNext:boolean){
    if(entry.issue){setError(entry.issue);return;}
    setBusy(true);setError(null);
    try{
      await repository.saveStonePhase(liftId,{
        calculationDimensions,actualStoneQuantityM3,manualOverride,workDate:workDate||null,
        position,offsets,notes,
      });
      setSaved(true);setDirty(false);
      if(continueNext)onContinueToConcrete(liftId);
    }catch(cause){setError(cause instanceof Error?cause.message:'The Stone phase could not be saved.');}
    finally{setBusy(false);}
  }

  /** Warn before abandoning unsaved changes, using RN's built-in Alert rather than adding a dialog dependency. */
  function goBack(){
    if(!dirty){onBack();return;}
    Alert.alert('Discard unsaved changes?','This Stone phase has changes that have not been saved.',[
      {text:'Keep Editing',style:'cancel'},
      {text:'Discard Changes',style:'destructive',onPress:onBack},
    ]);
  }

  return <View style={styles.screen}>
    <ParentContextHeader trail={[...trail,'Stone Phase']}/>
    <Text style={styles.title}>{lift.reference} · Stone Phase</Text>
    <Text style={styles.detail}>Lift structural volume {formatCubicMetres(lift.netLiftVolumeM3)}</Text>
    {error?<Feedback kind="error">{error}</Feedback>:null}
    {savedAsShown?<Feedback kind="success">Stone phase saved.</Feedback>:null}

    {!calculatorOn?<TouchableOpacity style={styles.add} onPress={()=>{setCalculatorOn(true);setDirty(true);}} accessibilityRole="button">
      <Text style={styles.addText}>Calculate Stone volume from dimensions</Text>
    </TouchableOpacity>:<LiftVolumeCalculator label="Stone calculator" helper="Length × lift height × average thickness, less deductions." value={geometry} onChange={value=>{setGeometry(value);setDirty(true);}} resultLabel="Net Stone volume"/>}
    {calculatorOn?<AppButton label={`Use Calculated ${formatCubicMetres(calculatedVolume)}`} tone="secondary" disabled={!calculatorReady} onPress={useCalculated}/>:null}

    <AppField label="Final Stone quantity (m³) *" value={quantity} onChangeText={value=>{setQuantity(value);setManualOverride(true);setDirty(true);}} keyboardType="decimal-pad"/>
    <Text style={styles.detail}>Enter the solid rock volume, without the air gaps.</Text>
    {entry.issue?<Text style={styles.issue} accessibilityLiveRegion="polite">{entry.issue}</Text>:null}
    {manualOverride?<Text style={styles.override}>Manual override -- differs from, or was entered without, the calculator.</Text>:null}

    <LiftConcreteSum netLiftVolumeM3={lift.netLiftVolumeM3} rocksM3={rocksM3}/>

    <ConstructionLiftDiagramView lift={previewLift} draggable={hasStone}
      caption="Placement only. Moving the Stone never changes its recorded volume or measured dimensions."
      onPlacementChange={placement=>{setPosition(placement.position);setOffsets(placement.offsets);setDirty(true);}}/>
    {hasStone?<StonePlacementControls lift={previewLift} position={position} offsets={offsets}
      onPosition={value=>{setPosition(value);setDirty(true);}}
      onOffsets={value=>{setOffsets(value);setDirty(true);}}
      onSwitchMode={detailed=>{setOffsets(detailed?resetLiftStoneOffsets(previewLift):null);setDirty(true);}}/>:null}

    <DatePickerField label="Stone work date" value={workDate} onChange={value=>{setWorkDate(value);setDirty(true);}}/>
    <AppField label="Notes" value={notes} onChangeText={value=>{setNotes(value);setDirty(true);}} multiline/>

    <SaveContinueFooter saveLabel="Save Stone Phase" busy={busy} disabled={actualStoneQuantityM3==null||tooMuchRock} onSave={()=>void save(false)}
      continueLabel={savedAsShown?'Continue to Concrete Matrix':undefined} onContinue={savedAsShown?()=>onContinueToConcrete(liftId):undefined}/>
    {!savedAsShown?<AppButton label="Back" tone="secondary" onPress={goBack}/>:null}
  </View>;
}

const styles=StyleSheet.create({
  screen:{gap:10,padding:14},
  title:{color:colors.ink,fontSize:17,fontWeight:'900'},
  detail:{color:colors.muted,fontSize:12,lineHeight:17},
  override:{color:colors.warning,fontSize:12,fontWeight:'800'},
  issue:{color:colors.danger,fontSize:12,fontWeight:'800',lineHeight:17},
  add:{minHeight:48,justifyContent:'center',borderWidth:1,borderStyle:'dashed',borderColor:colors.result,borderRadius:12,paddingHorizontal:14,backgroundColor:'#F4FBFA'},
  addText:{color:colors.resultDark,fontSize:14,fontWeight:'900'},
});
