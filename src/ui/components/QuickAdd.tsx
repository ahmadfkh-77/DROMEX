import {createContext,useContext,useEffect,useRef,useState,type ComponentProps,type ReactNode} from 'react';
import {KeyboardAvoidingView,Modal,Platform,ScrollView,StyleSheet,Text,TouchableOpacity,View} from 'react-native';

import type {UsageArea} from '../../domain/catalog';
import type {DirectoryGroupKind} from '../../domain/customDirectories';
import {personRoleLabels,type PersonRole} from '../../domain/people';
import {
  findQuickAddMatch,quickAddFitsGroup,quickAddGroupChoices,quickAddLinkLabel,quickAddListNames,quickAddNouns,quickAddProblem,
  quickAddRoles,quickAddStartCategory,quickAddStartGroup,quickAddStartRole,type QuickAddDraft,type QuickAddKind,type QuickAddedRecord,
} from '../../domain/quickAdd';
import type {QuickAddCatalog,QuickAddSaved,QuickAddService} from '../quickAddService';
import {colors} from '../theme';
import {AppField,Feedback} from './AppPrimitives';
import {GroupedSearchableSelect} from './GroupedSearchableSelect';
import {SearchableSelect,type AddAction} from './SearchableSelect';

/** DEC-601. Gives every saved-record picker the quick-add writes without passing them through each screen. */
const ServiceContext=createContext<QuickAddService|null>(null);
export function QuickAddProvider({service,children}:{service:QuickAddService;children:ReactNode}){return <ServiceContext.Provider value={service}>{children}</ServiceContext.Provider>;}

/** `onAdded` reloads the screen's saved lists; the picker then chooses the new record from the fresh list. */
export type QuickAddSpec={kind:QuickAddKind;itemUse?:UsageArea;onAdded:()=>Promise<unknown>|unknown};
type Group={id:string;name:string;belongsTo:DirectoryGroupKind};
type Option={id:string;label:string};
type Tapped={id:string;label:string}|null;

/**
 * The "+ New …" action of one picker and its sheet. The sheet and the record waiting to be chosen live
 * here, above the picker, because adding the first grouped record swaps the flat list for the grouped one.
 * Without a spec or a provider there is no action and the picker is exactly as before.
 */
export function useQuickAdd(spec:QuickAddSpec|undefined,options:readonly Option[],selectedId:string,onSelect:(id:string)=>void,groups:readonly Group[]=[],onSaved?:()=>void):{action:AddAction|undefined;extra:ReactNode}{
  const service=useContext(ServiceContext);
  const[sheet,setSheet]=useState<{tapped:Tapped}|null>(null);
  const[waiting,setWaiting]=useState<string|null>(null);
  const[notice,setNotice]=useState<{id:string;text:string}|null>(null);
  const[problem,setProblem]=useState<string|null>(null);
  // Chosen only once the reloaded list holds it, so the form reads its name, unit, plate and VAT as for any other record.
  const ready=waiting!==null&&options.some(option=>option.id===waiting);
  useEffect(()=>{if(ready&&waiting){setWaiting(null);onSelect(waiting);}},[ready,waiting]); // eslint-disable-line react-hooks/exhaustive-deps
  if(!spec||!service)return {action:undefined,extra:null};
  const {kind}=spec;
  const open=(tapped:Tapped=null)=>{
    setProblem(null);
    // iOS cannot present a sheet while the list is still closing.
    if(Platform.OS==='ios')setTimeout(()=>setSheet({tapped}),450);else setSheet({tapped});
  };
  async function done(record:QuickAddedRecord,text:string){
    setSheet(null);setNotice({id:record.id,text});
    if(options.some(option=>option.id===record.id)){onSelect(record.id);return;}
    try{await spec!.onAdded();onSaved?.();setWaiting(record.id);}
    catch{setNotice(null);setProblem(`${record.label} was saved, but the list could not be reloaded. Leave this page and open it again to choose it.`);}
  }
  return {
    action:{noun:quickAddNouns[kind],linkLabel:quickAddLinkLabel(kind),onAdd:open,canAddTo:id=>kind==='item'||quickAddFitsGroup(kind,groups,id)},
    extra:<>
      {notice&&notice.id===selectedId?<Feedback kind="success">{notice.text}</Feedback>:null}
      {problem?<Feedback kind="error">{problem}</Feedback>:null}
      {sheet?<QuickAddSheet service={service} spec={spec} options={options} groups={groups} tapped={sheet.tapped} onClose={()=>setSheet(null)} onDone={done}/>:null}
    </>,
  };
}

const sentence=(text:string)=>text.charAt(0).toLocaleUpperCase('en-US')+text.slice(1);

function QuickAddSheet({service,spec,options,groups,tapped,onClose,onDone}:{service:QuickAddService;spec:QuickAddSpec;options:readonly Option[];groups:readonly Group[];tapped:Tapped;onClose:()=>void;onDone:(record:QuickAddedRecord,text:string)=>void}){
  const {kind,itemUse}=spec,roles=quickAddRoles(kind),noun=quickAddNouns[kind];
  const[name,setName]=useState(''),[phone,setPhone]=useState(''),[makeModel,setMakeModel]=useState('');
  const[role,setRole]=useState<PersonRole|null>(()=>quickAddStartRole(kind,groups,tapped?.id));
  const[groupId,setGroupId]=useState<string|null>(()=>quickAddStartGroup(kind,quickAddStartRole(kind,groups,tapped?.id),groups,tapped?.id));
  const[customerType,setCustomerType]=useState<'individual'|'company'>('individual');
  const[catalog,setCatalog]=useState<QuickAddCatalog|null>(null),[categoryId,setCategoryId]=useState(''),[unitId,setUnitId]=useState('');
  const[saved,setSaved]=useState<QuickAddSaved|null>(null);
  const[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null);
  const working=useRef(false);
  useEffect(()=>{
    if(kind!=='item')return;
    let active=true;
    service.loadCatalog().then(next=>{if(!active)return;setCatalog(next);setCategoryId(quickAddStartCategory(next.categories,tapped));}).catch(()=>{if(active)setError('The Catalog could not be read. Close this and try again.');});
    return()=>{active=false;};
  },[kind,service]); // eslint-disable-line react-hooks/exhaustive-deps

  // A message about what was missing goes away once something is changed.
  useEffect(()=>setError(null),[role,groupId,categoryId,unitId,customerType]);

  const offered=findQuickAddMatch(kind,name,options);
  const choices=quickAddGroupChoices(kind,role,groups);
  const draft:QuickAddDraft={kind,name,role:role??undefined,phone,makeModel,groupId,categoryId,unitId,itemUse,customerType};
  const typeName=(value:string)=>{setName(value);setSaved(null);setError(null);};
  const chooseRole=(next:PersonRole)=>{setRole(next);setGroupId(current=>quickAddStartGroup(kind,next,groups,current));};

  async function submit(){
    if(working.current)return;
    if(offered){onDone(offered,`${offered.label} was already saved and is chosen.`);return;}
    const problem=quickAddProblem(draft);
    if(problem){setError(problem);return;}
    working.current=true;setBusy(true);setError(null);
    try{
      if(saved){onDone(await service.useSaved(saved,draft),`${saved.label} was already saved and is chosen.`);return;}
      const found=await service.findSaved(draft);
      if(found){setSaved(found);return;}
      const record=await service.create(draft);
      const place=kind==='item'?catalog?.categories.find(value=>value.id===categoryId)?.name:choices.find(group=>group.id===groupId)?.name;
      onDone(record,`${sentence(role&&roles.length?personRoleLabels[role]:noun)} "${record.label}" added${place?` to ${place}`:''} and chosen.`);
    }catch(cause){setError(cause instanceof Error?cause.message:`The ${noun} could not be saved.`);}
    finally{working.current=false;setBusy(false);}
  }

  const match=offered?{label:offered.label,note:'Choose the saved one instead of adding a copy.',action:'Choose saved'}:saved;
  return <Modal visible transparent animationType="slide" onRequestClose={onClose}>
    <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS==='ios'?'padding':undefined}>
      <View style={styles.sheet}><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
        <View><Text style={styles.eyebrow}>{quickAddListNames[kind]}</Text><Text style={styles.title}>New {noun}</Text></View>
        {kind==='customer'?<Chips label="Customer type" options={[{id:'individual',label:'Individual'},{id:'company',label:'Company'}]} selectedId={customerType} onSelect={id=>setCustomerType(id as 'individual'|'company')}/>:null}
        <AppField label={kind==='truck'?'Plate *':kind==='item'?'Item name *':kind==='site'?'Site name *':'Name *'} value={name} onChangeText={typeName} autoFocus autoCapitalize={kind==='truck'?'characters':'words'}/>
        {match?<View style={styles.saved}><Text style={styles.savedTitle}>{`"${match.label}" is already saved`}</Text><Text style={styles.savedText}>{match.note}</Text></View>:<>
          {kind==='truck'?<AppField label="Make / model (optional)" value={makeModel} onChangeText={setMakeModel}/>:null}
          {kind==='customer'||kind==='supplier'?<AppField label="Phone (optional)" value={phone} onChangeText={setPhone} keyboardType="phone-pad"/>:null}
          {roles.length>1?<Chips label="Role *" options={roles.map(id=>({id,label:personRoleLabels[id]}))} selectedId={role??''} onSelect={id=>chooseRole(id as PersonRole)}/>
            :roles.length?<View style={styles.field}><Text style={styles.label}>Role</Text><Text style={styles.fixed}>{personRoleLabels[roles[0]!]}</Text></View>:null}
          {choices.length?<Chips label="Group" options={[{id:'',label:'No group'},...choices.map(group=>({id:group.id,label:group.name}))]} selectedId={groupId??''} onSelect={id=>setGroupId(id||null)}/>:null}
          {kind==='item'&&catalog?<>
            <Chips label="Category *" options={catalog.categories.map(value=>({id:value.id,label:value.name}))} selectedId={categoryId} onSelect={setCategoryId}/>
            <SearchableSelect label="Unit *" options={catalog.units.map(value=>({id:value.id,label:value.name,detail:value.symbol}))} selectedId={unitId} onSelect={setUnitId} placeholder="Select unit"/>
            <Text style={styles.help}>{itemUse==='quarry'?'It is switched on for Suppliers.':'It is switched on for Receipts.'} Other uses and prices are set in the Catalog.</Text>
          </>:null}
        </>}
        {error?<Feedback kind="error">{error}</Feedback>:null}
        <View style={styles.buttons}>
          <TouchableOpacity style={styles.cancel} onPress={onClose} disabled={busy} accessibilityRole="button"><Text style={styles.cancelText}>Cancel</Text></TouchableOpacity>
          <TouchableOpacity style={[styles.save,busy&&styles.busy]} onPress={()=>void submit()} disabled={busy} accessibilityRole="button"><Text style={styles.saveText}>{busy?'Saving…':match?.action??'Add and choose'}</Text></TouchableOpacity>
        </View>
      </ScrollView></View>
    </KeyboardAvoidingView>
  </Modal>;
}

function Chips({label,options,selectedId,onSelect}:{label:string;options:{id:string;label:string}[];selectedId:string;onSelect:(id:string)=>void}){
  return <View style={styles.field}><Text style={styles.label}>{label}</Text><View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={label.replace(' *','')}>{options.map(option=>{const checked=option.id===selectedId;return <TouchableOpacity key={option.id||'none'} style={[styles.chip,checked&&styles.chipOn]} onPress={()=>onSelect(option.id)} accessibilityRole="radio" accessibilityState={{checked}}><Text style={[styles.chipText,checked&&styles.chipTextOn]}>{option.label}</Text></TouchableOpacity>;})}</View></View>;
}

/** An ordinary searchable picker of saved records (customers, suppliers) with "+ New …". */
export function QuickAddSelect({quickAdd,...props}:Omit<ComponentProps<typeof SearchableSelect>,'addAction'|'labelAction'>&{quickAdd:QuickAddSpec}){
  const {action,extra}=useQuickAdd(quickAdd,props.options,props.selectedId,props.onSelect);
  return <View style={styles.field}><SearchableSelect {...props} addAction={action}/>{extra}</View>;
}

/** The category-then-item picker with "+ New item" and "+ Add to <category>". */
export function QuickAddItemSelect({itemUse,onAdded,...props}:Omit<ComponentProps<typeof GroupedSearchableSelect>,'addAction'>&{itemUse:UsageArea;onAdded:QuickAddSpec['onAdded']}){
  const {action,extra}=useQuickAdd({kind:'item',itemUse,onAdded},props.groups.flatMap(group=>group.options),props.selectedId,props.onSelect);
  return <View style={styles.field}><GroupedSearchableSelect {...props} addAction={action}/>{extra}</View>;
}

const styles=StyleSheet.create({
  overlay:{flex:1,justifyContent:'flex-end',backgroundColor:'rgba(23,33,43,.5)'},
  sheet:{backgroundColor:colors.background,borderTopLeftRadius:20,borderTopRightRadius:20,maxHeight:'88%'},
  body:{padding:20,gap:14,paddingBottom:Platform.OS==='android'?40:28},
  eyebrow:{color:colors.brand,fontSize:10,letterSpacing:1.2,fontWeight:'900'},
  title:{color:colors.ink,fontSize:22,fontWeight:'900'},
  field:{gap:6},
  label:{color:colors.ink,fontSize:13,fontWeight:'800'},
  fixed:{color:colors.ink,fontSize:15,fontWeight:'700',backgroundColor:'#EDE7DC',borderRadius:10,padding:12,overflow:'hidden'},
  help:{color:colors.muted,fontSize:12,lineHeight:17},
  chips:{flexDirection:'row',flexWrap:'wrap',gap:8},
  chip:{minHeight:44,justifyContent:'center',paddingHorizontal:14,borderRadius:22,borderWidth:1,borderColor:colors.line,backgroundColor:colors.surface},
  chipOn:{backgroundColor:colors.navy,borderColor:colors.navy},
  chipText:{color:colors.ink,fontSize:13,fontWeight:'700'},
  chipTextOn:{color:'#FFF'},
  saved:{gap:3,backgroundColor:'#FFF4DD',borderWidth:1,borderColor:'#E6C98B',borderRadius:11,padding:12},
  savedTitle:{color:colors.ink,fontSize:14,fontWeight:'800'},
  savedText:{color:'#6B4E16',fontSize:13,lineHeight:18},
  buttons:{flexDirection:'row',gap:10},
  cancel:{flex:1,minHeight:48,alignItems:'center',justifyContent:'center',borderRadius:11,borderWidth:1,borderColor:colors.line,backgroundColor:colors.surface},
  cancelText:{color:colors.ink,fontWeight:'800'},
  save:{flex:1,minHeight:48,alignItems:'center',justifyContent:'center',borderRadius:11,backgroundColor:colors.brand},
  saveText:{color:'#FFF',fontWeight:'900'},
  busy:{opacity:.6},
});
