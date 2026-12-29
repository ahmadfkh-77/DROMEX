import {useEffect,useRef,useState,useSyncExternalStore,type ReactNode} from 'react';
import {Image,Modal,Platform,SafeAreaView,ScrollView,StatusBar,StyleSheet,Text,TextInput,TouchableOpacity,View} from 'react-native';
import Svg,{Path} from 'react-native-svg';

import {chooseHint,problemText,secretName,triesText,type SecretProblem} from '../../domain/screenLock';
import type {AccountSession} from '../../services/account/AccountSession';
import type {ScreenLock} from '../../services/account/ScreenLock';
import {AppButton} from '../components/AppPrimitives';
import {TestAppLine} from '../components/TestAppLine';
import {topInset} from '../statusBarInset';
import {colors} from '../theme';
import {SignInFirst} from './AccountScreen';

/** DEC-739. DROMEX asks for a PIN or password each time it is opened. The approved design is output/screen-lock-mockup.html. */

const LOGO=require('../../../output/imagegen/dromex-logo-v2.png');
const PIN=6;

/** The page that stands in the place of the app until it is open. */
export function LockPage({lock,session}:{lock:ScreenLock;session:AccountSession}){
  const state=useSyncExternalStore(lock.subscribe,()=>lock.state);
  if(state==='open')return null;
  if(state==='sign_in')return <SignInFirst session={session} account={session.current} because={lock.because} onBack={lock.because==='pin_forgotten'?()=>lock.forgotten(false):undefined}/>;
  return <SafeAreaView style={styles.screen}><StatusBar barStyle="dark-content" backgroundColor={colors.background}/><TestAppLine/>
    <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
      <Image source={LOGO} resizeMode="contain" accessibilityLabel="DROMEX" style={styles.logo}/>
      {state==='choose'?<Choose lock={lock}/>:state==='finger'?<OfferFinger lock={lock}/>:<Locked lock={lock}/>}
    </ScrollView>
  </SafeAreaView>;
}

/**
 * The same page above the pages that are open, so that nothing half typed is lost. In a window of its own, because the lists
 * and small windows of the app are such windows too, and would stand above a mere page.
 */
export function LockOver({lock,session}:{lock:ScreenLock;session:AccountSession}){
  return <Modal visible animationType="none" statusBarTranslucent onRequestClose={()=>{/* The Back button of the phone does not open it. */}}><LockPage lock={lock} session={session}/></Modal>;
}

function Choose({lock}:{lock:ScreenLock}){
  const[first,setFirst]=useState<string|null>(null);const[problem,setProblem]=useState<SecretProblem|'not_the_same'|'not_saved'|null>(null);
  const name=secretName(lock.word),again=first!==null;
  async function typed(secret:string){
    if(!again){
      const wrong=lock.problem(secret);setProblem(wrong);if(!wrong)setFirst(secret);
      return;
    }
    const failed=secret===first?await lock.choose(secret):'not_the_same';
    if(failed){setFirst(null);setProblem(failed);}
  }
  return <>
    <Title>{again?`Type the same ${name} again`:`Choose a ${name} for DROMEX`}</Title>
    <Text style={styles.body}>{again?'So that we know there is no typing mistake.':chooseHint(lock.word)}</Text>
    {problem?<Said kind="stop">{problemText(problem,lock.word)}</Said>:null}
    <Secret key={again?'again':'first'} lock={lock} label={again?`The same ${name} again`:`New ${name}`} button={again?'Save':'Continue'} onTyped={typed}/>
  </>;
}

function OfferFinger({lock}:{lock:ScreenLock}){
  const[busy,setBusy]=useState(false);const[failed,setFailed]=useState(false);
  async function use(){setBusy(true);setFailed(false);const worked=await lock.withFinger(true);setBusy(false);setFailed(!worked);}
  return <>
    <Title>Open with your fingerprint too?</Title>
    <Text style={styles.body}>It is faster. The PIN always works as well, for example with dirty hands or gloves.</Text>
    <View style={styles.large}><FingerPicture size={92}/></View>
    {failed?<Said kind="warn">That did not work. Try again, or use only the PIN.</Said>:null}
    <AppButton label="Use my fingerprint" busy={busy} onPress={()=>void use()}/>
    <AppButton label="Only the PIN" tone="secondary" disabled={busy} onPress={()=>void lock.withFinger(false)}/>
  </>;
}

function Locked({lock}:{lock:ScreenLock}){
  const[tried,setTried]=useState(false);const[changed,setChanged]=useState(false);
  const wrong=useSyncExternalStore(lock.subscribe,()=>lock.wrong),wait=useWait(lock);
  const finger=useSyncExternalStore(lock.subscribe,()=>lock.finger);
  const name=secretName(lock.word),phone=lock.word==='phone';
  const byFinger=()=>void lock.byFinger().then(result=>setChanged(result==='changed'));
  const asked=useRef(false);
  // Asked for once by itself, as on other apps; after that only when it is tapped.
  useEffect(()=>{if(finger&&!asked.current){asked.current=true;byFinger();}},[finger]);
  // Before the first try the page says nothing about earlier ones, unless they count now.
  const said=tried||wait>0||wrong>=5?triesText(wrong,wait,lock.word):null;
  return <>
    <Title>{phone?'Type your PIN':'DROMEX is locked'}</Title>
    {said?<Said kind={wait>0||wrong>=5?'warn':'stop'}>{said}</Said>:null}
    {changed?<Said kind="warn">The fingerprints of this phone were changed. Type your PIN.</Said>:null}
    <Secret lock={lock} label="Password for this laptop" button="Open" disabled={wait>0} onFinger={finger?byFinger:undefined} onTyped={async secret=>{if(await lock.open(secret)==='wrong')setTried(true);}}/>
    <TouchableOpacity accessibilityRole="button" style={styles.link} onPress={()=>lock.forgotten(true)}><Text style={styles.linkText}>{`Forgot the ${name}?`}</Text></TouchableOpacity>
  </>;
}

/** Milliseconds until the next try, looked at again each second while there are any. */
function useWait(lock:ScreenLock):number{
  const[wait,setWait]=useState(lock.wait);
  const wrong=useSyncExternalStore(lock.subscribe,()=>lock.wrong);
  useEffect(()=>{
    setWait(lock.wait);if(lock.wait===0)return;
    const timer=setInterval(()=>{setWait(lock.wait);if(lock.wait===0)clearInterval(timer);},1000);
    return()=>clearInterval(timer);
  },[lock,wrong]);
  return wait;
}

type SecretProps={lock:ScreenLock;label:string;button:string;disabled?:boolean;onFinger?:()=>void;onTyped:(secret:string)=>Promise<void>};
function Secret(props:SecretProps){return props.lock.word==='phone'?<PinPad {...props}/>:<PasswordForm {...props}/>;}

function Key({off,label,name,onPress,small=false,children}:{off:boolean;label?:string;name?:string;onPress:()=>void;small?:boolean;children?:ReactNode}){
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={name??label} accessibilityState={{disabled:off}} disabled={off} style={styles.key} onPress={onPress}>{children??<Text style={small?styles.keySmall:styles.keyText}>{label}</Text>}</TouchableOpacity>;
}
/** Large keys of the app's own: easier to hit than the keyboard, and no keyboard learns the PIN. */
function PinPad({disabled=false,onFinger,onTyped}:SecretProps){
  const[pin,setPin]=useState('');const[busy,setBusy]=useState(false);const typed=useRef('');
  const show=(next:string)=>{typed.current=next;setPin(next);};
  const still=useRef(true);useEffect(()=>{still.current=true;return()=>{still.current=false;};},[]);
  async function press(digit:string){
    if(typed.current.length>=PIN)return;
    const next=typed.current+digit;show(next);
    if(next.length<PIN)return;
    setBusy(true);
    // The sixth dot is seen before the answer comes.
    await new Promise(done=>setTimeout(done,60));
    await onTyped(next);
    if(still.current){show('');setBusy(false);}
  }
  const off=disabled||busy;
  return <>
    <View accessible accessibilityLabel={`${pin.length} of ${PIN} numbers typed`} style={styles.dots}>{Array.from({length:PIN},(_,index)=><View key={index} style={[styles.dot,index<pin.length&&styles.dotOn]}/>)}</View>
    <View style={[styles.pad,disabled&&styles.off]}>
      {[['1','2','3'],['4','5','6'],['7','8','9']].map(row=><View key={row[0]} style={styles.row}>{row.map(digit=><Key off={off} key={digit} label={digit} onPress={()=>void press(digit)}/>)}</View>)}
      <View style={styles.row}>{onFinger?<Key off={off} name="Fingerprint" onPress={onFinger}><FingerPicture size={32}/></Key>:<View style={styles.noKey}/>}<Key off={off} label="0" onPress={()=>void press('0')}/><Key off={off} label="Delete" small onPress={()=>show(typed.current.slice(0,-1))}/></View>
    </View>
  </>;
}

function PasswordForm({label,button,disabled=false,onTyped}:SecretProps){
  const[secret,setSecret]=useState('');const[shown,setShown]=useState(false);const[busy,setBusy]=useState(false);
  const still=useRef(true);useEffect(()=>{still.current=true;return()=>{still.current=false;};},[]);
  async function send(){
    if(!secret||busy||disabled)return;
    setBusy(true);await onTyped(secret);
    if(still.current){setSecret('');setBusy(false);}
  }
  return <>
    <View style={styles.field}><Text style={styles.label}>{label}</Text><View style={styles.password}>
      <TextInput autoFocus style={styles.input} value={secret} onChangeText={setSecret} onSubmitEditing={()=>void send()} blurOnSubmit={false} secureTextEntry={!shown} autoCapitalize="none" autoCorrect={false} spellCheck={false} autoComplete="off" maxLength={200} accessibilityLabel={label}/>
      <TouchableOpacity style={styles.show} onPress={()=>setShown(!shown)} accessibilityRole="button" accessibilityLabel={`${shown?'Hide':'Show'} ${label}`}><Text style={styles.showText}>{shown?'Hide':'Show'}</Text></TouchableOpacity>
    </View></View>
    <AppButton label={button} busy={busy} disabled={disabled} onPress={()=>void send()}/>
  </>;
}

const Title=({children}:{children:string})=><Text accessibilityRole="header" style={styles.title}>{children}</Text>;
const Said=({kind,children}:{kind:'stop'|'warn';children:string})=><Text accessibilityLiveRegion="assertive" style={[styles.said,kind==='stop'?styles.stop:styles.warn]}>{children}</Text>;
const FingerPicture=({size}:{size:number})=><Svg width={size} height={size} viewBox="0 0 24 24">{['M5 8.5A8 8 0 0 1 19 8.5','M4.5 14v-2a7.5 7.5 0 0 1 15 0v2.5','M8 18.5V12a4 4 0 0 1 8 0v4.5','M12 11.5V20'].map(line=><Path key={line} d={line} fill="none" stroke={colors.navy} strokeWidth={1.7} strokeLinecap="round"/>)}</Svg>;

const styles=StyleSheet.create({
  screen:{flex:1,backgroundColor:colors.background,paddingTop:topInset(Platform.OS,StatusBar.currentHeight)},
  page:{flexGrow:1,width:'100%',maxWidth:420,alignSelf:'center',padding:20,paddingBottom:32,gap:16},
  logo:{width:170,height:88,alignSelf:'center',borderRadius:14},title:{color:colors.ink,fontSize:25,fontWeight:'900',lineHeight:31,textAlign:'center'},body:{color:colors.ink,fontSize:15,lineHeight:22,textAlign:'center'},
  said:{padding:14,borderRadius:13,borderWidth:1,fontSize:14,fontWeight:'700',lineHeight:20},stop:{color:'#97190F',backgroundColor:'#FCE8E6',borderColor:'#EBB9B4'},warn:{color:'#714A08',backgroundColor:'#FFF3D8',borderColor:'#E3C681'},
  dots:{flexDirection:'row',justifyContent:'center',gap:14,paddingVertical:6},dot:{width:18,height:18,borderRadius:9,borderWidth:2,borderColor:colors.navy},dotOn:{backgroundColor:colors.navy},
  pad:{gap:9},off:{opacity:0.35},row:{flexDirection:'row',gap:9},noKey:{flex:1},key:{flex:1,minHeight:58,borderWidth:1,borderColor:'#7C858E',borderRadius:14,backgroundColor:'#FCFBF8',alignItems:'center',justifyContent:'center'},keyText:{color:colors.ink,fontSize:24,fontWeight:'800'},keySmall:{color:colors.navy,fontSize:15,fontWeight:'800'},
  large:{alignItems:'center',paddingVertical:16},link:{minHeight:48,alignItems:'center',justifyContent:'center'},linkText:{color:colors.navy,fontSize:15,fontWeight:'800',textDecorationLine:'underline'},
  field:{gap:5},label:{color:colors.ink,fontSize:13,fontWeight:'800'},password:{flexDirection:'row',gap:8},
  input:{flex:1,minWidth:0,minHeight:50,borderWidth:1,borderColor:'#7C858E',borderRadius:13,paddingHorizontal:13,paddingVertical:10,color:colors.ink,backgroundColor:'#FCFBF8',fontSize:16,fontWeight:'600'},
  show:{minHeight:50,minWidth:66,borderWidth:1,borderColor:colors.navy,borderRadius:13,backgroundColor:colors.surface,alignItems:'center',justifyContent:'center',paddingHorizontal:12},showText:{color:colors.navy,fontWeight:'900'},
});
