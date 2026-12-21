import {StyleSheet,Text,TouchableOpacity,View} from 'react-native';
import {colors} from '../theme';

/**
 * Step D (D7). The Location filter of a list opened from a main project: "All locations", each location, then "Main project's
 * own records" last (options from `locationFilterOptions`). Same look as the Location filter of Project Load Records; the
 * choices wrap rather than overflow.
 */
export function LocationFilter({options,selectedId,onSelect}:{options:{id:string;label:string}[];selectedId:string;onSelect:(id:string)=>void}){
  if(!options.length)return null;
  return <View style={styles.field}><Text style={styles.label}>Location</Text><View style={styles.choices}>
    {options.map(option=><TouchableOpacity key={option.id||'all'} activeOpacity={.7} style={[styles.choice,selectedId===option.id&&styles.selected]} onPress={()=>onSelect(option.id)} accessibilityRole="button" accessibilityState={{selected:selectedId===option.id}}>
      <Text style={[styles.text,selectedId===option.id&&styles.textSelected]}>{option.label}</Text>
    </TouchableOpacity>)}
  </View></View>;
}

const styles=StyleSheet.create({
  field:{gap:6},
  label:{color:colors.ink,fontSize:13,fontWeight:'800'},
  choices:{flexDirection:'row',flexWrap:'wrap',gap:6},
  choice:{flexShrink:1,maxWidth:'100%',paddingHorizontal:12,paddingVertical:10,borderRadius:8,backgroundColor:'#EEEAE2',minHeight:44,justifyContent:'center'},
  selected:{backgroundColor:'#173F67'},
  text:{color:colors.muted,fontWeight:'800'},
  textSelected:{color:colors.background},
});
