import {useMemo,useState} from 'react';
import {Alert,ScrollView,StyleSheet,Text,TextInput,TouchableOpacity,View} from 'react-native';

import {describeGroupMove,NO_GROUP_LABEL,type GroupHeading,type GroupRecordShape} from '../../domain/directoryGroups';
import {fittingGroups,moveConfirmText,moveRecordNoun} from '../../domain/directoryManage';
import {personRolePluralLabels,personRoles,type PeopleRoleFilter} from '../../domain/people';
import {colors} from '../theme';
import {AppButton,Feedback,PageHeader} from './AppPrimitives';
import {LinkButton,TickRow} from './DirectoryParts';
import {FocusedSheet,SheetActions} from './FocusedSheet';
import {SegmentedChoice} from './SegmentedChoice';

export type BulkMoveItem={id:string;name:string;detail:string;search:string;groupId:string|null;shape:GroupRecordShape};

/**
 * DEC-563. Select mode of People & Equipment: tick people, trucks or machines and move them to one group
 * (or to No group). Only groups every ticked record fits are offered, and the move is confirmed first.
 */
export function BulkMoveView({items,groups,initialFilter,initialQuery,onDone,onMove}:{
  items:BulkMoveItem[];groups:readonly GroupHeading[];initialFilter:PeopleRoleFilter;initialQuery:string;onDone:()=>void;
  onMove:(ids:string[],groupId:string|null,success:string)=>Promise<void>;
}){
  const[filter,setFilter]=useState<PeopleRoleFilter>(initialFilter);
  const[query,setQuery]=useState(initialQuery);
  const[selected,setSelected]=useState<ReadonlySet<string>>(()=>new Set());
  const[choosing,setChoosing]=useState(false);
  const[target,setTarget]=useState<string|null>(null);
  const[busy,setBusy]=useState(false);
  const[error,setError]=useState<string|null>(null);

  const people=items.some(item=>item.shape.kind==='person');
  const visible=useMemo(()=>{
    const needle=query.trim().toLocaleLowerCase('en-US');
    return items
      .filter(item=>filter==='all'||item.shape.kind!=='person'||item.shape.role===filter)
      .filter(item=>!needle||item.search.toLocaleLowerCase('en-US').includes(needle))
      .sort((a,b)=>a.name.localeCompare(b.name));
  },[items,filter,query]);
  const chosen=items.filter(item=>selected.has(item.id));
  const shapes=chosen.map(item=>item.shape);
  const noun=moveRecordNoun(shapes,chosen.length);
  const targets=fittingGroups(groups,shapes);
  const groupName=(id:string|null)=>groups.find(group=>group.id===id)?.name??NO_GROUP_LABEL;
  const countIn=(id:string|null)=>items.filter(item=>id===null?!groups.some(group=>group.id===item.groupId)&&shapes.some(shape=>shape.kind!=='person'||item.shape.kind==='person'&&shape.role===item.shape.role):item.groupId===id).length;

  function toggle(id:string){setSelected(current=>{const next=new Set(current);if(next.has(id))next.delete(id);else next.add(id);return next;});}
  function confirm(){
    const heads=groups.map((group,index)=>({...group,displayOrder:index,isActive:true}));
    const words=moveConfirmText(describeGroupMove(chosen,heads,target),noun);
    Alert.alert(words.title,words.message,[{text:'Cancel',style:'cancel'},{text:words.action,onPress:()=>{
      setChoosing(false);setBusy(true);setError(null);
      void onMove(chosen.map(item=>item.id),target,`Moved ${chosen.length} ${noun} to ${groupName(target)}.`)
        .catch(cause=>setError(cause instanceof Error?cause.message:'The records could not be moved.'))
        .finally(()=>setBusy(false));
    }}]);
  }

  return <View style={styles.screen}>
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <PageHeader eyebrow="DIRECTORY" title="People & equipment" onBack={onDone}/>
      {people?<SegmentedChoice mode="tabs" options={[{id:'all' as const,label:'All'},...personRoles.map(role=>({id:role,label:personRolePluralLabels[role]}))]} selectedId={filter} onSelect={setFilter}/>:null}
      <TextInput style={styles.search} value={query} onChangeText={setQuery} placeholder="Search…" placeholderTextColor="#89939B" accessibilityLabel="Search"/>
      {error?<Feedback kind="error">{error}</Feedback>:null}
      <View style={styles.headingRow}>
        <Text style={styles.heading}>{chosen.length} selected</Text>
        <LinkButton label="Select all" onPress={()=>setSelected(new Set(visible.map(item=>item.id)))} disabled={busy}/>
        <LinkButton label="Done" onPress={onDone} disabled={busy}/>
      </View>
      {visible.map(item=><TickRow key={item.id} title={item.name} detail={[groupName(item.groupId),item.detail].filter(Boolean).join(' · ')} on={selected.has(item.id)} disabled={busy} onPress={()=>toggle(item.id)}/>)}
      {!visible.length?<Text style={styles.helper}>No matching records.</Text>:null}
    </ScrollView>
    <View style={styles.bar}>
      <TouchableOpacity style={styles.cancel} onPress={onDone} disabled={busy} accessibilityRole="button"><Text style={styles.cancelText}>Cancel</Text></TouchableOpacity>
      <View style={styles.flex}><AppButton label="Move to…" disabled={!chosen.length} busy={busy} onPress={()=>{setTarget(targets[0]?.id??null);setChoosing(true);}}/></View>
    </View>
    <FocusedSheet visible={choosing} eyebrow={`MOVE ${chosen.length} ${noun.toLocaleUpperCase('en-US')}`} title="Move to" onClose={()=>setChoosing(false)}
      footer={<SheetActions primaryLabel="Continue" onCancel={()=>setChoosing(false)} onPrimary={confirm}/>}>
      <View style={styles.drop} accessibilityRole="radiogroup">
        {[...targets.map(group=>({id:group.id as string|null,name:group.name})),{id:null,name:NO_GROUP_LABEL}].map(option=>{const on=option.id===target;return <TouchableOpacity key={option.id??'none'} style={[styles.dropRow,on&&styles.dropRowOn]} onPress={()=>setTarget(option.id)} accessibilityRole="radio" accessibilityState={{checked:on}}>
          <Text style={styles.dropText}>{option.name}</Text><Text style={on?styles.dropMark:styles.helper}>{on?'✓':`${countIn(option.id)} now`}</Text>
        </TouchableOpacity>;})}
      </View>
      {!targets.length?<Text style={styles.helper}>No group fits everything ticked, for example people with different roles. They can only be moved to No group.</Text>:null}
    </FocusedSheet>
  </View>;
}

const styles=StyleSheet.create({
  screen:{flex:1},flex:{flex:1},content:{padding:20,paddingBottom:30,gap:12},
  search:{minHeight:48,borderWidth:1,borderColor:colors.line,borderRadius:12,backgroundColor:colors.surface,paddingHorizontal:14,color:colors.ink},
  headingRow:{flexDirection:'row',alignItems:'center',gap:16},heading:{flex:1,color:colors.ink,fontSize:18,fontWeight:'900'},
  helper:{color:colors.muted,fontSize:12,lineHeight:18},
  bar:{flexDirection:'row',gap:10,paddingHorizontal:20,paddingTop:12,paddingBottom:16,backgroundColor:colors.surface,shadowColor:'#17212B',shadowOpacity:.12,shadowRadius:8,shadowOffset:{width:0,height:-3},elevation:8},
  cancel:{minHeight:48,paddingHorizontal:20,borderRadius:13,borderWidth:1,borderColor:colors.navy,alignItems:'center',justifyContent:'center'},cancelText:{color:colors.navy,fontWeight:'800',fontSize:15},
  drop:{borderWidth:1,borderColor:colors.line,borderRadius:12,backgroundColor:colors.surface,overflow:'hidden'},
  dropRow:{minHeight:48,paddingHorizontal:14,flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8,borderBottomWidth:1,borderBottomColor:'#EEE9DF'},dropRowOn:{backgroundColor:'#FBE9E4'},
  dropText:{flex:1,color:colors.ink,fontSize:14,fontWeight:'700'},dropMark:{color:colors.brandDark,fontSize:16,fontWeight:'900'},
});
