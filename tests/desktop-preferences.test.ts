import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach,describe,expect,it} from 'vitest';

import {createPreferenceHost} from '../desktop/src/host/preferences';

const folders:string[]=[];
const hosts:Array<{close():void}>=[];
afterEach(()=>{for(const host of hosts.splice(0))host.close();for(const folder of folders.splice(0))rmSync(folder,{recursive:true,force:true});});
function setup(){const folder=mkdtempSync(join(tmpdir(),'dromex-desk-kv-'));folders.push(folder);const host=createPreferenceHost(folder);hosts.push(host);return host;}

const PRINTER='dromex.bluetooth-printer.v1';

describe('laptop saved settings',()=>{
  it('saves, reads and removes a setting',()=>{
    const host=setup();
    host.setItem('dromex.theme','navy');
    expect(host.getItem('dromex.theme')).toBe('navy');
    host.removeItem('dromex.theme');
    expect(host.getItem('dromex.theme')).toBeNull();
  });
  it('reads, writes and removes many settings, as a backup does',()=>{
    const host=setup();
    host.multiSet([['dromex.a','1'],['dromex.b','2']]);
    expect(host.getAllKeys().sort()).toEqual(['dromex.a','dromex.b']);
    expect(host.multiGet(['dromex.a','dromex.none'])).toEqual([['dromex.a','1'],['dromex.none',null]]);
    host.multiRemove(['dromex.a','dromex.b']);
    expect(host.getAllKeys()).toEqual([]);
  });
  it('keeps this laptop’s printer on the laptop when a phone backup is restored',()=>{
    const host=setup();
    host.setItem(PRINTER,'laptop printer');
    host.multiRemove(host.getAllKeys());
    host.multiSet([[PRINTER,'phone printer']]);
    expect(host.getItem(PRINTER)).toBe('laptop printer');
  });
  it('hands the phone’s printer back unchanged in the laptop’s next backup',()=>{
    const host=setup();
    host.multiSet([[PRINTER,'phone printer']]);
    host.setItem(PRINTER,'laptop printer');
    expect(host.getAllKeys()).toContain(PRINTER);
    expect(host.multiGet([PRINTER])).toEqual([[PRINTER,'phone printer']]);
  });
  it('never puts the laptop’s printer in a backup',()=>{
    const host=setup();
    host.setItem(PRINTER,'laptop printer');
    expect(host.getAllKeys()).toEqual([]);
  });
});
