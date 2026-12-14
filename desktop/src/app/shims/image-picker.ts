/** expo-image-picker. There is no camera on the laptop: both choices open the Windows "Open" window. */
import {call} from '../bridge';
import {loadImage} from './image-manipulator';

export const requestMediaLibraryPermissionsAsync=async()=>({granted:true});
export const requestCameraPermissionsAsync=async()=>({granted:true});

export async function launchImageLibraryAsync(_options?:unknown){
  const picked=await call<{uri:string;name:string}|null>('dialog.pickFile',true);
  if(!picked)return{canceled:true as const,assets:null};
  const image=await loadImage(picked.uri);
  const{width,height}=image;image.close();
  return{canceled:false as const,assets:[{uri:picked.uri,width,height}]};
}
export const launchCameraAsync=launchImageLibraryAsync;
