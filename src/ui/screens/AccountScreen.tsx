import {useRef,useState,type ReactNode} from 'react';
import {ActivityIndicator,Alert,Clipboard,Image,Linking,Platform,SafeAreaView,ScrollView,StatusBar,StyleSheet,Text,TextInput,TouchableOpacity,View} from 'react-native';
import Svg,{Path,Rect} from 'react-native-svg';

import {accountErrorText,accountTime,checkInText,closedText,groupedKey,reminderText,type AccountError,type AskedBecause,type Door,type SavedAccount} from '../../domain/account';
import {secretName} from '../../domain/screenLock';
import type {AccountSession,AuthenticatorSetup} from '../../services/account/AccountSession';
import {devicePlatform,deviceWord,suggestedDeviceName} from '../../services/account/serverDoor';
import {receiptQrMatrix} from '../../services/receiptQrCode';
import {AppButton,AppCard,AppPage,PageHeader} from '../components/AppPrimitives';
import {TestAppLine} from '../components/TestAppLine';
import {useShares} from '../sharing';
import {topInset} from '../statusBarInset';
import {colors} from '../theme';

/**
 * DEC-717. Signing in, and what this device's sign-in is. The approved designs are output/app-sign-in-mockup.html and, for
 * the start page of the app (DEC-738), output/sign-in-first-mockup.html.
 */
type View_='account'|'renew'|'busy'|'code'|'setup'|'password';
type Kind='ok'|'info'|'warn'|'error';
type Notice={kind:Kind;text:string};

const eyebrow='YOUR ACCOUNT';

type AccountProps={
  session:AccountSession;account:SavedAccount|null;door:Door|{open:false;because:AskedBecause};onBack?:()=>void;onOpenSharing?:()=>void;
  /** Opens with the form for signing in again before the days are over. */
  renew?:boolean;
};
export function AccountScreen({session,account,door,renew=false,onBack,onOpenSharing}:AccountProps){
  /** The start page of the app: nobody is signed in, so there is nothing to go back to. */
  const first=!door.open;
  const form:View_=first?'account':'renew';
  const[view,setView]=useState<View_>(renew?'renew':'account');
  const[notice,setNotice]=useState<Notice|null>(null);
  const[setup,setSetup]=useState<AuthenticatorSetup|null>(null);
  const[name,setName]=useState('');const[password,setPassword]=useState('');const[code,setCode]=useState('');
  const[deviceName,setDeviceName]=useState(()=>account?.deviceName??suggestedDeviceName());
  const[canLeave,setCanLeave]=useState(true);
  /** Changes when the person stops waiting, so that an answer that comes later does not move the page. */
  const waiting=useRef(0);

  const show=(next:View_,said:Notice|null=null)=>{setView(next);setNotice(said);};
  const failed=(next:View_,error:AccountError)=>show(next,{kind:'error',text:accountErrorText(error,deviceWord)});
  async function wait<T>(work:Promise<T>,then:(result:T)=>void,leave=true){
    const mine=++waiting.current;setCanLeave(leave);show('busy');
    const result=await work;
    if(mine===waiting.current)then(result);
  }
  const forgetTyped=()=>{setPassword('');setCode('');setSetup(null);};
  const leave=()=>{waiting.current+=1;session.cancel();forgetTyped();show(form);};

  const next=()=>wait(session.begin(name,password),result=>{
    if(!result.ok)return failed(form,result.error);
    setPassword('');setCode('');setSetup(result.setup);show(result.setup?'setup':'code');
  });
  const enter=(from:'code'|'setup')=>wait(session.finish(code,deviceName),result=>{
    setCode('');
    if(result.ok){forgetTyped();return show('account',{kind:'ok',text:from==='setup'?'You are ready. Your account is now active.':'Signed in.'});}
    // The code can be typed again; everything else starts from the name and the password.
    if(result.error==='invalid_code'||result.error==='code_missing'||result.error==='device_name_missing'||result.error==='busy')return failed(from,result.error);
    session.cancel();forgetTyped();failed(form,result.error);
  });
  const check=()=>wait(session.checkIn(true),result=>show('account',checkInText(result)));
  const signOut=()=>Alert.alert(`Sign out on this ${deviceWord}?`,`DROMEX then opens on this ${deviceWord} only after signing in again. For that you need internet, your password and a code. Your records stay on this ${deviceWord}.`,[
    {text:'Cancel',style:'cancel'},
    {text:'Sign out',style:'destructive',onPress:()=>void wait(session.signOut(),({told})=>{show('account');if(!told)Alert.alert('Signed out here','The server could not be told, so this device stays in the Owner’s list until the Owner removes it.');})},
  ]);

  const head=(title:string,small=eyebrow,back?:()=>void)=>first?<Brand title={title}/>:<PageHeader eyebrow={small} title={title} onBack={back}/>;
  const backBelow=first?<Limit><AppButton label="Back" tone="secondary" onPress={leave}/></Limit>:null;

  if(view==='busy')return <Page first={first}>{head('Please wait')}<View style={styles.waiting}><ActivityIndicator color={colors.brand}/><Text accessibilityLiveRegion="polite" style={styles.body}>Checking with the server…</Text></View>{canLeave?<Limit><AppButton label="Cancel" tone="secondary" onPress={leave}/></Limit>:null}</Page>;

  if(view==='code')return <Page keyboard first={first}>{head('Enter your code',eyebrow,leave)}<Said notice={notice}/><Fields bare={first}>
    <CodeField label="6 numbers from your authenticator app" hint="They change every 30 seconds. Each code works once." value={code} onChange={setCode}/>
    <Field label={`Name of this ${deviceWord}`} hint="The Owner sees this name in the list of devices."><TextInput style={styles.input} value={deviceName} onChangeText={setDeviceName} maxLength={60} autoComplete="off" accessibilityLabel={`Name of this ${deviceWord}`}/></Field>
    <Limit><AppButton label="Sign in" onPress={()=>void enter('code')}/></Limit>{backBelow}
  </Fields></Page>;

  if(view==='setup'&&setup)return <Page keyboard first={first}>{head('Connect your authenticator','FIRST SIGN-IN',leave)}
    <Text style={styles.body}>You need an authenticator app on your phone, such as Microsoft Authenticator or Google Authenticator. You do this once.</Text>
    <AppCard title="1. Add DROMEX to it"><AddToAuthenticator setup={setup}/></AppCard>
    <AppCard title="2. Type the 6 numbers it shows"><Said notice={notice}/>
      <CodeField label="Code" hint="If they are about to change, wait for the new ones." value={code} onChange={setCode}/>
      <Field label={`Name of this ${deviceWord}`}><TextInput style={styles.input} value={deviceName} onChangeText={setDeviceName} maxLength={60} autoComplete="off" accessibilityLabel={`Name of this ${deviceWord}`}/></Field>
      <Limit><AppButton label="Finish" onPress={()=>void enter('setup')}/></Limit>
    </AppCard>
    <Text style={styles.help}>Keep the authenticator app. You need it each time you sign in on a device. If you lose it, tell the Owner.</Text>{backBelow}
  </Page>;

  if(view==='password'&&account?.state==='in')return <ChangePassword notice={notice} onBack={()=>show('account')} onChange={(present,wanted,again,typed)=>void wait(session.changePassword(present,wanted,again,typed),result=>{
    if(result.ok)show('account',{kind:'ok',text:'Password changed. Your other devices must sign in again.'});
    else if(result.error==='stopped')show('account');
    else if(result.error==='password_unknown')show('account',{kind:'warn',text:accountErrorText(result.error,deviceWord)});
    else failed('password',result.error);
  },false)}/>;

  if(!first&&view!=='renew'&&account?.state==='in')return <SignedIn account={account} door={door} notice={notice} onBack={onBack} onSignIn={()=>show('renew')} onCheck={()=>void check()} onPassword={()=>show('password')} onSignOut={signOut} onOpenSharing={onOpenSharing}/>;

  const because=first?door.because:null,why=because?closedText(account,because,deviceWord):null;
  return <Page keyboard first={first}>{first?<Image source={LOGO} resizeMode="contain" accessibilityLabel="DROMEX" style={styles.logo}/>:<PageHeader eyebrow={eyebrow} title="Sign in again" onBack={()=>show('account')}/>}
    {why?<Said notice={{kind:account?.reason==='removed'||because==='pin_wrong'?'error':account?.state==='out'||because==='pin_forgotten'?'info':'warn',text:why}}/>:null}
    {first?<Text accessibilityRole="header" style={styles.firstTitle}>Sign in to DROMEX</Text>:null}
    <Said notice={notice}/>
    <Fields bare={first}>
      <Field label="Sign-in name" hint="Type the whole name, also the part after the @."><TextInput style={styles.input} value={name} onChangeText={setName} placeholder="two-words-47@example.com" placeholderTextColor="#6B747D" keyboardType="email-address" autoCapitalize="none" autoCorrect={false} spellCheck={false} autoComplete="off" maxLength={320} accessibilityLabel="Sign-in name"/></Field>
      <PasswordField label="Password" value={password} onChange={setPassword} onSubmit={()=>void next()}/>
      <Limit><AppButton label="Continue" onPress={()=>void next()}/></Limit>
      {first&&onBack?<Limit><AppButton label={`Back to the ${secretName(deviceWord)}`} tone="secondary" onPress={onBack}/></Limit>:null}
    </Fields>
  </Page>;
}

const LOGO=require('../../../output/imagegen/dromex-logo-v2.png');
const Brand=({title}:{title:string})=><><Image source={LOGO} resizeMode="contain" accessibilityLabel="DROMEX" style={styles.logo}/><Text accessibilityRole="header" style={styles.firstTitle}>{title}</Text></>;
/** On the start page the fields stand on the page itself, elsewhere in a card. */
const Fields=({bare,children}:{bare:boolean;children:ReactNode})=>bare?<View style={styles.bare}>{children}</View>:<AppCard>{children}</AppCard>;

/** DEC-738. The app opens with this page until somebody is signed in, and shows nothing else. */
export function SignInFirst({session,account,because,onBack}:{session:AccountSession;account:SavedAccount|null;because:AskedBecause;onBack?:()=>void}){
  return <SafeAreaView style={styles.locked}><StatusBar barStyle="dark-content" backgroundColor={colors.background}/><TestAppLine/><AccountScreen session={session} account={account} door={{open:false,because}} onBack={onBack}/></SafeAreaView>;
}

/** On Home and on the Account page in the last days before the app closes. */
export function SignInReminder({door,onSignIn}:{door:Door;onSignIn:()=>void}){
  const text=door.open?reminderText(door.daysLeft):null;
  return text?<View style={styles.reminder}><Said notice={{kind:'warn',text}}/><AppButton label="Sign in now" tone="secondary" onPress={onSignIn}/></View>:null;
}

function SignedIn({account,door,notice,onBack,onCheck,onPassword,onSignOut,onSignIn,onOpenSharing}:{onOpenSharing?:()=>void;account:SavedAccount;door:Door;notice:Notice|null;onBack?:()=>void;onSignIn:()=>void;onCheck:()=>void;onPassword:()=>void;onSignOut:()=>void}){
  const shares=useShares();
  const owner=account.holder.isOwner,now=new Date(),recovery=account.recovery;
  const line=(label:string,value:string)=><View style={styles.fact}><Text style={styles.factLabel}>{label}</Text><Text style={styles.factValue}>{value}</Text></View>;
  return <Page><PageHeader eyebrow={eyebrow} title="Account" onBack={onBack}/>
    <Said notice={notice}/>
    <SignInReminder door={door} onSignIn={onSignIn}/>
    {recovery?<Said title={`Owner recovery was started on the server: ${accountTime(recovery.startedAt,now)}.`} notice={{kind:'error',text:`If it was not you, open the dashboard and cancel it before ${accountTime(recovery.notBefore,now)}.`}}/>:null}
    <AppCard tone="navy">{line('Signed in as',account.holder.name)}{line(`This ${deviceWord}`,account.deviceName)}{line('Since',accountTime(account.signedInAt,now))}{line('Last connected',accountTime(account.lastConnectedAt,now))}</AppCard>
    {owner?null:<Said notice={{kind:'warn',text:`Only the Owner can share records with the server. Your records stay on this ${deviceWord}, as today.`}}/>}
    <View style={styles.actions}>
      {owner&&onOpenSharing?<View style={styles.action}><AppButton label={shares?'Sharing':`Share the records of this ${deviceWord}`} onPress={onOpenSharing}/></View>:null}
      <View style={styles.action}><AppButton label="Check connection now" tone="navy" onPress={onCheck}/></View>
      {owner?null:<View style={styles.action}><AppButton label="Change my password" tone="secondary" onPress={onPassword}/></View>}
      <View style={styles.action}><AppButton label={`Sign out on this ${deviceWord}`} tone="danger" onPress={onSignOut}/></View>
    </View>
    {owner?<Text style={styles.help}>You manage people and devices on the Owner dashboard.</Text>:null}
  </Page>;
}

function ChangePassword({notice,onBack,onChange}:{notice:Notice|null;onBack:()=>void;onChange:(present:string,next:string,again:string,code:string)=>void}){
  const[present,setPresent]=useState('');const[next,setNext]=useState('');const[again,setAgain]=useState('');const[code,setCode]=useState('');
  return <Page keyboard><PageHeader eyebrow={eyebrow} title="Change my password" onBack={onBack}/><Said notice={notice}/>
    <AppCard>
      <PasswordField label="Password you use now" value={present} onChange={setPresent}/>
      <PasswordField label="New password" hint="At least 15 characters. Common passwords are refused." value={next} onChange={setNext}/>
      <PasswordField label="New password again" value={again} onChange={setAgain}/>
      <CodeField label="6 numbers from your authenticator app" hint="Use a new code." value={code} onChange={setCode}/>
      <Limit><AppButton label="Change password" onPress={()=>onChange(present,next,again,code)}/></Limit>
    </AppCard>
    <Text style={styles.help}>Your other devices must sign in again. This one stays signed in.</Text>
  </Page>;
}

/** Replaces the whole app while the person is deactivated (DEC-573 (5)). Nothing on the device is touched. */
export function LockedAccount({session}:{session:AccountSession}){
  const[busy,setBusy]=useState(false);const[error,setError]=useState<string|null>(null);
  async function ask(){
    setBusy(true);setError(null);
    const result=await session.checkIn(true);
    setBusy(false);
    // When the account is active again the app opens by itself, and asks to sign in.
    if(result==='offline'||result==='unreachable')setError('The server could not be reached. Check your internet and try again.');
    else if(result==='stopped')setError(accountErrorText('still_deactivated',deviceWord));
    else if(result!=='connected')setError('The server did not answer. Try again in a moment.');
  }
  return <SafeAreaView style={styles.locked}><StatusBar barStyle="dark-content" backgroundColor={colors.background}/><TestAppLine/><ScrollView contentContainerStyle={styles.lockedPage}>
    <Text style={styles.brand}>DROMEX</Text><Text accessibilityRole="header" style={styles.lockedTitle}>This account was deactivated</Text>
    <Text style={styles.body}>{`DROMEX is locked on this ${deviceWord}. Nothing was deleted: the records on it are still here.`}</Text>
    <Text style={styles.body}>Speak to the Owner. When the account is active again, sign in with the new password and continue.</Text>
    <Said notice={error?{kind:'error',text:error}:null}/>
    <AppButton label="Sign in again" busy={busy} onPress={()=>void ask()}/>
  </ScrollView></SafeAreaView>;
}

/** On the phone the authenticator is on the same device, so a button opens it; the laptop shows a square to scan. */
function AddToAuthenticator({setup}:{setup:AuthenticatorSetup}){
  const[said,setSaid]=useState<string|null>(null);
  const phone=devicePlatform==='android';
  return <>
    {phone?<><AppButton label="Open my authenticator app" tone="navy" onPress={()=>{Linking.openURL(setup.uri).then(()=>setSaid(null),()=>setSaid('No authenticator app opened. Enter the key by hand.'));}}/><Text style={styles.help}>Nothing opens? Open the app yourself, press +, choose Other account, then enter this key by hand.</Text></>
      :<><Text style={styles.body}>In the app on your phone press +, choose Other account, and point the camera at this square.</Text><ScanSquare text={setup.uri}/><Text style={styles.help}>Camera not working? Enter this key by hand.</Text></>}
    <Text selectable style={[styles.key,styles.limit]}>{groupedKey(setup.key)}</Text>
    <Limit><AppButton label="Copy key" tone="secondary" onPress={()=>{Clipboard.setString(setup.key);setSaid('Copied. Paste it in your authenticator app.');}}/></Limit>
    {said?<Text accessibilityLiveRegion="polite" style={styles.help}>{said}</Text>:null}
  </>;
}

function ScanSquare({text}:{text:string}){
  const matrix=receiptQrMatrix(text),edge=4,size=matrix.length+edge*2;
  const dark=matrix.flatMap((row,y)=>row.map((on,x)=>on?`M${x+edge} ${y+edge}h1v1h-1z`:'')).join('');
  return <View accessible accessibilityLabel="Square to scan with your authenticator app" style={styles.square}><Svg width={240} height={240} viewBox={`0 0 ${size} ${size}`}><Rect width={size} height={size} fill="#FFFFFF"/><Path d={dark} fill="#000000"/></Svg></View>;
}

/** A readable column; on the phone it is simply the whole width. */
function Page({children,keyboard,first=false}:{children:ReactNode;keyboard?:boolean;first?:boolean}){return <AppPage keyboard={keyboard}><View style={[styles.page,first&&styles.first]}>{children}</View></AppPage>;}
const Limit=({children}:{children:ReactNode})=><View style={styles.limit}>{children}</View>;

function Said({notice,title}:{notice:Notice|null;title?:string}){
  if(!notice)return null;
  const look={ok:styles.ok,info:styles.info,warn:styles.warn,error:styles.error}[notice.kind];
  return <Text accessibilityLiveRegion={notice.kind==='error'?'assertive':'polite'} style={[styles.said,look]}>{title?<Text style={styles.saidTitle}>{`${title}\n`}</Text>:null}{notice.text}</Text>;
}

function Field({label,hint,children}:{label:string;hint?:string;children:ReactNode}){return <View style={[styles.field,styles.limit]}><Text style={styles.label}>{label}</Text>{hint?<Text style={styles.help}>{hint}</Text>:null}{children}</View>;}

function PasswordField({label,hint,value,onChange,onSubmit}:{label:string;hint?:string;value:string;onChange:(value:string)=>void;onSubmit?:()=>void}){
  const[shown,setShown]=useState(false);
  return <Field label={label} hint={hint}><View style={styles.password}>
    <TextInput style={[styles.input,styles.grow]} value={value} onChangeText={onChange} onSubmitEditing={onSubmit} secureTextEntry={!shown} autoCapitalize="none" autoCorrect={false} spellCheck={false} autoComplete="off" importantForAutofill="no" maxLength={1000} accessibilityLabel={label}/>
    <TouchableOpacity style={styles.show} onPress={()=>setShown(!shown)} accessibilityRole="button" accessibilityLabel={shown?`Hide ${label}`:`Show ${label}`}><Text style={styles.showText}>{shown?'Hide':'Show'}</Text></TouchableOpacity>
  </View></Field>;
}

function CodeField({label,hint,value,onChange}:{label:string;hint:string;value:string;onChange:(value:string)=>void}){
  return <Field label={label} hint={hint}><TextInput style={[styles.input,styles.code]} value={value} onChangeText={typed=>onChange(typed.replace(/\D/g,'').slice(0,6))} keyboardType="number-pad" autoComplete="off" importantForAutofill="no" accessibilityLabel={label}/></Field>;
}

const styles=StyleSheet.create({
  waiting:{flexDirection:'row',alignItems:'center',gap:12},body:{color:colors.ink,fontSize:14,lineHeight:21},help:{color:'#55616C',fontSize:13,lineHeight:19},
  said:{padding:14,borderRadius:13,borderWidth:1,fontSize:14,fontWeight:'700',lineHeight:20},saidTitle:{fontWeight:'900'},
  ok:{color:'#1B5C3B',backgroundColor:'#E5F3EC',borderColor:'#B9DCCA'},info:{color:colors.navy,backgroundColor:'#E8EFF6',borderColor:'#BCD0E2'},warn:{color:'#714A08',backgroundColor:'#FFF3D8',borderColor:'#E3C681'},error:{color:'#97190F',backgroundColor:'#FCE8E6',borderColor:'#EBB9B4'},
  field:{gap:5},label:{color:colors.ink,fontSize:13,fontWeight:'800'},
  input:{minHeight:50,borderWidth:1,borderColor:'#7C858E',borderRadius:13,paddingHorizontal:13,paddingVertical:10,color:colors.ink,backgroundColor:'#FCFBF8',fontSize:16,fontWeight:'600'},
  grow:{flex:1,minWidth:0},password:{flexDirection:'row',gap:8},show:{minHeight:50,minWidth:66,borderWidth:1,borderColor:colors.navy,borderRadius:13,backgroundColor:colors.surface,alignItems:'center',justifyContent:'center',paddingHorizontal:12},showText:{color:colors.navy,fontWeight:'900'},
  code:{fontFamily:'monospace',fontSize:26,fontWeight:'700',letterSpacing:9,maxWidth:250},
  key:{fontFamily:'monospace',color:colors.ink,fontSize:17,lineHeight:27,fontWeight:'700',backgroundColor:'#FCFBF8',borderWidth:1,borderColor:'#7C858E',borderRadius:12,paddingHorizontal:12,paddingVertical:10},
  square:{alignSelf:'flex-start',padding:4,backgroundColor:'#FFFFFF',borderWidth:1,borderColor:colors.line,borderRadius:12},
  fact:{flexDirection:'row',gap:14},factLabel:{width:120,color:'#D5E4EF',fontSize:14,fontWeight:'700'},factValue:{flex:1,color:colors.cream,fontSize:14,fontWeight:'700'},actions:{flexDirection:'row',flexWrap:'wrap',gap:10},action:{flexGrow:1,flexBasis:220},
  page:{width:'100%',maxWidth:820,alignSelf:'center',gap:16},first:{maxWidth:420,paddingTop:20},bare:{gap:16},reminder:{gap:10,paddingHorizontal:14,paddingTop:12},
  logo:{width:170,height:88,alignSelf:'center',borderRadius:14},firstTitle:{color:colors.ink,fontSize:25,fontWeight:'900',lineHeight:31},limit:{width:'100%',maxWidth:480},
  locked:{flex:1,backgroundColor:colors.background,paddingTop:topInset(Platform.OS,StatusBar.currentHeight)},lockedPage:{flexGrow:1,justifyContent:'center',padding:24,gap:16,maxWidth:560,width:'100%',alignSelf:'center'},brand:{color:'#A63A24',fontSize:12,fontWeight:'900',letterSpacing:1.2},lockedTitle:{color:colors.ink,fontSize:26,fontWeight:'900'},
});
