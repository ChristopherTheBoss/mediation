
const {contextBridge,ipcRenderer,webUtils}=require('electron');
window.addEventListener('DOMContentLoaded',()=>{
  const gutter=document.getElementById('shadow-gutter');
  if(process.platform==='win32' && gutter){
    let passing=false;
    function update(event){
      if(!event.isTrusted || event.buttons)return;
      const next=event.type==='mouseup'
        ? document.elementFromPoint(event.clientX,event.clientY)===gutter
        : event.target===gutter;
      if(next===passing)return;
      passing=next;
      ipcRenderer.send('window:shadow-pass-through',passing);
    }
    window.addEventListener('mouseover',update,true);
    window.addEventListener('mouseup',update,true);
  }
  document.documentElement.addEventListener('mouseleave',event=>{
    if(event.isTrusted && !event.relatedTarget) ipcRenderer.send('desktop-blur:leave');
  });
},{once:true});
const invoke=async(channel,...args)=>{const result=await ipcRenderer.invoke(channel,...args);if(!result.ok) throw new Error(result.error);return result.value;};
contextBridge.exposeInMainWorld('reel',{
  isWindows11:process.argv.includes('--mumedia-windows-11'),
  importDrop:files=>invoke('library:drop',files.map(file=>webUtils.getPathForFile(file))),
  dropStatus:()=>invoke('library:drop-status'),
  importSteam:()=>invoke('games:import'),chooseSteam:()=>invoke('games:choose'),launchGame:id=>invoke('games:launch',id),
  steamAccountStatus:()=>invoke('steam-account:status'),
  connectSteam:()=>invoke('steam-account:connect'),
  cancelSteam:()=>invoke('steam-account:cancel'),
  disconnectSteam:()=>invoke('steam-account:disconnect'),
  lastFmStatus:()=>invoke('lastfm:status'),
  configureLastFm:(key,secret)=>invoke('lastfm:configure',key,secret),
  connectLastFm:manual=>invoke('lastfm:connect',manual===true),
  finishLastFm:()=>invoke('lastfm:finish'),
  cancelLastFmApproval:()=>invoke('lastfm:cancel-approval'),
  disconnectLastFm:()=>invoke('lastfm:disconnect'),
  syncLastFm:()=>invoke('lastfm:sync'),
  lastFmLovedTracks:()=>invoke('lastfm:loved'),
  setLastFmLoved:(id,loved)=>invoke('lastfm:set-loved',id,loved),
  syncLastFmLoved:()=>invoke('lastfm:sync-loved'),
  openLastFmTrack:url=>invoke('lastfm:open-track',url),
  setLastFmScrobbling:enabled=>invoke('lastfm:scrobbling',enabled),
  stopLastFm:()=>invoke('lastfm:stop'),
  windowControl:action=>invoke('window:control',action),
  windowGesture:(action,value)=>invoke('window:gesture',action,value),
  listPlaylists:()=>invoke('playlists:list'),
  createPlaylist:(name,drop)=>invoke('playlists:create',name,drop),
  addToPlaylist:(id,drop,before=null)=>invoke('playlists:append',id,drop,before),
  movePlaylistTrack:(id,entryId,before)=>invoke('playlists:move',id,entryId,before),
  renamePlaylist:(id,name)=>invoke('playlists:rename',id,name),
  removePlaylistTrack:(id,entryId)=>invoke('playlists:remove',id,entryId),
  openPlaylistTrack:(id,entryId)=>invoke('playlists:open-track',id,entryId),
  openCanvas:()=>invoke('developer:open'),
  setDesktopBlur:enabled=>invoke('developer:desktop-blur',enabled),
  openDevTools:()=>invoke('developer:tools'),
  openAnimationDesigner:()=>invoke('developer:designer'),
  databaseStatus:()=>invoke('developer:databases'),
  runDatabaseScript:(id,action)=>invoke('developer:database-run',id,action),
  setRefreshButton:enabled=>invoke('developer:refresh-toggle',enabled),
  setForceSrgb:enabled=>invoke('developer:srgb-toggle',enabled),
  setTrackNumberPadding:enabled=>invoke('music:padding-toggle',enabled),
  setScrobbleDisplay:enabled=>invoke('music:scrobbles-toggle',enabled),
  scrobbleLibrary:()=>invoke('music:scrobble-library'),
  scrobbleBrowse:options=>invoke('music:scrobble-browse',options),
  closeScrobbleBrowse:()=>invoke('music:close-scrobble-browse'),
  scrobbleRange:(session,start,end)=>invoke('music:scrobble-range',session,start,end),
  scrobbleAlbum:id=>invoke('music:scrobble-album',id),
  scrobbleCounts:sources=>invoke('music:scrobble-counts',sources),
  scrobbleCover:(album,release,cacheOnly)=>invoke('music:scrobble-cover',album,release,cacheOnly),
  openSpotifyAlbum:id=>invoke('music:open-spotify-album',id),
  openBandcampAlbum:album=>invoke('music:open-bandcamp',album),
  openMusicBrainzGroup:id=>invoke('music:open-release-group',id),
  spotifySearchStatus:()=>invoke('spotify:search-status'),
  configureSpotifySearch:(id,secret)=>invoke('spotify:configure-search',id,secret),
  findSpotifyMatch:(album,track)=>invoke('spotify:find-and-open',album,track),
  confirmSpotifyMatch:(token,accepted)=>invoke('spotify:confirm-match',token,accepted),
  prefetchScrobbleCover:(album,release)=>invoke('music:prefetch-scrobble-cover',album,release),
  cancelScrobblePrefetch:()=>invoke('music:cancel-scrobble-prefetch'),
  setMediaBreak:milliseconds=>invoke('music:media-break',milliseconds),
  refreshInterface:()=>invoke('developer:refresh'),
  restartApplication:()=>invoke('developer:restart'),
  artwork:id=>invoke('artwork:get',id),
  videoThumbnail:id=>invoke('artwork:video-thumbnail',id),
  coverPalette:id=>invoke('artwork:palette',id),
  waveform:id=>invoke('waveform:get',id),
  readTags:id=>invoke('metadata:read',id),
  readLyrics:id=>invoke('lyrics:get',id),
  fetchLyrics:id=>invoke('lyrics:fetch',id),
  saveLyrics:(id,text)=>invoke('lyrics:save',id,text),
  setLyricsPitch:id=>invoke('lyrics:pitch',id),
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
    if(!['library','drop-import','playback','audio-peaks','notice','window-state','playback-shortcut','lastfm-status','lastfm-loved-changed','steam-account-status','scrobble-library-changed','database-job','native-scroll-input'].includes(channel)) throw new Error('Unsupported event');
    const handler=(_event,data)=>callback(data);ipcRenderer.on(channel,handler);
    return ()=>ipcRenderer.removeListener(channel,handler);
  }
});
