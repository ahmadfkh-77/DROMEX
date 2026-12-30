import {useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {ActivityIndicator,Alert,StyleSheet,Text,TouchableOpacity,View} from 'react-native';

import type {BackupRepository} from '../../data/repositories/BackupRepository';
import type {Comparison} from '../../data/sharing/compare';
import {backupProgressText} from '../../domain/backup';
import {kindOf,sharingMessage,timeInWords,type SharingQuestion,type SharingSign,type WaitingSave} from '../../domain/sharing';
import {newNumberWords,questionWords,type AnswerButton} from '../../domain/sharingQuestions';
import {deviceWord} from '../../services/account/serverDoor';
import type {SharingEngine,SharingView} from '../../services/sharing/SharingEngine';
import {AppButton,AppCard,AppField,AppPage,Feedback,PageHeader} from '../components/AppPrimitives';
import {signColours} from '../components/SharingSign';
import {useSharingView} from '../sharing';
import {colors} from '../theme';

/**
 * DEC-734. Where this device stands with the server, the questions only a person can answer, and the first time a device
 * joins. The design is output/sharing-mockup.html.
 */
type Renumbered={id:string;thing:string};
type Props={engine:SharingEngine;backups:Pick<BackupRepository,'exportToSelectedFolder'>;onBack:()=>void;onOpenAccount:()=>void};
const said=(cause:unknown,otherwise:string)=>cause instanceof Error&&cause.message?cause.message:otherwise;

export function SharingScreen({engine,backups,onBack,onOpenAccount}:Props){
  const view=useSharingView()??engine.current;
  const[questionId,setQuestionId]=useState<string|null>(null);const[comparing,setComparing]=useState(false);
  const[done,setDone]=useState<string|null>(null);
  const{questions,waiting}=useLists(engine,view);
  // OQ-216. Records that get another number, until the server gave it. With two in one save, both get theirs after the last answer.
  const[renumbered,setRenumbered]=useState<Renumbered[]>([]);
  useEffect(()=>{
    if(!renumbered.length||view.working)return;
    let active=true;
    void Promise.all(renumbered.map(async({id,thing})=>({thing,number:await engine.numberNow(id)}))).then(found=>{
      const given=found.flatMap(({thing,number})=>number===null?[]:[{thing,number}]);
      if(active&&given.length===found.length){setDone(newNumberWords(given,deviceWord));setRenumbered([]);}
    }).catch(()=>{});
    return()=>{active=false;};
  },[engine,renumbered,view.working,view.waiting,view.refused]);
  const question=questions?.find(each=>each.id===questionId);
  if(!view.shares||comparing)return <JoinPage engine={engine} backups={backups} again={view.shares} onOpenAccount={onOpenAccount} onBack={()=>view.shares?setComparing(false):onBack()}
    onJoined={()=>{setComparing(false);setDone(`This ${deviceWord} shares now. From here on everything goes by itself.`);}}/>;
  if(question)return <QuestionPage key={question.id} engine={engine} question={question} onBack={()=>setQuestionId(null)} onDone={(text,again)=>{setDone(text);setQuestionId(null);if(again)setRenumbered(before=>[...before,again]);}}/>;
  return <SharingHome engine={engine} view={view} questions={questions} waiting={waiting} done={done} onOpen={id=>{setDone(null);setQuestionId(id);}} onCompare={()=>{setDone(null);setComparing(true);}} onBack={onBack} onOpenAccount={onOpenAccount}/>;
}

/** Read again whenever the figures change, so the page always says what is so. */
function useLists(engine:SharingEngine,{shares,waiting:waits,refused,news,working}:SharingView){
  const[questions,setQuestions]=useState<SharingQuestion[]|null>(null);const[waiting,setWaiting]=useState<WaitingSave[]>([]);
  useEffect(()=>{
    if(!shares)return;
    let active=true;
    void Promise.all([engine.questions(),engine.waitingSaves()]).then(([asked,saves])=>{if(active){setQuestions(asked);setWaiting(saves);}}).catch(()=>{});
    return()=>{active=false;};
  },[engine,shares,waits,refused,news,working]);
  return{questions,waiting};
}

function SharingHome({engine,view,questions,waiting,done,onOpen,onCompare,onBack,onOpenAccount}:{engine:SharingEngine;view:SharingView;questions:SharingQuestion[]|null;waiting:WaitingSave[];done:string|null;onOpen:(id:string)=>void;onCompare:()=>void;onBack:()=>void;onOpenAccount:()=>void}){
  const now=new Date(),message=sharingMessage(view,deviceWord,now),troubled=view.trouble!==null;
  return <AppPage><PageHeader eyebrow="ACCOUNT" title="Sharing" onBack={onBack}/>
    {done?<Feedback kind="success">{done}</Feedback>:null}
    <Said sign={message}/>
    <AppCard>
      <Fact label="Last time with the server" value={view.lastSharedAt?timeInWords(view.lastSharedAt,now):'Not yet'}/>
      <Fact label="Waiting to be sent" value={String(view.waiting)}/>
      <Fact label="Needs you" value={String(view.refused)} last/>
    </AppCard>
    {questions?.map(question=><AppCard key={question.id}>
      <Text style={styles.cardTitle}>{question.title}</Text>
      <Text style={styles.body}>{LEAD[question.about]}</Text>
      <AppButton label="Look at it" onPress={()=>onOpen(question.id)}/>
    </AppCard>)}
    {waiting.length?<AppCard title="Waiting to be sent">
      {waiting.map((save,at)=><View key={save.id} style={[styles.save,at===waiting.length-1&&styles.last]}><Text style={styles.saveTitle}>{save.title}</Text><Text style={styles.small}>{timeInWords(save.madeAt,now)}</Text></View>)}
      {view.waiting>waiting.length?<Text style={styles.small}>and {view.waiting-waiting.length} more</Text>:null}
    </AppCard>:null}
    {view.trouble==='compare'?<AppButton label="Compare with the server" onPress={onCompare}/>
      :view.trouble==='signed_out'?<AppButton label="Sign in" onPress={onOpenAccount}/>
      :<AppButton label={troubled?'Try again now':'Send and get now'} tone="navy" busy={view.working} onPress={()=>void engine.share().catch(()=>{})}/>}
    <Text style={styles.small}>You never have to press this. It happens after every save, and each minute while the app is open.</Text>
  </AppPage>;
}
const LEAD:Record<SharingQuestion['about'],string>={
  changed_twice:'Changed here and on another device or on the website.',added_twice:'Added here and on another device.',number_taken:'Another record on the server has the same number.',name_taken:'This name is already used on the server.',
  paid_twice:'The same money may have been entered twice.',still_paid:'Somebody took money for it on another device.',needs_another:'It belongs to a record that is not on the server.',not_possible:'The server could not take it.',
};

function QuestionPage({engine,question,onBack,onDone}:{engine:SharingEngine;question:SharingQuestion;onBack:()=>void;onDone:(text:string,again?:Renumbered)=>void}){
  const[typed,setTyped]=useState(question.correct?.value??'');const[busy,setBusy]=useState(false);const[error,setError]=useState<string|null>(null);
  const words=questionWords(question,kindOf(question.table),deviceWord,new Date());
  const answer=async(button:AnswerButton)=>{
    setBusy(true);setError(null);
    try{
      await engine.answer(question.id,{choice:button.choice,...(button.choice==='corrected'&&{text:typed})});
      void engine.share().catch(()=>{});
      onDone(button.choice==='corrected'?`Both are kept. The one from this ${deviceWord} is now "${typed.trim()}".`:button.result,
        button.choice==='another'&&question.recordId?{id:question.recordId,thing:question.thing??'record'}:undefined);
    }catch(cause){setError(said(cause,'This could not be saved. Try again.'));setBusy(false);}
  };
  return <AppPage keyboard><PageHeader eyebrow="NEEDS YOU" title={question.title} onBack={onBack}/>
    <Text style={styles.body}>{words.text}</Text>
    {error?<Feedback kind="error">{error}</Feedback>:null}
    {question.differences.length?<AppCard title="What is different">{question.differences.map((each,at)=><View key={each.label} style={[styles.difference,at===question.differences.length-1&&styles.last]}>
      <Text style={styles.label}>{each.label}</Text>
      <View style={styles.sides}><Side label="On the server" value={each.server}/><Side label={`On this ${deviceWord}`} value={each.mine}/></View>
    </View>)}</AppCard>:null}
    {words.buttons.map((button,at)=><AppCard key={button.choice}>
      {button.choice==='corrected'&&question.correct?<AppField label={`Right ${question.correct.label}`} value={typed} onChangeText={setTyped} autoCapitalize="characters"/>:null}
      <Text style={styles.body}>{button.result}</Text>
      <AppButton label={button.label} tone={at===0?'primary':'secondary'} busy={busy} onPress={()=>void answer(button)}/>
    </AppCard>)}
    {question.held?<Text style={styles.small}>{question.held===1?'1 later change waits':`${question.held} later changes wait`} for this answer.</Text>:null}
  </AppPage>;
}
const Side=({label,value}:{label:string;value:string})=><View style={styles.side}><Text style={styles.small}>{label}</Text><Text style={styles.sideValue}>{value}</Text></View>;

/** The first time, and again when the server has another past than this device knows. Nothing is changed before the last press. */
function JoinPage({engine,backups,again,onBack,onOpenAccount,onJoined}:{engine:SharingEngine;backups:Props['backups'];again:boolean;onBack:()=>void;onOpenAccount:()=>void;onJoined:()=>void}){
  const[password,setPassword]=useState('');const[repeated,setRepeated]=useState('');const[file,setFile]=useState<string|null>(null);
  const[found,setFound]=useState<Comparison|null>(null);const[list,setList]=useState<string[]|null>(null);
  const[step,setStep]=useState<string|null>(null);const[error,setError]=useState<string|null>(null);const[signIn,setSignIn]=useState(false);
  const mounted=useRef(true);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const run=useCallback(async(label:string,work:()=>Promise<void>)=>{
    setStep(label);setError(null);setSignIn(false);
    try{await work();}catch(cause){if(mounted.current)setError(said(cause,'That did not work. Nothing was changed.'));}
    finally{if(mounted.current)setStep(null);}
  },[]);
  const own=found?found.here+found.different:0,mayBegin=own===0||file!==null;

  const safetyCopy=()=>void run('Making the backup file…',async()=>{
    if(password!==repeated)throw new Error('The two passwords are not the same.');
    const result=await backups.exportToSelectedFolder(password,update=>setStep(backupProgressText(update)));
    setFile(result.filename);setPassword('');setRepeated('');
  });
  const compare=()=>void run('Reading the records of the server…',async()=>{
    setFound(null);setList(null);
    if(engine.current.trouble==='signed_out')setSignIn(true);
    setFound(await engine.compare(count=>{if(mounted.current)setStep(`Reading the records of the server… ${count.toLocaleString('en-US')}`);}));
  });
  const look=()=>void run('Reading…',async()=>setList(await engine.describe(found!.records.filter(each=>each.where!=='server').slice(0,MOST_SHOWN))));
  const begin=(how:'send'|'take')=>void run(how==='send'?'Sending…':'Taking everything from the server…',async()=>{await engine.begin(how);onJoined();});
  const take=()=>own===0?begin('take'):Alert.alert('Take everything from the server?',`${countOf(own)} on this ${deviceWord} ${own===1?'is':'are'} then no longer in the app. ${own===1?'It stays':'They stay'} in the backup file "${file??''}".`,[{text:'Cancel',style:'cancel'},{text:'Take everything',style:'destructive',onPress:()=>begin('take')}]);

  return <AppPage keyboard><PageHeader eyebrow="SHARING" title={again?'Compare again':`Join this ${deviceWord}`} onBack={step?undefined:onBack}/>
    <Text style={styles.body}>{again?`The server has other records than this ${deviceWord} knows, for example because a backup of the server was put back. Nothing is changed before you choose.`:`After this, your ${deviceWord}, your other devices and the website show the same records. Nothing is changed before you choose.`}</Text>
    {error?<Feedback kind="error">{error}</Feedback>:null}
    {signIn&&error?<AppButton label="Open Account" tone="secondary" onPress={onOpenAccount}/>:null}
    {step?<View style={styles.busy}><ActivityIndicator color={colors.brand}/><Text style={styles.body} accessibilityLiveRegion="polite">{step}</Text></View>:null}
    <AppCard title="1. Safety copy" hint={file?undefined:'A backup file with your password, as you make today. Keep the password: the file does not open without it.'}>
      {file?<Text style={styles.body}>{`✓ ${file} was saved.`}</Text>:<>
        <AppField label="Backup password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" placeholder="At least 12 characters"/>
        <AppField label="The same password again" value={repeated} onChangeText={setRepeated} secureTextEntry autoCapitalize="none"/>
        <AppButton label="Make the backup file" tone="navy" disabled={!password||!repeated||step!==null} onPress={safetyCopy}/>
        <Text style={styles.small}>{`A new ${deviceWord} without records does not need one.`}</Text></>}
    </AppCard>
    <AppCard title="2. Compare" hint={found?undefined:`The app compares every record on this ${deviceWord} with the server.`}>
      {found?<>
        <Fact label="The same on both" value={found.same.toLocaleString('en-US')}/>
        <Fact label={`Only on this ${deviceWord}`} value={found.here.toLocaleString('en-US')}/>
        <Fact label="Only on the server" value={found.server.toLocaleString('en-US')}/>
        <Fact label="Different" value={found.different.toLocaleString('en-US')} last/>
        {own?<AppButton label={`Look at the ${own.toLocaleString('en-US')}`} tone="secondary" disabled={step!==null} onPress={look}/>:null}
        {list?.map((title,at)=><Text key={`${title}:${at}`} style={styles.listed}>{title}</Text>)}
        {list&&own>list.length?<Text style={styles.small}>{`and ${(own-list.length).toLocaleString('en-US')} more`}</Text>:null}</>
      :<AppButton label="Compare" tone="navy" disabled={step!==null} onPress={compare}/>}
    </AppCard>
    {found?<AppCard title="3. Start">
      {own?<Text style={styles.body}>{`${countOf(own)} on this ${deviceWord} ${own===1?'is':'are'} not on the server like this. What should happen with ${own===1?'it':'them'}?`}{found.different?` Where a record is different, the one from this ${deviceWord} counts when you send it.`:''}</Text>
        :<Text style={styles.body}>{found.server?`This ${deviceWord} has nothing that the server does not have.`:'Both have the same records.'}</Text>}
      {mayBegin?null:<Text style={styles.small}>Make the safety copy first.</Text>}
      {own?<AppButton label={`Send the ${own.toLocaleString('en-US')} and start sharing`} disabled={!mayBegin||step!==null} onPress={()=>begin('send')}/>:null}
      <AppButton label={own||found.server?'Take everything from the server':'Start sharing'} tone={own?'secondary':'primary'} disabled={!mayBegin||step!==null} onPress={take}/>
      <Text style={styles.small}>{`Photos stay on this ${deviceWord}.`}</Text>
    </AppCard>:null}
  </AppPage>;
}
const MOST_SHOWN=100;
const countOf=(count:number)=>count===1?'1 record':`${count.toLocaleString('en-US')} records`;

function Said({sign}:{sign:SharingSign}){const colour=signColours(sign.kind);return <View style={[styles.said,{backgroundColor:colour.back,borderColor:colour.line}]}><Text style={[styles.saidText,{color:colour.text}]} accessibilityLiveRegion="polite">{sign.text}</Text></View>;}
function Fact({label,value,last=false}:{label:string;value:ReactNode;last?:boolean}){return <View style={[styles.fact,last&&styles.last]}><Text style={styles.factLabel}>{label}</Text><Text style={styles.factValue}>{value}</Text></View>;}

const styles=StyleSheet.create({
  body:{color:colors.ink,fontSize:14,lineHeight:20},small:{color:colors.muted,fontSize:13,lineHeight:19},cardTitle:{color:colors.ink,fontSize:16,fontWeight:'900'},
  said:{borderWidth:1,borderRadius:13,padding:13},saidText:{fontSize:14,lineHeight:20,fontWeight:'700'},
  fact:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',gap:12,paddingVertical:9,borderBottomWidth:1,borderBottomColor:colors.line},last:{borderBottomWidth:0},
  factLabel:{color:colors.muted,fontSize:14,flexShrink:1},factValue:{color:colors.ink,fontSize:15,fontWeight:'900'},
  save:{paddingVertical:9,borderBottomWidth:1,borderBottomColor:colors.line},saveTitle:{color:colors.ink,fontSize:14,fontWeight:'700'},
  difference:{gap:6,paddingVertical:9,borderBottomWidth:1,borderBottomColor:colors.line},label:{color:colors.ink,fontSize:13,fontWeight:'900'},
  sides:{flexDirection:'row',gap:9},side:{flex:1,minWidth:0,backgroundColor:colors.creamSoft,borderRadius:10,padding:10,gap:3},sideValue:{color:colors.ink,fontSize:14,fontWeight:'700'},
  busy:{flexDirection:'row',alignItems:'center',gap:10},listed:{color:colors.ink,fontSize:13,lineHeight:19},
});
