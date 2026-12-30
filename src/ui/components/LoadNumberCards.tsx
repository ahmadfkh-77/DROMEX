import {StyleSheet,Text,View} from 'react-native';

import {whenInWords} from '../../domain/sharing';
import type {ConfirmedLoad} from '../../domain/loads';
import {finalCopiesToMake,type CopyKind} from '../../domain/receiptIdentity';
import {isNumberGivenAgain,wasNumber} from '../../domain/oldNumber';
import {printedDateTime} from '../../domain/recordFormat';
import {referenceOf} from '../../domain/waitingNumber';
import {colors} from '../theme';
import {AppButton} from './AppPrimitives';

/** DEC-715. What a load page says about the number. The approved design is output/number-waiting-mockup.html. */
export function WaitingNumberCard({load}:{load:ConfirmedLoad}){
  return <View style={[styles.card,styles.waiting]}>
    <Text style={[styles.kicker,styles.waitingText]}>SAVED ON THIS DEVICE</Text>
    <Text style={[styles.title,styles.waitingText]} accessibilityLiveRegion="polite">Waiting for number</Text>
    <Text style={[styles.body,styles.waitingText]}>Temporary reference <Text style={styles.reference}>{referenceOf(load.id)}</Text>{` · ${printedDateTime(load.enteredAt??load.confirmedAt)}`}</Text>
    <Text style={[styles.body,styles.waitingText]}>The official load number arrives when this device is back online. Your load is safe.</Text>
    <Text style={[styles.body,styles.waitingText]}>There is no official number yet, so a copy you give now is marked Provisional.</Text>
  </View>;
}

const NAME:Record<CopyKind,string>={receipt:'receipt',authorization:'Delivery Authorization'};
/** Stays until the final copy is made or the person says that nobody needs it. The app sends nothing by itself. */
export function FinalCopyCard({load,busy,onShare,onPrint,onNotNeeded}:{load:ConfirmedLoad;busy:boolean;onShare:(kind:CopyKind)=>void;onPrint:(kind:CopyKind)=>void;onNotNeeded:()=>void}){
  const copies=finalCopiesToMake(load);
  if(!copies.length)return null;
  return <View style={[styles.card,styles.final]}>
    <Text style={styles.finalTitle}>Send the final copy</Text>
    {copies.map(copy=><View key={copy.kind} style={styles.copy}>
      <Text style={styles.body}>{`You ${copy.how} a provisional ${NAME[copy.kind]} for this load ${whenInWords(copy.madeAt,new Date())}. Its reference is ${referenceOf(load.id)}; the official number is ${load.loadNumber}.`}</Text>
      <AppButton label={copies.length>1?`Share final ${NAME[copy.kind]} PDF`:'Share final PDF'} disabled={busy} onPress={()=>onShare(copy.kind)}/>
      <AppButton label={copies.length>1?`Print final ${NAME[copy.kind]}`:'Print final copy'} tone="navy" disabled={busy} onPress={()=>onPrint(copy.kind)}/>
    </View>)}
    <AppButton label="Not needed" tone="secondary" disabled={busy} onPress={onNotNeeded}/>
  </View>;
}

/** OQ-216. In a list, next to a record whose number was given to another one. The approved design is output/double-number-mockup.html. */
export function WasNumber({history}:{history:Parameters<typeof wasNumber>[0]}){
  const text=wasNumber(history);
  return text===null?null:<View style={styles.was}><Text style={styles.wasText}>{text}</Text></View>;
}
/** And on the page of the load. */
export function OldNumberCard({load}:{load:Pick<ConfirmedLoad,'correctionHistory'>}){
  const entries=(load.correctionHistory??[]).filter(isNumberGivenAgain);
  if(!entries.length)return null;
  return <View style={[styles.card,styles.old]}>
    <Text style={styles.finalTitle}>Correction history</Text>
    {entries.map(entry=><View key={entry.correctedAt} style={styles.copy}>
      <Text style={styles.body}>{printedDateTime(entry.correctedAt)}</Text>
      {entry.changes.map(change=><Text key={change.field} style={[styles.body,styles.strong]}>{`${change.field}: ${change.originalValue} → ${change.newValue}`}</Text>)}
      <Text style={styles.body}>{entry.reason}</Text>
    </View>)}
  </View>;
}

const styles=StyleSheet.create({
  card:{borderWidth:1,borderRadius:16,padding:16,gap:8},kicker:{fontSize:11,fontWeight:'900',letterSpacing:1.2},title:{fontSize:25,fontWeight:'900'},
  body:{color:colors.ink,fontSize:14,lineHeight:20},reference:{fontWeight:'900',letterSpacing:1.5},
  waiting:{backgroundColor:'#FFF3D8',borderColor:'#E3C681'},waitingText:{color:'#714A08'},
  final:{backgroundColor:colors.surface,borderColor:colors.brand},finalTitle:{color:colors.ink,fontSize:18,fontWeight:'900'},copy:{gap:8},
  old:{backgroundColor:colors.surface,borderColor:colors.line},strong:{fontWeight:'900'},
  was:{alignSelf:'flex-start',maxWidth:'100%',backgroundColor:'#FFF3D8',borderColor:'#E3C681',borderWidth:1,borderRadius:999,paddingHorizontal:9,paddingVertical:3},wasText:{color:'#714A08',fontSize:12,fontWeight:'900'},
});
