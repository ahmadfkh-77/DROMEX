/** The only thing the screen is given: the two folder addresses and one call. */
import {contextBridge,ipcRenderer} from 'electron';

contextBridge.exposeInMainWorld('dromexHost',{
  folders:ipcRenderer.sendSync('dromex:folders'),
  call:(method:string,args:unknown[])=>ipcRenderer.invoke('dromex:call',method,args),
});
