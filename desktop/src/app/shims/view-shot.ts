/**
 * react-native-view-shot's raw capture: "WIDTH:HEIGHT|<RGBA bytes>". The drawn receipt text is copied, with the
 * styles the browser worked out for it, into a picture and read back from a canvas.
 */
export async function captureRef(ref:{current:unknown},_options?:unknown):Promise<string>{
  const element=ref.current as HTMLElement|null;
  if(!element)throw new Error('There is nothing to photograph.');
  const width=element.offsetWidth,height=element.offsetHeight;
  const copy=element.cloneNode(true) as HTMLElement;
  inlineStyles(element,copy);
  const markup=new XMLSerializer().serializeToString(copy);
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">${markup}</foreignObject></svg>`;
  const image=new Image();
  image.src=`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const context=canvas.getContext('2d')!;
  context.fillStyle='#fff';context.fillRect(0,0,width,height);
  context.drawImage(image,0,0);
  const{data}=context.getImageData(0,0,width,height);
  let binary='';
  for(let at=0;at<data.length;at+=0x8000)binary+=String.fromCharCode(...data.subarray(at,at+0x8000));
  return `${width}:${height}|${btoa(binary)}`;
}

function inlineStyles(source:Element,copy:Element){
  const computed=getComputedStyle(source);
  let text='';
  for(let index=0;index<computed.length;index+=1){const name=computed[index]!;text+=`${name}:${computed.getPropertyValue(name)};`;}
  copy.setAttribute('style',text);
  for(let index=0;index<source.children.length;index+=1)inlineStyles(source.children[index]!,copy.children[index]!);
}
