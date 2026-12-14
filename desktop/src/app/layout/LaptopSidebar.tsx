/** The wide window's navigation, in place of the phone's bottom bar. Same places, same actions. */
import {useEffect,useState} from 'react';
import {Image,Pressable,StyleSheet,Text,useWindowDimensions,View} from 'react-native';
import Svg,{Circle,Path} from 'react-native-svg';
import type {ProfileRepository} from '../../../../src/data/repositories/ProfileRepository';
import {colors} from '../../../../src/ui/theme';
import {contentWidth,isWide,sidebarWidth} from './model';

export const useLaptopWide=()=>isWide(useWindowDimensions().width);
export const laptopFrame={paddingLeft:sidebarWidth};
export const laptopContent={width:'100%' as const,maxWidth:contentWidth,alignSelf:'center' as const};

const paths={
  home:'M3 11l9-8 9 8M5 10v10h14V10',
  projects:'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  records:'M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7',
  create:'M12 5v14M5 12h14',
  more:'',
};

function Icon({name,color}:{name:keyof typeof paths;color:string}){
  return <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    {name==='more'?[5,12,19].map(x=><Circle key={x} cx={x} cy={12} r={1.4} fill={color}/>):<Path d={paths[name]}/>}
  </Svg>;
}

export function LaptopSidebar({screen,recordsActive,moreActive,profileRepository,onCreate,onHome,onProjects,onRecords,onMore}:{screen:string;recordsActive:boolean;moreActive:boolean;profileRepository:ProfileRepository;onCreate:()=>void;onHome:()=>void;onProjects:()=>void;onRecords:()=>void;onMore:()=>void}){
  const[logoUri,setLogoUri]=useState<string|null>(null);
  // Read again when the screen changes, so a new company logo shows without restarting.
  useEffect(()=>{let active=true;void profileRepository.getCompanySettings().then(settings=>{if(active)setLogoUri(settings.logoUri);}).catch(()=>{});return()=>{active=false;};},[profileRepository,screen]);
  const item=(name:'home'|'projects'|'records'|'more',label:string,selected:boolean,onPress:()=>void)=>
    <Pressable onPress={onPress} style={[styles.item,selected&&styles.itemOn]} accessibilityRole="button" accessibilityLabel={label} aria-current={selected?'page':undefined}>
      <Icon name={name} color={selected?colors.navy:colors.muted}/><Text style={[styles.label,selected&&styles.labelOn]}>{label}</Text>
    </Pressable>;
  return <View style={styles.bar} role="navigation" accessibilityLabel="Main">
    <View style={styles.brand}><Image source={logoUri?{uri:logoUri}:require('../../../../output/imagegen/dromex-logo-v2.png')} style={styles.logo} resizeMode="contain" accessibilityLabel="DROMEX"/><Text style={styles.eyebrow}>PLANT MANAGEMENT</Text></View>
    <Pressable onPress={onCreate} style={styles.create} accessibilityRole="button" accessibilityLabel="Create"><Icon name="create" color="#FFFFFF"/><Text style={styles.createText}>Create</Text></Pressable>
    {item('home','Home',screen==='home',onHome)}
    {item('projects','Projects',screen==='projects'||screen==='projectCommand',onProjects)}
    {item('records','Records',recordsActive,onRecords)}
    {item('more','More',moreActive,onMore)}
  </View>;
}

const styles=StyleSheet.create({
  bar:{position:'absolute',left:0,top:0,bottom:0,width:sidebarWidth,backgroundColor:'#FFFFFF',borderRightWidth:1,borderRightColor:colors.line,paddingHorizontal:14,paddingVertical:18,gap:6},
  brand:{alignItems:'center',marginBottom:12,gap:6},logo:{width:150,height:78},eyebrow:{color:colors.brand,fontWeight:'700',fontSize:11,letterSpacing:1.6},
  create:{minHeight:50,borderRadius:13,backgroundColor:colors.brand,flexDirection:'row',alignItems:'center',justifyContent:'center',gap:8,marginBottom:12},createText:{color:'#FFFFFF',fontWeight:'800',fontSize:16},
  item:{minHeight:48,flexDirection:'row',alignItems:'center',gap:12,paddingHorizontal:14,borderRadius:12,borderWidth:1,borderColor:'transparent'},
  itemOn:{backgroundColor:'#E8EFF6',borderColor:colors.navy},label:{color:colors.muted,fontWeight:'700',fontSize:15},labelOn:{color:colors.navy,fontWeight:'900'},
});
