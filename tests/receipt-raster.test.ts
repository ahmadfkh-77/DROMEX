import {describe,expect,it} from 'vitest';

import {rasterCommands,rawCaptureToRaster} from '../src/services/receiptRaster';

type Rgba=[number,number,number,number];
const WHITE:Rgba=[255,255,255,255],BLACK:Rgba=[0,0,0,255];
function capture(width:number,height:number,pixel:(x:number,y:number)=>Rgba){
  const bytes=Buffer.alloc(width*height*4);
  for(let y=0;y<height;y+=1)for(let x=0;x<width;x+=1)bytes.set(pixel(x,y),(y*width+x)*4);
  return `${width}:${height}|${bytes.toString('base64')}`;
}

describe('view-shot raw capture to one bit',()=>{
  it('turns dark dots black and light or transparent dots white',()=>{
    const colours:Rgba[]=[BLACK,WHITE,[0,0,0,0],[60,60,60,255],[210,210,210,255],[255,0,0,255],[0,0,255,255],[255,255,0,255]];
    const raster=rawCaptureToRaster(capture(8,1,x=>colours[x]!),8);
    expect(raster).toMatchObject({widthBytes:1,height:1});
    expect([...raster.pixels]).toEqual([0b10010110]);
  });

  it('pads a row one dot short and crops a row one dot long to the paper width',()=>{
    for(const width of [383,384,385]){
      const raster=rawCaptureToRaster(capture(width,2,()=>BLACK),384);
      expect(raster).toMatchObject({widthBytes:48,height:2});
      expect(raster.pixels).toHaveLength(96);
      expect(raster.pixels[47]).toBe(width===383?0xfe:0xff);
      expect(raster.pixels[48]).toBe(0xff);
    }
  });

  it('refuses a bad header, a wrong length or an unexpected width',()=>{
    const good=capture(8,1,()=>BLACK);
    for(const bad of ['',good.slice(good.indexOf('|')+1),'8|AAAA','0:1|','8:2|'+good.split('|')[1],good.slice(0,-8),'8:1|***'])expect(()=>rawCaptureToRaster(bad,8),bad).toThrow();
    expect(()=>rawCaptureToRaster(capture(768,1,()=>BLACK),384)).toThrow(/width/);
  });
});

describe('GS v 0 bands',()=>{
  it('sends at most 128 rows in each band and every row exactly once',()=>{
    const widthBytes=48,height=300,pixels=new Uint8Array(widthBytes*height).map((_,index)=>index%251);
    const output=rasterCommands({widthBytes,height,pixels});
    const rows:number[]=[],data:number[]=[];
    for(let at=0;at<output.length;){
      expect([...output.subarray(at,at+4)]).toEqual([0x1d,0x76,0x30,0x00]);
      expect(output.readUInt16LE(at+4)).toBe(widthBytes);
      const count=output.readUInt16LE(at+6);rows.push(count);
      data.push(...output.subarray(at+8,at+8+count*widthBytes));
      at+=8+count*widthBytes;
    }
    expect(rows).toEqual([128,128,44]);
    expect(Buffer.from(data).equals(Buffer.from(pixels))).toBe(true);
  });
});
