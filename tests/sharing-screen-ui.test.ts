import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';

import type {SharingChoice,SharingQuestion} from '../src/domain/sharing';
import {newNumberWords,questionWords} from '../src/domain/sharingQuestions';

/** DEC-734. The sentences and the order of output/sharing-mockup.html: what the app asks, and the first time a device joins. */
const NOW=new Date('2026-12-24T20:18:00');
const asked=(about:SharingQuestion['about'],choices:SharingChoice[],change:Partial<SharingQuestion>={}):SharingQuestion=>({id:'q',about,choices,differences:[],correct:null,other:null,madeAt:new Date('2026-12-24T14:05:00').toISOString(),title:'Road works',table:'projects',held:0,...change} as SharingQuestion);
const words=(question:SharingQuestion,kind='Project')=>questionWords(question,kind,'phone',NOW);
const labels=(question:SharingQuestion,kind?:string)=>words(question,kind).buttons.map(({choice,label})=>[choice,label]);

describe('what the app asks',()=>{
  it('puts both values on the buttons when they are short, and says what each does',()=>{
    const date=asked('changed_twice',['theirs','mine'],{differences:[{label:'End date',server:'30 March 2027',mine:'15 April 2027'}]});
    expect(labels(date)).toEqual([['theirs','Keep 30 March'],['mine','Use 15 April']]);
    expect(words(date).text).toContain('This was changed on this phone (14:05).');
    expect(words(date).buttons.map(each=>each.result)).toEqual([expect.stringContaining('stays in the history'),expect.stringContaining('stays in the history')]);
    // The year is only left out when it is the same.
    expect(labels(asked('changed_twice',['theirs','mine'],{differences:[{label:'End date',server:'30 March 2027',mine:'30 March 2028'}]}))).toEqual([['theirs','Keep 30 March 2027'],['mine','Use 30 March 2028']]);
    for(const differences of [[],[{label:'Notes',server:'x'.repeat(25),mine:'y'}],[{label:'Notes',server:'same',mine:'same'}],[{label:'A',server:'1',mine:'2'},{label:'B',server:'3',mine:'4'}]])
      expect(labels(asked('changed_twice',['theirs','mine'],{differences}))).toEqual([['theirs','Keep the one on the server'],['mine','Use the one from this phone']]);
  });
  it('does not offer to use old sums',()=>{
    const sums=words(asked('changed_twice',['theirs']));
    expect(sums.buttons.map(each=>each.choice)).toEqual(['theirs']);
    expect(sums.text).toContain('do it again with the new figures');
  });
  it('asks whether a name twice is one or two',()=>{
    const truck=asked('added_twice',['same','corrected'],{correct:{label:'plate',value:'G 512340'}} as Partial<SharingQuestion>);
    expect(labels(truck,'Truck')).toEqual([['same','It is the same truck'],['corrected','It is another truck']]);
    // The other details from here are not used, and the field to type in may stand above or below the sentence.
    expect(words(truck,'Truck').buttons.map(each=>each.result)).toEqual(['The truck on the server stays, with its details. What you saved here with this one now belongs to it.','Type the right plate first. Then both are kept.']);
    expect(labels(asked('added_twice',['same','mine']))).toEqual([['same','Keep the one on the server'],['mine','Use the one from this phone']]);
    const taken=asked('name_taken',['theirs','corrected'],{correct:{label:'name',value:'Beirut Road'}} as Partial<SharingQuestion>);
    expect(words(taken).text).toBe('"Beirut Road" is already used by another project on the server.');
    expect(labels(taken)).toEqual([['theirs','Leave my change out'],['corrected','Use another name']]);
  });
  it('asks whether two records with one number are two or one (OQ-216)',()=>{
    const load=asked('number_taken',['another','same','mine'],{thing:'load'});
    expect(words(load,'Load').text).toMatch(/^Another load on the server has the same number\./);
    expect(labels(load,'Load')).toEqual([['another','It is another load'],['same','Keep the one on the server'],['mine','Use the one from this phone']]);
    const [another,...others]=words(load,'Load').buttons;
    expect(another!.result).toBe('Both loads stay. The one from this phone gets the next free number. If you gave a receipt, print it again.');
    // The other two take one away, so they say first what the person is claiming.
    for(const each of others)expect(each.result).toMatch(/^It is the same load, entered twice\./);
    expect(labels(asked('number_taken',['another','theirs'],{thing:'invoice'}),'Document')).toEqual([['another','It is another invoice'],['theirs','Leave my change out']]);
    expect(words(asked('number_taken',['another','same'],{thing:'batch'}),'Diesel batch').buttons[0]!.result).toBe('Both batches stay. The one from this phone gets the next free number. If you gave a paper with the old number, give a new one.');
    expect(newNumberWords([{thing:'load',number:'LOAD-00015'}],'laptop')).toBe('Both loads stay. The one from this laptop has a new number: LOAD-00015. If you gave a receipt, print it again.');
    expect(newNumberWords([{thing:'load',number:'LOAD-00015'},{thing:'load',number:'LOAD-00016'}],'phone')).toBe('All loads stay. The ones from this phone have new numbers: LOAD-00015 and LOAD-00016. If you gave a receipt, print it again.');
    expect(newNumberWords([{thing:'load',number:'LOAD-00015'},{thing:'invoice',number:'INV-2026-003'}],'phone')).toBe('All records stay. The ones from this phone have new numbers: LOAD-00015 and INV-2026-003. If you gave a paper with the old number, give a new one.');
  });
  it('asks about money that may be there twice, and offers only what can be done',()=>{
    const paid=asked('paid_twice',['theirs','in_advance'],{other:'Load ASP-001'});
    expect(words(paid,'Payment').text).toMatch(/^Load ASP-001 was already paid in full on another device/);
    expect(labels(paid)).toEqual([['theirs','Remove this payment'],['in_advance','It is a second payment']]);
    expect(labels(asked('paid_twice',['theirs']))).toEqual([['theirs','Remove this payment']]);
  });
  it('always has an answer, in plain words',()=>{
    for(const [about,choices] of [['changed_twice',['theirs','mine']],['added_twice',['same','mine']],['number_taken',['another','same','mine','theirs']],['name_taken',['theirs','corrected']],['paid_twice',['theirs']],['still_paid',['theirs','mine']],['needs_another',['theirs','mine']],['not_possible',['theirs','mine']]] as Array<[SharingQuestion['about'],SharingChoice[]]>){
      const {text,buttons}=words(asked(about,choices));
      expect(buttons.map(each=>each.choice),about).toEqual(choices);
      for(const sentence of [text,...buttons.flatMap(each=>[each.label,each.result])])expect(sentence,about).not.toMatch(/undefined|null|packet|sync|conflict|version|database/i);
    }
  });
});

const read=(path:string)=>readFileSync(path,'utf8').replaceAll('\r\n','\n');
const page=read('src/ui/screens/SharingScreen.tsx');
describe('the Sharing page',()=>{
  it('follows the mockup: safety copy, compare, start',()=>{
    const order=['1. Safety copy','2. Compare','3. Start'].map(title=>page.indexOf(`title="${title}"`));
    expect(order.every(at=>at>0)).toBe(true);
    expect([...order].sort((a,b)=>a-b)).toEqual(order);
    expect(page).toContain('Nothing is changed before you choose.');
  });
  it('does not begin without a backup file when there is something to lose',()=>{
    expect(page).toContain('mayBegin=own===0||file!==null');
    expect(page.match(/disabled=\{!mayBegin\|\|step!==null\}/g)).toHaveLength(2);
    // Taking everything asks once more, and says how many records leave the app.
    expect(page).toContain("Alert.alert('Take everything from the server?'");
  });
  it('is reached from Account and from the sign at the top, and closed by neither a stripe nor a number too much',()=>{
    expect(page).not.toMatch(/border(Left|Right|Start|End)Width/);
    const app=read('src/ui/DromexApp.tsx');
    expect(app).toContain('<SharingScreen engine={');
    expect(read('App.tsx')).toContain('DromexApp');
  });
  it('is not in an app without a server, nor for somebody who does not share',()=>{
    expect(read('src/ui/components/SharingSign.tsx')).toMatch(/return null|:null/);
  });
});
