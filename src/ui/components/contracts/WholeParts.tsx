import type {ReactNode} from 'react';
import {StyleSheet,Text,TouchableOpacity,View} from 'react-native';

import type {WholeCard} from '../../../data/repositories/WholeTargetRepository';
import type {WholeFigures,WholeMember} from '../../../domain/wholeTargets';
import {colors} from '../../theme';
import {contractAmount,contractDay,contractUsd} from './ContractParts';

/** DEC-586 (step C mockup). Shared pieces of the whole-project target screens. Figures come from the domain; these only format. */
export const percentText=(value:number)=>`${value.toFixed(1)}%`;

/** A navy section bar, closed by default. */
export function Fold({title,hint,open,onToggle}:{title:string;hint:string;open:boolean;onToggle:()=>void}){
  return <TouchableOpacity style={styles.fold} onPress={onToggle} accessibilityRole="button" accessibilityState={{expanded:open}}>
    <View style={styles.flex}><Text style={styles.foldTitle}>{title}</Text><Text style={styles.foldHint}>{hint}</Text></View><Text style={styles.foldMark}>{open?'×':'+'}</Text>
  </TouchableOpacity>;
}

/** A card with a title row that opens it. */
export function CardFold({title,hint,pill,warn=false,open,onToggle,children}:{title:string;hint:string;pill?:string;warn?:boolean;open:boolean;onToggle:()=>void;children:ReactNode}){
  return <View style={[styles.card,warn&&styles.cardNear]}>
    <TouchableOpacity style={styles.head} onPress={onToggle} accessibilityRole="button" accessibilityState={{expanded:open}}>
      <View style={styles.flex}><Text style={styles.title}>{title}</Text><Text style={styles.small}>{hint}</Text></View>
      {pill?<Text style={[styles.pill,warn&&styles.pillNear]}>{pill}</Text>:null}<Text style={styles.mark}>{open?'×':'+'}</Text>
    </TouchableOpacity>
    {open?children:null}
  </View>;
}

export function Bar({percent,near}:{percent:number;near:boolean}){
  return <View style={styles.bar} accessibilityRole="progressbar" accessibilityLabel={`${percentText(percent)} used`}>
    <View style={[styles.barFill,near&&styles.barNear,{width:`${Math.min(100,Math.max(0,percent))}%`}]}/><View style={styles.barMark}/>
  </View>;
}

export function Figures({items}:{items:{label:string;value:string;sub?:string}[]}){
  return <View style={styles.figures}>{items.map(item=><View key={item.label} style={styles.figure}><Text style={styles.figureLabel}>{item.label.toUpperCase()}</Text><Text style={styles.figureValue}>{item.value}</Text>{item.sub?<Text style={styles.figureSub}>{item.sub}</Text>:null}</View>)}</View>;
}
export const targetFigures=(allowed:number,used:number,unit:string,overBy=0)=>[
  {label:'Allowed',value:`${contractAmount(allowed)} ${unit}`},{label:'Used',value:`${contractAmount(used)} ${unit}`},
  overBy>0?{label:'Over by',value:`${contractAmount(overBy)} ${unit}`}:{label:'Remaining',value:`${contractAmount(Math.max(0,allowed-used))} ${unit}`},
];

export function Row({label,value,strong=false}:{label:string;value:string;strong?:boolean}){
  return <View style={styles.row}><Text style={[styles.rowLabel,strong&&styles.rowStrong]}>{label}</Text><Text style={styles.rowValue}>{value}</Text></View>;
}

export function Note({tone,children}:{tone:'quiet'|'amber'|'red';children:ReactNode}){
  return <Text style={[styles.note,tone==='quiet'?styles.quiet:tone==='amber'?styles.amber:styles.red]}>{children}</Text>;
}

const warningWords=(value:WholeMember,unit:string)=>value.warning==='near'?`90% of the target is used. ${contractAmount(value.remaining)} ${unit} left.`
  :value.warning==='full'?`The target quantity is reached. 0 ${unit} left.`:`Over target by ${contractAmount(value.overBy)} ${unit}.`;
/** DEC-588. A member's amount in words: "60 t used" for the General target (it has no limit), "40 of 500 t" otherwise. */
export const memberAmount=(member:WholeMember,unit:string)=>member.usedOnly?`${contractAmount(member.used)} ${unit} used`:`${contractAmount(member.used)} of ${contractAmount(member.quantity)} ${unit}`;

/** One sub-project inside a whole-project card: its own bar, figures and 90% and 100% warning. General shows only what it used. */
export function MemberLine({member,unit}:{member:WholeMember;unit:string}){
  if(member.usedOnly)return <View style={styles.loc}><View style={styles.row}><Text style={styles.rowStrong}>{member.label}</Text><Text style={styles.rowValue}>{contractAmount(member.used)} {unit} used</Text></View></View>;
  return <View style={styles.loc}>
    <View style={styles.row}><Text style={styles.rowStrong}>{member.label}</Text><Text style={styles.small}>{contractAmount(member.used)} of {contractAmount(member.quantity)} {unit} · {percentText(member.percentUsed)}{member.status==='complete'?` · Finished${member.completedOn?` ${contractDay(member.completedOn)}`:''}`:''}</Text></View>
    <Bar percent={member.percentUsed} near={member.warning!=='none'}/>
    {member.fromGeneral?<Text style={styles.small}>{contractAmount(member.fromGeneral)} {unit} from General</Text>:null}
    {member.warning!=='none'?<Note tone={member.warning==='over'?'red':'amber'}>{warningWords(member,unit)}</Note>:null}
  </View>;
}

/** Values at each sub-project's own price; the Unpriced ones are named and the unassigned part has none. */
export function MoneyBlock({figures,unit}:{figures:WholeFigures;unit:string}){
  const{money,members}=figures;
  if(!money)return <View style={styles.loc}><Text style={styles.small}>No price at any sub-project, so no money figures.</Text></View>;
  return <View style={styles.loc}>
    {members.map(value=><Row key={value.itemId} label={value.unitPriceUsd===null?value.label:`${value.label} · ${contractUsd(value.unitPriceUsd)} / ${unit}`} value={value.valueUsd===null?'Unpriced':value.usedOnly?`${contractUsd(value.valueUsedUsd!)} used`:`${contractUsd(value.valueUsedUsd!)} of ${contractUsd(value.valueUsd)}`}/>)}
    <Row label={money.unpriced.length?'Value used, priced sub-projects':'Value used'} strong value={`${contractUsd(money.valueUsedUsd)} of ${contractUsd(money.valueUsd)}`}/>
    {money.unpriced.map(value=>{const member=members.find(entry=>entry.itemId===value.itemId);return <Text key={value.itemId} style={styles.small}>{value.label} is Unpriced: its {member?memberAmount(member,unit):`${contractAmount(value.used)} ${unit}`} are not in the money figures.</Text>;})}
    {figures.unassigned>0?<Text style={styles.small}>The unassigned {contractAmount(figures.unassigned)} {unit} has no price.</Text>:null}
  </View>;
}

export const needsLook=(figures:WholeFigures)=>figures.warning!=='none'||figures.attention.length>0;
export const attentionWords=(figures:WholeFigures)=>figures.attention.map(value=>`${value.label} ${value.warning==='near'?'near limit':value.warning==='full'?'reached':'over target'}`).join(', ');
export function wholePill({whole,figures}:WholeCard){
  if(whole.status==='complete')return 'Finished';
  const percent=percentText(figures.percentUsed);
  return figures.warning==='near'?`${percent} · near limit`:figures.warning==='full'?`${percent} · at the limit`:figures.warning==='over'?'Over target':percent;
}

export const styles=StyleSheet.create({
  flex:{flex:1,minWidth:0},
  fold:{backgroundColor:colors.navy,borderRadius:13,minHeight:56,paddingHorizontal:14,paddingVertical:10,flexDirection:'row',alignItems:'center',gap:10},
  foldTitle:{color:'#FFF',fontSize:15,fontWeight:'800'},
  foldHint:{color:'#D5E4EF',fontSize:12},
  foldMark:{color:'#FFF',fontSize:22,fontWeight:'800',width:22,textAlign:'center'},
  card:{backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:16,padding:14,gap:10},
  cardNear:{borderColor:'#EFC979'},
  head:{flexDirection:'row',alignItems:'center',gap:8,minHeight:44},
  title:{color:colors.ink,fontSize:16,fontWeight:'800'},
  small:{color:colors.muted,fontSize:12,lineHeight:17,flexShrink:1},
  pill:{fontSize:11,fontWeight:'800',paddingHorizontal:9,paddingVertical:4,borderRadius:999,overflow:'hidden',backgroundColor:'#E8EDF3',color:colors.navy},
  pillNear:{backgroundColor:'#FFF4DC',color:'#8A5300'},
  mark:{color:colors.navy,fontSize:22,fontWeight:'800',width:22,textAlign:'center'},
  bar:{height:12,borderRadius:99,backgroundColor:'#ECE7DD',overflow:'hidden',position:'relative'},
  barFill:{position:'absolute',left:0,top:0,bottom:0,borderRadius:99,backgroundColor:colors.navy},
  barNear:{backgroundColor:'#C98A1A'},
  barMark:{position:'absolute',left:'90%',top:0,bottom:0,width:2,backgroundColor:colors.ink,opacity:.45},
  figures:{flexDirection:'row',gap:6},
  figure:{flex:1,minWidth:0,borderRadius:10,paddingVertical:8,paddingHorizontal:4,backgroundColor:colors.background,alignItems:'center'},
  figureLabel:{color:colors.muted,fontSize:10.5,fontWeight:'800',letterSpacing:.6},
  figureValue:{color:colors.navy,fontSize:15,fontWeight:'800',textAlign:'center'},
  figureSub:{color:colors.muted,fontSize:12,textAlign:'center'},
  row:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',gap:8},
  rowLabel:{color:colors.ink,fontSize:13,flexShrink:1},
  rowStrong:{color:colors.ink,fontSize:13,fontWeight:'800'},
  rowValue:{color:colors.ink,fontSize:13,fontWeight:'800',textAlign:'right',flexShrink:1},
  loc:{borderTopWidth:1,borderTopColor:'#EEE9DF',paddingTop:8,gap:5},
  note:{borderWidth:1,borderRadius:12,padding:10,fontSize:13,lineHeight:19,overflow:'hidden'},
  quiet:{backgroundColor:'#EEF2F6',borderColor:'#D3DDE7',color:'#24384D'},
  amber:{backgroundColor:'#FFF4DC',borderColor:'#EFC979',color:'#5E3A00'},
  red:{backgroundColor:'#FDECEA',borderColor:'#F0ABA4',color:'#6E120B'},
  groupLabel:{color:colors.navy,fontSize:12,fontWeight:'900',letterSpacing:1.2},
  history:{paddingVertical:8,borderTopWidth:1,borderTopColor:'#EEE9DF',gap:2},
  tick:{minHeight:56,flexDirection:'row',alignItems:'center',gap:10,borderWidth:1,borderColor:colors.line,borderRadius:12,paddingHorizontal:10,paddingVertical:7,backgroundColor:colors.surface},
  box:{width:28,height:28,borderRadius:7,borderWidth:2,borderColor:colors.navy,alignItems:'center',justifyContent:'center'},
  boxOn:{backgroundColor:colors.navy},
  boxTick:{color:'#FFF',fontWeight:'900'},
  radio:{width:22,height:22,borderRadius:11,borderWidth:2,borderColor:colors.navy,alignItems:'center',justifyContent:'center'},
  radioDot:{width:10,height:10,borderRadius:5,backgroundColor:colors.navy},
  mode:{borderWidth:2,borderColor:'#E1DBCF',borderRadius:14,padding:10,gap:8,backgroundColor:colors.surface},
  modeOn:{borderColor:colors.navy,backgroundColor:'#F1F5FA'},
});
