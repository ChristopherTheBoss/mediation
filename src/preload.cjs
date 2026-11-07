
const {contextBridge,ipcRenderer}=require('electron');
const invoke=async(channel,...args)=>{const result=await ipcRenderer.invoke(channel,...args);if(!result.ok) throw new Error(result.error);return result.value;};
contextBridge.exposeInMainWorld('reel',{
  importSteam:()=>invoke('games:import'),chooseSteam:()=>invoke('games:choose'),launchGame:id=>invoke('games:launch',id),
  windowControl:action=>invoke('window:control',action),
  openCanvas:()=>invoke('developer:open'),
  openDevTools:()=>invoke('developer:tools'),
  openAnimationDesigner:()=>invoke('developer:designer'),
  setRefreshButton:enabled=>invoke('developer:refresh-toggle',enabled),
  setForceSrgb:enabled=>invoke('developer:srgb-toggle',enabled),
  setTrackNumberPadding:enabled=>invoke('music:padding-toggle',enabled),
  setMediaBreak:milliseconds=>invoke('music:media-break',milliseconds),
  refreshInterface:()=>invoke('developer:refresh'),
  restartApplication:()=>invoke('developer:restart'),
  artwork:id=>invoke('artwork:get',id),
  coverPalette:id=>invoke('artwork:palette',id),
  waveform:id=>invoke('waveform:get',id),
  readTags:id=>invoke('metadata:read',id),
  analyzeEmbeddedArtwork:ids=>invoke('metadata:artwork',ids),
  cancelEmbeddedArtwork:()=>invoke('metadata:artwork-cancel'),
  saveTags:edit=>invoke('metadata:save',edit),
  restoreTags:edit=>invoke('metadata:restore',edit),
  openTagPatches:()=>invoke('metadata:patches-folder'),
  setUndoPatchDefault:enabled=>invoke('music:undo-patch-default',enabled),
  library:()=>invoke('library:get'),addFolders:()=>invoke('library:add'),scan:()=>invoke('library:scan'),
  removeFolder:folder=>invoke('library:remove',folder),favorite:id=>invoke('library:favorite',id),
  chooseEngine:()=>invoke('engine:choose'),play:(id,ids)=>invoke('player:play',id,ids),
  control:(action,value)=>invoke('player:control',action,value),
  subscribe:(channel,callback)=>{
    if(!['library','playback','notice','window-state','playback-shortcut'].includes(channel)) throw new Error('Unsupported event');
    const handler=(_event,data)=>callback(data);ipcRenderer.on(channel,handler);
    return ()=>ipcRenderer.removeListener(channel,handler);
  }
});
