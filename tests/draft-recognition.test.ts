import {describe,expect,it} from 'vitest';
import {emptyLoadDraft,isMeaningfulLoadDraft} from '../src/domain/loads';
import {emptyFuelDelivery,emptyFuelFill,emptyFuelGauge} from '../src/domain/fuel';
import {countMeaningfulStoredDrafts,filledFuelForm,isMeaningfulStoredDraft} from '../src/ui/draftRecognition';

describe('draft recognition',()=>{
  it('ignores forms that only contain automatic context or default presentation values',()=>{
    expect(isMeaningfulLoadDraft({...emptyLoadDraft,customerId:'customer-1',projectId:'project-1'})).toBe(false);
    expect(isMeaningfulStoredDraft('dromex.draft.quarry.v1',{projectId:'project-1',photos:[]})).toBe(false);
    expect(isMeaningfulStoredDraft('dromex.draft.quick-text.v1',{title:'Quick Text',projectId:'project-1',customerId:'customer-1'})).toBe(false);
    expect(isMeaningfulStoredDraft('dromex.draft.fuel.v1',{tab:'fill',fill:{projectId:'project-1'}})).toBe(false);
    expect(isMeaningfulStoredDraft('dromex.draft.daily-report.project-1.v1',{projectId:'project-1',workDate:'2026-08-19'})).toBe(false);
  });

  it('recognizes operational work even when a required description is not entered yet',()=>{
    expect(isMeaningfulLoadDraft({...emptyLoadDraft,projectId:'project-1',emptyWeightKg:'12000'})).toBe(true);
    expect(isMeaningfulStoredDraft('dromex.draft.quarry.v1',{projectId:'project-1',quantityCubicMetres:'12'})).toBe(true);
    expect(isMeaningfulStoredDraft('dromex.draft.quick-text.v1',{title:'Quick Text',message:'Site access notice'})).toBe(true);
    expect(isMeaningfulStoredDraft('dromex.draft.fuel.v1',{tab:'fill',fill:{projectId:'project-1',litres:'40'}})).toBe(true);
    expect(isMeaningfulStoredDraft('dromex.draft.daily-report.project-1.v1',{projectId:'project-1',workers:['Worker A']})).toBe(true);
  });

  // The fuel screen autosaves all three of its forms together, with the tab that was open.
  const fuel=(tab:string,changes:{delivery?:object;fill?:object;gauge?:object}={})=>({
    tab,
    delivery:{...emptyFuelDelivery,...changes.delivery},
    fill:{...emptyFuelFill,...changes.fill},
    gauge:{...emptyFuelGauge,...changes.gauge},
  });

  it('ignores a fuel draft that only holds what the screen filled in itself',()=>{
    for(const tab of ['delivery','fill','gauge','history','batches']){
      const opened=fuel(tab,{delivery:{pricePerLitreUsd:'0.95'},fill:{pricePerLitreUsd:'0.95',destinationType:'project',projectId:'project-1'}});
      expect(isMeaningfulStoredDraft('dromex.draft.fuel.v2',opened)).toBe(false);
      expect(filledFuelForm(opened)).toBeNull();
    }
  });

  it('recognizes a filled fuel delivery, equipment fill or gauge reading',()=>{
    const filled=[
      ['delivery',fuel('delivery',{delivery:{litres:'1000'}})],
      ['fill',fuel('fill',{fill:{equipmentId:'machine-1'}})],
      ['fill',fuel('fill',{fill:{fuelSource:'station',stationId:'station-1'}})],
      ['fill',fuel('fill',{fill:{fuelSource:'station',receiptNumber:'R-7'}})],
      ['gauge',fuel('gauge',{gauge:{actualLitres:'0'}})],
    ] as const;
    for(const[form,payload]of filled){
      expect(isMeaningfulStoredDraft('dromex.draft.fuel.v2',payload)).toBe(true);
      expect(filledFuelForm(payload)).toBe(form);
    }
  });

  it('keeps a filled fuel form listed after another tab was opened, and reopens that form',()=>{
    expect(filledFuelForm(fuel('history',{delivery:{litres:'1000'}}))).toBe('delivery');
    expect(filledFuelForm(fuel('fill',{gauge:{reason:'Monthly dip'}}))).toBe('gauge');
    expect(filledFuelForm(fuel('gauge',{fill:{litres:'40'},gauge:{actualLitres:'500'}}))).toBe('gauge');
  });

  it('counts the fuel screen draft',()=>{
    expect(countMeaningfulStoredDrafts([['dromex.draft.fuel.v2',JSON.stringify(fuel('fill',{fill:{litres:'40'}}))]])).toBe(1);
  });

  it('counts only valid, meaningful, non-trash stored drafts',()=>{
    expect(countMeaningfulStoredDrafts([
      ['dromex.draft.quick-text.v1',JSON.stringify({title:'Quick Text'})],
      ['dromex.draft.quarry.v1',JSON.stringify({quantityCubicMetres:'8'})],
      ['dromex.draft.daily-report.project-1.v1','not-json'],
      ['dromex.draft.trash.v1',JSON.stringify([{entry:{}}])],
    ])).toBe(1);
  });
});
