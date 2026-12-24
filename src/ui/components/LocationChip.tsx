import {StyleSheet,Text,View} from 'react-native';
import {MAIN_OWN_RECORDS_LABEL} from '../../domain/projectPlace';
import {colors} from '../theme';

/** Step D (D2). Location tints of the approved mockup: locations take green, amber, navy in turn; own records the rust tint. */
const LOCATION_TONES=[{bg:'#E5F3EC',fg:colors.success},{bg:'#FFF4DC',fg:'#8A5300'},{bg:'#E8EDF3',fg:colors.navy}] as const;
const OWN_TONE={bg:'#F3E3DD',fg:colors.brandDark} as const;

/**
 * The location of a record on the whole view of a main project: its sub-project name, or "Main project's own records".
 * `index` is the location's place in project order (it picks the tint). The text wraps rather than overflowing.
 */
export function LocationChip({label,index}:{label:string;index:number}){
  const tone=label===MAIN_OWN_RECORDS_LABEL||index<0?OWN_TONE:LOCATION_TONES[index%LOCATION_TONES.length]!;
  return <View style={[styles.chip,{backgroundColor:tone.bg}]} accessibilityLabel={`Location: ${label}`}><Text style={[styles.text,{color:tone.fg}]}>{label}</Text></View>;
}

const styles=StyleSheet.create({
  chip:{alignSelf:'flex-start',flexShrink:1,maxWidth:'100%',borderRadius:999,paddingHorizontal:9,paddingVertical:3},
  text:{fontSize:11,fontWeight:'900',flexShrink:1},
});
