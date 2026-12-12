import {describe,expect,it} from 'vitest';
import {startSafely} from '../desktop/src/host/startup';

function screen(){
  const log:string[]=[],errors:string[]=[];let quits=0;
  return{log,errors,get quits(){return quits;},record:(line:string)=>{log.push(line);},showError:(message:string)=>{errors.push(message);},quit:()=>{quits+=1;}};
}

describe('starting the laptop program',()=>{
  it('records each step and leaves the program running when all goes well',async()=>{
    const ui=screen();
    await startSafely(async step=>{step('opening the records');step('creating the window');},ui);
    expect(ui.log).toEqual(['opening the records','creating the window','started']);
    expect(ui.errors).toEqual([]);
    expect(ui.quits).toBe(0);
  });
  it('says what failed and closes, instead of staying invisible',async()=>{
    const ui=screen();
    await startSafely(async step=>{step('opening the records');throw new Error('database is locked');},ui);
    expect(ui.log).toEqual(['opening the records','failed while opening the records: database is locked']);
    expect(ui.errors[0]).toContain('opening the records');
    expect(ui.errors[0]).toContain('database is locked');
    expect(ui.quits).toBe(1);
  });
  it('still shows the error and closes when the log itself cannot be written',async()=>{
    const ui=screen();
    await startSafely(async()=>{throw new Error('disk is full');},{...ui,record:()=>{throw new Error('no space');},quit:ui.quit});
    expect(ui.errors[0]).toContain('disk is full');
    expect(ui.quits).toBe(1);
  });
});
