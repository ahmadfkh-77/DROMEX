/** Phase 3: PDF pages. */
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterAll,describe,expect,it} from 'vitest';

import {createHost} from '../desktop/src/host/host';

const folder=mkdtempSync(join(tmpdir(),'dromex-desk-pdf-'));
const rendered:Array<{html:string;height:number}>=[];
let neededHeight=0;
// Stands in for the window that draws pages: two pages until the paper is tall enough.
const renderPdf=async(path:string,_width:number,height:number)=>{rendered.push({html:readFileSync(path,'utf8'),height});return Buffer.from(height>=neededHeight?'<< /Type /Pages >> << /Type /Page >>':'<< /Type /Pages >> << /Type /Page >> << /Type /Page >>');};
const host=createHost({dataDirectory:folder,ui:{renderPdf} as never});
afterAll(async()=>{await host.close();rmSync(folder,{recursive:true,force:true});});

const make=async(html:string,width:number,height:number,needed:number)=>{rendered.length=0;neededHeight=needed;await host.invoke('pdf.create',[html,width,height]);return rendered.map(page=>page.height);};

describe('a receipt page',()=>{
  it('is made taller until it is one page, as a roll of paper is',async()=>{
    const heights=await make('<html><head></head><body></body></html>',176,640,700);
    expect(heights.length).toBeGreaterThan(1);
    expect(heights[0]).toBe(640);
    expect(heights.at(-1)!).toBeGreaterThanOrEqual(700);
    expect(heights.at(-1)!).toBeLessThan(800);
  });
  it('is left alone when it already fits',async()=>{
    expect(await make('<html><head></head><body></body></html>',176,500,400)).toEqual([500]);
  });
  it('uses the length asked for, not the one written in the page',async()=>{
    await make('<html><head><style>@page{size:58mm 220mm;margin:0}</style></head><body></body></html>',176,500,400);
    expect(rendered[0]!.html).toMatch(/size:58mm 220mm.*<style>@page\{size:176pt 500pt\}<\/style><\/head>/s);
  });
  it('stops trying for something far too long',async()=>{
    expect((await make('<html></html>',176,500,100000)).length).toBeLessThan(15);
  });
  it('leaves A4 reports to run over as many pages as they need',async()=>{
    expect(await make('<html></html>',612,792,5000)).toEqual([792]);
  });
});

describe('the hidden window that draws a page',()=>{
  it('may load nothing from outside the page',async()=>{
    await make('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>',612,792,0);
    expect(rendered[0]!.html).toMatch(/^<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; /);
    await make('<p>bare</p>',612,792,0);
    expect(rendered[0]!.html).toContain("default-src 'none'");
  });
});
