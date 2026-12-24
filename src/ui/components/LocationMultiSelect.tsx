import {useState} from 'react';
import {FlatList,Modal,SafeAreaView,StyleSheet,Text,TouchableOpacity,View} from 'react-native';

import {ALL_LOCATIONS_LABEL,locationFilterOptions,locationsSelectionLabel,normalizeLocationIds} from '../../domain/projectLoadRecords';
import type {ProjectFamily} from '../../domain/projectPlace';
import {colors} from '../theme';

/**
 * DEC-600. The Location drop-down of the Records screens (Load History, Fuel history) after a main project's "all
 * locations" choice: one tick box per location, then "Main project's own records" last. Tick one, several or none;
 * nothing ticked (or every box) is all locations. Ticks change only when Done is pressed. Same look as SearchableSelect.
 */
export function LocationMultiSelect({family,selectedIds,onChange,countOf}:{family:ProjectFamily;selectedIds:string[];onChange:(ids:string[])=>void;countOf?:(id:string)=>string|null}){
  const[open,setOpen]=useState(false);const[draft,setDraft]=useState<string[]>([]);
  const options=locationFilterOptions(family).filter(option=>option.id);
  const shown=locationsSelectionLabel(family,selectedIds);
  const ticked=normalizeLocationIds(family,draft);
  function show(){setDraft(normalizeLocationIds(family,selectedIds));setOpen(true);}
  function toggle(id:string){setDraft(current=>current.includes(id)?current.filter(value=>value!==id):[...current,id]);}
  function done(){onChange(normalizeLocationIds(family,draft));setOpen(false);}
  return <View style={styles.field}><Text style={styles.label}>Location</Text>
    <TouchableOpacity style={styles.control} onPress={show} accessibilityRole="button" accessibilityLabel={`Location: ${shown.label}`}><View style={styles.controlCopy}><Text style={styles.value} numberOfLines={2}>{shown.label}</Text><Text style={styles.detail} numberOfLines={1}>{shown.detail??(selectedIds.length?'Tap to change':'Nothing ticked shows every location')}</Text></View><Text style={styles.chevron}>⌄</Text></TouchableOpacity>
    <Modal visible={open} animationType="slide" presentationStyle="pageSheet" onRequestClose={()=>setOpen(false)}><SafeAreaView style={styles.modal}>
      <View style={styles.header}><View style={styles.flex}><Text style={styles.eyebrow}>{`${family.main.name} · ${ALL_LOCATIONS_LABEL}`.toUpperCase()}</Text><Text style={styles.title}>Location</Text></View><TouchableOpacity onPress={()=>setOpen(false)} style={styles.close} accessibilityRole="button"><Text style={styles.closeText}>Close</Text></TouchableOpacity></View>
      <FlatList data={options} keyExtractor={item=>item.id} contentContainerStyle={styles.list}
        ListHeaderComponent={<TickRow label={ALL_LOCATIONS_LABEL} detail="Clears the ticks below" on={!ticked.length} all onPress={()=>setDraft([])}/>}
        renderItem={({item})=><TickRow label={item.label} detail={countOf?.(item.id)??null} on={ticked.includes(item.id)} onPress={()=>toggle(item.id)}/>}/>
      <TouchableOpacity style={styles.done} onPress={done} accessibilityRole="button"><Text style={styles.doneText}>{ticked.length?`Done · ${ticked.length} selected`:'Done · all locations'}</Text></TouchableOpacity>
    </SafeAreaView></Modal>
  </View>;
}

function TickRow({label,detail,on,all,onPress}:{label:string;detail:string|null;on:boolean;all?:boolean;onPress:()=>void}){
  return <TouchableOpacity style={[styles.option,all&&styles.optionAll]} onPress={onPress} accessibilityRole="checkbox" accessibilityState={{checked:on}}>
    <View style={[styles.tick,on&&styles.tickOn]}>{on?<Text style={styles.tickMark}>✓</Text>:null}</View>
    <View style={styles.flex}><Text style={styles.optionTitle}>{label}</Text>{detail?<Text style={styles.optionDetail}>{detail}</Text>:null}</View>
  </TouchableOpacity>;
}

const styles=StyleSheet.create({
  field:{gap:6},flex:{flex:1},
  label:{color:colors.ink,fontSize:13,fontWeight:'800'},
  control:{minHeight:49,borderWidth:1,borderColor:colors.line,borderRadius:11,paddingHorizontal:13,paddingVertical:9,backgroundColor:'#FCFBF8',flexDirection:'row',alignItems:'center',gap:8},
  controlCopy:{flex:1},value:{color:colors.ink,fontSize:15,fontWeight:'700'},detail:{color:colors.muted,fontSize:11,marginTop:2},
  chevron:{color:colors.brandDark,fontSize:22,fontWeight:'900'},
  modal:{flex:1,backgroundColor:colors.background},
  header:{padding:20,flexDirection:'row',justifyContent:'space-between',alignItems:'center',gap:12},
  eyebrow:{color:colors.brand,fontSize:10,letterSpacing:1.2,fontWeight:'900'},title:{color:colors.ink,fontSize:26,fontWeight:'900'},
  close:{padding:10,backgroundColor:colors.surface,borderRadius:10},closeText:{color:colors.ink,fontWeight:'800'},
  list:{paddingHorizontal:20,paddingBottom:12,gap:9},
  option:{backgroundColor:colors.surface,borderRadius:12,padding:14,flexDirection:'row',alignItems:'center',gap:12,minHeight:52},
  optionAll:{backgroundColor:'#EAF0F6'},
  optionTitle:{color:colors.ink,fontSize:15,fontWeight:'800'},optionDetail:{color:colors.muted,fontSize:12,marginTop:3},
  tick:{width:24,height:24,borderRadius:6,borderWidth:2,borderColor:'#9FB0C2',backgroundColor:'#fff',alignItems:'center',justifyContent:'center'},
  tickOn:{backgroundColor:colors.navy,borderColor:colors.navy},tickMark:{color:'#fff',fontSize:15,fontWeight:'900'},
  done:{margin:20,marginTop:4,backgroundColor:colors.brand,borderRadius:12,paddingVertical:15,alignItems:'center'},
  doneText:{color:'#fff',fontSize:15,fontWeight:'900'},
});
