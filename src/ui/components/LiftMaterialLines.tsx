import {StyleSheet,Text} from 'react-native';

import {liftMaterialText} from '../../domain/liftEntry';
import {describeConcreteVariance,type ConstructionLift} from '../../domain/wallConstructionLift';
import {colors} from '../theme';
import {Feedback} from './AppPrimitives';

/** DEC-602. One lift's Stone and concrete in two lines, worded the same in the lifts list and the summary. */
export function LiftMaterialLines({lift}:{lift:ConstructionLift}){
  const {stone,concrete,issue,variance}=liftMaterialText(lift);
  return <>
    <Text style={styles.detail}>{stone}</Text>
    {issue?<Feedback kind="error">{issue}</Feedback>:null}
    <Text style={styles.detail}>{concrete}</Text>
    {variance?<Text style={[styles.detail,styles.variance,variance.direction!=='none'&&styles.differs]}>{describeConcreteVariance(variance)}</Text>:null}
  </>;
}

const styles=StyleSheet.create({
  detail:{color:colors.muted,fontSize:12,lineHeight:17},
  variance:{color:colors.success,fontWeight:'800'},
  differs:{color:colors.warning},
});
