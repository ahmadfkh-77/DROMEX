import {useState,type ReactNode} from 'react';
import {StyleSheet,Text,TouchableOpacity,View} from 'react-native';

import type {GroupHeading} from '../../domain/directoryGroups';
import {NO_GROUP_LABEL} from '../../domain/directoryGroups';
import {colors} from '../theme';

/** DEC-563. Small shared pieces of the directory screens. */

/**
 * A single choice that opens as a list inside the page or sheet. It is not a second Modal, which Android
 * nests unreliably inside a Focused Record Sheet.
 */
export function InlineSelect<T extends string>({label,options,selectedId,onSelect}:{label:string;options:readonly {id:T;label:string}[];selectedId:T;onSelect:(id:T)=>void}){
  const[open,setOpen]=useState(false);
  const selected=options.find(option=>option.id===selectedId);
  return <View>
    <Text style={styles.label}>{label}</Text>
    <TouchableOpacity style={styles.control} onPress={()=>setOpen(value=>!value)} accessibilityRole="button" accessibilityState={{expanded:open}} accessibilityLabel={`${label.replace(' *','')}: ${selected?.label??''}`}>
      <Text style={styles.value}>{selected?.label??''}</Text><Text style={styles.chevron}>{open?'⌃':'⌄'}</Text>
    </TouchableOpacity>
    {open?<View style={styles.drop} accessibilityRole="radiogroup">{options.map(option=>{const on=option.id===selectedId;return <TouchableOpacity key={option.id} style={[styles.dropRow,on&&styles.dropRowOn]} onPress={()=>{onSelect(option.id);setOpen(false);}} accessibilityRole="radio" accessibilityState={{checked:on}}>
      <Text style={styles.dropText}>{option.label}</Text><Text style={styles.dropMark}>{on?'✓':''}</Text>
    </TouchableOpacity>;})}</View>:null}
  </View>;
}

/** The Group field of a person, truck or machine form: No group plus the groups that fit the record. */
export function GroupField({groups,selectedId,onSelect}:{groups:readonly GroupHeading[];selectedId:string|null;onSelect:(id:string|null)=>void}){
  if(!groups.length)return null;
  return <InlineSelect label="Group" options={[...groups.map(group=>({id:group.id,label:group.name})),{id:'',label:NO_GROUP_LABEL}]} selectedId={selectedId??''} onSelect={id=>onSelect(id||null)}/>;
}

export function TickBox({on}:{on:boolean}){
  return <View style={[styles.box,on&&styles.boxOn]}><Text style={styles.boxMark}>{on?'✓':''}</Text></View>;
}

export function TickRow({title,detail,on,onPress,disabled=false,right}:{title:string;detail?:string;on:boolean;onPress:()=>void;disabled?:boolean;right?:ReactNode}){
  return <View style={styles.tick}>
    <TouchableOpacity style={styles.tickMain} onPress={onPress} disabled={disabled} accessibilityRole="checkbox" accessibilityState={{checked:on,disabled}} accessibilityLabel={detail?`${title}, ${detail}`:title}>
      <TickBox on={on}/>
      <View style={styles.flex}><Text style={styles.tickTitle}>{title}</Text>{detail?<Text style={styles.detail}>{detail}</Text>:null}</View>
    </TouchableOpacity>
    {right}
  </View>;
}

export function LinkButton({label,onPress,disabled=false,accessibilityLabel}:{label:string;onPress:()=>void;disabled?:boolean;accessibilityLabel?:string}){
  return <TouchableOpacity style={styles.link} onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={accessibilityLabel??label}><Text style={styles.linkText}>{label}</Text></TouchableOpacity>;
}

const styles=StyleSheet.create({
  flex:{flex:1,minWidth:0},
  label:{color:colors.ink,fontSize:13,fontWeight:'800',marginBottom:6},
  control:{minHeight:46,borderWidth:1,borderColor:colors.line,borderRadius:11,paddingHorizontal:13,backgroundColor:'#FCFBF8',flexDirection:'row',alignItems:'center',gap:8},
  value:{flex:1,color:colors.ink,fontSize:15,fontWeight:'700'},chevron:{color:colors.brandDark,fontSize:20,fontWeight:'900'},
  drop:{borderWidth:1,borderColor:colors.line,borderRadius:12,backgroundColor:colors.surface,marginTop:4,overflow:'hidden'},
  dropRow:{minHeight:48,paddingHorizontal:14,flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8,borderBottomWidth:1,borderBottomColor:'#EEE9DF'},
  dropRowOn:{backgroundColor:'#FBE9E4'},
  dropText:{flex:1,color:colors.ink,fontSize:14,fontWeight:'700'},dropMark:{color:colors.brandDark,fontSize:16,fontWeight:'900'},
  box:{width:28,height:28,borderRadius:7,borderWidth:2,borderColor:colors.navy,alignItems:'center',justifyContent:'center'},boxOn:{backgroundColor:colors.navy},boxMark:{color:'#FFFFFF',fontWeight:'900'},
  tick:{backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:12,paddingHorizontal:10,flexDirection:'row',alignItems:'center',gap:8},
  tickMain:{flex:1,minHeight:56,flexDirection:'row',alignItems:'center',gap:10,paddingVertical:7},
  tickTitle:{color:colors.ink,fontSize:14,fontWeight:'800'},detail:{color:colors.muted,fontSize:12,lineHeight:17},
  link:{minHeight:44,justifyContent:'center',paddingHorizontal:4},linkText:{color:colors.brandDark,fontSize:13,fontWeight:'900'},
});
