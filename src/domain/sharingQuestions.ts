import {timeInWords} from './sharing';
import type {SharingChoice,SharingQuestion} from './sharing';

/** DEC-734. What the app asks when the server cannot decide alone, in words. The design is output/sharing-mockup.html. */
export type AnswerButton={choice:SharingChoice;label:string;/** What it does, said before and after the press. */result:string};
export type QuestionWords={text:string;buttons:AnswerButton[]};

const SHORT=24;
const HISTORY='It stays in the history of the server as refused.';
/** "30 March 2027" on a button says enough as "30 March" when both are of the same year. */
function forButtons(server:string,mine:string):[string,string]{
  const year=/^(\d+ [A-Z][a-z]+) (\d{4})$/,one=year.exec(server),other=year.exec(mine);
  return one&&other&&one[2]===other[2]&&one[1]!==other[1]?[one[1]!,other[1]!]:[server,mine];
}

const bothStay=(thing:string)=>`Both ${thing==='batch'?'batches':`${thing}s`} stay.`;
const paperAgain=(thing:string)=>thing==='load'?'If you gave a receipt, print it again.':'If you gave a paper with the old number, give a new one.';
/** Once the server gave them. A device can have several such records, and they all get their numbers with the last answer. */
export function newNumberWords(records:ReadonlyArray<{thing:string;number:string}>,device:string):string{
  const one=records[0]!.thing,thing=records.every(each=>each.thing===one)?one:'record',numbers=records.map(each=>each.number);
  return records.length===1?`${bothStay(thing)} The one from this ${device} has a new number: ${numbers[0]!}. ${paperAgain(thing)}`
    :`${bothStay(thing).replace('Both','All')} The ones from this ${device} have new numbers: ${numbers.slice(0,-1).join(', ')} and ${numbers.at(-1)!}. ${paperAgain(thing)}`;
}

export function questionWords(question:SharingQuestion,kind:string,device:string,now:Date):QuestionWords{
  const{about,choices,differences,correct,other,madeAt}=question,at=timeInWords(madeAt,now),thing=question.thing??kind.toLowerCase();
  const button=(choice:SharingChoice,label:string,result:string):AnswerButton=>({choice,label,result});
  const only=(all:AnswerButton[])=>all.filter(each=>choices.includes(each.choice));
  const leave=button('theirs','Leave it out',`What was saved on this ${device} is not used. ${HISTORY}`);
  const again=button('mine','Try again',`It goes to the server once more.`);
  switch(about){
    case'changed_twice':{
      if(!choices.includes('mine'))return{text:`This was worked out on this ${device} (${at}) from figures that were changed on another device in the meantime. Leave it out, and do it again with the new figures.`,buttons:[leave]};
      const one=differences.length===1?differences[0]!:null,[server,mine]=one?forButtons(one.server,one.mine):['',''];
      const fits=one!==null&&server!==mine&&server.length<=SHORT&&mine.length<=SHORT;
      return{text:`This was changed on this ${device} (${at}). It was also changed on another device or on the website, and that is on the server now.`,buttons:[
        button('theirs',fits?`Keep ${server}`:'Keep the one on the server',`All devices show what is on the server. ${HISTORY.replace('It stays','What this device had stays')}`),
        button('mine',fits?`Use ${mine}`:`Use the one from this ${device}`,`All devices show what this ${device} has. The other one stays in the history.`)]};
    }
    case'added_twice':return{text:`This was added on this ${device} (${at}) and on another device. It can be there only once.`,buttons:only([
      correct?button('same',`It is the same ${thing}`,`The ${thing} on the server stays, with its details. What you saved here with this one now belongs to it.`):button('same','Keep the one on the server',`The one from this ${device} is not used. What you saved here with it now belongs to the one on the server.`),
      button('corrected',`It is another ${thing}`,`Type the right ${correct?.label??'name'} first. Then both are kept.`),
      button('mine',`Use the one from this ${device}`,`It takes the place of the one on the server, which stays in the history.`)])};
    case'number_taken':return{text:`Another ${thing} on the server has the same number. This can happen after an old copy of the server was put back, or when a device made records before it shared.`,buttons:only([
      button('another',`It is another ${thing}`,`${bothStay(thing)} The one from this ${device} gets the next free number. ${paperAgain(thing)}`),
      button('same','Keep the one on the server',`It is the same ${thing}, entered twice. Only the one on the server stays.`),
      button('mine',`Use the one from this ${device}`,`It is the same ${thing}, entered twice. The one from this ${device} takes its place.`),
      button('theirs','Leave my change out',`The ${thing} stays as it is on the server. ${HISTORY}`)])};
    case'name_taken':return{text:`${correct?`"${correct.value}" is`:'This is'} already used by another ${thing} on the server.`,buttons:only([
      button('theirs','Leave my change out',`The ${thing} stays as it is on the server.`),
      button('corrected',`Use another ${correct?.label??'name'}`,`Type the right ${correct?.label??'name'} first.`)])};
    case'paid_twice':return{text:`${other??'This record'} was already paid in full on another device, or this payment is more than what is still to pay.`,buttons:only([
      button('theirs','Remove this payment',`The payment from this ${device} is not counted. ${HISTORY}`),
      button('in_advance','It is a second payment','It is saved as money paid in advance.'),
      again])};
    case'still_paid':return{text:`Somebody took money for ${other??'this record'} on another device. Something that is paid cannot be cancelled and cannot lose its price. Leave this out, or cancel the payments first and then try again.`,buttons:[button('theirs','Leave it out',`${other??'It'} stays as it is on the server. ${HISTORY}`),again]};
    case'needs_another':return{text:`It belongs to ${other??'another record'}, and that is not on the server.`,buttons:[leave,again]};
    case'not_possible':return{text:`The server could not take this one save from this ${device} (${at}). Everything else goes on as normal.`,buttons:[leave,again]};
  }
}
