import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach,describe,expect,it} from 'vitest';

import {createDatabaseHost} from '../desktop/src/host/database';

const folders:string[]=[];
const hosts:Array<{closeAll():void}>=[];
afterEach(()=>{for(const host of hosts.splice(0))host.closeAll();for(const folder of folders.splice(0))rmSync(folder,{recursive:true,force:true});});

function setup(){
  const folder=mkdtempSync(join(tmpdir(),'dromex-desk-db-'));folders.push(folder);
  const host=createDatabaseHost(folder);hosts.push(host);
  return{folder,host,live:host.open('dromex.db')};
}

describe('the laptop database behaves like the phone database',()=>{
  it('binds true, false and a missing value the way the phone does',()=>{
    const{host,live}=setup();
    host.exec(live,'CREATE TABLE t (a INTEGER, b INTEGER, c TEXT)');
    host.run(live,'INSERT INTO t VALUES (?,?,?)',[true,false,undefined]);
    expect(host.all(live,'SELECT * FROM t',[])).toEqual([{a:1,b:0,c:null}]);
  });
  it('accepts values given as one list',()=>{
    const{host,live}=setup();
    host.exec(live,'CREATE TABLE t (a INTEGER, b INTEGER)');
    host.run(live,'INSERT INTO t VALUES (?,?)',[[1,2]]);
    expect(host.first(live,'SELECT a, b FROM t WHERE a=?',[[1]])).toEqual({a:1,b:2});
  });
  it('reports changed rows and returns null when nothing matches',()=>{
    const{host,live}=setup();
    host.exec(live,'CREATE TABLE t (a INTEGER)');
    expect(host.run(live,'INSERT INTO t VALUES (5)',[])).toEqual({changes:1,lastInsertRowId:1});
    expect(host.first(live,'SELECT a FROM t WHERE a=9',[])).toBeNull();
  });
  it('starts with foreign keys off and allows double quoted text, as the phone does',()=>{
    const{host,live}=setup();
    expect(host.first(live,'PRAGMA foreign_keys',[])).toEqual({foreign_keys:0});
    expect(host.first(live,'SELECT "hello" v',[])).toEqual({v:'hello'});
  });
  it('copies the live database out, opens the copy and writes it back over the live one',async()=>{
    const{host,live}=setup();
    host.exec(live,'PRAGMA journal_mode = WAL; CREATE TABLE t (a INTEGER); INSERT INTO t VALUES (1)');
    const image=host.serialize(live);
    host.exec(live,'INSERT INTO t VALUES (2)');
    const bytes=image.slice();bytes[18]=1;bytes[19]=1;
    const copy=host.deserialize(bytes);
    expect(host.all(copy,'SELECT a FROM t',[])).toEqual([{a:1}]);
    await host.backup(copy,live);
    expect(host.all(live,'SELECT a FROM t',[])).toEqual([{a:1}]);
  });
  it('keeps what was saved after the program closes',()=>{
    const{folder,host,live}=setup();
    host.exec(live,'CREATE TABLE t (a INTEGER); INSERT INTO t VALUES (7)');
    host.closeAll();
    const again=createDatabaseHost(folder);hosts.push(again);
    expect(again.all(again.open('dromex.db'),'SELECT a FROM t',[])).toEqual([{a:7}]);
  });
  it('refuses a database name that points outside its folder',()=>{
    const{host}=setup();
    expect(()=>host.open('..\\other.db')).toThrow('database name');
    expect(()=>host.open('C:/other.db')).toThrow('database name');
  });
  it('undoes an unfinished transaction when the screen reloads',()=>{
    const{host,live}=setup();
    host.exec(live,'CREATE TABLE t (a INTEGER)');
    host.exec(live,'BEGIN');host.run(live,'INSERT INTO t VALUES (1)',[]);
    host.rollbackOpenTransactions();
    expect(host.all(live,'SELECT a FROM t',[])).toEqual([]);
  });
});
