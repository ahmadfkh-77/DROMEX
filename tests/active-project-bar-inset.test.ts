import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {topInset} from '../src/ui/statusBarInset';

describe('Active Project bar sits below the Android status bar (D0)',()=>{
  it('adds the status bar height on Android only',()=>{
    expect(topInset('android',24)).toBe(24);
    expect(topInset('android',null)).toBe(0);
    expect(topInset('android',undefined)).toBe(0);
    expect(topInset('android',-3)).toBe(0);
    expect(topInset('ios',47)).toBe(0);
    expect(topInset('web',24)).toBe(0);
    expect(topInset('windows',24)).toBe(0);
  });
  it('keeps the laptop build anchors in DromexApp.tsx with the counts the build expects',()=>{
    const source=readFileSync('src/ui/DromexApp.tsx','utf8');
    const count=(text:string)=>source.split(text).length-1;
    expect(count('const loadRepository=useMemo(')).toBe(1);
    expect(count('return <SafeAreaView style={styles.safeArea}>')).toBe(2);
    expect(count('<View style={styles.shell}>')).toBe(1);
    expect(count('<View style={styles.nav}>')).toBe(1);
    expect(count('</View><CreateActionSheet')).toBe(1);
    expect(count('<HomeScreen ')).toBe(1);
  });
  it('applies the inset through the shared safeArea style used by both screens',()=>{
    const source=readFileSync('src/ui/DromexApp.tsx','utf8');
    expect(source).toContain('paddingTop:topInset(Platform.OS,StatusBar.currentHeight)');
  });
});
