import {StyleSheet,Text,View} from 'react-native';

import {concreteNeededM3,validateRocksAgainstLift} from '../../domain/wallConstructionLift';
import {formatCubicMetres} from '../../domain/walls';
import {colors,radius} from '../theme';
import {Feedback} from './AppPrimitives';

/**
 * DEC-602. "Lift volume − Rocks = Concrete needed", shown the same way while the rocks are typed, on
 * the concrete screen, and while a lift's volume is corrected. `rocksM3` is the domain's rocksUsedM3
 * figure, or null while nothing readable has been entered. Too much rock is explained, never clamped.
 */
export function LiftConcreteSum({netLiftVolumeM3,rocksM3}:{netLiftVolumeM3:number;rocksM3:number|null}){
  const ready=rocksM3!=null&&Number.isFinite(netLiftVolumeM3);
  const issue=ready?validateRocksAgainstLift(netLiftVolumeM3,rocksM3)[0]:undefined;
  const volume=Number.isFinite(netLiftVolumeM3)?formatCubicMetres(netLiftVolumeM3):'Not calculated';
  const rocks=rocksM3==null?'Not entered':formatCubicMetres(rocksM3);
  const needed=!ready?'Not calculated':issue?'Not possible':formatCubicMetres(concreteNeededM3({netLiftVolumeM3,stonePhase:{actualStoneQuantityM3:rocksM3,calculatedStoneVolumeM3:0}}));
  return <View style={styles.wrap}>
    <Text style={styles.title}>Lift volume − Rocks = Concrete needed</Text>
    <View style={styles.results} accessible accessibilityLiveRegion="polite" accessibilityLabel={`Lift volume ${volume}, minus rocks ${rocks}, concrete needed ${needed}`}>
      <View style={styles.result}><Text style={styles.label}>Lift volume</Text><Text style={styles.value}>{volume}</Text></View>
      <View style={styles.result}><Text style={styles.label}>− Rocks</Text><Text style={styles.value}>{rocks}</Text></View>
      <View style={[styles.result,styles.strong]}><Text style={[styles.label,styles.strongLabel]}>= Concrete needed</Text><Text style={[styles.value,styles.strongValue]}>{needed}</Text></View>
    </View>
    {issue?<Feedback kind="error">{issue}</Feedback>:null}
  </View>;
}

const styles=StyleSheet.create({
  wrap:{gap:8,borderWidth:1,borderColor:'#B9E3E0',borderRadius:radius.md,padding:13,backgroundColor:'#F4FBFA'},
  title:{color:colors.resultDark,fontSize:13,fontWeight:'900'},
  results:{flexDirection:'row',flexWrap:'wrap',gap:6},
  result:{flexGrow:1,flexBasis:'30%',minWidth:92,borderRadius:10,paddingHorizontal:10,paddingVertical:8,backgroundColor:colors.surface},
  strong:{backgroundColor:colors.result},
  label:{color:colors.muted,fontSize:11,fontWeight:'800'},
  strongLabel:{color:'#E3F6F4'},
  value:{color:colors.ink,fontSize:14,fontWeight:'900',fontVariant:['tabular-nums']},
  strongValue:{color:'#FFFFFF'},
});
