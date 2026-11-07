
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('reelCanvas',{close:()=>ipcRenderer.invoke('developer:close'),togglePlayback:()=>ipcRenderer.invoke('player:shortcut')});
