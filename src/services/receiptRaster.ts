import {Buffer} from 'buffer';

/** One bit per dot, 1 = black, each row padded to whole bytes: the layout GS v 0 prints. */
export type Raster={widthBytes:number;height:number;pixels:Uint8Array};

/** Dots darker than this (0 black, 255 white) print black. Above the middle, so thin letters stay solid on thermal paper. */
const BLACK_BELOW=160;
/** PixelRatio rounding makes a captured view a dot or so wider or narrower than asked; more than this means it was not laid out right. */
const WIDTH_TOLERANCE=4;
const BAND_ROWS=128;

const blank=(widthDots:number,height:number):Raster=>{const widthBytes=Math.ceil(widthDots/8);return {widthBytes,height,pixels:new Uint8Array(widthBytes*height)};};
const setDot=(raster:Raster,x:number,y:number)=>{const index=y*raster.widthBytes+(x>>3);raster.pixels[index]=(raster.pixels[index]??0)|(0x80>>(x&7));};

/**
 * react-native-view-shot's Android `raw` + `base64` result, "WIDTH:HEIGHT|<RGBA bytes>", as a raster exactly
 * `dots` wide. Android bitmaps hold premultiplied colour, so adding the missing alpha composites it over white.
 */
export function rawCaptureToRaster(raw:string,dots:number):Raster{
  const header=/^([1-9]\d{0,4}):([1-9]\d{0,5})\|/.exec(raw);
  if(!header)throw new Error('The receipt picture has no size header.');
  const width=Number(header[1]),height=Number(header[2]);
  const bytes=Buffer.from(raw.slice(header[0].length),'base64');
  if(bytes.length!==width*height*4)throw new Error('The receipt picture is incomplete.');
  if(Math.abs(width-dots)>WIDTH_TOLERANCE)throw new Error(`The receipt picture has the wrong width (${width} for ${dots} dots).`);
  const raster=blank(dots,height),columns=Math.min(width,dots);
  for(let y=0;y<height;y+=1)for(let x=0;x<columns;x+=1){
    const at=(y*width+x)*4;
    const light=.299*bytes[at]!+.587*bytes[at+1]!+.114*bytes[at+2]!+(255-bytes[at+3]!);
    if(light<BLACK_BELOW)setDot(raster,x,y);
  }
  return raster;
}

/** Places a raster of `width` dots in the middle of a `dots` wide paper. */
export function centerRaster(source:Raster,width:number,dots:number):Raster{
  const raster=blank(dots,source.height),offset=Math.max(0,Math.floor((dots-width)/2)),columns=Math.min(width,dots);
  for(let y=0;y<source.height;y+=1)for(let x=0;x<columns;x+=1){
    if(source.pixels[y*source.widthBytes+(x>>3)]!&(0x80>>(x&7)))setDot(raster,x+offset,y);
  }
  return raster;
}

/** `GS v 0` commands of at most 128 rows each, so a long receipt never overruns the printer's image buffer. */
export function rasterCommands({widthBytes,height,pixels}:Raster):Buffer{
  const parts:Buffer[]=[];
  for(let top=0;top<height;top+=BAND_ROWS){
    const rows=Math.min(BAND_ROWS,height-top);
    parts.push(Buffer.from([0x1d,0x76,0x30,0x00,widthBytes&0xff,(widthBytes>>8)&0xff,rows&0xff,(rows>>8)&0xff]),Buffer.from(pixels.subarray(top*widthBytes,(top+rows)*widthBytes)));
  }
  return Buffer.concat(parts);
}
