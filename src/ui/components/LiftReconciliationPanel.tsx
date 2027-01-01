import {StyleSheet,Text,View} from 'react-native';

import {liftTotalsText} from '../../domain/liftEntry';
import type {LiftReconciliation} from '../../domain/wallConstructionLift';
import {formatCubicMetres} from '../../domain/walls';
import {colors,radius} from '../theme';
import {Feedback,MetricCard} from './AppPrimitives';

/**
 * DEC-466. The one place every foundation/wall total is shown together -- never hidden, never
 * silently clamped. Used by both the Foundation and Wall Overview/Summary screens.
 */
export function LiftReconciliationPanel({netVolumeM3,reconciliation}:{netVolumeM3:number;reconciliation:LiftReconciliation}){
  const notes=liftTotalsText(reconciliation);
  return <View style={styles.wrap}>
    <Text style={styles.explainer}>
      The envelope is the space this foundation or wall occupies. Allocated is how much of it the lifts
      account for, and remaining is what is not yet assigned to a lift. Stone and concrete below are
      recorded per lift, never taken from the envelope. Concrete needed is a lift's volume less its Stone.
    </Text>
    <View style={styles.metrics}>
      <MetricCard label="Structural envelope" value={formatCubicMetres(netVolumeM3)} accent/>
      <MetricCard label="Allocated to lifts" value={formatCubicMetres(reconciliation.totalAllocatedLiftVolumeM3)}/>
      <MetricCard label="Remaining unallocated" value={formatCubicMetres(reconciliation.remainingUnallocatedVolumeM3)} result={!reconciliation.overAllocated}/>
    </View>
    {reconciliation.overAllocated?<Feedback kind="error">Lifts allocate {formatCubicMetres(reconciliation.overAllocationM3)} more than the structural envelope. Correct a lift's geometry.</Feedback>:null}
    <View style={styles.metrics}>
      <MetricCard label="Stone calculated" value={formatCubicMetres(reconciliation.totalCalculatedStoneM3)}/>
      <MetricCard label="Stone used" value={formatCubicMetres(reconciliation.totalRocksUsedM3)}/>
    </View>
    <View style={styles.metrics}>
      <MetricCard label="Concrete needed (lifts with Stone recorded)" value={formatCubicMetres(reconciliation.totalEstimatedConcreteM3)}/>
      <MetricCard label="Ready Mix actual" value={formatCubicMetres(reconciliation.totalActualReadyMixM3)}/>
    </View>
    {notes.tooMuchRock?<Feedback kind="error">{notes.tooMuchRock}</Feedback>:null}
    {notes.withoutRocks?<Text style={styles.explainer}>{notes.withoutRocks}</Text>:null}
    {notes.stillToPour?<Text style={styles.variance}>{notes.stillToPour}</Text>:null}
    {notes.poured?<Text style={styles.variance}>{notes.poured}</Text>:null}
  </View>;
}

const styles=StyleSheet.create({
  wrap:{gap:8},
  explainer:{color:colors.muted,fontSize:12,lineHeight:17},
  metrics:{flexDirection:'row',flexWrap:'wrap',gap:8},
  variance:{color:colors.ink,fontSize:12,fontWeight:'800',borderRadius:radius.sm,padding:8,backgroundColor:colors.surface},
});
