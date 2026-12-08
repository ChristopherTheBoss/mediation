
const {app,BrowserWindow,BaseWindow,ipcMain,dialog,Menu,shell,screen,systemPreferences,protocol,nativeImage,powerMonitor,safeStorage}=require('electron');
const path=require('node:path');
const {isWindows11}=require('./windows-version.cjs');
const {createColorProfilePreference}=require('./color-profile.cjs');
const {AlbumArtwork}=require('./artwork.cjs');
const {SteamArtwork}=require('./steam-artwork.cjs');
const {VideoThumbnails}=require('./video-thumbnails.cjs');
const {rememberPosition,playbackStartPosition}=require('./resume-position.cjs');
const {mediaBoundary,mediaBreakDuration,createMediaBreak,MAX_MEDIA_BREAK_MS}=require('./media-break.cjs');
const {createLastFmAccount}=require('./lastfm.cjs');
const {lastFmTrackUrl,lastFmIdentity}=require('./lastfm-identity.cjs');
const {loadScrobbleLibrary,loadScrobbleAlbum,loadScrobbleCounts,startScrobbleBrowse,updateScrobblePlaytime}=require('./scrobble-library.cjs');
const {createSpotifySearch}=require('./spotify-search.cjs');
const {createBandcampSearch}=require('./bandcamp.cjs');
const {createDatabaseTools}=require('./database-tools.cjs');
const {createPlaylists}=require('./playlists.cjs');
const {ScrobbleCovers}=require('./scrobble-covers.cjs');
protocol.registerSchemesAsPrivileged([{scheme:'mumedia-art',privileges:{standard:true,secure:true}}]);
const {WINDOWS_APP_ID,prepareShortcutLaunch,windowRelaunchDetails}=require('./windows-shortcut.cjs');
if(process.platform==='win32')app.setAppUserModelId(WINDOWS_APP_ID);
if(process.argv.includes('--mumedia-create-shortcut')){require('../scripts/create-shortcut.cjs');return;}
const shortcutStartup=prepareShortcutLaunch();
if(!shortcutStartup.ok){dialog.showErrorBox('µmedia could not start',shortcutStartup.message);app.exit(1);return;}
// Resolve the launcher's data directory before reading early Chromium settings.
const dataDirectory=path.resolve(process.env.REEL_DATA_DIR||path.join(app.getPath('appData'),'reel-media-library'));
require('node:fs').mkdirSync(dataDirectory,{recursive:true});
app.setPath('userData',dataDirectory);
app.setName('µmedia');
const colorProfile=createColorProfilePreference(dataDirectory,app.commandLine);
const windowIcon=path.join(__dirname,'assets','mumedia.png');
const {readDefaultAccentColor,dimAccentColor}=require('./window-accent.cjs');
const {attachResizeBorder}=require('./resize-border.cjs');
const {createWindowGeometry}=require('./window-geometry.cjs');
const {LibraryBackend}=require('./backend.cjs');
const {createLibraryMonitor}=require('./library-monitor.cjs');
const {inferDestination,planImport,copyImportFile}=require('./drop-import.cjs');
const {WaveformWorker}=require('./waveform-worker.cjs');
const {AlbumPalettes}=require('./album-palettes.cjs');
const appId=value=>typeof value==='string'&&/^[1-9]\d{0,9}$/.test(value)&&Number(value)<=4294967295?value:null;
const {Mpv,findMpvLibrary}=require('./mpv.cjs');
const {createVideoSurface}=require('./video-surface.cjs');
const {createDeveloperCanvas}=require('./developer-canvas.cjs');
const {createDesktopBlur}=require('./desktop-blur.cjs');
const {createAnimationDesigner}=require('./designer.cjs');
const {attachDeveloperTools}=require('./developer-tools.cjs');
const {createFullscreenTransition}=require('./fullscreen-transition.cjs');
const fullscreenTransition=createFullscreenTransition();
const {createVideoScaleTransition}=require('./video-scale-transition.cjs');
const videoScaleTransition=createVideoScaleTransition();
// Captured fresh at startup; the adjusted color never replaces the original.
let defaultAccentColor=null,borderAccentColor=null;
let artwork;
let videoThumbnails;
let waveforms;
let albumPalettes;
let libraryMonitor;
let lastFm,steamAccount;
let databaseTools;
let playlists;
let acceptedLibrarySequence=0;
let win,video,mpv,state,items=[],queue=[],index=-1,last={},backend,backendSettings={},backendHasIndex=false,saveChain=Promise.resolve(),scanPromise;
let playbackVolume=100;
let playbackRate=1;
let lyricLoop=null;
let lyricsPitchTrack=null;
let scrubSession=null;
const scrubGainDb=20*Math.log10(0.5);
let playRequest=0;
// The native playlist contains the current entry and at most one successor.
// mpv entry IDs distinguish repeated paths and events from a replaced queue.
let playingEntry=null,upcoming=null;
function forgetNativeQueue(){playingEntry=null;upcoming=null;}
function syncNextSong(){
  if(!mpv||!playingEntry||app.isQuitting)return;
  const current=items.find(item=>item.id===queue[index]);
  const next=items.find(item=>item.id===queue[index+1]);
  const eligible=current?.kind==='music'&&next?.kind==='music'&&!scrubSession&&
    !(mediaBreakDuration(backendSettings)>0&&mediaBoundary(current,next));
  if(upcoming&&eligible&&upcoming.id===next.id&&upcoming.path===next.path)return;
  if(upcoming){
    // If mpv already crossed the boundary, let its START_FILE event claim it.
    if(mpv.get('playlist-playing-pos')==='1')return;
    mpv.command('playlist-remove',1);
    upcoming=null;
  }
  if(!eligible)return;
  mpv.command('loadfile',next.path,'append',-1,'start=0,vid=no');
  upcoming={id:next.id,path:next.path,entry:mpv.get('playlist/1/id')};
}
function prepareNextSong(){
  try{syncNextSong();}catch(error){send('notice','Could not prepare the next song: '+error.message);}
}
let restartRequested=false;
const mediaBreak=createMediaBreak({advance:next=>playAt(next,{reason:'queue-ended'}),changed:()=>sendPlayback(),failure:message=>send('notice',message)});
function send(channel,data){if(win && !win.isDestroyed() && !win.webContents.isCrashed?.()) win.webContents.send(channel,data);}
let accountApprovalActive=false;
function prepareAccountApprovalWindow(){
  if(app.isQuitting||!win||win.isDestroyed())return;
  if(accountApprovalActive)throw new Error('Finish the current browser approval first.');
  const window=win;
  const windows=process.platform==='win32';
  const pinned=windows&&!window.isAlwaysOnTop();
  if(pinned)window.setAlwaysOnTop(true);
  if(windows&&!window.isMinimized())window.minimize();
  accountApprovalActive=true;
  return restore=>{
    accountApprovalActive=false;
    if(window.isDestroyed())return;
    const returning=restore&&!app.isQuitting;
    if(returning){
      if(window.isMinimized())window.restore();
      window.focus();
    }
    if(pinned)window.setAlwaysOnTop(false);
    if(returning&&!window.isFocused()){
      if(windows)window.moveTop();
      window.flashFrame(true);
    }
  };
}
function sendPlayback(extra){send('playback',{...last,current:queue[index]||null,index,queue,intermission:mediaBreak.pending,lyricLoop,playbackRate,...extra});}
function applyLyricsPitch(){
  const current=mpv?.get('pitch');
  if(current==null)return;
  // With mpv's pitch correction off, the raw pitch ratio is the playback rate.
  // Multiplying by its inverse square root leaves half the shift in semitones.
  const pitch=!scrubSession&&lyricsPitchTrack!==null&&lyricsPitchTrack===queue[index]?1/Math.sqrt(playbackRate):1;
  if(Math.abs(Number(current)-pitch)>1e-6)mpv.command('set','pitch',pitch);
}
function clearLyricLoop(){
  if(!lyricLoop)return;
  mpv.command('set','ab-loop-b','no');
  lyricLoop=null;
}
function setLyricLoop({id,start,end}={}){
  if(start===undefined&&end===undefined){
    if(lyricLoop&&lyricLoop.id===id){clearLyricLoop();sendPlayback();}
    return;
  }
  if(!mpv||id!==queue[index]||last.idle||!items.some(item=>item.id===id&&item.kind==='music'))
    throw new Error('Play this song to loop a lyric line.');
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>=end||!(end/1000<=last.duration))
    throw new Error('Set a start and end within the song to loop a lyric line.');
  clearLyricLoop();
  try{
    mpv.command('set','ab-loop-a',start/1000);
    mpv.command('set','ab-loop-b',end/1000);
    mpv.command('seek',start/1000,'absolute+exact');
  }catch(error){
    mpv.command('set','ab-loop-b','no');
    throw error;
  }
  lyricLoop={id,start,end};
  sendPlayback();
}
function finishScrub(position){
  if(!scrubSession)return;
  const {paused,direction,duration,gain}=scrubSession;
  scrubSession=null;
  try{
    mpv.command('set','pause','yes');
    mpv.command('set','volume-gain',gain);
    if(direction==='backward')mpv.command('set','play-direction','forward');
    mpv.command('set','speed',playbackRate);
    applyLyricsPitch();
    if(Number.isFinite(position)){
      const target=Math.max(0,Math.min(duration,position));
      mpv.command('seek',target,'absolute+exact');
      last={...last,position:target,paused,volume:playbackVolume};
    }
  }finally{
    try{mpv.command('set','keep-open','no');}
    finally{mpv.command('set','pause',paused?'yes':'no');prepareNextSong();}
  }
  sendPlayback();
}
function cancelScrub(){finishScrub(scrubSession?.origin);}
function updateScrub({phase,id,token,position,rate}={}){
  if(phase==='start'){
    const item=items.find(item=>item.id===id);
    if(!mpv||id!==queue[index]||last.idle||!(last.duration>0)||
      !item||item.kind==='game'||mpv.get('seekable')==='no')return {scrubbing:false};
    if(!Number.isSafeInteger(token)||!Number.isFinite(position)||!Number.isFinite(rate))return {scrubbing:false};
    cancelScrub();
    const gain=mpv.get('volume-gain');
    if(gain===null||!Number.isFinite(Number(gain)))return {scrubbing:false};
    clearLyricLoop();
    // mpv warns that reversing with hardware video decoding can exhaust GPU memory.
    const hwdec=item.kind==='video'?mpv.get('hwdec-current'):null;
    scrubSession={id,token,origin:last.position,duration:last.duration,paused:!!last.paused,
      direction:'forward',moving:false,gain:Number(gain),canReverse:item.kind!=='video'||hwdec==='no'};
  }else if(!scrubSession||scrubSession.id!==id||scrubSession.token!==token)return {scrubbing:false};
  if(phase==='finish'&&Number.isFinite(position)){finishScrub(position);return {scrubbing:true};}
  if(phase==='cancel'){cancelScrub();return;}
  if((phase!=='start'&&phase!=='move')||!Number.isFinite(position)||!Number.isFinite(rate))return;

  try{
    if(phase==='start'){
      mpv.command('set','keep-open','always');
      prepareNextSong();
      mpv.command('set','pause','yes');
      mpv.command('set','volume-gain',scrubSession.gain+scrubGainDb);
      applyLyricsPitch();
    }
    if(rate===0||(rate<0&&!scrubSession.canReverse)){
      mpv.command('set','pause','yes');
      scrubSession.moving=false;
    }else{
      const direction=rate<0?'backward':'forward';
      if(direction!==scrubSession.direction){
        mpv.command('set','play-direction',direction);
        scrubSession.direction=direction;
      }
      mpv.command('set','speed',Math.max(0.25,Math.min(4,Math.abs(rate))));
      if(!scrubSession.moving||mpv.get('pause')==='yes'){
        const target=Math.max(0,Math.min(scrubSession.duration,position));
        mpv.command('seek',target,'absolute+exact');
        mpv.command('set','pause','no');
      }
      scrubSession.moving=true;
    }
    if(phase==='start'){
      last={...last,volume:playbackVolume};
      sendPlayback();
    }
    return {scrubbing:true};
  }catch(error){
    cancelScrub();
    throw error;
  }
}
function save(){const value=JSON.parse(JSON.stringify({positions:state.positions,positionSavedAt:state.positionSavedAt||{},dll:state.dll}));saveChain=saveChain.catch(()=>{}).then(()=>backend.call('playback.save',value));return saveChain;}
async function saveForPlayback(){try{await save();}catch(e){send('notice','Could not save playback position: '+e.message);}}
function playbackSnapshot(){return {positions:state.positions,queue,index,current:queue[index]||null,engine:!!mpv,engineAvailable:process.platform==='win32'&&!!findMpvLibrary(state.dll)};}
function snapshot(){return {items,folders:state.folders,favorites:state.favorites,...playbackSnapshot(),developerRefreshEnabled:backendSettings.developer_refresh_button==='1',desktopBlurEnabled:process.platform==='win32'&&backendSettings.developer_desktop_blur==='1',forceSrgbEnabled:colorProfile.enabled,forceSrgbActive:colorProfile.active,musicShowScrobbles:backendSettings.music_show_scrobbles==='1',musicTrackNumberPadding:backendSettings.music_pad_track_numbers!=='0',musicMediaBreakMs:mediaBreakDuration(backendSettings),musicSaveUndoPatch:backendSettings.music_save_undo_patch==='1',steamSource:backendSettings.steam_source||''};}
function remember(){rememberPosition(state,items.find(item=>item.id===queue[index]),last);}
function acceptLibrary(value){
  const sequence=backend.sequenceOf(value);
  // Promise chains can finish out of order even though Rust handles requests serially.
  if(sequence&&sequence<acceptedLibrarySequence)return false;
  acceptedLibrarySequence=Math.max(acceptedLibrarySequence,sequence);
  const positions=state?.positions,positionSavedAt=state?.positionSavedAt,dll=state?.dll;
  state=value.state;
  // Playback can advance while a Rust scan is running; keep the current session's positions.
  if(positions)state.positions={...state.positions,...positions};
  if(positionSavedAt)state.positionSavedAt={...state.positionSavedAt,...positionSavedAt};
  if(dll!==undefined)state.dll=dll;
  items=value.items.sort((a,b)=>a.title.localeCompare(b.title));
  backendSettings=value.settings;backendHasIndex=value.hasIndex;
  prepareNextSong();
  return true;
}
function publishLibrary(value,watched=false){
  const accepted=acceptLibrary(value);
  if(value.artworkChanged)artwork?.clear();
  // A newer snapshot already contains these index changes; still deliver artwork invalidation.
  if(!accepted&&!value.artworkChanged)return snapshot();
  const result={...snapshot(),warnings:accepted?value.warnings||[]:[],...(value.artworkChanged?{artworkChanged:true}:{})};
  if(watched)result.watched=true;
  send('library',result);return result;
}
let importJob=null,importStatus=null;
function reportImport(status){
  importStatus=status.finished?null:{...importStatus,...status};
  send('drop-import',status);
}
async function importDestination(sources){
  const folders=[...state.folders];
  if(folders.length===1)return folders[0];
  if(folders.length){
    const inferred=await inferDestination(sources,folders,items);
    if(inferred)return inferred;
    const {response}=await dialog.showMessageBox(win,{
      message:'Copy into which watched folder?',buttons:[...folders,'Cancel'],
      cancelId:folders.length,noLink:true
    });
    return folders[response];
  }
  const choice=await dialog.showOpenDialog(win,{title:'Choose a folder to watch and import into',properties:['openDirectory','createDirectory']});
  if(choice.canceled)return;
  publishLibrary(await backend.call('folders.add',{folders:choice.filePaths}));
  return choice.filePaths[0];
}
async function importDrop(sources){
  const root=await importDestination(sources);
  if(!root)return;
  reportImport({message:'Reading the folder and its tags…'});
  let copied=0,review=[];
  try{
    const {files,skipped}=await planImport(sources,root);
    if(!files.length)throw new Error('No new files to copy. Existing files and links are skipped.');
    const preview=await backend.call('library.preview',files,600000);
    if(!preview.length)throw new Error('The drop contains no new supported media.');
    review=preview.filter(item=>item.kind==='music');
    reportImport({review,message:'Copying '+files.length+' files to '+root+'…'});
    for(const file of files){
      if(app.isQuitting)break;
      await copyImportFile(file);
      copied++;
      reportImport({message:'Copied '+copied+' of '+files.length+' files.'});
    }
    reportImport({message:'Indexing the copied files…'});
    const paths=[...new Set(files.map(file=>path.dirname(file.destination)))];
    const scope=paths.length>2048?{paths:[],full:true}:{paths};
    publishLibrary(await backend.call('library.reconcile',scope,600000));
    const indexed=new Set(items.map(item=>item.id));
    if(review.some(item=>!indexed.has(item.id)))throw new Error('Some tracks could not be indexed. Rescan the library.');
    reportImport({finished:true,message:'Copied '+copied+' files.'+(skipped?' Skipped '+skipped+' existing files or links.':'')});
  }catch(error){
    reportImport({finished:true,failed:true,message:'Copied '+copied+' files. '+error.message});
  }
}
let steamScanPromise;
async function refreshGames({choose=false,prompt=false}={}){
  if(steamScanPromise){await steamScanPromise;return refreshGames({choose,prompt});}
  steamScanPromise=(async()=>{
    let source=backendSettings.steam_source||await backend.call('steam.discover');
    if(choose || (!source&&prompt)){
      const result=await dialog.showOpenDialog(win,{title:'Choose Steam libraryfolders.vdf',defaultPath:source||undefined,filters:[{name:'Steam library folders',extensions:['vdf']}],properties:['openFile']});
      if(result.canceled)return snapshot();
      source=result.filePaths[0];
    }
    if(!source)return snapshot();
    const result=await backend.call('steam.import',{file:source});
    return app.isQuitting?snapshot():publishLibrary(result);
  })();
  try{return await steamScanPromise;}finally{steamScanPromise=null;}
}
async function refresh(){
  if(scanPromise)return scanPromise;
  artwork?.clear();
  scanPromise=backend.call('library.scan').then(value=>app.isQuitting?snapshot():publishLibrary(value)).finally(()=>{scanPromise=null;});
  return scanPromise;
}
async function enterFullscreen(options={}){
  const target=video,player=mpv;
  videoScaleTransition.rememberWindow(target);
  const paused=player?.get('pause')==='yes';
  const available=()=>mpv===player&&player?.ctx&&!target.isDestroyed()&&!app.isQuitting;
  const current=()=>available()&&target.isVisible();
  try{await fullscreenTransition.enter(target,{
    ...options,
    hold:()=>{if(available())player.command('set','pause','yes');},
    play:()=>{if(current())player.command('set','pause','no');},
    restore:()=>{if(current())player.command('set','pause',paused?'yes':'no');}
  });}finally{if(!target.isDestroyed())target.emit('refresh-cursor');}
}
async function toggleFullscreen(){
  if(!video||video.isDestroyed())return;
  if(fullscreenTransition.isRunning())return fullscreenTransition.wait();
  if(videoScaleTransition.isRunning())return videoScaleTransition.wait();
  await videoScaleTransition.setFullscreen(video,!video.isFullScreen());
}
function engine(){
  if(mpv) return;
  if(process.platform!=='win32') throw new Error('This first version targets Windows.');
  video=new BaseWindow({icon:windowIcon,width:1000,height:640,show:false,frame:false,title:'µmedia · Playback',backgroundColor:'#000000',autoHideMenuBar:true});
  const host=video;
  if(borderAccentColor)host.setAccentColor(borderAccentColor);
  // Keep the native video surface free of Chromium's full-window web view.
  host.on('close',event=>{
    if(app.isQuitting)return;
    event.preventDefault();
    host.hide();
    if(host.isFullScreen())host.setFullScreen(false);
    if(mpv)mpv.command('set','pause','yes');
    if(!win.isDestroyed()){win.show();win.focus();}
  });
  host.setMenu(Menu.buildFromTemplate([{label:'Playback',submenu:[
    {label:'Play / pause',accelerator:'Space',click:()=>{if(mpv)mpv.command('cycle','pause');}},
    {label:'Fullscreen',accelerator:'F11',click:()=>toggleFullscreen().catch(e=>send('notice',e.message))},
    {label:'Close video',accelerator:'Escape',click:()=>host.close()},
    {label:'Back to library',click:()=>{win.show();win.focus();}}
  ]}]));
  try{const surface=createVideoSurface(video);attachResizeBorder(video,{idleColor:borderAccentColor??video.getAccentColor(),hoverColor:defaultAccentColor??true});videoScaleTransition.register(video,surface);mpv=new Mpv(state.dll,surface.handle,{'log-file':path.join(app.getPath('userData'),'playback.log'),'msg-level':'all=warn'});}
  catch(e){video.destroy();video=null;throw e;}
  const player=mpv;
  // libmpv owns the native video cursor; Electron owns fullscreen state.
  const syncCursor=()=>{if(player.ctx)player.command('set','cursor-autohide',host.isFullScreen()?'always':'no');};
  host.on('enter-full-screen',syncCursor);
  host.on('leave-full-screen',syncCursor);
  syncCursor();
  mpv.on('file-started',entry=>{
    if(!upcoming||entry!==upcoming.entry)return;
    playingEntry=entry;upcoming=null;
    ++index;
    mpv.command('playlist-remove',0); // discard the finished predecessor
    const item=items.find(item=>item.id===queue[index]);
    if(item)video.setTitle('µmedia · '+item.title);
    last={position:0,duration:0,idle:false,paused:false,volume:playbackVolume};
    applyLyricsPitch();
    // Extremely short files can finish before the JS event queue drains.
    // In that case the ordinary EOF handler starts the following song.
    if(mpv.get('playlist-playing-pos')==='0')prepareNextSong();
    sendPlayback({engine:true});
  });
  mpv.on('file-loaded',entry=>{
    if(entry!==playingEntry)return;
    const item=items.find(item=>item.id===queue[index]);
    if(item)lastFm?.startPlayback(item);
  });
  mpv.on('audio-peaks',levels=>send('audio-peaks',levels));
  mpv.on('state',s=>{
    player.setPeakMeterActive(!s.idle&&!s.paused&&!win.isDestroyed()&&win.isVisible()&&!win.isMinimized());
    lastFm?.observePlayback({...s,seeking:!!scrubSession||player.get('seeking')==='yes'},playbackRate);
    if(scrubSession){
      if(!s.idle)return;
      finishScrub();
    }
    last=s;if(s.idle)clearLyricLoop();sendPlayback();
  });
  mpv.on('failure',message=>send('notice',message));
  mpv.on('ended',entry=>{
    if(entry!==playingEntry)return;
    player.pauseFade?.restore();
    lastFm?.startPlayback(null);
    if(scrubSession){finishScrub();return;}
    clearLyricLoop();
    const id=queue[index];if(id){state.positions[id]=0;if(state.positionSavedAt)delete state.positionSavedAt[id];}
    playingEntry=null;
    if(upcoming){
      // Audio is already queued in mpv. Save off the playback path; START_FILE
      // advances the UI once, without issuing another load or a pause ramp.
      void saveForPlayback();
      return;
    }
    last={...last,idle:true};
    if(index+1<queue.length){
      const boundary=mediaBoundary(items.find(item=>item.id===id),items.find(item=>item.id===queue[index+1]));
      if(mediaBreak.start(boundary,index+1,mediaBreakDuration(backendSettings)))save().catch(e=>send('notice',e.message));
      else playAt(index+1,{reason:'queue-ended'}).catch(e=>send('notice',e.message));
    }else {sendPlayback();send('notice','Queue finished');save().catch(e=>send('notice',e.message));}
  });
}
async function playAt(next,{fullscreen=false,reason='selected',startAt}={}){
  cancelScrub();
  forgetNativeQueue();
  const request=++playRequest;mediaBreak.cancel();
  const item=items.find(x=>x.id===queue[next]);
  if(!item || item.kind==='game') throw new Error('This file is no longer in the library. Rescan your folders.');
  remember();await saveForPlayback();if(request!==playRequest||app.isQuitting)return playbackSnapshot();engine();
  const resume=playbackStartPosition(state,item,{reason,startAt});
  const startFullscreen=fullscreen&&item.kind==='video';
  const load=()=>{
    clearLyricLoop();
    video.setTitle('µmedia · '+item.title);
    // Initialize the GPU surface only after its native parent is visible.
    if(item.kind==='video') video.show();else video.hide();
    mpv.command('set','volume',playbackVolume);
    if(startFullscreen)mpv.command('set','pause','yes');
    lastFm?.startPlayback(null);
    mpv.command('loadfile',item.path,'replace',-1,'start='+resume+',vid='+(item.kind==='video'?'auto':'no'));
    playingEntry=mpv.get('playlist/0/id');
    index=next;last={position:resume,duration:0,idle:false,paused:startFullscreen,volume:playbackVolume};
    mpv.command('set','speed',playbackRate);
    applyLyricsPitch();
    mpv.command('set','pause',startFullscreen?'yes':'no');
    prepareNextSong();
    sendPlayback({engine:true});
  };
  if(startFullscreen){
    // Show and load the video under black, avoiding a windowed-video flash.
    await enterFullscreen({showWhenCovered:true,prepare:load});
  }else load();
  return playbackSnapshot();
}
function handle(name,fn){ipcMain.handle(name,async(event,...args)=>{
  if(event.sender!==win.webContents || event.senderFrame!==win.webContents.mainFrame) throw new Error('Untrusted request');
  try{return {ok:true,value:await fn(...args)};}catch(e){return {ok:false,error:e.message};}
});}
app.whenReady().then(async()=>{
  try{
    backend=new LibraryBackend(app.getPath('userData'),{watchFolders:process.platform==='win32',autoRestart:true,powerMonitor});
    libraryMonitor=createLibraryMonitor({
      reconcile:params=>backend.call('library.reconcile',params),
      publish:value=>publishLibrary(value,true),
      notice:message=>send('notice',message),
    });
    backend.on('library-change',change=>libraryMonitor.changed(change));
    backend.on('failure',message=>send('notice',message));
    backend.on('recovered',value=>{if(!app.isQuitting)publishLibrary(value);});
    acceptLibrary(await backend.initialize());
  }catch(e){dialog.showErrorBox('µmedia library',e.message);app.quit();return;}
  artwork=new AlbumArtwork(dataDirectory,{inspect:data=>nativeImage.createFromBuffer(data).getSize(),embedded:id=>backend.call('artwork.embedded',{id})});
  if(process.platform==='win32')videoThumbnails=new VideoThumbnails(nativeImage);
  waveforms=new WaveformWorker(dataDirectory,{powerMonitor});
  albumPalettes=new AlbumPalettes(asset=>backend.call('palette.generate',{asset},60000));
  const steamArtwork=new SteamArtwork(dataDirectory,{inspect:data=>nativeImage.createFromBuffer(data).getSize()});
  let scrobbleLibraryRequest,scrobbleLibraryRevision=0;
  let scrobbleBrowse,browseSession=0;
  let scrobbleCovers=new Map(),scrobbleAlbums=new Map();
  function closeScrobbleBrowse(){
    scrobbleBrowse?.worker.close();
    scrobbleBrowse=null;
  }
  const spotifySearch=createSpotifySearch({directory:dataDirectory,safeStorage,openExternal:uri=>shell.openExternal(uri)});
  const bandcampSearch=createBandcampSearch({openExternal:url=>shell.openExternal(url)});
  const scrobbleArtwork=new ScrobbleCovers(dataDirectory,{nativeImage});
  function scrobbleLibraryChanged(reason){
    scrobbleLibraryRevision++;
    closeScrobbleBrowse();
    scrobbleArtwork.cancelPrefetch();
    if(reason==='account'){scrobbleCovers.clear();scrobbleAlbums.clear();send('lastfm-loved-changed');}
    send('scrobble-library-changed',reason??'history');
  }
  databaseTools=createDatabaseTools({
    directory:dataDirectory,
    changed:job=>send('database-job',job),
    catalogChanged:()=>scrobbleLibraryChanged('catalog'),
  });
  handle('developer:databases',()=>databaseTools.status());
  handle('developer:database-run',(id,action)=>databaseTools.start(id,action));
  protocol.handle('mumedia-art',request=>{
    const url=new URL(request.url);
    if(url.hostname!=='steam')return artwork.response(request.url);
    const appid=url.pathname.slice(1);
    if(!items.some(item=>item.kind==='game'&&item.appid===appid))return new Response(null,{status:404});
    return steamArtwork.response(backendSettings.steam_source,appid);
  });
  Menu.setApplicationMenu(null);
  const windowLimits={minWidth:960,minHeight:650};
  win=new BrowserWindow({icon:windowIcon,frame:false,transparent:true,resizable:false,hasShadow:false,width:1340,height:880,...windowLimits,title:'µmedia',backgroundColor:'#00000000',webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,additionalArguments:isWindows11(process.platform)?['--mumedia-windows-11']:[]}});
  const windowGeometry=createWindowGeometry(win,screen,windowLimits);
  let shadowPassThrough=false;
  function setShadowPassThrough(value){
    if(value===shadowPassThrough || win.isDestroyed())return;
    win.setIgnoreMouseEvents(value,value?{forward:true}:{});
    shadowPassThrough=value;
  }
  win.webContents.on('ipc-message',(event,channel,value)=>{
    if(channel==='window:shadow-pass-through' && process.platform==='win32' &&
        event.senderFrame===win.webContents.mainFrame && typeof value==='boolean')
      setShadowPassThrough(value);
  });
  win.webContents.on('did-start-navigation',event=>{
    if(event.isMainFrame && !event.isSameDocument)setShadowPassThrough(false);
  });
  win.webContents.on('render-process-gone',()=>setShadowPassThrough(false));
  let rendererExited=false, firstFrameLoaded;
  const firstLoad=new Promise(resolve=>{firstFrameLoaded=resolve;});
  const loadLibraryWindow=async()=>{
    await win.loadFile(path.join(__dirname,'index.html'));
    firstFrameLoaded();
  };
  require('./renderer-recovery.cjs').attachRendererRecovery(win,{
    reload:loadLibraryWindow,
    isQuitting:()=>app.isQuitting,
    record:entry=>{
      rendererExited=true;
      require('node:fs').appendFile(path.join(dataDirectory,'renderer-exits.log'),JSON.stringify(entry)+'\n',error=>{
        if(error)console.warn('Could not log renderer exit',error.message);
      });
    },
    onUnavailable:async()=>{
      const {response}=await dialog.showMessageBox(win,{type:'error',message:'Mediation could not restore the library window.',
        detail:'Retry to reopen the library in this window.',buttons:['Retry','Quit'],cancelId:1});
      if(response===1 && !win.isDestroyed())app.quit();
      return response===0;
    },
  });
  if(process.platform==='win32'){
    win.setAppDetails(windowRelaunchDetails());
    win.on('focus',()=>win.flashFrame(false));
    // Retire the browser protocol used before Last.fm switched to loopback.
    const oldProtocolArgs=process.defaultApp?[path.resolve(__dirname,'..')]:[];
    oldProtocolArgs.push('--mediation-data-dir='+dataDirectory);
    app.removeAsDefaultProtocolClient('mediation',process.execPath,oldProtocolArgs);
    defaultAccentColor=readDefaultAccentColor(win,systemPreferences);
    if(defaultAccentColor)borderAccentColor=dimAccentColor(defaultAccentColor);
    win.setAccentColor(false);
  }
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',e=>e.preventDefault());
  let autoscrolling=false;
  win.webContents.on('cursor-changed',(_event,cursor)=>{
    const active=cursor.includes('-panning');
    if(active===autoscrolling)return;
    autoscrolling=active;
    send('native-scroll-input',{autoscrolling});
  });
  win.webContents.on('before-input-event',(event,input)=>{
    if(input.type!=='keyDown'||!input.control||input.alt||input.meta||input.isComposing)return;
    if(!['+','=','-','0'].includes(input.key))return;
    event.preventDefault();
    const contents=win.webContents;
    if(input.key==='0')contents.setZoomLevel(0);
    else contents.setZoomLevel(contents.getZoomLevel()+(input.key==='-'?-1:1));
    desktopBlur.refresh();
  });
  win.webContents.on('render-process-gone',()=>{
    lyricsPitchTrack=null;
    try{cancelScrub();applyLyricsPitch();}catch(error){send('notice',error.message);}
  });
  const developerTools=attachDeveloperTools(win.webContents,()=>backendSettings.developer_refresh_button==='1');
  const onTogglePlayback=()=>send('playback-shortcut',null);
  const developerCanvas=createDeveloperCanvas(win,{onTogglePlayback});
  const desktopBlur=createDesktopBlur(win,{onFailure:error=>send('notice',error.message)});
  function applyDesktopBlur(){
    if(process.platform!=='win32'||app.isQuitting)return;
    try{desktopBlur.setEnabled(backendSettings.developer_desktop_blur==='1');}
    catch(error){send('notice',error.message);}
  }
  const animationDesigner=createAnimationDesigner(win,{icon:windowIcon,onTogglePlayback});
  steamAccount=require('./steam-account.cjs').createSteamAccount({
    directory:dataDirectory,openExternal:url=>shell.openExternal(url),prepareWindow:prepareAccountApprovalWindow,
    changed:status=>send('steam-account-status',status),
  });
  lastFm=createLastFmAccount({
    directory:dataDirectory,safeStorage,openExternal:url=>shell.openExternal(url),backend,
    updatePlaytime:account=>updateScrobblePlaytime(dataDirectory,account),
    changed:status=>send('lastfm-status',status),prepareApprovalWindow:prepareAccountApprovalWindow,
    lovedChanged:()=>send('lastfm-loved-changed'),
    historyChanged:scrobbleLibraryChanged,
  });
  playlists=createPlaylists(dataDirectory,{
    musicItems:()=>items,
    readLoved:()=>lastFm.lovedTracks(),
    readAlbum:async id=>{
      const account=lastFm.account();
      if(!account)return null;
      const revision=scrobbleLibraryRevision;
      const cached=scrobbleAlbums.get(id);
      const album=cached?.tracks?cached:await loadScrobbleAlbum(dataDirectory,account,id);
      return account===lastFm.account()&&revision===scrobbleLibraryRevision?album:null;
    },
  });
  handle('playlists:list',playlists.list);
  handle('playlists:create',playlists.create);
  handle('playlists:append',playlists.append);
  handle('playlists:move',playlists.move);
  handle('playlists:rename',playlists.rename);
  handle('playlists:remove',playlists.remove);
  handle('playlists:open-track',async(id,entryId)=>{
    const track=await playlists.entry(id,entryId);
    if(track.source==='ghost-album')return spotifySearch.open(track);
    if(track.source==='ghost'&&track.recordingMbid)
      return spotifySearch.open({id:track.albumId,title:track.album,artist:track.albumArtist},track);
    const url=track.source==='ghost'?lastFmIdentity(track).trackUrl:track.source==='lastfm'&&lastFmTrackUrl(track.url);
    if(!url)throw new Error('No external track link is available.');
    await shell.openExternal(url);
    return {status:'opened'};
  });
  handle('music:scrobble-cover',async(album,release,cacheOnly)=>{
    if(backendSettings.music_show_scrobbles!=='1'||!scrobbleCovers.has(album)||scrobbleCovers.get(album)!==release)return null;
    scrobbleArtwork.cancelPrefetch();
    const response=await scrobbleArtwork.response(release,album,{cacheOnly:cacheOnly===true});
    if(!response.ok)return null;
    const data=Buffer.from(await response.arrayBuffer());
    return 'data:'+response.headers.get('content-type')+';base64,'+data.toString('base64');
  });
  handle('music:prefetch-scrobble-cover',(album,release)=>{
    if(backendSettings.music_show_scrobbles!=='1'||!scrobbleCovers.has(album)||scrobbleCovers.get(album)!==release)
      return false;
    return scrobbleArtwork.prefetch(release,album);
  });
  handle('music:cancel-scrobble-prefetch',()=>scrobbleArtwork.cancelPrefetch());
  handle('music:open-spotify-album',async id=>{
    if(typeof id!=='string'||!/^[A-Za-z0-9]{22}$/.test(id))throw new Error('Invalid Spotify album ID.');
    await shell.openExternal('spotify:album:'+id);
  });
  handle('music:open-bandcamp',album=>bandcampSearch.open(album));
  handle('music:open-release-group',id=>{
    if(typeof id!=='string'||!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))
      throw new Error('Invalid MusicBrainz release group ID.');
    return shell.openExternal('https://musicbrainz.org/release-group/'+id);
  });
  handle('spotify:search-status',spotifySearch.status);
  handle('spotify:configure-search',spotifySearch.configure);
  handle('spotify:find-and-open',(albumId,trackId)=>{
    const album=backendSettings.music_show_scrobbles==='1'&&scrobbleAlbums.get(albumId);
    const track=trackId==null?null:album?.tracks?.find(track=>track.id===trackId);
    if(!album||(trackId!=null&&!track))throw new Error('This item is no longer in the imported music library.');
    return spotifySearch.open(album,track);
  });
  handle('music:scrobble-browse',async options=>{
    if(backendSettings.music_show_scrobbles!=='1')return null;
    if(!Array.isArray(options?.local)||typeof options.query!=='string'||
        !['title','recent','playtime'].includes(options.sort)||
        !options.local.every(row=>row&&typeof row.key==='string'&&typeof row.title==='string'&&
          typeof row.artist==='string'&&Number.isFinite(row.latest)&&Number.isSafeInteger(row.trackCount)&&
          typeof row.visible==='boolean'&&Array.isArray(row.sources)&&row.sources.every(track=>
            Array.isArray(track)&&track.length===4&&track.slice(0,3).every(value=>typeof value==='string')&&
            Number.isSafeInteger(track[3])&&track[3]>=0)))throw new Error('Invalid album browse request.');
    if(options.totalsOnly===true){
      const worker=startScrobbleBrowse(dataDirectory,lastFm.account(),options);
      try{
        const {count,tracks}=await worker.ready;
        return {count,tracks};
      }finally{worker.close();}
    }
    closeScrobbleBrowse();
    const account=lastFm.account(), session=++browseSession;
    const worker=startScrobbleBrowse(dataDirectory,account,options);
    const browse={session,worker};
    scrobbleBrowse=browse;
    try{
      const [result,cachedCovers]=await Promise.all([worker.ready,scrobbleArtwork.cachedKeys()]);
      return scrobbleBrowse===browse?{...result,session,cachedCovers}:null;
    }catch(error){
      if(scrobbleBrowse!==browse||backendSettings.music_show_scrobbles!=='1')return null;
      closeScrobbleBrowse();
      throw error;
    }
  });
  handle('music:close-scrobble-browse',closeScrobbleBrowse);
  handle('music:scrobble-range',async(session,start,end)=>{
    const browse=scrobbleBrowse;
    if(!browse||browse.session!==session)return null;
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end-start>256)
      throw new Error('Invalid album range.');
    try{
      const albums=await browse.worker.range(start,end);
      if(scrobbleBrowse!==browse)return null;
      for(const album of albums)if(album.id&&album.releaseId){
        scrobbleCovers.set(album.id,album.releaseId);
        if(!scrobbleAlbums.get(album.id)?.tracks)scrobbleAlbums.set(album.id,album);
      }
      return albums;
    }catch(error){
      if(scrobbleBrowse!==browse)return null;
      throw error;
    }
  });
  handle('music:scrobble-album',async id=>{
    if(backendSettings.music_show_scrobbles!=='1'||!scrobbleCovers.has(id))return null;
    const account=lastFm.account(),revision=scrobbleLibraryRevision;
    const album=await loadScrobbleAlbum(dataDirectory,account,id);
    if(lastFm.account()!==account||scrobbleLibraryRevision!==revision||
        backendSettings.music_show_scrobbles!=='1')return null;
    if(album)scrobbleAlbums.set(id,album);
    return album;
  });
  handle('music:scrobble-counts',async sources=>{
    if(backendSettings.music_show_scrobbles!=='1')return [];
    if(!Array.isArray(sources)||!sources.every(row=>Array.isArray(row)&&row.length===3&&row.every(value=>typeof value==='string')))
      throw new Error('Invalid track history request.');
    const account=lastFm.account(),revision=scrobbleLibraryRevision;
    const counts=await loadScrobbleCounts(dataDirectory,account,sources);
    return lastFm.account()===account&&scrobbleLibraryRevision===revision?counts:[];
  });
  handle('spotify:confirm-match',spotifySearch.confirm);
  win.webContents.on('did-start-loading',spotifySearch.dismiss);
  win.webContents.on('did-start-loading',closeScrobbleBrowse);
  win.webContents.on('render-process-gone',()=>scrobbleArtwork.cancelPrefetch());
  win.webContents.on('render-process-gone',closeScrobbleBrowse);
  win.on('closed',()=>scrobbleArtwork.cancelPrefetch());
  win.on('closed',closeScrobbleBrowse);
  handle('music:scrobble-library',async()=>{
    if(backendSettings.music_show_scrobbles!=='1')return {albums:[],counts:[]};
    const account=lastFm.account();
    const revision=scrobbleLibraryRevision;
    // The catalog matcher can run outside Electron while this window stays open.
    const catalogPath=path.join(dataDirectory,'lastfm-catalog.sqlite');
    const catalogStamp=(await Promise.all([catalogPath,catalogPath+'-wal'].map(async file=>{
      const stat=await require('node:fs/promises').stat(file,{bigint:true}).catch(()=>null);
      return stat&&`${stat.ino}:${stat.size}:${stat.mtimeNs}`;
    }))).join('|');
    if(scrobbleLibraryRequest?.account!==account||scrobbleLibraryRequest?.revision!==revision||
        scrobbleLibraryRequest.catalogStamp!==catalogStamp){
      const pending=loadScrobbleLibrary(dataDirectory,account);
      const request={account,revision,catalogStamp,pending};
      scrobbleLibraryRequest=request;
      pending.catch(()=>{if(scrobbleLibraryRequest===request)scrobbleLibraryRequest=null;});
    }
    const request=scrobbleLibraryRequest;
    const [result,cachedCovers]=await Promise.all([request.pending,scrobbleArtwork.cachedKeys()]);
    if(scrobbleLibraryRequest!==request||lastFm.account()!==account||scrobbleLibraryRevision!==revision)
      return {albums:[],counts:[]};
    scrobbleCovers=new Map(result.albums.map(album=>[album.id,album.releaseId]));
    scrobbleAlbums=new Map(result.albums.map(album=>[album.id,album]));
    return {...result,cachedCovers};
  });
  for(const action of ['status','connect','cancel','disconnect'])handle('steam-account:'+action,steamAccount[action]);
  handle('lastfm:status',lastFm.status);
  handle('lastfm:configure',lastFm.configure);
  handle('lastfm:connect',lastFm.connect);
  handle('lastfm:finish',lastFm.finish);
  handle('lastfm:cancel-approval',lastFm.cancelApproval);
  handle('lastfm:disconnect',lastFm.disconnect);
  handle('lastfm:sync',lastFm.sync);
  handle('lastfm:loved',lastFm.lovedTracks);
  handle('lastfm:set-loved',(id,loved)=>lastFm.setLoved(items.find(item=>item.id===id),loved));
  handle('lastfm:sync-loved',lastFm.syncLoved);
  handle('lastfm:open-track',async url=>{
    const track=lastFmTrackUrl(url);
    if(!track)throw new Error('Invalid Last.fm track link.');
    await shell.openExternal(track);
  });
  handle('lastfm:scrobbling',lastFm.setScrobbling);
  handle('lastfm:stop',lastFm.stop);
  handle('developer:open',()=>developerCanvas.open());
  handle('developer:desktop-blur',async enabled=>{
    if(process.platform!=='win32')throw new Error('Desktop blur requires Windows.');
    if(typeof enabled!=='boolean')throw new Error('Invalid desktop blur setting.');
    const result=publishLibrary(await backend.call('settings.set',{key:'developer_desktop_blur',value:enabled}));
    applyDesktopBlur();
    return result;
  });
  handle('developer:tools',()=>developerTools.open());
  handle('developer:designer',()=>animationDesigner.open());
  handle('developer:refresh-toggle',async enabled=>{
    if(typeof enabled!=='boolean')throw new Error('Invalid refresh setting');
    return publishLibrary(await backend.call('settings.set',{key:'developer_refresh_button',value:enabled}));
  });
  handle('developer:srgb-toggle',enabled=>{
    colorProfile.setEnabled(enabled);
    const value=snapshot();send('library',value);return value;
  });
  handle('music:padding-toggle',async enabled=>{
    if(typeof enabled!=='boolean')throw new Error('Invalid track-number padding setting');
    return publishLibrary(await backend.call('settings.set',{key:'music_pad_track_numbers',value:enabled}));
  });
  handle('music:scrobbles-toggle',async enabled=>{
    if(typeof enabled!=='boolean')throw new Error('Invalid scrobble display setting');
    if(!enabled){scrobbleArtwork.cancelPrefetch();closeScrobbleBrowse();}
    return publishLibrary(await backend.call('settings.set',{key:'music_show_scrobbles',value:enabled}));
  });
  handle('music:undo-patch-default',async enabled=>{
    if(typeof enabled!=='boolean')throw new Error('Invalid undo patch setting');
    return publishLibrary(await backend.call('settings.set',{key:'music_save_undo_patch',value:enabled}));
  });
  handle('music:media-break',async milliseconds=>{
    if(!Number.isInteger(milliseconds)||milliseconds<0||milliseconds>MAX_MEDIA_BREAK_MS)throw new Error('Side/disc pause must be between 0 and 60 seconds.');
    const result=publishLibrary(await backend.call('settings.set',{key:'music_media_break_ms',value:milliseconds}));
    if(milliseconds===0&&mediaBreak.pending)await mediaBreak.finish();
    return {...result,...snapshot()};
  });
  handle('developer:refresh',()=>{
    if(backendSettings.developer_refresh_button!=='1')throw new Error('Enable Developer mode in Settings first.');
    lyricsPitchTrack=null;
    cancelScrub();clearLyricLoop();applyLyricsPitch();
    // Reply before reloading so the invoking page can finish its request.
    setTimeout(()=>{if(!win.isDestroyed()&&!app.isQuitting)win.webContents.reloadIgnoringCache();},50);
    return {reloading:true};
  });
  handle('developer:restart',()=>{
    if(backendSettings.developer_refresh_button!=='1')throw new Error('Enable Developer mode in Settings first.');
    if(!restartRequested&&!app.isQuitting){
      restartRequested=true;
      // Reply first, then use the normal save-and-shutdown path.
      setTimeout(()=>app.quit(),50);
    }
    return {restarting:true};
  });
  const windowState=()=>({
    maximized:win.isMaximized(),
    borderColor:borderAccentColor,
    borderHighlight:defaultAccentColor,
  });
  const sendWindowState=()=>send('window-state',windowState());
  handle('window:control',action=>{
    if(action==='minimize')win.minimize();
    else if(action==='maximize'){
      windowGeometry.end();
      if(win.isMaximized())win.unmaximize();
      else win.maximize();
    }
    else if(action==='close')win.close();
    else throw new Error('Unknown window action');
    return win.isDestroyed()?null:windowState();
  });
  handle('window:gesture',(action,value)=>{
    if(action==='fit-initial-grid')windowGeometry.fitInitialGrid(value,win.webContents.getZoomFactor());
    else if(action==='begin')windowGeometry.begin(value);
    else if(action==='update')windowGeometry.update(value);
    else if(action==='snap'){
      const zoom=win.webContents.getZoomFactor();
      const delta=windowGeometry.startSnap(value.pitch*zoom,value.travel,value.netMotion);
      return delta===null?null:delta/zoom;
    }
    else if(action==='snap-step')return windowGeometry.stepSnap(value);
    else if(action==='end')return windowGeometry.end()/win.webContents.getZoomFactor();
    else throw new Error('Unknown window gesture action');
  });
  win.on('maximize',sendWindowState);
  win.on('unmaximize',sendWindowState);
  win.on('restore',sendWindowState);
  for(const event of ['blur','hide','minimize'])win.on(event,windowGeometry.end);
  win.webContents.on('did-start-loading',windowGeometry.end);
  win.webContents.on('did-finish-load',sendWindowState);
  handle('library:get',()=>snapshot());
  handle('lyrics:get',id=>backend.call('lyrics.get',{id}));
  let lyricsLookupPending=false,lyricsLookupRetryAt=0;
  handle('lyrics:fetch',async id=>{
    const item=items.find(item=>item.id===id&&item.kind==='music');
    if(!item)throw new Error('Unknown song.');
    const title=(item.tags?.title||item.title).trim(),artist=item.tags?.artist?.trim();
    if(!title||!artist)throw new Error('Add a track title and artist in Edit tags before searching LRCLIB.');
    if(lyricsLookupPending)throw new Error('Another LRCLIB lookup is still running. Try again shortly.');
    if(Date.now()<lyricsLookupRetryAt)throw new Error('LRCLIB asked us to wait before trying again.');
    const url=new URL('https://lrclib.net/api/get');
    url.searchParams.set('track_name',title);
    url.searchParams.set('artist_name',artist);
    const album=item.tags?.album?.trim();
    if(album)url.searchParams.set('album_name',album);
    lyricsLookupPending=true;
    try{
      let response;
      try{
        response=await fetch(url,{
          headers:{'User-Agent':`Mediation/${app.getVersion()}`,Accept:'application/json'},
          signal:AbortSignal.timeout(10000),redirect:'error',
        });
      }catch{throw new Error('Could not reach LRCLIB. Try again shortly.');}
      if(response.status===404)return null;
      if(response.status===429||response.status===503){
        const seconds=Number(response.headers.get('Retry-After'));
        const delay=Number.isFinite(seconds)&&seconds>0?Math.ceil(seconds):5;
        lyricsLookupRetryAt=Date.now()+delay*1000;
        throw new Error('LRCLIB is busy. Try again in '+delay+' seconds.');
      }
      if(!response.ok)throw new Error('LRCLIB lookup failed (HTTP '+response.status+').');
      const record=await response.json();
      if(record?.instrumental)return null;
      return [record?.syncedLyrics,record?.plainLyrics].find(text=>typeof text==='string'&&text.trim())??null;
    }finally{lyricsLookupPending=false;}
  });
  handle('lyrics:save',(id,text)=>backend.call('lyrics.save',{id,text}));
  handle('lyrics:pitch',id=>{
    if(id!==null&&!items.some(item=>item.id===id&&item.kind==='music'))throw new Error('Unknown song.');
    lyricsPitchTrack=id;
    applyLyricsPitch();
  });
  handle('metadata:read',id=>backend.call('metadata.read',{id},600000));
  let artworkAnalysisGeneration=0;
  handle('metadata:artwork-cancel',()=>{artworkAnalysisGeneration++;return {canceled:true};});
  handle('metadata:artwork',async ids=>{
    const allowed=new Set(items.filter(item=>item.kind==='music').map(item=>item.id));
    if(!Array.isArray(ids)||!ids.length||ids.length>100000||new Set(ids).size!==ids.length||!ids.every(id=>typeof id==='string'&&allowed.has(id)))throw new Error('Invalid artwork selection');
    const token=++artworkAnalysisGeneration;
    return require('./embedded-artwork.cjs').analyzeEmbeddedArtwork(ids,{
      extract:id=>backend.call('artwork.inspect',{id},600000),
      inspect:data=>nativeImage.createFromBuffer(data).getSize(),
      active:()=>token===artworkAnalysisGeneration&&!app.isQuitting
    });
  });
  handle('metadata:save',async edit=>{const value=await backend.call('metadata.save',edit,600000);return {...publishLibrary(value),edit:value.edit};});
  handle('metadata:restore',async edit=>publishLibrary(await backend.call('metadata.restore',edit,600000)));
  handle('metadata:patches-folder',async()=>{
    const folder=path.join(dataDirectory,'tag-patches');await require('node:fs/promises').mkdir(folder,{recursive:true});
    const error=await shell.openPath(folder);if(error)throw new Error(error);return {opened:true};
  });
  handle('artwork:get',id=>artwork.resolve(items.find(item=>item.id===id),items));
  handle('artwork:video-thumbnail',id=>videoThumbnails?.get(items.find(item=>item.kind==='video'&&item.id===id))??null);
  handle('artwork:palette',async id=>{
    const item=items.find(item=>item.id===id&&item.kind==='music');
    if(!item)throw new Error('Unknown music item');
    return albumPalettes.get(await artwork.resolve(item,items));
  });
  handle('waveform:get',id=>{
    if(typeof id!=='string'||!items.some(item=>item.id===id&&item.kind==='music'))throw new Error('Unknown music item');
    return waveforms.get(id);
  });
  handle('library:drop-status',()=>importStatus);
  handle('library:drop',async sources=>{
    if(importJob)throw new Error('Another import is already running.');
    importJob=importDrop(sources);
    try{await importJob;}finally{importJob=null;}
  });
  handle('library:add',async()=>{
    const r=await dialog.showOpenDialog(win,{title:'Add media folders',properties:['openDirectory','multiSelections']});
    if(r.canceled) return snapshot();
    artwork.clear();
    return publishLibrary(await backend.call('folders.add',{folders:r.filePaths}));
  });
  handle('library:scan',async()=>{await refresh();return refreshGames();});
  handle('games:import',()=>refreshGames({prompt:true}));
  handle('games:choose',()=>refreshGames({choose:true}));
  handle('games:launch',async id=>{
    const game=items.find(item=>item.id===id&&item.kind==='game');
    if(!game||!appId(game.appid))throw new Error('Unknown Steam game.');
    if(!game.installed)throw new Error('This Steam installation is incomplete or unavailable. Rescan after installing it in Steam.');
    await shell.openExternal('steam://rungameid/'+appId(game.appid));
    return snapshot();
  });
  handle('library:remove',async folder=>{artwork.clear();return publishLibrary(await backend.call('folders.remove',{folder}));});
  handle('library:favorite',async id=>publishLibrary(await backend.call('favorites.toggle',{id})));
  handle('engine:choose',async()=>{
    const r=await dialog.showOpenDialog(win,{title:'Choose Windows x64 libmpv DLL',filters:[{name:'libmpv library',extensions:['dll']}],properties:['openFile']});
    if(!r.canceled){cancelScrub();++playRequest;forgetNativeQueue();mediaBreak.cancel();fullscreenTransition.cancel();videoScaleTransition.cancel();await videoScaleTransition.wait();remember();if(mpv){mpv.close();mpv=null;}if(video){video.destroy();video=null;}state.dll=r.filePaths[0];await save();engine();}
    return snapshot();
  });
  handle('player:play',async(id,ids)=>{
    if(!Array.isArray(ids)||ids.length>100000) throw new Error('Invalid queue');
    const allowed=new Set(items.filter(x=>x.kind!=='game').map(x=>x.id));
    const next=ids.filter(x=>allowed.has(x));
    if(!next.includes(id)) throw new Error('Unknown media');
    cancelScrub();
    const request=++playRequest;forgetNativeQueue();mediaBreak.cancel();
    if(fullscreenTransition.isRunning()){fullscreenTransition.cancel();await fullscreenTransition.wait();}
    if(videoScaleTransition.isRunning()){videoScaleTransition.cancel();await videoScaleTransition.wait();}
    engine();remember();await saveForPlayback();
    if(request!==playRequest||app.isQuitting)return playbackSnapshot();
    queue=next;index=-1;return playAt(queue.indexOf(id),{fullscreen:true});
  });
  handle('player:control',async(action,value)=>{
    if(action==='scrub')return updateScrub(value);
    if(['lyrics-loop','pause','next','previous','stop','seek','seek-relative'].includes(action))cancelScrub();
    if(action==='lyrics-loop')return setLyricLoop(value);
    if(action==='speed'){
      if(!Number.isFinite(value)||value<0.5||value>2)throw new Error('Playback rate must be between 0.5× and 2×.');
      if(!scrubSession)mpv?.command('set','speed',value);
      playbackRate=value;
      applyLyricsPitch();
      sendPlayback();
      return {playbackRate};
    }
    if(action==='volume'){
      if(Number.isFinite(value)){
        playbackVolume=Math.max(0,Math.min(100,value));
        if(mpv&&queue[index]&&!last.idle){
          mpv.command('set','volume',playbackVolume);
          if(scrubSession)last={...last,volume:playbackVolume};
        }
      }
      return playbackSnapshot();
    }
    if(!mpv) throw new Error('Play a file first, or choose libmpv to enable playback.');
    if(action==='pause'&&mediaBreak.pending){await mediaBreak.finish();return playbackSnapshot();}
    if(['next','previous','stop','seek','seek-relative'].includes(action)){++playRequest;mediaBreak.cancel();}
    if(action==='stop'||((action==='seek'||action==='seek-relative')&&Number.isFinite(value)))clearLyricLoop();
    if(action==='pause') mpv.command('cycle','pause');
    else if(action==='seek' && Number.isFinite(value)) mpv.command('seek',Math.max(0,Math.min(last.duration||0,value)),'absolute');
    else if(action==='seek-relative' && Number.isFinite(value)) mpv.command('seek',value,'relative+exact');
    else if(action==='next' && index+1<queue.length) return playAt(index+1);
    else if(action==='previous' && index>0) return playAt(index-1);
    else if(action==='show'){video.show();video.focus();}
    else if(action==='fullscreen')await toggleFullscreen();
    else if(action==='subtitles') mpv.command('cycle','sid');
    else if(action==='audio') mpv.command('cycle','aid');
    else if(action==='stop'){remember();forgetNativeQueue();lastFm?.startPlayback(null);mpv.command('stop');await save();}
    return playbackSnapshot();
  });
  let autosave;
  win.on('closed',()=>{clearInterval(autosave);app.quit();});
  try{await loadLibraryWindow();}
  catch(error){if(!rendererExited)throw error;await firstLoad;}
  if(app.isQuitting)return;
  applyDesktopBlur();
  // Reconcile changes made while the app was closed, reusing unchanged metadata.
  libraryMonitor.changed({full:true,force:!backendHasIndex});await libraryMonitor.flush();
  if(app.isQuitting)return;
  autosave=setInterval(()=>{remember();save().catch(e=>send('notice',e.message));},10000);
  void refreshGames().catch(e=>{if(!app.isQuitting)send('notice','Steam import: '+e.message);});
}).catch(e=>{dialog.showErrorBox('µmedia',e.message);app.quit();});
let exiting=false;
app.on('before-quit',event=>{
  if(exiting) return;
  event.preventDefault();exiting=true;app.isQuitting=true;
  libraryMonitor?.stop();
  databaseTools?.close();
  steamAccount?.close();
  lastFm?.close();
  videoThumbnails?.close();
  ++playRequest;mediaBreak.cancel();
  fullscreenTransition.cancel();videoScaleTransition.cancel();
  if(state) remember();
  if(mpv){mpv.close();mpv=null;}
  (state?save():Promise.resolve()).catch(e=>dialog.showErrorBox('Save failed',e.message)).finally(async()=>{
    try{await importJob;await Promise.all([albumPalettes?.close(),playlists?.close()]);await Promise.all([backend?.close(),waveforms?.close()]);}catch(e){dialog.showErrorBox('Library shutdown',e.message);}
    if(restartRequested){
      try{
        process.env.REEL_DATA_DIR=dataDirectory;
        const args=process.argv.slice(1);
        // The development launcher prepares updated Rust binaries after their handles close.
        if(!app.isPackaged&&!args.includes('--mumedia-shortcut'))args.push('--mumedia-shortcut');
        app.relaunch({args});
      }catch(e){dialog.showErrorBox('Restart failed',e.message);}
    }
    app.quit();
  });
});
