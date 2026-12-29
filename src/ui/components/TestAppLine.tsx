import {StyleSheet,Text,View} from 'react-native';

import {isTestApp} from '../../config/testApp';

/** The orange line at the top of every page of the test app (DEC-737). The real app has none. */
export function TestAppLine(){
  return isTestApp?<View style={styles.line}><Text style={styles.text}>TEST APP: made-up records only</Text></View>:null;
}

const styles=StyleSheet.create({
  line:{backgroundColor:'#F5640F',paddingVertical:6,paddingHorizontal:12},
  text:{color:'#0B2A5B',fontSize:13,fontWeight:'900',textAlign:'center'},
});
