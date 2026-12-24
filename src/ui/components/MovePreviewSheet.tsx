import {useEffect,useRef,useState} from 'react';
import {StyleSheet,Text,TouchableOpacity,View} from 'react-native';

import type {DirectoryGroupRepository,EntryMoveResult} from '../../data/repositories/DirectoryGroupRepository';
import {directoryGroupKindLabels,type DirectoryGroupKind} from '../../domain/customDirectories';
import type {EntryMovePreviewItem,GroupHeading} from '../../domain/directoryGroups';
import {movePreviewSelections,movePreviewTag,movePreviewTickable,movePreviewTicked,type MoveTicks} from '../../domain/directoryManage';
import {colors} from '../theme';
import {AppField,Feedback} from './AppPrimitives';
import {TickBox} from './DirectoryParts';
import {FocusedSheet,SheetActions} from './FocusedSheet';

/**
 * DEC-563. Names typed earlier into a directory are checked here before they are moved into the real
 * list. Nothing is saved until the confirm button; a deactivated or differently-employed match is left
 * out unless it is ticked, and a truck plate can be corrected first.
 */
export function MovePreviewSheet({repository,directory,kind,entryIds,groups,onMoved,onClose}:{
  repository:Pick<DirectoryGroupRepository,'previewEntryMove'|'moveEntries'>;directory:{id:string;name:string};kind:DirectoryGroupKind;entryIds:readonly string[];
  groups:readonly GroupHeading[];onMoved:(result:EntryMoveResult)=>void;onClose:()=>void;
}){
  const[items,setItems]=useState<EntryMovePreviewItem[]|null>(null);
  const[ticks,setTicks]=useState<MoveTicks>({});
  const[plates,setPlates]=useState<Record<string,string>>({});
  const[checking,setChecking]=useState(true);
  const[busy,setBusy]=useState(false);
  const[error,setError]=useState<string|null>(null);
  const revision=useRef(0);
  const isTruck=kind==='truck';

  // Read again shortly after a plate is edited, so every tag matches the plate on screen.
  useEffect(()=>{
    const mine=++revision.current;
    setChecking(true);
    const timer=setTimeout(()=>{
      repository.previewEntryMove(directory.id,entryIds,plates)
        .then(next=>{if(revision.current===mine){setItems(next);setChecking(false);setError(null);}})
        .catch(cause=>{if(revision.current===mine)setError(cause instanceof Error?cause.message:'The preview could not be read.');});
    },items?300:0);
    return()=>clearTimeout(timer);
  },[repository,directory.id,entryIds,plates]); // eslint-disable-line react-hooks/exhaustive-deps

  const selections=movePreviewSelections(items??[],ticks,plates);
  const noun=isTruck?'truck':kind==='machine'?'machine':'name';
  const target=directoryGroupKindLabels[kind];

  function editPlate(entryId:string,value:string){
    setChecking(true);
    setPlates(current=>({...current,[entryId]:value}));
    // A new plate can match a different record, so an earlier tick no longer applies to it.
    setTicks(current=>{const next={...current};delete next[entryId];return next;});
  }
  async function move(){
    setBusy(true);setError(null);
    try{onMoved(await repository.moveEntries(directory.id,selections));}
    catch(cause){setError(cause instanceof Error?cause.message:'The names could not be moved. Nothing was changed.');setBusy(false);}
  }
  function line(item:EntryMovePreviewItem){
    const from=groups.find(group=>group.id===item.existing?.groupId&&group.id!==directory.id);
    return from?`${item.message} Moves here from ${from.name}.`:item.message;
  }

  return <FocusedSheet visible eyebrow={`PREVIEW · ${directory.name.toLocaleUpperCase('en-US')}`} title={`Move into ${target}`} onClose={onClose}
    footer={<SheetActions primaryLabel={`Move ${selections.length} ${noun}${selections.length===1?'':'s'}`} busy={busy} disabled={checking||!selections.length} onCancel={onClose} onPrimary={()=>void move()}/>}>
    {error?<Feedback kind="error">{error}</Feedback>:null}
    {!items?<Text style={styles.helper}>Checking the names…</Text>:items.map(item=>{
      const tag=movePreviewTag(item),on=movePreviewTicked(item,ticks),tickable=movePreviewTickable(item);
      return <View key={item.entryId} style={styles.card}>
        <TouchableOpacity style={styles.top} disabled={!tickable||busy} onPress={()=>setTicks(current=>({...current,[item.entryId]:!on}))} accessibilityRole="checkbox" accessibilityState={{checked:on,disabled:!tickable}} accessibilityLabel={`${item.name}, ${tag.label}`}>
          <TickBox on={on}/>
          <View style={styles.flex}><Text style={styles.name}>{item.name}</Text>{isTruck?null:<Text style={styles.helper}>{line(item)}</Text>}</View>
          <Text style={[styles.tag,tag.tone==='new'?styles.tagNew:tag.tone==='link'?styles.tagLink:styles.tagHold]}>{tag.label}</Text>
        </TouchableOpacity>
        {isTruck?<>
          <AppField label={`Number plate * (from ${item.plateSource==='edited'?'your edit':item.plateSource})`} value={plates[item.entryId]??item.plate??''} onChangeText={value=>editPlate(item.entryId,value)} autoCapitalize="characters"/>
          {item.status==='new'&&item.plateCheck?<Feedback kind="warning">No identifier. Enter the plate, or untick this one.</Feedback>:<Text style={styles.helper}>{line(item)}</Text>}
        </>:null}
      </View>;
    })}
    <Text style={styles.helper}>Moved entries are archived in the old directory, not deleted. Old Daily Reports do not change.</Text>
  </FocusedSheet>;
}

const styles=StyleSheet.create({
  flex:{flex:1,minWidth:0},helper:{color:colors.muted,fontSize:12,lineHeight:18},
  card:{backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:13,padding:12,gap:8},
  top:{minHeight:48,flexDirection:'row',alignItems:'center',gap:10},
  name:{color:colors.ink,fontSize:14,fontWeight:'800'},
  tag:{fontSize:11,fontWeight:'900',borderRadius:9,paddingHorizontal:8,paddingVertical:3,overflow:'hidden'},
  tagNew:{backgroundColor:'#E5F3EC',color:colors.success},tagLink:{backgroundColor:'#EAF1F6',color:colors.navy},tagHold:{backgroundColor:'#FFF3D8',color:colors.warning},
});
