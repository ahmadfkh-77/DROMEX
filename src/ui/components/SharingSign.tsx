import {useEffect,useState} from 'react';
import {StyleSheet,Text,TouchableOpacity,View} from 'react-native';

import {sharingSign,type SharingSign as Sign,type SharingState} from '../../domain/sharing';
import {useSharingView} from '../sharing';
import {colors} from '../theme';

const COLOURS={ok:{back:'#E5F3EC',text:'#1F6545',line:'#B9DCCA'},wait:{back:'#FFF3D8',text:'#7A4E0B',line:'#E3C681'},you:{back:'#FCE8E6',text:'#97190F',line:'#EBB9B4'}} as const;
export const signColours=(kind:Sign['kind'])=>COLOURS[kind];

/** The strip at the top of every page of a device that shares (DEC-734). Press it for the Sharing page. */
export function SharingBar({onOpen}:{onOpen:()=>void}){
  const view=useSharingView();
  return view?.shares?<Strip state={view} onOpen={onOpen}/>:null;
}
function Strip({state,onOpen}:{state:SharingState;onOpen:()=>void}){
  // "Waits for more than a day" becomes true without anything else happening.
  const[,look]=useState(0);
  useEffect(()=>{const timer=setInterval(()=>look(value=>value+1),600_000);return()=>clearInterval(timer);},[]);
  const sign=sharingSign(state,new Date()),colour=COLOURS[sign.kind];
  return <TouchableOpacity style={styles.bar} onPress={onOpen} accessibilityRole="button" accessibilityLabel={`Sharing: ${sign.text}. Open the Sharing page.`}>
    <Text style={styles.name}>DROMEX</Text>
    <View style={[styles.sign,{backgroundColor:colour.back,borderColor:colour.line}]}><Text style={[styles.signText,{color:colour.text}]} accessibilityLiveRegion="polite">{sign.text}</Text></View>
  </TouchableOpacity>;
}

const styles=StyleSheet.create({
  bar:{minHeight:48,flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingHorizontal:14,backgroundColor:colors.navy},
  name:{color:'#FFF8ED',fontSize:13,fontWeight:'900',letterSpacing:.6},
  sign:{borderRadius:99,borderWidth:1,paddingHorizontal:12,paddingVertical:4},
  signText:{fontSize:13,fontWeight:'900'},
});
