
const {app,BrowserWindow,BaseWindow,ipcMain,dialog,Menu,shell,systemPreferences}=require('electron');
const path=require('node:path');
const {readDefaultAccentColor,dimAccentColor}=require('./window-accent.cjs');
const {attachResizeBorder}=require('./resize-border.cjs');
const {scan}=require('./library.cjs');
const {scanSteam,findSteamLibraryFile,appId}=require('./steam.cjs');
const {LibraryDatabase}=require('./database.cjs');
const {Mpv,findMpvLibrary}=require('./mpv.cjs');
const {createVideoSurface}=require('./video-surface.cjs');
const {createDeveloperCanvas}=require('./developer-canvas.cjs');
const {createFullscreenTransition}=require('./fullscreen-transition.cjs');
const fullscreenTransition=createFullscreenTransition();
const {createVideoScaleTransition}=require('./video-scale-transition.cjs');
const videoScaleTransition=createVideoScaleTransition();
// Keep the existing library location when the displayed app name changes.
const dataDirectory=process.env.REEL_DATA_DIR||path.join(app.getPath('appData'),'reel-media-library');
require('node:fs').mkdirSync(dataDirectory,{recursive:true});
app.setPath('userData',dataDirectory);
app.setName('µmedia');
// Captured fresh at startup; the adjusted color never replaces the original.
let defaultAccentColor=null,borderAccentColor=null;
let win,video,mpv,state,items=[],queue=[],index=-1,last={},database,saveChain=Promise.resolve(),scanPromise;
function send(channel,data){if(win && !win.isDestroyed()) win.webContents.send(channel,data);}
function save(){const snapshot=JSON.parse(JSON.stringify(state));saveChain=saveChain.catch(()=>{}).then(()=>database.saveState(snapshot));return saveChain;}
function snapshot(){return {items,folders:state.folders,favorites:state.favorites,positions:state.positions,queue,index,current:queue[index]||null,engine:!!mpv,engineAvailable:process.platform==='win32'&&!!findMpvLibrary(state.dll),developerRefreshEnabled:database?.setting('developer_refresh_button')==='1',steamSource:database?.setting('steam_source')||''};}
function remember(){const id=queue[index];if(id && last.duration>0 && !last.idle) state.positions[id]=last.duration-last.position<8?0:last.position;}
function loadItems(){items=[...database.getMedia(),...database.getGames()];}
let steamScanPromise;
async function refreshGames({choose=false,prompt=false}={}){
  if(steamScanPromise){await steamScanPromise;return refreshGames({choose,prompt});}
  steamScanPromise=(async()=>{
    let source=database.setting('steam_source')||await findSteamLibraryFile();
    if(choose || (!source&&prompt)){
      const result=await dialog.showOpenDialog(win,{title:'Choose Steam libraryfolders.vdf',defaultPath:source||undefined,filters:[{name:'Steam library folders',extensions:['vdf']}],properties:['openFile']});
      if(result.canceled)return snapshot();
      source=result.filePaths[0];
    }
    if(!source)return snapshot();
    const result=await scanSteam(source);
    if(app.isQuitting)return snapshot();
    database.updateGames(result,source);loadItems();
    const value={...snapshot(),warnings:result.warnings};
    send('library',value);return value;
  })();
  try{return await steamScanPromise;}finally{steamScanPromise=null;}
}
async function refresh(){
  if(scanPromise){await scanPromise;return refresh();}
  const folders=[...state.folders];
  scanPromise=(async()=>{const result=await scan(folders);if(app.isQuitting)return snapshot();if(JSON.stringify(folders)!==JSON.stringify(state.folders))return {...snapshot(),warnings:result.warnings};database.updateIndex(result.items,folders,result.unreadable);loadItems();send('library',snapshot());return {...snapshot(),warnings:result.warnings};})();
  try{return await scanPromise;}finally{scanPromise=null;}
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
async function exitFullscreen(){
  fullscreenTransition.cancel();
  await fullscreenTransition.wait();
  await videoScaleTransition.wait();
  if(video&&!video.isDestroyed()&&video.isFullScreen())await videoScaleTransition.setFullscreen(video,false);
}
function engine(){
  if(mpv) return;
  if(process.platform!=='win32') throw new Error('This first version targets Windows.');
  video=new BaseWindow({width:1000,height:640,show:false,frame:false,title:'µmedia · Playback',backgroundColor:'#000000',autoHideMenuBar:true});
  if(borderAccentColor)video.setAccentColor(borderAccentColor);
  // Keep the native video surface free of Chromium's full-window web view.
  video.on('close',e=>{if(!app.isQuitting){e.preventDefault();video.hide();if(mpv) mpv.command('set','pause','yes');}});
  video.setMenu(Menu.buildFromTemplate([{label:'Playback',submenu:[
    {label:'Play / pause',accelerator:'Space',click:()=>{if(mpv)mpv.command('cycle','pause');}},
    {label:'Fullscreen',accelerator:'F11',click:()=>toggleFullscreen().catch(e=>send('notice',e.message))},
    {label:'Exit fullscreen',accelerator:'Escape',click:()=>exitFullscreen().catch(e=>send('notice',e.message))},
    {label:'Back to library',click:()=>{win.show();win.focus();}}
  ]}]));
  try{const surface=createVideoSurface(video);attachResizeBorder(video,{idleColor:borderAccentColor??video.getAccentColor(),hoverColor:defaultAccentColor??true});videoScaleTransition.register(video,surface);mpv=new Mpv(state.dll,surface.handle,{'log-file':path.join(app.getPath('userData'),'playback.log'),'msg-level':'all=warn'});}
  catch(e){video.destroy();video=null;throw e;}
  const host=video,player=mpv;
  // libmpv owns the native video cursor; Electron owns fullscreen state.
  const syncCursor=()=>{if(player.ctx)player.command('set','cursor-autohide',host.isFullScreen()?'always':'no');};
  host.on('enter-full-screen',syncCursor);
  host.on('leave-full-screen',syncCursor);
  syncCursor();
  mpv.on('state',s=>{last=s;send('playback',{...s,current:queue[index]||null,index,queue});});
  mpv.on('failure',message=>send('notice',message));
  mpv.on('ended',()=>{const id=queue[index];if(id) state.positions[id]=0;if(index+1<queue.length) playAt(index+1).catch(e=>send('notice',e.message));else {last={...last,idle:true};send('notice','Queue finished');save().catch(e=>send('notice',e.message));}});
}
async function playAt(next,{fullscreen=false}={}){
  const item=items.find(x=>x.id===queue[next]);
  if(!item || item.kind==='game') throw new Error('This file is no longer in the library. Rescan your folders.');
  remember();await save();engine();
  const resume=Math.max(0,Number(state.positions[item.id])||0);
  const startFullscreen=fullscreen&&item.kind==='video';
  const load=()=>{
    video.setTitle('µmedia · '+item.title);
    // Initialize the GPU surface only after its native parent is visible.
    if(item.kind==='video') video.show();else video.hide();
    if(startFullscreen)mpv.command('set','pause','yes');
    mpv.command('loadfile',item.path,'replace',-1,'start='+resume+',vid='+(item.kind==='video'?'auto':'no'));
    index=next;last={position:resume,duration:0,idle:false};
    mpv.command('set','pause',startFullscreen?'yes':'no');
    send('library',snapshot());
  };
  if(startFullscreen){
    // Show and load the video under black, avoiding a windowed-video flash.
    await enterFullscreen({showWhenCovered:true,prepare:load});
  }else load();
  return snapshot();
}
function handle(name,fn){ipcMain.handle(name,async(event,...args)=>{
  if(event.sender!==win.webContents || event.senderFrame!==win.webContents.mainFrame) throw new Error('Untrusted request');
  try{return {ok:true,value:await fn(...args)};}catch(e){return {ok:false,error:e.message};}
});}
app.whenReady().then(async()=>{
  try{database=new LibraryDatabase(path.join(app.getPath('userData'),'library.sqlite'),path.join(app.getPath('userData'),'library.json'));state=database.readState();loadItems();}catch(e){dialog.showErrorBox('µmedia library',e.message);app.quit();return;}
  Menu.setApplicationMenu(null);
  win=new BrowserWindow({frame:false,width:1340,height:880,minWidth:960,minHeight:650,title:'µmedia',backgroundColor:'#101311',webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  if(process.platform==='win32'){
    defaultAccentColor=readDefaultAccentColor(win,systemPreferences);
    if(defaultAccentColor){
      borderAccentColor=dimAccentColor(defaultAccentColor);
      win.setAccentColor(borderAccentColor);
    }
  }
  if(process.platform==='win32')attachResizeBorder(win,{idleColor:borderAccentColor??win.getAccentColor(),hoverColor:defaultAccentColor??true});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',e=>e.preventDefault());
  const developerCanvas=createDeveloperCanvas(win);
  handle('developer:open',()=>developerCanvas.open());
  handle('developer:tools',()=>{win.webContents.openDevTools({mode:'detach'});return {open:true};});
  handle('developer:refresh-toggle',enabled=>{
    if(typeof enabled!=='boolean')throw new Error('Invalid refresh setting');
    database.setSetting('developer_refresh_button',enabled?'1':'0');
    const value=snapshot();send('library',value);return value;
  });
  handle('developer:refresh',()=>{
    if(database.setting('developer_refresh_button')!=='1')throw new Error('Enable the refresh button in Developer settings first.');
    // Reply before reloading so the invoking page can finish its request.
    setTimeout(()=>{if(!win.isDestroyed()&&!app.isQuitting)win.webContents.reloadIgnoringCache();},50);
    return {reloading:true};
  });
  handle('window:control',action=>{
    if(action==='minimize')win.minimize();
    else if(action==='maximize'){if(win.isMaximized())win.unmaximize();else win.maximize();}
    else if(action==='close')win.close();
    else throw new Error('Unknown window action');
    return win.isDestroyed()?null:{maximized:win.isMaximized()};
  });
  const sendWindowState=()=>send('window-state',{maximized:win.isMaximized()});
  win.on('maximize',sendWindowState);win.on('unmaximize',sendWindowState);
  win.webContents.on('did-finish-load',sendWindowState);
  handle('library:get',()=>snapshot());
  handle('library:add',async()=>{
    const r=await dialog.showOpenDialog(win,{title:'Add media folders',properties:['openDirectory','multiSelections']});
    if(r.canceled) return snapshot();
    state.folders=[...new Set([...state.folders,...r.filePaths])];await save();return refresh();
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
  handle('library:remove',async folder=>{if(!state.folders.includes(folder)) throw new Error('Unknown folder');state.folders=state.folders.filter(f=>f!==folder);await save();return refresh();});
  handle('library:favorite',async id=>{if(!items.some(x=>x.id===id)) throw new Error('Unknown media');state.favorites=state.favorites.includes(id)?state.favorites.filter(x=>x!==id):[...state.favorites,id];await save();return snapshot();});
  handle('engine:choose',async()=>{
    const r=await dialog.showOpenDialog(win,{title:'Choose Windows x64 libmpv DLL',filters:[{name:'libmpv library',extensions:['dll']}],properties:['openFile']});
    if(!r.canceled){fullscreenTransition.cancel();videoScaleTransition.cancel();await videoScaleTransition.wait();remember();if(mpv){mpv.close();mpv=null;}if(video){video.destroy();video=null;}state.dll=r.filePaths[0];await save();engine();}
    return snapshot();
  });
  handle('player:play',async(id,ids)=>{
    if(!Array.isArray(ids)||ids.length>100000) throw new Error('Invalid queue');
    const allowed=new Set(items.filter(x=>x.kind!=='game').map(x=>x.id));
    const next=ids.filter(x=>allowed.has(x));
    if(!next.includes(id)) throw new Error('Unknown media');
    if(fullscreenTransition.isRunning()){fullscreenTransition.cancel();await fullscreenTransition.wait();}
    if(videoScaleTransition.isRunning()){videoScaleTransition.cancel();await videoScaleTransition.wait();}
    engine();remember();await save();queue=next;index=-1;return playAt(queue.indexOf(id),{fullscreen:true});
  });
  handle('player:control',async(action,value)=>{
    if(!mpv) throw new Error('Play a file first, or choose libmpv to enable playback.');
    if(action==='pause') mpv.command('cycle','pause');
    else if(action==='seek' && Number.isFinite(value)) mpv.command('seek',Math.max(0,Math.min(last.duration||0,value)),'absolute');
    else if(action==='volume' && Number.isFinite(value)) mpv.command('set','volume',Math.max(0,Math.min(100,value)));
    else if(action==='next' && index+1<queue.length) return playAt(index+1);
    else if(action==='previous' && index>0) return playAt(index-1);
    else if(action==='show'){video.show();video.focus();}
    else if(action==='fullscreen')await toggleFullscreen();
    else if(action==='subtitles') mpv.command('cycle','sid');
    else if(action==='audio') mpv.command('cycle','aid');
    else if(action==='stop'){remember();mpv.command('stop');await save();}
    return snapshot();
  });
  await win.loadFile(path.join(__dirname,'index.html'));
  if(!database.hasIndex())await refresh();
  await refreshGames().catch(e=>send('notice','Steam import: '+e.message));
  const autosave=setInterval(()=>{remember();save().catch(e=>send('notice',e.message));},10000);
  win.on('closed',()=>{clearInterval(autosave);app.quit();});
}).catch(e=>{dialog.showErrorBox('µmedia',e.message);app.quit();});
let exiting=false;
app.on('before-quit',event=>{
  if(exiting) return;
  event.preventDefault();exiting=true;app.isQuitting=true;
  fullscreenTransition.cancel();videoScaleTransition.cancel();
  if(state) remember();
  if(mpv){mpv.close();mpv=null;}
  (state?save():Promise.resolve()).catch(e=>dialog.showErrorBox('Save failed',e.message)).finally(()=>{database?.close();app.quit();});
});
