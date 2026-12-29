import {execSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import type {ConfirmedLoad} from '../src/domain/loads';
import {isWide,homeSlots,recentLoadRows} from '../desktop/src/app/layout/model';
import {laptopScreens,reword} from '../desktop/src/app/laptop-screens.mjs';

const load=(over:Partial<ConfirmedLoad>)=>({id:'1',loadNumber:'ASP-00001',confirmedAt:'2026-12-12T09:05:00',customerName:'شركة النور',projectName:'Highway Link',destinationAddress:null,itemName:'Asphalt',billedQuantity:18.5,outputUnitSymbol:'t',finalTotalUsd:1683.87,status:'Confirmed',...over}) as ConfirmedLoad;

describe('the wide desktop layout',()=>{
  it('starts at 1000 px; anything narrower keeps the phone layout',()=>{
    expect([isWide(999),isWide(1000),isWide(1920)]).toEqual([false,true,true]);
  });
  it('lists the newest six loads with their own values, never a made-up zero',()=>{
    const rows=recentLoadRows([load({}),load({id:'2',finalTotalUsd:null,projectName:null,loadNumber:null}),load({id:'3',status:'Cancelled' as ConfirmedLoad['status'],confirmedAt:'2026-12-01T10:00:00'}),...['4','5','6','7'].map(id=>load({id}))],'2026-12-12');
    expect(rows).toHaveLength(6);
    expect(rows[0]).toMatchObject({number:'ASP-00001',when:'Today 09:05',who:'شركة النور',where:'Highway Link',what:'Asphalt',quantity:'18.500 t',total:'$1683.87',cancelled:false});
    expect(rows[1]).toMatchObject({where:'Not recorded',total:'Unpriced'});
    expect(rows[2]).toMatchObject({when:'2026-12-01 10:00',cancelled:true});
  });
  it('places every part of the phone Home, so nothing becomes unreachable',()=>{
    const parts=['header','receipt','supplier','attention','report','totals','daily','stock','records','finance','setup','dashboard'];
    const slots=homeSlots(parts);
    expect(slots.attention).toBe('attention');expect(slots.totals).toBe('totals');expect(slots.dashboard).toBe('dashboard');
    expect(slots.groups).toEqual(['daily','stock','records','finance','setup']);
    expect(()=>homeSlots(parts.slice(1))).toThrow();
  });
  it('matches the number of parts on the phone Home screen today',()=>{
    const home=readFileSync('src/ui/screens/HomeScreen.tsx','utf8');
    const body=home.slice(home.indexOf('return <ScrollView'),home.indexOf('</ScrollView>;'));
    expect(body.match(/^ {4}<Animated\.View/gm)).toHaveLength(12);
  });
});

describe('the swap is made only when building the laptop program',()=>{
  it('applies to the phone screens without changing their files',()=>{
    const files=()=>execSync('git status --porcelain -- src/ui && git diff -- src/ui',{encoding:'utf8',maxBuffer:64*1024*1024}),before=files();
    for(const path of ['src/ui/DromexApp.tsx','src/ui/screens/HomeScreen.tsx']){
      expect(Object.keys(laptopScreens)).toContain(path);
      expect(reword(readFileSync(path,'utf8'),path)).toContain('@laptop/layout/');
    }
    expect(files()).toBe(before);
  });
});
