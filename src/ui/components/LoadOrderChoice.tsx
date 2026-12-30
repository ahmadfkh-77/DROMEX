import {StyleSheet,Text,TouchableOpacity,View} from 'react-native';

import type {LoadOrder} from '../../domain/loadOrder';
import {colors} from '../theme';

/** OQ-213. By date or by load number, and in Load History also the other way round. The approved design is output/load-order-mockup.html. */
export function LoadOrderChoice({order,onChange,turns=false}:{order:LoadOrder;onChange:(change:Partial<LoadOrder>)=>void;/** Offers oldest first too. */turns?:boolean}){
  const said=order.oldestFirst?'Oldest first':'Newest first';
  return <View style={styles.all}>
    <View style={styles.segment}>{([['date','By date'],['number','By load number']] as const).map(([by,label])=>{
      const selected=order.by===by;
      return <TouchableOpacity key={by} activeOpacity={.7} style={[styles.choice,selected&&styles.selected]} onPress={()=>onChange({by})} accessibilityRole="button" accessibilityState={{selected}} accessibilityLabel={`Order of the loads: ${label}`}><Text style={[styles.text,selected&&styles.textSelected]}>{label}</Text></TouchableOpacity>;
    })}</View>
    {turns?<TouchableOpacity activeOpacity={.7} style={styles.turn} onPress={()=>onChange({oldestFirst:!order.oldestFirst})} accessibilityRole="button" accessibilityLabel={`${said}. Turn the list around`}><Text style={styles.turnText}>{`${said} ${order.oldestFirst?'↑':'↓'} (tap to turn around)`}</Text></TouchableOpacity>:null}
  </View>;
}
/** On a load that was entered on another day than its own date. */
export function EnteredOn({text}:{text:string|null}){return text?<View style={styles.entered}><Text style={styles.enteredText}>{text}</Text></View>:null;}

const styles=StyleSheet.create({
  all:{gap:12},
  segment:{flexDirection:'row',backgroundColor:'#EEEAE2',borderRadius:11,padding:4,gap:4},
  choice:{flexGrow:1,minHeight:44,paddingHorizontal:16,borderRadius:8,alignItems:'center',justifyContent:'center'},selected:{backgroundColor:colors.navy},
  text:{color:'#5A6671',fontSize:14,fontWeight:'800'},textSelected:{color:colors.background},
  turn:{minHeight:48,borderWidth:1,borderColor:colors.navy,borderRadius:13,backgroundColor:colors.surface,alignItems:'center',justifyContent:'center',paddingHorizontal:14},turnText:{color:colors.navy,fontSize:14,fontWeight:'800'},
  entered:{alignSelf:'flex-start',marginTop:2,borderWidth:1,borderColor:'#E3C681',borderRadius:999,backgroundColor:'#FFF3D8',paddingHorizontal:8,paddingVertical:1},enteredText:{color:'#714A08',fontSize:12,fontWeight:'700'},
});
