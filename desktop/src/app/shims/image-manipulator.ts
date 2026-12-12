/** expo-image-manipulator, as far as DROMEX uses it: resize by width and re-save, with the browser engine's canvas. */
import {call} from '../bridge';

export const SaveFormat={JPEG:'jpeg',PNG:'png'} as const;

/** The bytes are read through the app, so the canvas may read the picture back. Camera rotation is applied. */
export async function loadImage(uri:string):Promise<ImageBitmap>{
  const bytes=await call<Uint8Array>('fs.readBytes',uri);
  return createImageBitmap(new Blob([bytes as BlobPart]),{imageOrientation:'from-image'});
}

export async function manipulateAsync(uri:string,actions:Array<{resize?:{width?:number}}>,{format='jpeg',compress=1}:{format?:'jpeg'|'png';compress?:number;base64?:boolean}={}){
  const image=await loadImage(uri);
  const wanted=actions.find(action=>action.resize?.width)?.resize?.width??image.width;
  const canvas=document.createElement('canvas');
  canvas.width=wanted;canvas.height=Math.max(1,Math.round(image.height*wanted/image.width));
  const context=canvas.getContext('2d')!;
  if(format==='jpeg'){context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);}
  context.drawImage(image,0,0,canvas.width,canvas.height);image.close();
  const dataUrl=canvas.toDataURL(`image/${format}`,compress);
  return{uri:dataUrl,width:canvas.width,height:canvas.height,base64:dataUrl.slice(dataUrl.indexOf(',')+1)};
}
