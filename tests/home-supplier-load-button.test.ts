import {join} from 'node:path';
import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';

/** DEC-561. Home has an Add Supplier Load button under Make Receipt, and Suppliers leaves Daily Operations. */
const read=(path:string)=>require('node:fs').readFileSync(path,'utf8') as string;
const home=read('src/ui/screens/HomeScreen.tsx'),app=read('src/ui/DromexApp.tsx'),screen=read('src/ui/screens/QuarryPurchasesScreen.tsx');

describe('the Add Supplier Load button on Home',()=>{
  it('sits directly under Make Receipt and above the attention strip',()=>{
    const receipt=home.indexOf('>Make Receipt</Text>'),button=home.indexOf('<SupplierLoadAction '),attention=home.indexOf('<HomeAttention ');
    expect(receipt).toBeGreaterThan(0);expect(button).toBeGreaterThan(receipt);expect(attention).toBeGreaterThan(button);
    expect(home.slice(receipt,button).match(/<Animated\.View/g)?.length).toBe(1);
  });
  it('carries the approved wording in dark green, with the shape of Make Receipt',()=>{
    for(const text of ['NEW INCOMING LOAD','Add Supplier Load','Record material delivered by a supplier.','View suppliers, history and payments'])expect(home).toContain(text);
    expect(home).toMatch(/supplierAction:\{backgroundColor:'#2E6B3A',borderRadius:19,/);
    expect(home).toMatch(/supplierMain:\{[^}]*padding:21,/);
  });
  it('has two separate labelled tap targets, each at least 48dp',()=>{
    expect(home).toMatch(/<Pressable onPress=\{onAdd\}[^\n]*accessibilityRole="button" accessibilityLabel="Add Supplier Load\./);
    expect(home).toMatch(/<Pressable onPress=\{onView\}[^\n]*accessibilityRole="button" accessibilityLabel="View suppliers, history and payments"/);
    expect(home).toMatch(/supplierMain:\{minHeight:48,/);
    expect(home).toMatch(/supplierFoot:\{minHeight:52,/);
  });
  it('opens the form from the button and the Suppliers page from its bottom line',()=>{
    expect(home).toContain('<SupplierLoadAction onAdd={props.onAddSupplierLoad} onView={props.onOpenQuarry}');
    expect(app).toContain("onAddSupplierLoad={()=>{navigate('quarry');setHomeSupplierLoad(true);}}");
  });
  it('no longer lists Suppliers in Daily Operations',()=>{
    expect(home).not.toContain('title="Suppliers"');
  });
  it('keeps Supplier Load on the Create sheet',()=>{
    expect(read('src/domain/createActions.ts')).toContain('Supplier Load');
    expect(app).toContain("else if(action==='quarry')navigate('quarry');");
  });
});

describe('the form opened by the Home button',()=>{
  it('is told it came from Home, and the flag is dropped by every navigation so a later visit does not reopen the form',()=>{
    expect(app).toContain('startFromHome={homeSupplierLoad}');
    for(const name of ['navigate','goRoot','goBack']){
      const line=app.split('\n').find(value=>value.startsWith(`  const ${name}=`));
      expect(line,name).toContain('setHomeSupplierLoad(false)');
    }
  });
  it('opens once through the existing draft restore, so an unfinished draft is reopened and the active project prefilled',()=>{
    expect(screen).toContain('if(startEntry||(startFromHome&&!openedFromHome.current)){returnsHome.current=startFromHome;if(startFromHome)openedFromHome.current=true;setEntryStep(1);setShowEntry(true);}');
    expect(screen).toContain('setDraft(initialProjectId&&!restored.projectId?{...restored,projectId:initialProjectId}:restored)');
  });
  it('returns Home when left at step 1, after the same question',()=>{
    expect(screen).toContain("Alert.alert('Leave this supplier load?'");
    expect(screen).toContain("{text:'Leave',onPress:()=>{if(returnsHome.current){onBack();return;}setShowEntry(false);}}");
  });
  it('behaves as before when the form is opened from the Suppliers page',()=>{
    expect(screen).toContain('onPress={()=>{setError(null);returnsHome.current=false;{setEntryStep(1);setShowEntry(true);};}}');
  });
});

describe('the saved supplier draft',()=>{
  it('is not written over before it has been read back',()=>{
    const source=readFileSync(join(__dirname,'..','src','ui','screens','QuarryPurchasesScreen.tsx'),'utf8');
    expect(source).toMatch(/if\(!draftRead\.current\)return;const timer=setTimeout/);
    expect(source).toMatch(/draftRead\.current=true;setDraft\(/);
  });
});
