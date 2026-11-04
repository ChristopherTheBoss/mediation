const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('designerPlayback',{toggle:()=>ipcRenderer.invoke('player:shortcut')});
