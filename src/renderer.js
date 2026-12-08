
const $=id=>document.getElementById(id);
const api=window.reel;
{
  const rail=document.querySelector('.window-surface > .sidebar');
  let enteredAt=null, timer;
  function scheduleExpansion(event){
    if(enteredAt===null || rail.classList.contains('hover-expanded'))return;
    clearTimeout(timer);
    const delay=750+(event.buttons ? 2000 : 0);
    timer=setTimeout(()=>rail.classList.add('hover-expanded'),Math.max(0,enteredAt+delay-performance.now()));
  }
  function resetRail(){
    clearTimeout(timer);
    enteredAt=null;
    rail.classList.remove('hover-expanded');
  }
  rail.addEventListener('mouseenter',event=>{
    enteredAt=performance.now();
    scheduleExpansion(event);
  });
  rail.addEventListener('mouseleave',resetRail);
  window.addEventListener('mousedown',scheduleExpansion,true);
  window.addEventListener('blur',resetRail);
}
if(api.isWindows11)$('favorites-icon').textContent='🤝';
const releaseButtonFocus=bindButtonFocusNavigation(document);
window.addEventListener('pagehide',releaseButtonFocus,{once:true});
const searchTransition=createSearchTransition($('search'));
window.addEventListener('pagehide',()=>searchTransition.destroy(),{once:true});
const MAGIC_ACTION_STORAGE_KEY='mumedia.developer.magicAction';
const magicActions=new Set(['signature-loading','none']);
let magicAction='signature-loading';
try{const saved=localStorage.getItem(MAGIC_ACTION_STORAGE_KEY);if(magicActions.has(saved))magicAction=saved;}catch{}
function syncMagicWand(){
  const button=$('developer-magic'),enabled=magicAction==='signature-loading';
  $('developer-magic-action').value=magicAction;button.disabled=!enabled;
  button.setAttribute('aria-label',enabled?(window.signatureBranding?.loaded===false?'Load signature':'Unload signature'):'Magic wand: no action');
  if(enabled)button.setAttribute('aria-pressed',String(window.signatureBranding?.loaded!==false));else button.removeAttribute('aria-pressed');
}
syncMagicWand();
window.addEventListener('signature-loading-change',syncMagicWand);
$('developer-magic').onclick=()=>run(async()=>{
  if(magicAction==='none')return;
  if(!window.signatureBranding)throw new Error('The signature is not ready yet.');
  window.signatureBranding.toggleLoaded();syncMagicWand();
});
$('developer-magic-action').onchange=()=>run(async()=>{
  const value=$('developer-magic-action').value;
  try{
    if(!magicActions.has(value))throw new Error('Unsupported magic wand action');
    localStorage.setItem(MAGIC_ACTION_STORAGE_KEY,value);magicAction=value;syncMagicWand();
  }catch(error){syncMagicWand();throw error;}
});
const settingsSpinPath=$('settings-open').querySelector('.settings-icon path');
const settingsSpinMotion=window.matchMedia?.('(prefers-reduced-motion: reduce)');
let settingsSpin=null;
function cancelSettingsSpin(){settingsSpin?.cancel();settingsSpin=null;}
$('settings-open').addEventListener('pointerenter',()=>{
  if(settingsSpin||settingsSpinMotion?.matches||!settingsSpinPath?.animate)return;
  const animation=settingsSpinPath.animate([{transform:'rotate(0deg)'},{transform:'rotate(720deg)'}],{
    duration:1337,delay:777,easing:'ease-out'
  });
  settingsSpin=animation;
  animation.onfinish=()=>{if(settingsSpin===animation)settingsSpin=null;};
});
$('settings-open').addEventListener('pointerleave',()=>{
  // Brief crossings cancel the delayed spin; an intentional spin finishes cleanly.
  if(settingsSpin&&(settingsSpin.currentTime||0)<777)cancelSettingsSpin();
});
function settingsSpinPreferenceChanged(){if(settingsSpinMotion.matches)cancelSettingsSpin();}
settingsSpinMotion?.addEventListener('change',settingsSpinPreferenceChanged);
window.addEventListener('pagehide',()=>{cancelSettingsSpin();settingsSpinMotion?.removeEventListener('change',settingsSpinPreferenceChanged);},{once:true});
const INTERFACE_FONT_STORAGE_KEY='mumedia.developer.interfaceFont';
const interfaceFonts=['inter','sf-pro','helvetica'];
let interfaceFont='inter';
try{const saved=localStorage.getItem(INTERFACE_FONT_STORAGE_KEY);if(interfaceFonts.includes(saved))interfaceFont=saved;}catch{}
function applyInterfaceFont(font){
  interfaceFont=font;document.documentElement.dataset.interfaceFont=font;$('theme-interface-font').value=font;
}
applyInterfaceFont(interfaceFont);
$('theme-interface-font').onchange=()=>run(async()=>{
  const select=$('theme-interface-font'),font=select.value;
  try{
    if(!interfaceFonts.includes(font))throw new Error('Unsupported interface font');
    localStorage.setItem(INTERFACE_FONT_STORAGE_KEY,font);applyInterfaceFont(font);
  }catch(error){select.value=interfaceFont;throw error;}
});
const playPauseIcon=createPlayPauseIcon($('play'));
const peakMeter=createStereoPeakMeter($('play'));
const peakFall=$('peak-fall'),peakKey='mumedia.peakMeter.fallMs';
try{const saved=localStorage.getItem(peakKey);if(saved!==null&&Number.isFinite(Number(saved)))peakFall.value=saved;}catch{}
function applyPeakFall(){
  peakMeter.setFallMs(peakFall.valueAsNumber);
  $('peak-fall-value').textContent=peakFall.value+' ms';
  peakFall.setAttribute('aria-valuetext',peakFall.value+' milliseconds');
}
applyPeakFall();
peakFall.oninput=applyPeakFall;
peakFall.onchange=()=>{applyPeakFall();try{localStorage.setItem(peakKey,peakFall.value);}catch{}};
const unsubscribePeaks=api.subscribe('audio-peaks',peakMeter.sample);
window.addEventListener('pagehide',()=>{unsubscribePeaks?.();peakMeter.destroy();},{once:true});
window.addEventListener('pagehide',()=>playPauseIcon.destroy(),{once:true});
let library={items:[],folders:[],favorites:[],queue:[],index:-1,positions:{},musicTrackNumberPadding:true},view='all',playback={},noticeTimer;
let nowPlayingItem=null;
function currentItem(id=library.current){return library.items.find(item=>item.id===id)||(nowPlayingItem?.id===id?nowPlayingItem:null);}
const waveformSeek=createWaveformSeek({seek:$('seek'),load:api.waveform});
const mainScrub=createScrubPreview(requestPlaybackScrub);
const lyricsContextKey='mumedia.lyricsContext';
const manualLyricsFragment='#lyrics#transcribe';
const automaticLyricsFragment='#lyrics#transcribe#automatic';
const isLyricsFragment=hash=>hash==='#lyrics'||hash===manualLyricsFragment||hash===automaticLyricsFragment;
let lyricsPitchTrack=null;
const lyricsPanel=createLyricsPanel({
  read:id=>api.readLyrics(id),
  fetchLyrics:id=>api.fetchLyrics(id),
  save:(id,text)=>api.saveLyrics(id,text),
  seek:seconds=>seekPlayback('seek',seconds),
  scrub:requestPlaybackScrub,
  setLoop:range=>run(()=>api.control('lyrics-loop',range)),
  setRate:value=>run(async()=>{
    const result=await api.control('speed',value);
    if(result?.playbackRate!==value)throw new Error('Restart the app to use playback rate controls.');
    return value;
  }),
  togglePlayback:()=>$('play').click(),
  loadWaveform:waveformSeek.getWaveform,
  contextChanged:rememberLyricsContext,
});
function rememberLyricsContext(context,pitchTrack=null){
  if(lyricsPitchTrack!==pitchTrack){
    lyricsPitchTrack=pitchTrack;
    if(api.setLyricsPitch)void run(()=>api.setLyricsPitch(pitchTrack));
  }
  try{
    if(context)localStorage.setItem(lyricsContextKey,JSON.stringify(context));
    else localStorage.removeItem(lyricsContextKey);
  }catch{}
  const url=new URL(location.href);
  if(!context&&url.hash&&!isLyricsFragment(url.hash))return;
  if(context?.pinned)url.searchParams.set('nowplaying',context.trackId);
  else url.searchParams.delete('nowplaying');
  url.hash=context?(context.transcribe?(context.tab==='automatic'?automaticLyricsFragment:manualLyricsFragment):'#lyrics'):'';
  try{if(url.href!==location.href)history.replaceState(history.state,'',url.href);}catch{}
}
function restoreLyricsContext({locationOnly=false}={}){
  const linked=isLyricsFragment(location.hash);
  if(!linked&&(location.hash||locationOnly)){
    if(locationOnly&&lyricsPanel.expanded)lyricsPanel.followPlayback();
    return;
  }
  let saved;
  try{saved=JSON.parse(localStorage.getItem(lyricsContextKey));}catch{}
  if(!linked&&!saved)return;
  const linkTrack=linked?new URLSearchParams(location.search).get('nowplaying'):null;
  const trackId=linkTrack||saved?.trackId;
  const pinned=linked?!!linkTrack:saved.pinned===true;
  const transcribe=linked?location.hash!=='#lyrics':saved.transcribe===true;
  const tab=linked&&transcribe?(location.hash===automaticLyricsFragment?'automatic':'manual'):
    saved?.trackId===trackId?saved?.tab:undefined;
  const item=library.items.find(song=>song.kind==='music'&&song.id===trackId);
  if(pinned&&!item){
    if(lyricsPanel.expanded)lyricsPanel.followPlayback();
    rememberLyricsContext(null);
    notify('The song in this lyrics link is no longer in the library.');
    return;
  }
  const line=item&&saved?.trackId===item.id&&Number.isSafeInteger(saved.line)&&saved.line>=0?saved.line:0;
  setNowPanel(true);
  lyricsPanel.restoreContext({item,pinned,transcribe,line,tab});
}
const coverPalette=createCoverPalettePreview({panel:$('cover-palette'),load:api.coverPalette,key:artworkKey});
window.paletteTweaks=coverPalette.tweaks;
window.addEventListener('pagehide',()=>coverPalette.destroy(),{once:true});
const tagEditor=createTagEditor({dialog:$('tag-editor'),api,onSaved:data=>update(data),notice:message=>notify(message)});
const batchTagEditor=createBatchTagEditor({dialog:$('batch-tags'),api,onSaved:data=>update(data),notice:message=>notify(message)});
window.addEventListener('pagehide',()=>batchTagEditor.destroy(),{once:true});
if(api.importDrop){
  const progress=status=>batchTagEditor.importProgress(status,library.items);
  api.subscribe('drop-import',progress);
  void run(async()=>{const status=await api.dropStatus();if(status)progress(status);});
  window.addEventListener('dragover',event=>{
    if(!event.dataTransfer.types.includes('Files'))return;
    event.preventDefault();
    event.dataTransfer.dropEffect='copy';
  },true);
  window.addEventListener('drop',event=>{
    if(!event.dataTransfer?.files?.length)return;
    event.preventDefault();
    event.stopPropagation();
    if($('batch-tags').open){notify('Finish the current tag review before importing.');return;}
    const files=Array.from(event.dataTransfer.files);
    void run(()=>api.importDrop(files));
  },true);
}
window.addEventListener('pagehide',()=>tagEditor.destroy(),{once:true});
window.addEventListener('pagehide',()=>waveformSeek.destroy(),{once:true});
let openAlbumKey=null,albumBrowseScroll=0,mediaPlayPending=false;
const libraryScroll=document.querySelector('main');
const nowArtButton=$('now-art'), nowPanel=$('now-panel');
function mirrorNowArt(){
  if(!nowPanel.hasAttribute('inert')){
    $('now-panel-art').replaceChildren(nowArtButton.firstChild?.cloneNode(true) ?? '♫');
  }
}
const nowArtObserver=new MutationObserver(mirrorNowArt);
nowArtObserver.observe(nowArtButton,{childList:true});
window.addEventListener('pagehide',()=>nowArtObserver.disconnect(),{once:true});
function setNowPanel(open){
  if(open){
    playlistPanel.close();
    if($('lyrics-panel').hidden)lyricsPanel.setOpen(true,true);
  }
  else if(!$('lyrics-panel').hidden)lyricsPanel.setOpen(false);
  nowPanel.toggleAttribute('inert',!open);
  nowArtButton.setAttribute('aria-expanded',String(open));
  $('queue-panel').hidden=!open;
  if(open)centerQueueItem();
  $('queue-toggle').setAttribute('aria-expanded',String(open));
  $('queue-toggle').setAttribute('aria-label',open?'Hide queue':'Show queue');
  mirrorNowArt();
}
nowArtButton.onclick=()=>setNowPanel(nowPanel.hasAttribute('inert'));
$('now-panel-art').onclick=()=>nowArtButton.click();
const LIBRARY_TRANSITION_LOAD_MS=650;
const ALBUM_PAGE_SIZE=96;
const libraryMotion=window.matchMedia?.('(prefers-reduced-motion: reduce)');
let libraryPageTransition=null,initialLibraryPending=true;

function endLibraryPageTransition(page){
  if(libraryPageTransition!==page)return;
  clearTimeout(page.timer);
  libraryPageTransition=null;
  document.documentElement.classList.remove('library-view-transition');
}
function skipLibraryPageTransition(){
  const page=libraryPageTransition;
  if(!page)return;
  page.controller.abort();
  page.transition?.skipTransition();
  endLibraryPageTransition(page);
}
window.addEventListener('pagehide',skipLibraryPageTransition,{once:true});

function transitionLibraryPage(update,{prepare,category}={}){
  skipLibraryPageTransition();
  if(typeof document.startViewTransition!=='function'||document.hidden||libraryMotion?.matches)return update();
  const page={controller:new AbortController(),category};
  libraryPageTransition=page;
  const start=()=>{
    if(libraryPageTransition!==page||page.transition)return;
    clearTimeout(page.timer);
    document.documentElement.classList.add('library-view-transition');
    page.transition=document.startViewTransition(()=>{
      if(libraryPageTransition===page)update();
    });
    void page.transition.ready.catch(()=>{});
    void page.transition.updateCallbackDone.catch(()=>{});
    void page.transition.finished.then(
      ()=>endLibraryPageTransition(page),
      error=>{endLibraryPageTransition(page);notify(error.message);},
    );
  };
  if(!prepare){start();return;}
  // Fetch while the outgoing page can still paint and receive input.
  page.timer=setTimeout(start,LIBRARY_TRANSITION_LOAD_MS);
  void prepare(page.controller.signal).then(start,start);
}
const albumGrid=createAlbumGrid({
  grid:$('grid'),scroll:libraryScroll,
  subscribe:api.subscribe,
  createTile:album=>albumSection(album),
  rangeChanged:queueAlbumRange,
  viewportChanged:syncAlbumCoverViewport,
  tilesChanged:()=>{
    albumNodes.clear();
    for(const section of albumGrid.tiles())albumNodes.set(section.dataset.albumKey,section);
    syncPlayingTracks();
  },
});
createBorderScrollbar({id:'library-scrollbar',label:'Library',targets:[libraryScroll],
  content:libraryScroll.querySelector('.library'),grid:albumGrid});
createBorderScrollbar({id:'queue-scrollbar',label:'Queue',targets:[$('queue-panel')]});
createBorderScrollbar({id:'lyrics-scrollbar',label:'Lyrics',side:'left',
  targets:[$('lyrics-lines'),$('lyrics-rows'),$('lyrics-panel')]});
const gridReflow=createGridReflow({grid:$('grid'),scroll:libraryScroll,
  isEnabled:()=>view!=='music'});
window.addEventListener('pagehide',()=>{gridReflow.destroy();albumGrid.destroy();},{once:true});
let scrobbleIndex=null,scrobbleRequest=0;
let albumBrowse=null,browseTimer=null,browseLoading=false,openedAlbum=null,albumDetailRequest=0;
let musicTotals=null;

function updateMusicTotals(paged=albumBrowse){
  const {items,musicShowScrobbles}=library;
  const output=$('music-library-totals');
  function show(count,tracks){
    output.textContent=count+' '+(count===1?'album':'albums')+' · '+tracks+' '+(tracks===1?'track':'tracks');
  }
  if(musicShowScrobbles&&paged?.hasResults&&!paged.query&&paged.items===items){
    show(paged.slots.length,paged.trackCount);
    musicTotals={items,musicShowScrobbles,revision:scrobbleRequest,index:scrobbleIndex};
    return;
  }
  if(musicTotals?.items===items&&musicTotals.musicShowScrobbles===musicShowScrobbles&&
    musicTotals.revision===scrobbleRequest&&musicTotals.index===scrobbleIndex)return;
  if(musicShowScrobbles&&api.scrobbleBrowse&&$('settings-music').hidden)return;
  const request=musicTotals={items,musicShowScrobbles,revision:scrobbleRequest,index:scrobbleIndex};
  if(musicShowScrobbles&&api.scrobbleBrowse){
    output.textContent='Loading totals…';
    const local=new Map(allLocalMusicAlbums().map(album=>[album.key,album]));
    readAlbumBrowse({local,visible:local,query:'',sort:'title',totalsOnly:true}).then(data=>{
      if(musicTotals===request&&data)show(data.count,data.tracks);
    }).catch(()=>{
      if(musicTotals===request){output.textContent='Library totals unavailable.';musicTotals=null;}
    });
    return;
  }
  const albums=musicShowScrobbles?displayedMusicAlbums(items.filter(item=>item.kind==='music'),''):allLocalMusicAlbums();
  show(albums.length,albums.reduce((sum,album)=>sum+(album.tracks.length||album.scrobble?.tracks.length||0),0));
}
const scrobbleCovers=createScrobbleCoverQueue(libraryScroll,{
  getCover:album=>album&&(album.tracks.length?albumArtwork.get(album.key):albumArtworkFor(album)),
  prefetch:api.prefetchScrobbleCover&&async function(album){
    const key=album.releaseId+'-'+album.id;
    if(scrobbleIndex?.cachedCovers.has(key))return true;
    const cached=await api.prefetchScrobbleCover(album.id,album.releaseId);
    if(cached)scrobbleIndex?.cachedCovers.add(key);
    return cached;
  },
  cancelPrefetch:api.cancelScrobblePrefetch,
});
const scrobbleActivity=['pointerdown','keydown','input','wheel'];
for(const type of scrobbleActivity)document.addEventListener(type,scrobbleCovers.interrupt,{capture:true,passive:true});
window.addEventListener('pagehide',()=>{
  for(const type of scrobbleActivity)document.removeEventListener(type,scrobbleCovers.interrupt,true);
  cancelAlbumBrowse();
  scrobbleCovers.destroy();
},{once:true});
async function refreshScrobbleLibrary(){
  const request=++scrobbleRequest;
  if(!library.musicShowScrobbles)return;
  if(api.scrobbleBrowse){
    if(view==='music')void refreshAlbumBrowse();
    else if(api.scrobbleCounts){
      const items=library.items;
      const sources=[...new Set(items.filter(track=>track.kind==='music').map(track=>JSON.stringify(albumTrackSource(track))))].map(JSON.parse);
      try{
        const counts=await api.scrobbleCounts(sources);
        if(request!==scrobbleRequest||!library.musicShowScrobbles||view==='music'||items!==library.items)return;
        scrobbleIndex=indexScrobbleLibrary({counts,cachedCovers:[...(scrobbleIndex?.cachedCovers??[])]});
        render();
      }catch(error){if(request===scrobbleRequest)notify('Could not load track play counts. '+error.message);}
    }
    return;
  }
  if(!api.scrobbleLibrary)return;
  try{
    const result=await api.scrobbleLibrary();
    if(request!==scrobbleRequest||!library.musicShowScrobbles)return;
    scrobbleIndex=indexScrobbleLibrary(result);
    scrobbleCovers.setBackground([...result.albums]
      .filter(album=>!scrobbleIndex.cachedCovers.has(album.releaseId+'-'+album.id))
      .sort((a,b)=>b.latest-a.latest));
    render();
  }catch(error){
    if(request===scrobbleRequest)notify('Could not load Last.fm history. '+error.message);
  }
}

function albumTrackSource(track){
  return [track.tags?.artist??'',track.tags?.title||track.title,track.tags?.album??''];
}

function cancelAlbumBrowse(){
  clearTimeout(browseTimer);
  browseTimer=null;
  albumBrowse=null;
  browseLoading=false;
}

function createAlbumBrowse({scrollTop,sort,query,previous}){
  const matches=musicAlbums(filtered('music'),{sort:false});
  const visible=new Map(matches.map(album=>[album.key,album]));
  const local=new Map(allLocalMusicAlbums().map(album=>[album.key,album]));
  return {
    slots:previous?.slots??null,local,visible,foreground:[],filling:new Set(),offset:scrollTop,query,sort,
    next:0,hasResults:!!previous,trackCount:previous?.trackCount??0,items:library.items,
  };
}
function readAlbumBrowse({query,sort,local,visible,totalsOnly}){
  return api.scrobbleBrowse({
    query,sort,totalsOnly,
    local:[...local.values()].map(album=>({
      key:album.key,title:album.title,artist:album.artist,latest:visible.get(album.key)?.modified??album.modified,
      visible:visible.has(album.key),trackCount:(visible.get(album.key)??album).tracks.length,
      sources:album.tracks.map(track=>[...albumTrackSource(track),
        Number.isFinite(track.duration)&&track.duration>0?Math.round(track.duration*1000):0]),
    })),
  });
}
async function preloadFirstAlbumPage(request,signal){
  const data=await request.result;
  if(signal.aborted||request.session||!data?.count)return;
  const end=Math.min(data.count,ALBUM_PAGE_SIZE);
  request.firstPage=api.scrobbleRange(data.session,0,end);
  try{
    const rows=await request.firstPage;
    if(rows?.length===end)request.firstRows=rows;
  }finally{
    if(!request.firstRows)request.firstPage=null;
  }
}
async function refreshAlbumBrowse({scrollTop=libraryScroll.scrollTop,prepared}={}){
  if(view!=='music'||!library.musicShowScrobbles||!api.scrobbleBrowse)return;
  const query=$('search').value.trim().toLowerCase();
  const sort=$('sort').value;
  const previous=albumBrowse?.hasResults&&albumBrowse.query===query&&albumBrowse.sort===sort?albumBrowse:null;
  const request=prepared?.query===query&&prepared.sort===sort&&prepared.items===library.items
    ?prepared:createAlbumBrowse({scrollTop,sort,query,previous});
  cancelAlbumBrowse();
  albumBrowse=request;
  browseLoading=true;
  if(!openAlbumKey&&!previous)render({scrollTop});
  try{
    let data=await (request.result??readAlbumBrowse(request));
    if(!data&&request.result&&albumBrowse===request)data=await readAlbumBrowse(request);
    if(albumBrowse!==request)return;
    if(!data){
      browseLoading=false;
      if(!previous){cancelAlbumBrowse();render({scrollTop});}
      return;
    }
    const slots=new Array(data.count);
    const preloaded=previous?await preloadMountedAlbums(request,slots,data.session):[];
    if(albumBrowse!==request)return;
    request.slots=slots;
    request.session=data.session;
    request.trackCount=data.tracks;
    request.hasResults=true;
    scrobbleIndex=indexScrobbleLibrary({counts:data.counts,cachedCovers:data.cachedCovers});
    browseLoading=false;
    queueBackgroundCovers(preloaded);
    if(request.firstRows){
      storeAlbumPage(request,slots,0,request.firstRows);
      queueBackgroundCovers(request.firstRows);
      request.firstRows=request.firstPage=null;
    }else if(request.firstPage){
      void fetchAlbumPage(request,0,Math.min(data.count,ALBUM_PAGE_SIZE),request.firstPage);
    }
    if(!openAlbumKey)render({scrollTop:previous?libraryScroll.scrollTop:request.offset});
    else if(openedAlbum?.scrobble&&api.scrobbleAlbum)void loadOpenedAlbum(openedAlbum);
  }catch(error){
    if(albumBrowse!==request)return;
    browseLoading=false;
    notify('Could not load Last.fm albums. '+error.message);
    if(!previous){cancelAlbumBrowse();render({scrollTop});}
  }
}

async function preloadMountedAlbums(request,slots,session){
  const preloaded=[];
  while(albumBrowse===request&&slots.length){
    const [first,last]=albumGrid.mountedRange();
    if(first<0||last<=first)break;
    const start=Math.min(first,Math.max(0,slots.length-(last-first)));
    const page=nextAlbumPage(slots,request.filling,start,Math.min(last,slots.length));
    if(!page)break;
    const rows=await api.scrobbleRange(session,...page);
    if(albumBrowse!==request)return [];
    if(rows?.length!==page[1]-page[0])throw new Error('The album range changed.');
    storeAlbumPage(request,slots,page[0],rows);
    preloaded.push(...rows);
  }
  return preloaded;
}

function queueAlbumRange(slots,start,end,visibleStart,visibleEnd){
  const request=albumBrowse;
  if(!request?.session||request.slots!==slots||end<=start)return;
  const after=slots.length-visibleEnd;
  request.foreground=[
    [visibleStart,visibleEnd],
    [start,end],
    [Math.max(0,Math.min(start,visibleStart-36-Math.max(0,36-after))),
      Math.min(slots.length,Math.max(end,visibleEnd+36+Math.max(0,36-visibleStart)))],
  ];
  scheduleAlbumPages(request);
}

function nextAlbumPage(slots,filling,start,end){
  while(start<end&&(slots[start]||filling.has(start)))start++;
  if(start===end)return null;
  let last=start+1;
  while(last<end&&last-start<ALBUM_PAGE_SIZE&&!slots[last]&&!filling.has(last))last++;
  return [start,last];
}

function scheduleAlbumPages(request){
  if(albumBrowse!==request||view!=='music'||openAlbumKey||!request.slots)return;
  clearTimeout(browseTimer);
  browseTimer=null;
  for(const [start,end] of request.foreground){
    const page=nextAlbumPage(request.slots,request.filling,start,end);
    if(page){
      if(request.filling.size<192)void fetchAlbumPage(request,...page);
      return;
    }
  }
  if(request.filling.size)return;
  browseTimer=setTimeout(()=>{
    if(albumBrowse!==request||view!=='music'||openAlbumKey)return;
    const page=nextAlbumPage(request.slots,request.filling,request.next,request.slots.length);
    if(!page)return;
    request.next=page[1];
    void fetchAlbumPage(request,...page);
  },80);
}

function storeAlbumPage(request,slots,start,rows){
  for(const [offset,row] of rows.entries()){
    const scrobble=row.id?{...row,tracks:[],aliases:[],tracksPending:true}:null;
    const local=request.visible.get(row.key)??request.local.get(row.key);
    const album=local?{...local,scrobble,playtimeMs:row.playtimeMs}:{
      key:'scrobble:'+row.id,title:row.title,artist:row.artist,tracks:[],scrobble,playtimeMs:row.playtimeMs,
    };
    const index=start+offset,previous=request.slots[index];
    if(previous?.key===album.key&&previous.title===album.title&&previous.artist===album.artist&&
        previous.scrobble?.id===scrobble?.id&&previous.scrobble?.releaseId===scrobble?.releaseId&&
        previous.scrobble?.date===scrobble?.date&&previous.scrobble?.spotifyAlbumId===scrobble?.spotifyAlbumId&&
        previous.tracks.length===album.tracks.length&&previous.tracks.every((track,i)=>track===album.tracks[i])){
      slots[index]=Object.assign(previous,album);
    }else slots[index]=album;
  }
}
function queueBackgroundCovers(rows){
  scrobbleCovers.addBackground(rows.filter(row=>!row.key&&row.releaseId&&!scrobbleIndex.cachedCovers.has(row.releaseId+'-'+row.id)));
}

async function fetchAlbumPage(request,start,end,pending){
  for(let index=start;index<end;index++)request.filling.add(index);
  try{
    const rows=await (pending??api.scrobbleRange(request.session,start,end));
    if(albumBrowse!==request||!rows)return;
    if(rows.length!==end-start)throw new Error('The album range changed.');
    storeAlbumPage(request,request.slots,start,rows);
    queueBackgroundCovers(rows);
    if(request.foreground.some(([first,last])=>start<last&&end>first))albumGrid.refresh();
  }catch(error){
    if(albumBrowse===request){
      notify('Could not load album rows. '+error.message);
    }
    return;
  }finally{
    for(let index=start;index<end;index++)request.filling.delete(index);
  }
  scheduleAlbumPages(request);
}
const isMediaPlaying=()=>!!(playback.current&&!playback.paused&&!playback.idle);
const playlistDragType='application/x-mediation-playlist-source';
let activePlaylistDrag=null;

function isPlaylistDrag(transfer){
  return !!activePlaylistDrag && Array.from(transfer?.types??[]).includes(playlistDragType);
}
function readPlaylistDrop(transfer){
  if(!isPlaylistDrag(transfer)||transfer.getData(playlistDragType)!==activePlaylistDrag.token)return null;
  return activePlaylistDrag.source;
}
function bindPlaylistDrag(surface,getSource,preview){
  surface.draggable=true;
  surface.dataset.playlistSource='';
  surface.ondragstart=event=>{
    const transfer=event.dataTransfer;
    if(!transfer)return;
    const source=getSource();
    if(!source){event.preventDefault();return;}
    const token=crypto.randomUUID();
    activePlaylistDrag={source,token,surface};
    transfer.clearData();
    transfer.effectAllowed=source.kind==='playlist-entry'?'move':'copy';
    // Only the short-lived token leaves the document with the native drag.
    transfer.setData(playlistDragType,token);
    if(preview){
      const bounds=preview.getBoundingClientRect();
      if(bounds.width && bounds.height){
        const x=event.clientX-bounds.left,y=event.clientY-bounds.top;
        const overCover=x>=0 && x<=bounds.width && y>=0 && y<=bounds.height;
        transfer.setDragImage(preview,overCover?x:bounds.width/2,overCover?y:bounds.height/2);
      }
    }
  };
  surface.ondragend=()=>{
    if(activePlaylistDrag?.surface===surface)activePlaylistDrag=null;
  };
}
function bindLocalTrackDrag(surface,item){
  bindPlaylistDrag(surface,()=>({kind:'local-track',id:item.id}));
}
function bindPlaybackInitiation(button,id,ids,{isCurrent=()=>playback.current===id}={}){
  bindMediaInitiation(button,async()=>updatePlayback(await api.play(id,ids)),isCurrent);
}
function bindMediaInitiation(button,initiate,isCurrent=()=>false){
  const start=()=>{
    if(mediaPlayPending)return;
    mediaPlayPending=true;
    return run(async()=>{try{await initiate();}finally{mediaPlayPending=false;}});
  };
  button.onclick=()=>{if(!isMediaPlaying())return start();};
  button.ondblclick=()=>{if(isMediaPlaying()&&!isCurrent())return start();};
}
// Shared media gesture: release a short right-click to inspect; hold to show actions.
const MEDIA_CONTEXT_HOLD_MS=300;
let mediaGesture=null,mediaMenu=null,mediaMenuOrigin=null,mediaMenuFade=null;
function cancelMediaGesture(){if(mediaGesture)clearTimeout(mediaGesture.timer);mediaGesture=null;}
function closeMediaMenu(restoreFocus=false){
  if(mediaMenu&&mediaGesture?.menu===mediaMenu)cancelMediaGesture();
  mediaMenuFade?.cancel();mediaMenuFade=null;
  mediaMenu?.remove();mediaMenu=null;
  if(restoreFocus&&mediaMenuOrigin?.isConnected)mediaMenuOrigin.focus({preventScroll:true});
  mediaMenuOrigin=null;
}
function showMediaMenu(origin,x,y,actions){
  closeMediaMenu();mediaMenuOrigin=origin;
  const menu=element('div','media-context-menu');menu.setAttribute('role','menu');menu.setAttribute('aria-label','Media actions');
  for(const action of actions){
    const button=element('button',null,action.label);button.setAttribute('role','menuitem');button.disabled=!!action.disabled;
    button.onclick=()=>{closeMediaMenu(true);action.run();};menu.append(button);
  }
  menu.oncontextmenu=event=>event.preventDefault();
  menu.onkeydown=event=>{
    const buttons=[...menu.querySelectorAll('button:not(:disabled)')],index=buttons.indexOf(document.activeElement);
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeMediaMenu(true);}
    else if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){
      event.preventDefault();event.stopPropagation();
      const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;
      buttons[next]?.focus();
    }else if(event.key==='Tab')closeMediaMenu();
  };
  mediaMenu=menu;
  const surface=document.querySelector('.window-surface');
  surface.append(menu);
  const bounds=surface.getBoundingClientRect();
  menu.style.left=Math.max(8,Math.min(x-bounds.left,bounds.width-menu.offsetWidth-8))+'px';
  menu.style.top=Math.max(8,Math.min(y-bounds.top,bounds.height-menu.offsetHeight-8))+'px';
  if(!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)mediaMenuFade=menu.animate?.([{opacity:0},{opacity:1}],{duration:160});
  menu.querySelector('button:not(:disabled)')?.focus({preventScroll:true});
}
function bindMediaContext(target,{inspect,menu}){
  target.onpointerdown=event=>{
    if(event.button!==2)return;
    cancelMediaGesture();closeMediaMenu();
    const gesture={pointerId:event.pointerId,x:event.clientX,y:event.clientY,held:false,inspect,origin:event.target};mediaGesture=gesture;
    gesture.timer=setTimeout(()=>{
      if(mediaGesture!==gesture||!target.isConnected)return;
      gesture.held=true;menu(gesture.x,gesture.y);
      gesture.menu=mediaMenu;
    },MEDIA_CONTEXT_HOLD_MS);
  };
  target.oncontextmenu=event=>{event.preventDefault();};
  target.onkeydown=event=>{
    if(event.key==='ContextMenu'||(event.shiftKey&&event.key==='F10')){
      event.preventDefault();cancelMediaGesture();const bounds=target.getBoundingClientRect();menu(bounds.left,bounds.bottom);
    }
  };
}
document.addEventListener('pointerup',event=>{
  if(!mediaGesture||event.pointerId!==mediaGesture.pointerId||event.button!==2)return;
  const gesture=mediaGesture;cancelMediaGesture();
  if(!gesture.held){if(gesture.origin.isConnected)gesture.inspect(gesture.origin);return;}
  if(!mediaMenu||gesture.menu!==mediaMenu)return;
  // Hit-test the pointer position even if pointer capture retargets the release.
  const hit=typeof document.elementFromPoint==='function'?document.elementFromPoint(event.clientX,event.clientY):event.target;
  const item=hit instanceof Element?hit.closest('button[role="menuitem"]'):null;
  if(item&&mediaMenu.contains(item)&&!item.disabled){event.preventDefault();item.click();}
});
document.addEventListener('pointermove',event=>{
  if(mediaGesture&&!mediaGesture.held&&event.pointerId===mediaGesture.pointerId&&Math.hypot(event.clientX-mediaGesture.x,event.clientY-mediaGesture.y)>8)cancelMediaGesture();
});
document.addEventListener('pointercancel',cancelMediaGesture);
document.addEventListener('pointerdown',event=>{if(mediaMenu&&!mediaMenu.contains(event.target))closeMediaMenu();});
document.addEventListener('focusin',event=>{if(mediaMenu&&!mediaMenu.contains(event.target))closeMediaMenu();});
function dismissMediaInteraction(){cancelMediaGesture();closeMediaMenu();}
window.addEventListener('blur',dismissMediaInteraction);
window.addEventListener('pagehide',dismissMediaInteraction,{once:true});
window.addEventListener('resize',dismissMediaInteraction);
document.querySelector('main').addEventListener('scroll',dismissMediaInteraction,{passive:true});
document.addEventListener('visibilitychange',()=>{if(document.hidden)dismissMediaInteraction();});
function bindSongContext(item,surface,{title=surface,focusTarget=surface}={}){
  const openLyrics=()=>{
    if(nowPanel.hasAttribute('inert'))setNowPanel(true);
    lyricsPanel.openSong(item);
  };
  const editTags=()=>tagEditor.open(item);
  bindMediaContext(surface,{
    inspect:origin=>title.contains(origin)?openLyrics():editTags(),
    menu:(x,y)=>showMediaMenu(focusTarget,x,y,[
      {label:'Open lyrics',run:openLyrics},
      {label:'Edit tags…',run:editTags},
    ]),
  });
}
function bindVideoContext(item,surface,focusTarget=surface){
  const editTags=()=>tagEditor.open(item);
  bindMediaContext(surface,{
    inspect:editTags,
    menu:(x,y)=>showMediaMenu(focusTarget,x,y,[{label:'Edit tags…',run:editTags}]),
  });
}
/* Centered artwork experiment parked while we refine the album grid.
let anchorArtworkKey=null,anchorVisible=false;
const albumAnchor=createAlbumAnchor({scroll:document.querySelector('main'),grid:$('grid'),anchor:$('album-anchor'),isEnabled:()=>view==='music'&&!openAlbumKey&&!playback.idle&&library.items.some(item=>item.id===library.current&&item.kind==='music')});
window.addEventListener('pagehide',()=>albumAnchor.destroy(),{once:true});
*/
function openAlbum(key){
  const album=[...albumGrid.tiles()].find(tile=>tile.album?.key===key)?.album;
  const canLoad=albumBrowse?.hasResults&&album?.scrobble&&api.scrobbleAlbum;
  let pending,loaded;
  const prepare=canLoad?async()=>{
    pending=api.scrobbleAlbum(album.scrobble.id);
    const result=await pending;
    loaded={...album,scrobble:result??{...album.scrobble,tracks:[]}};
  }:undefined;
  return transitionLibraryPage(()=>{
    if(!openAlbumKey)albumBrowseScroll=libraryScroll.scrollTop;
    if(album)openedAlbum=loaded??album;
    openAlbumKey=key;render();libraryScroll.scrollTop=0;$('albums-back').focus();
    if(canLoad&&!loaded)void loadOpenedAlbum(album,pending);
  },{prepare});
}
$('albums-back').onclick=()=>transitionLibraryPage(()=>{
  const key=openAlbumKey;openAlbumKey=null;openedAlbum=null;albumDetailRequest++;render({scrollTop:albumBrowseScroll});
  albumNodes.get(key)?.querySelector('.album-open')?.focus({preventScroll:true});
});
async function loadOpenedAlbum(album,pending){
  const request=++albumDetailRequest;
  const key=album.key;
  try{
    const scrobble=await (pending??api.scrobbleAlbum(album.scrobble.id));
    if(request!==albumDetailRequest||openAlbumKey!==key||!library.musicShowScrobbles)return;
    openedAlbum={...album,scrobble:scrobble??{...album.scrobble,tracks:[]}};
    render();
  }catch(error){
    if(request!==albumDetailRequest||openAlbumKey!==key)return;
    openedAlbum={...album,scrobble:{...album.scrobble,tracks:[]}};
    notify('Could not load album tracks. '+error.message);
    render();
  }
}
/* Centered artwork interactions are paused along with its controller.
$('album-anchor-open').onclick=()=>{
  const item=library.items.find(item=>item.id===library.current&&item.kind==='music');
  if(item){$('search').value='';openAlbum(artworkKey(item));}
};
function syncAlbumAnchor(force=false){
  const item=library.items.find(item=>item.id===library.current&&item.kind==='music');
  const key=item?artworkKey(item):null,visible=!!item&&view==='music'&&!openAlbumKey&&!playback.idle;
  if(force||key!==anchorArtworkKey){
    anchorArtworkKey=key;const art=$('album-anchor-art');art.artworkRequest=null;art.textContent='♫';
    if(item){loadAlbumArtwork(art,item);$('album-anchor-title').textContent=item.tags?.album||item.folder||'Unknown album';$('album-anchor-artist').textContent=item.tags?.albumArtist||item.tags?.artist||'Unknown artist';$('album-anchor-open').setAttribute('aria-label','Open '+$('album-anchor-title').textContent);}
  }
  if(force||visible!==anchorVisible){anchorVisible=visible;albumAnchor.refresh();}
}
*/
function notify(message){if($('settings-panel').open)$('settings-notice').textContent=message;$('notice').textContent=message;$('notice').hidden=false;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$('notice').hidden=true,9000);}
async function run(fn){try{return await fn();}catch(e){notify(e.message);}}
let latestScrubToken=null;
function requestPlaybackScrub(value){
  if(value.phase==='start'){
    latestScrubToken=value.token;
    lyricsPanel.cancelLoopEdit();
  }else if(value.phase==='cancel'&&latestScrubToken===value.token)latestScrubToken=null;
  return run(async()=>{
    const result=await api.control('scrub',value);
    if(value.phase==='start'&&result?.scrubbing===undefined)throw new Error('Restart the app to use audible scrubbing.');
    if(value.phase==='finish'&&result?.scrubbing!==true&&latestScrubToken===value.token&&playback.current===value.id&&!playback.idle)
      await api.control('seek',value.position);
  });
}
function seekPlayback(action,value){
  latestScrubToken=null;
  lyricsPanel.cancelLoopEdit();
  lyricsPanel.cancelScrub();
  mainScrub.cancel();
  return run(()=>api.control(action,value));
}
function time(value){const seconds=Math.max(0,Math.floor(value||0));return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');}
// Interpolate between actual engine samples; never predict beyond the latest
// timestamp, which would drift during buffering or the pause/resume speed ramps.
let seekFrame=null,seekSample=null,seekInteracting=false,seekNeedsSnap=false;
function cancelSeekFrame(){if(seekFrame!==null)cancelAnimationFrame(seekFrame);seekFrame=null;}
function updateSeekProgress(state,{snap=false}={}){
  cancelSeekFrame();
  const input=$('seek'),sampleTime=performance.now(),previous=seekSample;
  seekSample={...state,received:sampleTime};
  if(seekInteracting&&previous&&(state.current!==previous.current||state.idle)){input.cancel();seekInteracting=false;}
  if(seekInteracting)return;
  const maximum=Number(state.duration)>0?Number(state.duration):1;
  const target=Math.max(0,Math.min(maximum,Number(state.position)||0));
  input.max=maximum;
  const from=Math.max(0,Math.min(maximum,Number(input.value)||0));
  const gap=previous?sampleTime-previous.received:0;
  const discontinuity=!previous||state.current!==previous.current||state.duration!==previous.duration||
    state.paused||state.idle||previous.paused||previous.idle||state.position<previous.position||
    Math.abs(state.position-previous.position)>1||gap>1000;
  if(snap||seekNeedsSnap||discontinuity||document.hidden){input.value=target;seekNeedsSnap=false;return;}
  const duration=Math.max(50,Math.min(300,gap||200));
  const draw=()=>{
    seekFrame=null;
    if(seekInteracting)return;
    const amount=Math.min(1,Math.max(0,(performance.now()-sampleTime)/duration));
    input.value=from+(target-from)*amount;
    if(amount<1)seekFrame=requestAnimationFrame(draw);
  };
  seekFrame=requestAnimationFrame(draw);
}
$('seek').addEventListener('pointerdown',()=>{seekInteracting=true;cancelSeekFrame();});
$('seek').addEventListener('input',()=>{seekInteracting=true;cancelSeekFrame();});
let mainScrubStartX;
$('seek').addEventListener('seekdrag',({detail:{phase,x,at,position}})=>{
  if(phase==='start'){
    mainScrubStartX=x;
    if(playback.current&&!playback.idle&&playback.duration>0)mainScrub.begin(playback.current,position,at);
  }else if(phase==='move'){
    if(mainScrub.active||Math.abs(x-mainScrubStartX)>=4)mainScrub.move(position,at);
  }else if(mainScrub.finish(position)){
    seekInteracting=false;seekNeedsSnap=true;cancelSeekFrame();
  }
});
window.addEventListener('pointerup',()=>{seekInteracting=false;});
window.addEventListener('pointercancel',()=>{seekInteracting=false;seekNeedsSnap=true;});
window.addEventListener('blur',()=>{seekInteracting=false;seekNeedsSnap=true;cancelSeekFrame();});
$('seek').addEventListener('blur',()=>{seekInteracting=false;});
$('seek').addEventListener('seekcancel',()=>{
  mainScrub.cancel();
  seekInteracting=false;seekNeedsSnap=true;cancelSeekFrame();
  if(seekSample)updateSeekProgress(seekSample,{snap:true});
});
window.addEventListener('pagehide',()=>{mainScrub.cancel();cancelSeekFrame();},{once:true});
document.addEventListener('visibilitychange',()=>{if(document.hidden)cancelSeekFrame();else updateSeekProgress(playback,{snap:true});});
let lastFmLovedTracks=[],lastFmLovedRequest=0;
async function refreshLastFmLovedTracks(){
  const request=++lastFmLovedRequest;
  const tracks=await api.lastFmLovedTracks();
  if(request!==lastFmLovedRequest)return;
  lastFmLovedTracks=tracks;
  if(view==='favorites')render();
}
function lovedTrackMatches(){
  const candidates=new Map(lastFmLovedTracks.map(track=>[scrobbleNameKey(track.title,track.artist),{track,items:[]}]));
  for(const item of library.items){
    if(item.kind==='music'&&item.tags?.artist){
      candidates.get(scrobbleNameKey(item.tags.title||item.title,item.tags.artist))?.items.push(item);
    }
  }
  const local=new Set(),remote=[];
  for(const {track,items} of candidates.values()){
    if(items.length===1)local.add(items[0].id);
    else remote.push(track);
  }
  return {local,remote};
}
function filtered(category=view,loved=category==='favorites'?lovedTrackMatches().local:null){
  const query=$('search').value.toLowerCase().trim();
  const byTitle=(a,b)=>a.title.localeCompare(b.title);
  const sort=$('sort').value;
  const compare=category==='game'&&sort==='playtime'
    ? (a,b)=>(b.playtimeMinutes||0)-(a.playtimeMinutes||0)||byTitle(a,b)
    : sort==='recent'?(a,b)=>b.modified-a.modified:byTitle;
  return library.items.filter(x=>(category==='all'||(category==='favorites'?library.favorites.includes(x.id)||loved.has(x.id):x.kind===category))&&(!query||([x.title,x.folder,x.format,x.path,...Object.values(x.tags||{})].join(' ')).toLowerCase().includes(query))).sort(compare);
}
function element(tag,className,text){const el=document.createElement(tag);if(className)el.className=className;if(text!==undefined)el.textContent=text;return el;}
function syncEngineStatus(){
  const engineStatus=library.engine?'libmpv · connected':library.engineAvailable?'libmpv · ready':'libmpv · setup needed';
  $('settings-engine-status').textContent=engineStatus;
}
function updatePlayback({current=library.current,queue=library.queue,index=library.index,positions=library.positions,engine=library.engine,engineAvailable=library.engineAvailable}){
  Object.assign(library,{current,queue,index,positions,engine,engineAvailable});
  syncEngineStatus();
  syncPlayingTracks();
  renderQueue();
}
function update(data){
  const showedScrobbles=!!library.musicShowScrobbles;
  const previousItems=library.items;
  library={...library,...data};
  if(previousItems!==library.items)playlistPanel.refresh();
  if(showedScrobbles!==!!library.musicShowScrobbles){
    scrobbleIndex=null;
    scrobbleCovers.setBackground([]);
    void refreshScrobbleLibrary();
    if(!library.musicShowScrobbles){cancelAlbumBrowse();openedAlbum=null;albumDetailRequest++;}
  }else if(previousItems!==library.items&&library.musicShowScrobbles&&api.scrobbleBrowse){
    void refreshScrobbleLibrary();
  }
  lyricsPanel.update(currentItem(),playback);
  if(data.artworkChanged){
    resetArtwork({keepCurrent:true});
    const item=library.items.find(item=>item.id===library.current);
    if(item){currentArtworkKey=artworkKey(item);loadAlbumArtwork($('now-art'),item);}
    coverPalette.update(item,{force:true});
  }
  render();
  if(data.warnings?.length)notify('Some folders or files could not be read: '+data.warnings.slice(0,3).join('; '));
  batchTagEditor.consider(library.items,{saveUndoPatch:!!library.musicSaveUndoPatch,watched:data.watched});
}
function setView(next){
  if(next===libraryPageTransition?.category)return;
  if(next===view&&!openAlbumKey){
    const cancelBrowse=libraryPageTransition?.category==='music';
    skipLibraryPageTransition();
    if(cancelBrowse)void api.closeScrobbleBrowse?.().catch(()=>{});
    return;
  }
  let prepared;
  const enterMusic=next==='music'&&view!=='music'&&api.scrobbleBrowse;
  const prepare=initialLibraryPending||enterMusic?async signal=>{
    if(initialLibraryPending)await initialLibraryLoad;
    if(signal.aborted||!enterMusic||!library.musicShowScrobbles)return;
    const query=$('search').value.trim().toLowerCase();
    prepared=createAlbumBrowse({scrollTop:0,sort:'playtime',query});
    prepared.result=readAlbumBrowse(prepared);
    await preloadFirstAlbumPage(prepared,signal);
  }:undefined;
  return transitionLibraryPage(()=>showLibraryView(next,prepared),{prepare,category:next});
}
function showLibraryView(next,prepared){
  const sort=$('sort');
  const supportsPlaytime=next==='music'||next==='game';
  if(supportsPlaytime&&next!==view)sort.value='playtime';
  else if(!supportsPlaytime&&sort.value==='playtime')sort.value='title';
  sort.querySelector('[value="playtime"]').hidden=!supportsPlaytime;
  if(next!=='music'){
    cancelAlbumBrowse();
    if(api.scrobbleBrowse&&library.musicShowScrobbles)void api.closeScrobbleBrowse?.().catch(()=>{});
  }
  const scrollTop=next==='music'&&next!==view?0:libraryScroll.scrollTop;
  view=next;openAlbumKey=null;openedAlbum=null;albumDetailRequest++;render({scrollTop});
  if(view==='music'&&library.musicShowScrobbles&&api.scrobbleBrowse&&!albumBrowse)void refreshAlbumBrowse({scrollTop,prepared});
}
function mediaDetail(item){
  if(item.kind==='game')return 'Steam · '+(item.installed?'Installed':'Unavailable')+' · '+(item.bytes/1073741824).toFixed(1)+' GB';
  const tags=item.tags||{};
  if(item.kind==='video')return [tags.artist,tags.year,tags.genre,item.duration>0?time(item.duration):null].filter(Boolean).join(' · ')||item.folder+' · '+(item.bytes/1048576).toFixed(1)+' MB';
  return [tags.artist,tags.album].filter(Boolean).join(' · ')||item.folder+' · '+(item.bytes/1048576).toFixed(1)+' MB';
}
const collator=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
const albumKey=value=>String(value||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
function musicNameSortKey(name){
  const trimmed=name.trim();
  return trimmed.replace(/^[\s('"‘’“”]*(?:the\s+[\s('"‘’“”]*)?/iu,'')||trimmed;
}
function sortMusicAlbums(albums){
  const keys=new Map(albums.map(album=>[album,[musicNameSortKey(album.title),musicNameSortKey(album.artist)]]));
  const compare=(a,b)=>{
    const left=keys.get(a),right=keys.get(b);
    return collator.compare(left[0],right[0])||collator.compare(left[1],right[1])||collator.compare(a.key,b.key);
  };
  const sort=$('sort').value;
  if(sort==='playtime')return albums.sort((a,b)=>(b.playtimeMs??0)-(a.playtimeMs??0)||compare(a,b));
  return albums.sort(sort==='recent'?(a,b)=>b.modified-a.modified||compare(a,b):compare);
}
let ownedAlbumItems=null,ownedMusicAlbums=[];
function allLocalMusicAlbums(){
  if(ownedAlbumItems!==library.items){
    ownedAlbumItems=library.items;
    ownedMusicAlbums=musicAlbums(library.items.filter(item=>item.kind==='music'),{sort:false});
  }
  return ownedMusicAlbums;
}
function musicAlbums(items,{sort=true}={}){
  const groups=new Map();
  for(const item of items){
    const tags=item.tags||{},path=String(item.path||'').replace(/\\/g,'/');
    let folder=path.slice(0,path.lastIndexOf('/'))||item.folder||item.id;
    if(/^(?:cd|disc|disk)[ _-]*\d+$|^side[ _-]*[a-z]$/i.test(folder.split('/').at(-1)))folder=folder.slice(0,folder.lastIndexOf('/'))||folder;
    const artist=tags.albumArtist||tags.artist||'';
    // Album tags span disc folders; absent album tags stay scoped to their own folder.
    const key=JSON.stringify(tags.album?['album',albumKey(tags.album),albumKey(artist)||albumKey(folder)]:['folder',albumKey(folder)]);
    if(!groups.has(key))groups.set(key,{key,title:tags.album||folder.split('/').at(-1)||item.folder||'Unknown album',artist:artist||'Unknown artist',tracks:[],modified:0});
    const group=groups.get(key);group.tracks.push(item);group.modified=Math.max(group.modified,item.modified||0);
  }
  const groupsList=[...groups.values()];
  for(const group of groupsList){
    const artists=[...new Set(group.tracks.map(track=>track.tags?.albumArtist||track.tags?.artist).filter(Boolean))];
    if(artists.length===1)group.artist=artists[0];
    else if(artists.length>1)group.artist='Various artists';
    group.tracks.sort((a,b)=>(a.tags?.discNumber||1)-(b.tags?.discNumber||1)||collator.compare(a.tags?.vinylSide||'',b.tags?.vinylSide||'')||(a.tags?.trackNumber||Infinity)-(b.tags?.trackNumber||Infinity)||collator.compare(a.title,b.title)||collator.compare(a.path||'',b.path||''));
  }
  return sort?sortMusicAlbums(groupsList):groupsList;
}
function displayedMusicAlbums(items,query=$('search').value.toLowerCase().trim()){
  const local=musicAlbums(items,{sort:!scrobbleIndex});
  if(!scrobbleIndex)return local;
  const matchesHistory=album=>!query||scrobbleIndex.matchesSearch(album,query);
  const localKeys=new Set(local.map(album=>album.key));
  const owned=new Set();
  for(const album of allLocalMusicAlbums()){
    const imported=scrobbleIndex.albumFor(album.title,album.artist);
    if(imported){
      owned.add(imported.id);
      if(!localKeys.has(album.key)&&matchesHistory(imported))local.push({...album});
    }
  }
  for(const album of local){
    album.scrobble=scrobbleIndex.albumFor(album.title,album.artist);
    album.playtimeMs=scrobbleIndex.albumPlaytime(album,album.scrobble);
  }
  const ghosts=scrobbleIndex.albums.filter(album=>!owned.has(album.id)&&matchesHistory(album)).map(album=>({
    key:'scrobble:'+album.id,title:album.title,artist:album.artist,modified:album.latest,tracks:[],scrobble:album,playtimeMs:album.playtimeMs,
  }));
  return sortMusicAlbums([...local,...ghosts]);
}
function editAlbumTags(key){
  const album=musicAlbums(library.items.filter(item=>item.kind==='music')).find(album=>album.key===key);
  if(album)batchTagEditor.open(album.tracks,{saveUndoPatch:!!library.musicSaveUndoPatch});
}
function playableItems(){
  const items=filtered().filter(item=>item.kind!=='game');
  return view==='music'?musicAlbums(items).flatMap(album=>album.tracks):items;
}
function syncPlayingTracks(){
  const playing=library.current?library.items.find(item=>item.id===library.current&&item.kind==='music'):null;
  const key=playing?artworkKey(playing):null;
  const album=albumNodes.get(key),row=albumTrackNodes.get(library.current);
  if(playingAlbumNode!==album){
    playingAlbumNode?.classList.remove('current-album');
    playingAlbumNode=album;
    album?.classList.add('current-album');
  }
  if(playingTrackNode!==row){
    playingTrackNode?.classList.remove('current');
    playingTrackNode?.removeAttribute('aria-current');
    playingTrackNode=row;
    row?.classList.add('current');
    row?.setAttribute('aria-current','true');
  }
}
const albumNodes=new Map(),albumTrackNodes=new Map();
let playingAlbumNode,playingTrackNode;
function trackNumberLabel(value,width){
  const label=element('span','track-number'),text=String(value);
  const padding=library.musicTrackNumberPadding===false?'':'0'.repeat(Math.max(0,width-text.length));
  if(padding){
    const zeros=element('span','padding-zero',padding);
    zeros.setAttribute('aria-hidden','true');
    label.append(zeros);
  }
  label.append(document.createTextNode(text));
  return label;
}
const artworkRequests=new Map();let currentArtworkKey=null;
const artworkObserver=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
  for(const entry of entries)if(entry.isIntersecting){artworkObserver.unobserve(entry.target);entry.target.loadArtwork?.();}
},{rootMargin:'200px'}):null;
function artworkKey(item){
  const tags=item.tags||{},file=String(item.path||'').replace(/\\/g,'/'),folder=file.slice(0,file.lastIndexOf('/'));
  return JSON.stringify(tags.album?['album',albumKey(tags.album),albumKey(tags.albumArtist||tags.artist)||albumKey(folder)]:['folder',albumKey(folder)]);
}
function loadAlbumArtwork(container,item,{lazy=false}={}){
  if(!api.artwork||item?.kind!=='music')return;
  if(container.artworkRequest&&container.artworkKey===artworkKey(item)&&container.artworkPromise&&container.artworkPromise===artworkRequests.get(container.artworkKey))return;
  const key=artworkKey(item),request={};container.artworkKey=key;container.artworkRequest=request;
  let loading=false,displayed=false;
  container.loadArtwork=()=>{
    if(lazy&&(loading||container.coverInRange===false||displayed))return;
    loading=true;
    if(!artworkRequests.has(key))artworkRequests.set(key,api.artwork(item.id).catch(()=>null));
    container.artworkPromise=artworkRequests.get(key);
    artworkRequests.get(key).then(art=>{
      if(container.artworkRequest!==request||(lazy&&container.coverInRange===false)){loading=false;return;}
      if(!art){loading=false;container.textContent=container.classList.contains('album-art')?'':'♫';return;}
      const image=document.createElement('img');image.className='album-cover-image';image.alt='';image.decoding='async';
      image.onload=()=>{
        loading=false;
        if(container.artworkRequest===request&&(!lazy||container.coverInRange!==false)){
          displayed=true;container.replaceChildren(image);
        }
      };
      image.onerror=()=>{loading=false;};
      image.src=art.url;
    });
  };
  if(lazy){
    container.loadLocalCover=container.loadArtwork;
    container.releaseLocalCover=()=>{displayed=false;};
  }else container.loadArtwork();
}
function loadCardImage(cover,getUrl){
  cover.loadArtwork=async()=>{
    const url=await getUrl();
    if(!url||!cover.isConnected)return;
    const image=element('img','card-thumbnail');
    image.alt='';image.decoding='async';
    image.onload=()=>{
      if(!cover.isConnected)return;
      cover.classList.add('has-card-thumbnail');
      cover.prepend(image);
    };
    image.src=url;
  };
  if(artworkObserver)artworkObserver.observe(cover);else cover.loadArtwork();
}
function resetArtwork({keepCurrent=false}={}){artworkRequests.clear();coverPalette.invalidate();if(!keepCurrent){currentArtworkKey=null;$('now-art').artworkRequest=null;}}
function loadScrobbleArtwork(cover,album){
  const cacheKey=album.releaseId+'-'+album.id;
  cover.isScrobbleCoverCached=()=>!!scrobbleIndex?.cachedCovers.has(cacheKey);
  if(cover.scrobbleSource===cacheKey)return;
  cover.scrobbleSource=cacheKey;
  let prepared=null;
  cover.syncScrobbleCover=()=>{
    if(cover.scrobbleInRange===false)prepared=null;
    if(prepared&&cover.coverInRange===true){
      if(prepared.parentNode!==cover)cover.replaceChildren(prepared);
    }else if(cover.querySelector('.album-cover-image'))cover.textContent='';
  };
  cover.loadScrobbleCover=async(cacheOnly=false)=>{
    const index=scrobbleIndex;
    const source=await api.scrobbleCover?.(album.id,album.releaseId,cacheOnly);
    const failed=()=>{if(cacheOnly)index?.cachedCovers.delete(cacheKey);return false;};
    if(!source)return failed();
    const image=element('img','album-cover-image');image.alt='';image.decoding='async';
    try{
      if(image.decode){
        image.src=source;
        await image.decode();
      }else await new Promise((resolve,reject)=>{
        image.onload=resolve;image.onerror=reject;image.src=source;
      });
    }catch{return failed();}
    index?.cachedCovers.add(cacheKey);
    if(cover.scrobbleSource===cacheKey&&cover.scrobbleInRange!==false){
      prepared=image;
      cover.syncScrobbleCover();
    }
    return true;
  };
}
function playCountLabel(count){
  const label=element('span','track-play-count',count.toLocaleString()+' '+(count===1?'play':'plays'));
  label.title='Last.fm scrobbles';
  return label;
}
const spotifyMatchDialog=$('spotify-match');
let spotifyConfirmation=null;
function showSpotifySearchStatus({configured}){
  $('spotify-search-status').textContent=configured?'Search ready':'Search setup required';
}
if(api.spotifySearchStatus)void run(async()=>showSpotifySearchStatus(await api.spotifySearchStatus()));
$('spotify-search-credentials').onsubmit=event=>{
  event.preventDefault();
  const form=event.currentTarget;
  void run(async()=>{
    showSpotifySearchStatus(await api.configureSpotifySearch($('spotify-client-id').value,$('spotify-client-secret').value));
    form.reset();
  });
};
async function openSpotifyMatch(album,track){
  showSpotifyMatch(await api.findSpotifyMatch(album.scrobble.id,track?.id));
}
function showSpotifyMatch(result){
  if(result.status==='unconfigured')throw new Error('Set up Spotify search in Settings → Accounts.');
  if(result.status==='no-match')throw new Error('No Spotify result could be verified against MusicBrainz.');
  if(result.status==='confirm'){
    spotifyConfirmation=result.token;
    $('spotify-match-expected').textContent='Expected: '+result.expected;
    $('spotify-match-found').textContent='Opened: '+result.found;
    $('spotify-match-error').textContent='';
    spotifyMatchDialog.showModal();
  }
}
function answerSpotifyMatch(accepted){
  if(!spotifyConfirmation)return;
  const token=spotifyConfirmation;
  const yes=$('spotify-match-yes'),no=$('spotify-match-no');
  if(yes.disabled)return;
  yes.disabled=no.disabled=true;
  void (async()=>{
    try{
      await api.confirmSpotifyMatch(token,accepted);
      spotifyConfirmation=null;
      spotifyMatchDialog.close();
    }catch(error){
      $('spotify-match-error').textContent=error.message;
    }finally{yes.disabled=no.disabled=false;}
  })();
}
$('spotify-match-yes').onclick=()=>answerSpotifyMatch(true);
$('spotify-match-no').onclick=()=>answerSpotifyMatch(false);
spotifyMatchDialog.addEventListener('cancel',event=>{
  event.preventDefault();
  answerSpotifyMatch(null);
});
function scrobbleTrackList(album,tracks){
  const list=element('div','album-tracks');list.setAttribute('role','list');
  appendScrobbleTracks(list,album,tracks);
  return list;
}
function appendScrobbleTracks(list,album,tracks){
  const sorted=[...tracks].sort((a,b)=>(a.disc||1)-(b.disc||1)||(a.number||Infinity)-(b.number||Infinity)||collator.compare(a.title,b.title));
  for(const track of sorted){
    const row=element('div','album-track ghost-track');row.setAttribute('role','listitem');
    bindPlaylistDrag(row,()=>({kind:'ghost-track',albumId:album.scrobble.id,trackId:track.id}));
    const info=element(track.recordingMbid&&api.findSpotifyMatch?'button':'span','track-info');
    if(info instanceof HTMLButtonElement){
      info.type='button';
      info.title='Click to find on Spotify when idle · Double-click during playback';
      bindMediaInitiation(info,()=>openSpotifyMatch(album,track));
    }
    info.append(element('strong','track-title',track.title),element('span','track-artist',track.artist||album.artist));
    row.append(info,playCountLabel(track.plays));list.append(row);
  }
}
const albumArtwork=new Map();
const touchedAlbums=new Set();
function albumArtworkFor(album){
  let art=albumArtwork.get(album.key);
  if(!art){
    art=element('div','album-art');
    art.setAttribute('aria-hidden','true');
    albumArtwork.set(album.key,art);
  }
  if(album.tracks.length)loadAlbumArtwork(art,album.tracks[0],{lazy:true});
  else loadScrobbleArtwork(art,album.scrobble);
  return art;
}
function syncAlbumCoverViewport(albums,first,end,changed){
  scrobbleCovers.updateViewport(albums,first,end,changed);
  for(const [key,art] of albumArtwork){
    if(!art.isConnected&&!art.scrobbleInRange&&!art.coverInRange)albumArtwork.delete(key);
  }
}
function albumSection(album){
  const section=element('section','album-group'),header=element('div','album-heading'),art=albumArtworkFor(album);
  const ghost=album.tracks.length===0;
  bindPlaylistDrag(header,()=>{
    if(ghost)return {kind:'ghost-album',albumId:album.scrobble.id};
    // A title search can render only some songs in a local album.
    const fullAlbum=allLocalMusicAlbums().find(candidate=>candidate.key===album.key)??album;
    return {kind:'local-album',ids:fullAlbum.tracks.map(track=>track.id)};
  },art);
  section.classList.toggle('ghost-album',ghost);
  art.classList.toggle('ghost-album-cover',ghost);
  section.dataset.albumKey=album.key;
  if(touchedAlbums.has(album.key))section.classList.add('touched');
  else section.addEventListener('mouseenter',()=>{
    touchedAlbums.add(album.key);
    section.classList.add('touched');
  },{once:true});
  section.classList.toggle('expanded',openAlbumKey===album.key);
  const ids=album.tracks.map(track=>track.id);
  const open=element('button','album-open');
  const inspect=()=>openAlbum(album.key);
  const spotifyId=ghost?album.scrobble.spotifyAlbumId:null;
  if(spotifyId){
    open.setAttribute('aria-label','Open '+album.title+' by '+album.artist+' in Spotify');
    bindMediaInitiation(open,()=>api.openSpotifyAlbum(spotifyId));
  }else if(ghost&&api.findSpotifyMatch){
    open.setAttribute('aria-label','Find '+album.title+' by '+album.artist+' on Spotify');
    bindMediaInitiation(open,()=>openSpotifyMatch(album));
  }else if(ghost){
    open.setAttribute('aria-label','Open '+album.title+' by '+album.artist+' · Last.fm history');
    open.onclick=inspect;
  }else{
    open.setAttribute('aria-label','Play '+album.title+' by '+album.artist+'; double-click to switch during playback; right-click for tracks; hold right-click for actions');
    bindPlaybackInitiation(open,ids[0],ids,{isCurrent:()=>ids.includes(playback.current)});
  }
  bindMediaContext(header,{inspect,menu:(x,y)=>showMediaMenu(open,x,y,[
    {label:'Open track list',run:()=>openAlbum(album.key)},
    ...(ghost?[]:[
      {label:'Play album',disabled:mediaPlayPending||isMediaPlaying(),run:()=>open.onclick()},
      {label:'Edit album tags',run:()=>editAlbumTags(album.key)},
    ]),
    {label:'Open MusicBrainz release group',disabled:!album.scrobble?.id,
      run:()=>api.openMusicBrainzGroup(album.scrobble.id)},
    {label:'Find on Bandcamp',run:()=>api.openBandcampAlbum({
      id:album.scrobble?.id,title:album.title,artist:album.artist,
    })},
  ])});
  open.append(art);
  section.setAttribute('aria-label',album.title+' by '+album.artist);
  const info=element('div','album-info'),title=element('span','album-title',album.title);
  title.setAttribute('role','heading');title.setAttribute('aria-level','3');
  const first=album.tracks[0],tags=first?.tags||{};
  const details=ghost?[album.artist,album.scrobble.date,'Last.fm history']:
    [album.artist,tags.year,tags.genre,album.tracks.length+' '+(album.tracks.length===1?'track':'tracks')];
  if(!ghost&&album.tracks.every(track=>Number.isFinite(track.duration)&&track.duration>0))details.push(time(album.tracks.reduce((sum,track)=>sum+track.duration,0)));
  info.append(title,element('span','album-artist',album.artist),element('span','album-detail',details.filter(Boolean).join(' · ')));
  header.append(open,info);section.append(header);
  if(openAlbumKey!==album.key)return section;
  if(album.scrobble?.tracksPending){
    section.append(element('p','album-tracks','Loading track list…'));
    if(ghost)return section;
  }
  if(ghost){
    const tracks=album.scrobble.tracks;
    section.append(tracks.length?scrobbleTrackList(album,tracks):element('p','album-tracks','No confirmed track matches for this album.'));
    return section;
  }
  const list=element('div','album-tracks');list.setAttribute('role','list');
  let previousDisc=null,discTrack=0;
  const numbered=album.tracks.map(item=>{
    const disc=item.tags?.discNumber||1;
    if(disc!==previousDisc)discTrack=0;
    previousDisc=disc;discTrack++;
    return {item,disc,number:item.tags?.trackNumber||discTrack};
  });
  const numberWidth=numbered.reduce((width,track)=>Math.max(width,String(track.number).length),1);
  section.style.setProperty('--track-number-width',numberWidth+'ch');
  const discs=new Set(numbered.map(track=>track.disc));let displayedDisc=null,displayedSide=null;
  for(const {item,disc,number} of numbered){
    const itemTags=item.tags||{};
    if(disc!==displayedDisc&&(discs.size>1||disc>1))list.append(element('h4','album-disc','Disc '+disc));
    if(disc!==displayedDisc)displayedSide=null;
    displayedDisc=disc;
    const side=item.tags?.vinylSide;
    if(side&&side!==displayedSide)list.append(element('h4','album-disc','Side '+side));
    displayedSide=side;
    const row=element('div','album-track');row.dataset.mediaId=item.id;row.setAttribute('role','listitem');
    albumTrackNodes.set(item.id,row);
    const button=element('button','track-play');button.setAttribute('aria-label','Play '+item.title);
    bindLocalTrackDrag(button,item);
    button.title=[item.path,itemTags.genre,itemTags.year].filter(Boolean).join(' · ');
    const text=element('span','track-info'),trackTitle=element('strong','track-title',item.title);
    text.append(trackTitle,element('span','track-artist',itemTags.artist||album.artist));
    if(scrobbleIndex)text.append(playCountLabel(scrobbleIndex.playsFor(item,album.scrobble)));
    button.append(trackNumberLabel(number,numberWidth),text,element('span','track-format',item.format),element('span','track-duration',Number.isFinite(item.duration)&&item.duration>0?time(item.duration):'—'));
    bindPlaybackInitiation(button,item.id,ids);
    bindSongContext(item,row,{title:trackTitle,focusTarget:button});
    const favorite=element('button','track-favorite'+(library.favorites.includes(item.id)?' selected':''),library.favorites.includes(item.id)?'♥':'♡');
    favorite.setAttribute('aria-label','Toggle favorite for '+item.title);favorite.setAttribute('aria-pressed',String(library.favorites.includes(item.id)));
    favorite.onclick=()=>run(async()=>update(await api.favorite(item.id)));
    row.append(button,favorite);list.append(row);
  }
  if(openAlbumKey===album.key&&album.scrobble){
    const matched=new Set(album.tracks.map(item=>scrobbleIndex.trackFor(item,album.scrobble)?.id));
    const extra=album.scrobble.tracks.filter(track=>!matched.has(track.id));
    if(extra.length){
      list.append(element('h4','album-disc','From listening history'));
      appendScrobbleTracks(list,album,extra);
    }
  }
  section.append(list);return section;
}

function lovedTrackCard(track){
  const card=element('article','card music lastfm-loved');
  bindPlaylistDrag(card,()=>({kind:'loved-track',artist:track.artist,title:track.title}));
  const button=element('button','cover');
  const logo=element('img');logo.src='assets/lastfm.svg';logo.alt='';logo.width=34;logo.height=34;
  button.append(logo,element('span','format','Last.fm ↗'));
  button.setAttribute('aria-label','Open '+track.title+' by '+track.artist+' on Last.fm');
  button.disabled=!track.url||!api.openLastFmTrack;
  button.onclick=()=>run(()=>api.openLastFmTrack(track.url));
  card.append(button,element('h3',null,track.title),element('p',null,track.artist));
  return card;
}
function mediaCard(item,queueItems,{lastFmLoved=false}={}){
    const card=element('article','card '+item.kind);
    const cover=element('button','cover',item.kind==='game'?'🎮':item.kind==='music'?'♫':'▷');
    const action=item.kind==='game'?'Launch ':'Play ';
    cover.title=action+item.title;cover.setAttribute('aria-label',action+item.title);
    if(item.kind==='game'&&!item.installed){cover.disabled=true;cover.title='Installation incomplete or unavailable';}
    cover.append(element('span','format',item.format));
    if(item.kind==='game')cover.onclick=()=>run(async()=>update(await api.launchGame(item.id)));
    else bindPlaybackInitiation(cover,item.id,queueItems.filter(x=>x.kind!=='game').map(x=>x.id));
    const favorite=element('button','favorite'+(library.favorites.includes(item.id)?' selected':''),library.favorites.includes(item.id)?'♥':'♡');
    favorite.title='Toggle favorite';favorite.setAttribute('aria-label','Toggle favorite for '+item.title);favorite.onclick=()=>run(async()=>update(await api.favorite(item.id)));
    const title=element('h3',null,item.title);title.title=item.path;
    card.append(cover,favorite,title,element('p',null,mediaDetail(item)));
    if(lastFmLoved)card.append(element('p',null,'Loved on Last.fm'));
    if(item.kind==='music'){
      bindLocalTrackDrag(card,item);
      bindSongContext(item,card,{title,focusTarget:cover});
      if(scrobbleIndex){
        const album=scrobbleIndex.albumFor(item.tags?.album,item.tags?.albumArtist||item.tags?.artist);
        card.append(playCountLabel(scrobbleIndex.playsFor(item,album)));
      }
    }
    else if(item.kind==='video'){
      bindVideoContext(item,card,cover);
      if(api.videoThumbnail)loadCardImage(cover,()=>api.videoThumbnail(item.id).catch(()=>null));
    }
    else if(item.kind==='game'&&/^[1-9]\d{0,9}$/.test(item.appid))loadCardImage(cover,()=> 'mumedia-art://steam/'+item.appid);
    return card;
}

function render({scrollTop=libraryScroll.scrollTop}={}){
  waveformSeek.update(currentItem());
  coverPalette.update(currentItem());
  gridReflow.reset();
  dismissMediaInteraction();
  artworkObserver?.disconnect();
  const labels={all:'Library',music:'Music',video:'Videos',game:'Games',favorites:'Favorites'};
  $('crumb').textContent=labels[view];$('heading').replaceChildren(document.createTextNode(view==='all'?'Your library':labels[view]),element('span',null,'.'));
  document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===view));
  $('total').textContent=library.items.length;
  $('developer-refresh').hidden=!library.developerRefreshEnabled;
  $('developer-refresh-enabled').checked=!!library.developerRefreshEnabled;
  $('developer-desktop-blur').checked=!!library.desktopBlurEnabled;
  const forceSrgbEnabled=library.forceSrgbEnabled!==false,forceSrgbActive=library.forceSrgbActive!==false;
  $('developer-force-srgb').checked=forceSrgbEnabled;
  $('developer-force-srgb-status').textContent=(forceSrgbEnabled!==forceSrgbActive?'Restart required. ':'')+
    'Current output: '+(forceSrgbActive?'forced sRGB.':'automatic display color management.');
  $('music-track-number-padding').checked=library.musicTrackNumberPadding!==false;
  $('music-show-scrobbles').checked=!!library.musicShowScrobbles;
  $('music-media-break').value=(library.musicMediaBreakMs??3000)/1000;
  $('music-save-undo-patch').checked=!!library.musicSaveUndoPatch;
  const pendingTags=batchTagEditor.pending(library.items);
  $('music-tag-review-status').textContent=pendingTags.length+' music files need tag review.';
  $('music-review-tags').disabled=!pendingTags.length;
  $('music-batch-tags').disabled=!library.items.some(item=>item.kind==='music');
  $('music-count').textContent=library.items.filter(x=>x.kind==='music').length;
  $('video-count').textContent=library.items.filter(x=>x.kind==='video').length;
  const gameCount=library.items.filter(x=>x.kind==='game').length;
  $('game-count').textContent=gameCount;
  const steamStatus=$('accounts-steam-status');
  const steamSummary=library.steamSource||gameCount
    ? gameCount+(gameCount===1?' game indexed':' games indexed')
    : 'Ready to import';
  if(steamStatus.textContent!==steamSummary)steamStatus.textContent=steamSummary;
  $('steam-import').hidden=view!=='game';$('steam-choose').hidden=view!=='game';
  $('description').textContent=view==='game'?'Your Steam games, together in your collection.':'A home for your music, films, games, and everything in between.';
  $('folder-count').textContent=library.folders.length;
  syncEngineStatus();
  $('folders').replaceChildren(...library.folders.map(folder=>{
    const row=element('div','folder');row.title=folder;
    row.append(element('span',null,'▱ '+folder.split(/[\\/]/).filter(Boolean).at(-1)));
    const remove=element('button',null,'×');remove.title='Remove folder from library (keeps files)';remove.setAttribute('aria-label','Remove '+folder+' from library');remove.onclick=()=>run(async()=>update(await api.removeFolder(folder)));row.append(remove);return row;
  }));
  const loved=view==='favorites'?lovedTrackMatches():null;
  const visible=filtered(view,loved?.local);
  const search=$('search').value.trim().toLowerCase();
  const remoteLoved=loved?.remote.filter(track=>[track.title,track.artist].join(' ').toLowerCase().includes(search))??[];
  if($('sort').value!=='recent')remoteLoved.sort((a,b)=>collator.compare(a.title,b.title)||collator.compare(a.artist,b.artist));
  const paged=view==='music'&&albumBrowse?.hasResults?albumBrowse:null;
  const albums=paged?.slots??(view==='music'?displayedMusicAlbums(visible):[]);
  $('section-title').textContent=view==='all'?'All media':labels[view];
  const itemCount=visible.length+remoteLoved.length;
  $('result-count').textContent=itemCount+' '+(itemCount===1?'item':'items');
  $('empty').hidden=itemCount>0||albums.length>0||(view==='music'&&browseLoading);
  if($('empty').hidden===false){
    $('empty').querySelector('h2').textContent=library.items.length?'Nothing here just yet.':'A little space for your favorites.';
    $('empty').querySelector('p').textContent=library.items.length?'Try another search, or add some favorites.':'Add a folder of music or videos. Your files stay right where they are.';
    $('empty-add').textContent=library.folders.length?'＋ Add another folder':'＋ Add your first folder';
    if(view==='game'){
      $('empty').querySelector('h2').textContent=library.items.some(item=>item.kind==='game')?'No games match your search.':'No Steam games found.';
      $('empty').querySelector('p').textContent='Import your installed Steam games, or choose the libraryfolders.vdf file from your Steam installation.';
      $('empty-add').textContent='Import Steam games';
    }
    $('empty').querySelector('small').textContent=view==='game'?'Reads Steam libraries on all connected drives.':'MP3, FLAC, MP4, MKV, and more · Powered by libmpv';
  }
  const grid=$('grid');grid.classList.toggle('album-groups',view==='music');
  const expanded=openAlbumKey&&(paged||browseLoading?openedAlbum:albums.find(album=>album?.key===openAlbumKey));
  if(openAlbumKey&&!expanded)openAlbumKey=null;
  grid.classList.toggle('album-overview',view==='music'&&!openAlbumKey);
  document.querySelector('main').classList.toggle('music-albums',view==='music'&&!openAlbumKey);
  $('albums-back').hidden=view!=='music'||!openAlbumKey;
  $('section-title').parentElement.hidden=view==='music';
  updateMusicTotals(paged);
  albumNodes.clear();
  albumTrackNodes.clear();
  if(view==='music'&&!openAlbumKey){
    albumGrid.setAlbums(albums,{scrollTop});
  }else{
    albumGrid.clear();
    const fragment=document.createDocumentFragment();
    if(openAlbumKey){
      const album=expanded;
      const section=albumSection(album);
      albumNodes.set(album.key,section);
      fragment.append(section);
      grid.replaceChildren(fragment);
      scrobbleCovers.updateViewport([album],0,1);
    }else{
      for(const item of visible)fragment.append(mediaCard(item,visible,{lastFmLoved:loved?.local.has(item.id)}));
      for(const track of remoteLoved)fragment.append(lovedTrackCard(track));
      grid.replaceChildren(fragment);
      scrobbleCovers.updateViewport([],0,0);
    }
    for(const [key,art] of albumArtwork)if(!art.isConnected)albumArtwork.delete(key);
  }
  gridReflow.refresh();
  syncPlayingTracks();
  // syncAlbumAnchor(true); // Centered artwork experiment.
  renderQueue();
}
// Manual browsing defers centering requests. Expiry by itself never moves the queue.
let queueScrollTimer=null,queueCenterPending=false;
function renewQueueScrollLock(){
  clearTimeout(queueScrollTimer);
  queueScrollTimer=setTimeout(()=>{
    if($('queue-scrollbar').hasAttribute('data-dragging'))return renewQueueScrollLock();
    queueScrollTimer=null;
    if(queueCenterPending)centerQueueItem();
  },30000);
}
for(const surface of [$('queue-panel'),$('queue-scrollbar')]){
  surface.addEventListener('wheel',event=>{
    if(event.deltaY&&!event.ctrlKey)renewQueueScrollLock();
  },{passive:true});
  surface.addEventListener('keydown',event=>{
    if(['ArrowUp','ArrowDown','PageUp','PageDown','Home','End'].includes(event.key))renewQueueScrollLock();
  });
}
$('queue-scrollbar').addEventListener('pointerdown',renewQueueScrollLock);
$('queue-scrollbar').addEventListener('lostpointercapture',renewQueueScrollLock);
$('queue-panel').addEventListener('pointerdown',event=>{
  if(event.button===1||event.pointerType==='touch'||queueScrollTimer!==null)renewQueueScrollLock();
});
$('queue-panel').addEventListener('scroll',()=>{
  if(queueScrollTimer!==null)renewQueueScrollLock();
},{passive:true});
window.addEventListener('pagehide',()=>clearTimeout(queueScrollTimer),{once:true});

function centerQueueItem(){
  queueCenterPending=queueScrollTimer!==null;
  if(queueCenterPending)return;
  const panel=$('queue-panel');
  if(panel.hidden)return;
  panel.querySelector('.queue-item[aria-current="true"]')?.scrollIntoView?.({
    block:'center',inline:'nearest',container:'nearest',
    behavior:libraryMotion?.matches?'instant':'smooth',
  });
}
let displayedQueueIndex=-1,displayedQueueId=null;
function renderQueue(){
  $('queue-panel').replaceChildren(...library.queue.map((id,i)=>{
    const item=library.items.find(x=>x.id===id);
    const button=element('button','queue-item');
    if(i===library.index)button.setAttribute('aria-current','true');
    button.append(element('span','queue-number',String(i+1)),' ',element('span','queue-title',item?.title||'Unavailable file'));
    button.onclick=()=>run(async()=>updatePlayback(await api.play(id,library.queue)));
    if(item?.kind==='music'){bindSongContext(item,button);bindLocalTrackDrag(button,item);}
    else if(item?.kind==='video')bindVideoContext(item,button);
    return button;
  }));
  if(!library.queue.length)$('queue-panel').textContent='Play something to start a queue.';
  const id=library.queue[library.index];
  if(displayedQueueIndex!==library.index||displayedQueueId!==id)centerQueueItem();
  displayedQueueIndex=library.index;
  displayedQueueId=id;
}
async function add(){const buttons=[$('add'),$('empty-add'),$('rescan')];buttons.forEach(b=>b.disabled=true);try{resetArtwork();update(await api.addFolders());}finally{buttons.forEach(b=>b.disabled=false);}}
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>setView(b.dataset.view));
$('add').onclick=()=>run(add);
$('empty-add').onclick=()=>run(view==='game'?importSteam:()=>openSettings('library'));
const steamActions=document.querySelectorAll('[data-steam-action]');
async function importSteam(choose=false){
  const buttons=[...steamActions,$('empty-add')];
  buttons.forEach(button=>button.disabled=true);
  try{update(await (choose?api.chooseSteam():api.importSteam()));}
  finally{buttons.forEach(button=>button.disabled=false);}
}
steamActions.forEach(button=>button.onclick=()=>run(()=>importSteam(button.dataset.steamAction==='choose')));
$('rescan').onclick=()=>run(async()=>{ $('rescan').disabled=true;try{resetArtwork();update(await api.scan());notify('Library refreshed.');}finally{$('rescan').disabled=false;}});
if(api.steamAccountStatus){
  function renderSteam({account,awaitingApproval,message}){
    $('steam-account-status').textContent=message||(account?'Steam ID '+account:awaitingApproval?'Awaiting Steam sign-in…':'Disconnected');
    $('steam-sign-in').hidden=!!account||awaitingApproval;
    $('steam-cancel').hidden=!awaitingApproval;
    $('steam-disconnect').hidden=!account;
  }
  api.subscribe('steam-account-status',renderSteam);
  for(const [id,action] of [['steam-sign-in',api.connectSteam],['steam-cancel',api.cancelSteam],['steam-disconnect',api.disconnectSteam]])
    $(id).onclick=()=>run(async()=>renderSteam(await action()));
  void run(async()=>renderSteam(await api.steamAccountStatus()));
}
let lastFmState={},lastFmBusy=false;
const lastFmActions={
  connect:api.connectLastFm,
  manual:()=>api.connectLastFm(true),
  finish:api.finishLastFm,
  'cancel-approval':api.cancelLastFmApproval,
  sync:api.syncLastFm,
  'sync-loved':api.syncLastFmLoved,
  stop:api.stopLastFm,
  disconnect:api.disconnectLastFm,
};
function renderLastFm(next=lastFmState){
  lastFmState=next;
  const {configured,account,awaitingApproval,awaitingCallback,importing,importKind,progress,history,message,scrobbling,scrobbleMessage}=next;
  const status=$('lastfm-status');
  status.textContent=importing?'Importing…':account||(awaitingApproval?'Awaiting approval':'Disconnected');
  const setup=$('lastfm-setup');
  setup.hidden=!!account||awaitingApproval;
  if(!configured)setup.open=true;
  $('lastfm-credentials').querySelector('fieldset').disabled=lastFmBusy;
  const approvalHelp=$('lastfm-approval-help');
  approvalHelp.hidden=!awaitingApproval;
  approvalHelp.textContent=awaitingCallback
    ? 'Approve access in your browser. Mediation will finish connecting automatically.'
    : 'Approve access in your browser, then finish connecting here.';
  $('lastfm-actions').hidden=!configured;
  $('lastfm-scrobbling-setting').hidden=!account;
  const scrobbleToggle=$('lastfm-scrobbling');
  scrobbleToggle.checked=!!scrobbling;
  scrobbleToggle.disabled=lastFmBusy;
  const scrobbleStatus=$('lastfm-scrobble-message');
  scrobbleStatus.textContent=scrobbleMessage||'';
  scrobbleStatus.hidden=!scrobbleMessage;
  const show={
    connect:configured&&!account&&!awaitingApproval,
    manual:awaitingCallback,
    finish:awaitingApproval&&!awaitingCallback,
    'cancel-approval':awaitingApproval,
    sync:account&&!importing,
    'sync-loved':!!api.syncLastFmLoved&&account&&!importing,
    stop:importing,
    disconnect:account&&!importing,
  };
  for(const [action,visible] of Object.entries(show)){
    const button=$('lastfm-'+action);
    button.hidden=!visible;
    button.disabled=lastFmBusy;
  }
  $('lastfm-sync').textContent=history?.checkpoint?'Resume import':'Import history';
  const progressText=$('lastfm-progress');
  progressText.hidden=!importing;
  progressText.textContent=progress
    ? (importKind==='loved'?'Fetched page ':'Imported page ')+progress.page.toLocaleString()+' of '+progress.totalPages.toLocaleString()
    : importKind==='loved'?'Fetching loved tracks…':'Fetching listening history…';
  const messageText=$('lastfm-message');
  messageText.hidden=!message;
  messageText.textContent=message||'';
  $('lastfm-history').hidden=!account||!history;
  if(history){
    $('lastfm-history-title').textContent=history.count.toLocaleString()+
      (history.count===1?' imported listen':' imported listens');
    $('lastfm-recent').replaceChildren(...history.recent.map(listen=>element('li',null,
      [listen.title,listen.artist,new Date(listen.playedAt*1000).toLocaleString()].filter(Boolean).join(' · '))));
  }
}
async function useLastFm(action,...args){
  if(lastFmBusy)return false;
  lastFmBusy=true;
  renderLastFm();
  try{lastFmState=await action(...args);return true;}
  catch(error){
    const status=await api.lastFmStatus().catch(()=>lastFmState);
    lastFmState={...status,message:error.message};
    return false;
  }finally{
    lastFmBusy=false;
    renderLastFm();
  }
}
if(api.lastFmStatus){
  api.subscribe('lastfm-status',renderLastFm);
  $('lastfm-scrobbling').onchange=event=>useLastFm(api.setLastFmScrobbling,event.currentTarget.checked);
  for(const [action,handler] of Object.entries(lastFmActions)){
    if(handler)$('lastfm-'+action).onclick=()=>useLastFm(handler);
  }
  $('lastfm-credentials').onsubmit=async event=>{
    event.preventDefault();
    if(await useLastFm(api.configureLastFm,$('lastfm-api-key').value,$('lastfm-secret').value)){
      $('lastfm-credentials').reset();
      $('lastfm-setup').open=false;
      if($('settings-panel').open&&!$('settings-accounts').hidden)$('lastfm-connect').focus();
    }
  };
}
const settingsPanel=$('settings-panel');
const databasePanel=createDatabasePanel($('settings-developer-database'),api);
const settingsSurface=settingsPanel.querySelector('.settings-surface');
const settingsCategories=settingsPanel.querySelectorAll('[data-settings-view]');
const libraryCategories=document.querySelectorAll('.sidebar nav button[data-view]');
for(const button of [...libraryCategories,...settingsCategories])button.tabIndex=-1;
const windowDrag=document.querySelector('.window-drag');
const windowFrame=document.querySelector('.window-frame');
const windowControls=document.querySelector('.window-controls');
function selectSettings(section){
  settingsCategories.forEach(button=>{
    const selected=button.dataset.settingsView===section;
    $(button.getAttribute('aria-controls')).hidden=!selected;
    button.classList.toggle('active',selected);
    button.setAttribute('aria-pressed',String(selected));
  });
  if(section==='accounts'&&api.lastFmStatus)void useLastFm(api.lastFmStatus);
  if(section==='music')updateMusicTotals();
  databasePanel.setActive(section==='developer');
}
function openSettings(section='library'){
  $('settings-notice').textContent='';
  selectSettings(section);
  if(settingsPanel.open)return;
  $('settings-'+section).scrollTop=0;
  settingsPanel.showModal();
  // The modal makes the underlying app inert, so bring its window chrome into the dialog.
  settingsSurface.append(windowDrag,windowControls);
  settingsPanel.append(windowFrame);
}
$('settings-open').onclick=()=>openSettings();
settingsCategories.forEach(button=>button.onclick=()=>selectSettings(button.dataset.settingsView));
$('settings-close').onclick=()=>settingsPanel.close();
function openBatchTags(pendingOnly=false){
  const candidates=pendingOnly?batchTagEditor.pending(library.items):library.items;
  settingsPanel.close();batchTagEditor.open(candidates,{saveUndoPatch:!!library.musicSaveUndoPatch});
}
$('music-review-tags').onclick=()=>openBatchTags(true);
$('music-batch-tags').onclick=()=>openBatchTags();
settingsPanel.addEventListener('close',()=>{
  if(settingsPanel.open)return;
  databasePanel.setActive(false);
  const appControls=document.querySelector('.app-controls');
  appControls.before(windowDrag);
  appControls.parentElement.before(windowFrame);
  $('searchbar').before(windowControls);
  $('lastfm-credentials').reset();
  $('spotify-search-credentials').reset();
  $('settings-open').focus();
});
$('engine').onclick=()=>run(async()=>{$('engine').disabled=true;try{update(await api.chooseEngine());if(library.engine)notify('libmpv connected. Pick something to play.');}finally{$('engine').disabled=false;}});
$('developer-refresh-enabled').onchange=()=>run(async()=>{const checkbox=$('developer-refresh-enabled');checkbox.disabled=true;try{update(await api.setRefreshButton(checkbox.checked));}catch(error){checkbox.checked=!!library.developerRefreshEnabled;throw error;}finally{checkbox.disabled=false;}});
$('developer-desktop-blur').onchange=()=>run(async()=>{
  const checkbox=$('developer-desktop-blur');checkbox.disabled=true;
  try{update(await api.setDesktopBlur(checkbox.checked));}
  catch(error){checkbox.checked=!!library.desktopBlurEnabled;throw error;}
  finally{checkbox.disabled=false;}
});
$('music-media-break').onchange=()=>run(async()=>{
  const input=$('music-media-break'),seconds=Number(input.value);input.disabled=true;
  try{
    if(!input.value.trim()||!Number.isFinite(seconds)||seconds<0||seconds>60)throw new Error('Enter a side/disc pause between 0 and 60 seconds.');
    update(await api.setMediaBreak(Math.round(seconds*1000)));
  }catch(error){input.value=(library.musicMediaBreakMs??3000)/1000;throw error;}
  finally{input.disabled=false;}
});
$('developer-force-srgb').onchange=()=>run(async()=>{
  const checkbox=$('developer-force-srgb');checkbox.disabled=true;
  try{update(await api.setForceSrgb(checkbox.checked));}
  catch(error){checkbox.checked=library.forceSrgbEnabled!==false;throw error;}
  finally{checkbox.disabled=false;}
});
$('music-track-number-padding').onchange=()=>run(async()=>{
  const checkbox=$('music-track-number-padding');checkbox.disabled=true;
  try{update(await api.setTrackNumberPadding(checkbox.checked));}
  catch(error){checkbox.checked=library.musicTrackNumberPadding!==false;throw error;}
  finally{checkbox.disabled=false;}
});
$('music-show-scrobbles').onchange=()=>run(async()=>{
  const checkbox=$('music-show-scrobbles');checkbox.disabled=true;
  try{update(await api.setScrobbleDisplay(checkbox.checked));}
  catch(error){checkbox.checked=!!library.musicShowScrobbles;throw error;}
  finally{checkbox.disabled=false;}
});
$('music-save-undo-patch').onchange=()=>run(async()=>{
  const checkbox=$('music-save-undo-patch');checkbox.disabled=true;
  try{update(await api.setUndoPatchDefault(checkbox.checked));}catch(error){checkbox.checked=!!library.musicSaveUndoPatch;throw error;}finally{checkbox.disabled=false;}
});
$('developer-refresh').onclick=()=>run(async()=>{$('developer-refresh').disabled=true;try{await api.refreshInterface();}finally{$('developer-refresh').disabled=false;}});
$('developer-refresh').oncontextmenu=event=>{
  if(!event.ctrlKey||event.button!==2)return;
  event.preventDefault();
  run(async()=>{$('developer-refresh').disabled=true;try{await api.restartApplication();}finally{$('developer-refresh').disabled=false;}});
};
$('developer-tools-open').onclick=()=>run(async()=>{if($('settings-panel').open)$('settings-panel').close();return api.openDevTools();});
$('developer-canvas-open').onclick=()=>run(async()=>{if($('settings-panel').open)$('settings-panel').close();return api.openCanvas();});
$('developer-designer-open').onclick=()=>run(async()=>{if($('settings-panel').open)$('settings-panel').close();return api.openAnimationDesigner();});
function changeAlbumFilters(){
  if(view==='music'&&library.musicShowScrobbles&&api.scrobbleBrowse){
    openAlbumKey=null;openedAlbum=null;albumDetailRequest++;
    void refreshAlbumBrowse({scrollTop:0});
  }else render({scrollTop:0});
}
$('search').oninput=changeAlbumFilters;$('sort').onchange=changeAlbumFilters;
const control=action=>run(async()=>updatePlayback(await api.control(action)));
for(const [id,action] of Object.entries({previous:'previous',next:'next','show-video':'show',fullscreen:'fullscreen',subtitles:'subtitles',audio:'audio'}))$(id).onclick=()=>control(action);
$('play').onclick=()=>{if(playback.intermission){control('pause');}else if(playback.idle && library.current){run(async()=>updatePlayback(await api.play(library.current,library.queue)));}else if(!library.current){const playable=playableItems(),first=playable[0];if(first)run(async()=>updatePlayback(await api.play(first.id,playable.map(x=>x.id))));else notify(view==='game'?'Use a game tile to launch it in Steam.':'Add a media folder to get started.');}else control('pause');};
$('seek').onchange=()=>{
  seekInteracting=false;seekNeedsSnap=true;cancelSeekFrame();
  if(!mainScrub.active)return seekPlayback('seek',Number($('seek').value));
};
const volumeInput=$('volume-control');
const VOLUME_STORAGE_KEY='mumedia.volume';
function renderVolumeMeter(){
  // The cone spans 0–100 px: its cap is centered at 93 with a 7 px radius.
  // The invisible input extends 8 px past the knob's travel at each end.
  const fraction=Math.max(0,Math.min(1,Number(volumeInput.value)/100)),start=0,travel=93,cy=11,radius=7;
  const number=value=>Number(value.toFixed(4));
  const cone=amount=>{
    if(amount<=0)return '';
    const r=radius*amount,cx=start+travel*amount;
    // Tangents join the cone to its rounded cap without a sharp corner.
    const tangentX=cx-r*radius/travel,halfHeight=r*Math.sqrt(1-(radius/travel)**2);
    return `M ${start} ${cy} L ${number(tangentX)} ${number(cy-halfHeight)} A ${number(r)} ${number(r)} 0 1 1 ${number(tangentX)} ${number(cy+halfHeight)} Z`;
  };
  $('volume-meter-track').setAttribute('d',cone(1));
  $('volume-meter-fill').setAttribute('d',cone(fraction));
  const x=number(start+travel*fraction),r=number(1.25+5.75*fraction),knob=$('volume-meter-knob');
  knob.setAttribute('cx',x);knob.setAttribute('cy',cy);knob.setAttribute('r',r);
  // Keep the track outline from peeking out behind the filled cone.
  $('volume-meter-track').style.clipPath = fraction >= 1 ? 'inset(100%)' : 'inset(-2px -2px -2px ' + x + 'px)';
}
volumeInput.oninput=()=>{
  const value=volumeInput.value;
  renderVolumeMeter();
  try{localStorage.setItem(VOLUME_STORAGE_KEY,value);}catch{}
  return run(()=>api.control('volume',Number(value)));
};
try{
  const saved=localStorage.getItem(VOLUME_STORAGE_KEY);
  const value=Number(saved);
  if(saved?.trim()&&Number.isFinite(value)){
    volumeInput.value=value;
    void run(()=>api.control('volume',Number(volumeInput.value)));
  }
}catch{}
renderVolumeMeter();
const playlistPanel=createPlaylistPanel({
  api,isPlaylistDrag,readPlaylistDrop,bindPlaylistDrag,
  onOpen(){
    setNowPanel(false);
  },
  localIds:()=>new Set(library.items.filter(item=>item.kind==='music').map(item=>item.id)),
  playLocal:async ids=>updatePlayback(await api.play(ids[0],ids)),
  openRemote:async(id,entryId)=>showSpotifyMatch(await api.openPlaylistTrack(id,entryId)),
  bindTrack:bindMediaInitiation,
});
$('queue-toggle').setAttribute('aria-controls','now-panel');
$('queue-toggle').setAttribute('aria-expanded','false');
$('queue-toggle').onclick=nowArtButton.onclick;
$('lyrics-toggle').onclick=()=>{
  if(nowPanel.hasAttribute('inert'))setNowPanel(true);
  if(lyricsPanel.expanded)lyricsPanel.followPlayback();
  else lyricsPanel.setOpen(true);
};
$('lyrics-toggle').oncontextmenu=event=>{
  event.preventDefault();
  if(nowPanel.hasAttribute('inert'))setNowPanel(true);
  showMediaMenu($('lyrics-toggle'),event.clientX,event.clientY,['lyrics-edit','lyrics-fetch'].map(id=>{
    const button=$(id);
    return {label:button.textContent,disabled:$('lyrics-preview-actions').hidden||button.disabled,run:()=>button.click()};
  }));
};
const releasePlaybackSpace=bindPlaybackSpace(document,()=>$('play').click());
window.addEventListener('pagehide',releasePlaybackSpace,{once:true});
document.addEventListener('keydown',e=>{
  if(e.defaultPrevented||e.isComposing)return;
  if(e.key==='Tab'&&e.ctrlKey&&!e.altKey&&!e.metaKey){
    const dialog=Array.from(document.querySelectorAll('dialog[open]')).find(node=>node!==settingsPanel);
    if(dialog)return;
    const categories=Array.from(settingsPanel.open?settingsCategories:libraryCategories)
      .filter(button=>!button.disabled&&!button.hidden);
    if(!categories.length)return;
    e.preventDefault();
    const direction=e.shiftKey?-1:1;
    const pendingCategory=!settingsPanel.open&&libraryPageTransition?.category;
    const current=categories.findIndex(button=>pendingCategory?button.dataset.view===pendingCategory:button.classList.contains('active'));
    const next=current<0?(e.shiftKey?categories.length-1:0):(current+direction+categories.length)%categories.length;
    categories[next].click();
    if(settingsPanel.open&&(!settingsPanel.contains(document.activeElement)||document.activeElement.closest('[hidden]'))){
      $('settings-close').focus();
    }
    return;
  }
  const focused=document.activeElement,path=e.composedPath();
  const inInput=isPlaybackInput(focused)||path.some(isPlaybackInput);
  const seekStep=seekArrowMilliseconds(e);
  if(seekStep){
    if(document.querySelector('dialog[open]')||mediaMenu||
      (inInput&&!path.includes($('seek')))||!playback.current||playback.idle)return;
    e.preventDefault();
    seekNeedsSnap=true;cancelSeekFrame();
    return seekPlayback('seek-relative',seekStep/1000);
  }
  if($('settings-panel').open||inInput||focused.tagName==='BUTTON')return;
  if(e.key==='F11'){e.preventDefault();control('fullscreen');}
});
api.subscribe('playback-shortcut',()=>$('play').click());
api.subscribe('library',update);api.subscribe('notice',notify);
if(api.lastFmLovedTracks){
  api.subscribe('lastfm-loved-changed',()=>run(refreshLastFmLovedTracks));
  void run(refreshLastFmLovedTracks);
}
if(api.scrobbleBrowse||api.scrobbleLibrary)api.subscribe('scrobble-library-changed',reason=>{
  if(reason==='account'){
    scrobbleIndex=null;cancelAlbumBrowse();openAlbumKey=null;openedAlbum=null;albumDetailRequest++;
    scrobbleCovers.setBackground([]);render();
  }else scrobbleCovers.setBackground([]);
  if(library.musicShowScrobbles)void refreshScrobbleLibrary();
});
const feedbackButton=$('track-feedback');
const feedbackStates=['disliked','neutral','liked','loved'];
let feedbackId=null;
function showFeedback(state){
  feedbackButton.disabled=!feedbackId;
  feedbackButton.dataset.state=state;
  const label=feedbackId
    ? state[0].toUpperCase()+state.slice(1)+(state==='loved'?' · Left click to resend to Last.fm, right click to decrease':' · Left click to increase, right click to decrease')
    : 'Track feedback';
  feedbackButton.title=label;
  feedbackButton.setAttribute('aria-label',label);
}
function selectFeedbackTrack(id){
  if(id===feedbackId)return;
  feedbackId=id;
  let state;
  try{if(id)state=localStorage.getItem('mediation.feedback.'+id);}catch{}
  showFeedback(feedbackStates.includes(state)?state:'neutral');
}
function changeFeedback(delta){
  if(delta>0&&feedbackButton.dataset.state==='loved'){
    sendTrackLove(feedbackId,true,true);
    return;
  }
  const state=feedbackStates[feedbackStates.indexOf(feedbackButton.dataset.state)+delta];
  if(!feedbackId||!state)return;
  try{
    const key='mediation.feedback.'+feedbackId;
    if(state==='neutral')localStorage.removeItem(key);
    else localStorage.setItem(key,state);
  }catch{notify('Could not save track feedback.');return;}
  const wasLoved=feedbackButton.dataset.state==='loved';
  showFeedback(state);
  const loved=state==='loved';
  if(loved!==wasLoved)sendTrackLove(feedbackId,loved);
}
function sendTrackLove(id,loved,retry=false){
  if(currentItem(id)?.kind!=='music')return;
  api.setLastFmLoved(id,loved).then(sent=>{
    if(!sent)notify('Saved locally. Connect Last.fm to sync loved tracks.');
    else if(retry)notify('Loved on Last.fm.');
  }).catch(error=>notify('Saved locally. '+error.message));
}
feedbackButton.onclick=()=>changeFeedback(1);
feedbackButton.oncontextmenu=event=>{event.preventDefault();changeFeedback(-1);};
feedbackButton.onkeydown=event=>{
  if(event.key!=='ArrowUp'&&event.key!=='ArrowDown')return;
  event.preventDefault();
  event.stopPropagation();
  changeFeedback(event.key==='ArrowUp'?1:-1);
};
api.subscribe('playback',s=>{
  selectFeedbackTrack(s.current||null);
  const started=playback.current!==s.current||playback.paused||playback.idle||playback.intermission;
  const changed=library.current!==s.current || library.index!==s.index || library.queue.length!==s.queue.length || library.queue.some((id,i)=>id!==s.queue[i]);
  if(s.engine!==undefined&&s.engine!==library.engine){library.engine=s.engine;syncEngineStatus();}
  playback=s;library.current=s.current;library.queue=s.queue;library.index=s.index;
  // syncAlbumAnchor(); // Centered artwork experiment.
  if(changed){renderQueue();syncPlayingTracks();}
  const item=currentItem(s.current),nowTitle=$('now-title');
  if(item?.id!==nowPlayingItem?.id){
    const now=nowTitle.closest('.now');
    if(item?.kind==='music')bindLocalTrackDrag(now,item);
    else{
      now.draggable=false;
      delete now.dataset.playlistSource;
      now.ondragstart=now.ondragend=null;
    }
    if(item?.kind==='music'||item?.kind==='video'){
      nowTitle.tabIndex=0;
      if(item.kind==='music')bindSongContext(item,nowTitle);
      else bindVideoContext(item,nowTitle);
    }else{
      nowTitle.removeAttribute('tabindex');
      nowTitle.onpointerdown=nowTitle.oncontextmenu=nowTitle.onkeydown=null;
    }
  }
  nowPlayingItem=item;
  lyricsPanel.update(item,s);
  waveformSeek.update(item);
  coverPalette.update(item);
  nowTitle.textContent=item?.title||'Nothing playing yet';
  $('now-detail').textContent=item?[item.tags?.artist||item.folder,item.tags?.album,item.format].filter(Boolean).join(' · '):'Find something you love.';
  if(s.intermission)$('now-detail').textContent='Changing to '+s.intermission.label+' · '+Math.max(0,Math.ceil((s.intermission.until-Date.now())/1000))+'s · Play to continue now';
  const nextArtworkKey=item?.kind==='music'?artworkKey(item):item?.id||null;
  if(currentArtworkKey!==nextArtworkKey){
    currentArtworkKey=nextArtworkKey;$('now-art').artworkKey=null;$('now-art').artworkRequest=null;$('now-art').textContent=item?.kind==='video'?'▷':'♫';
    loadAlbumArtwork($('now-art'),item);
  }
  const playing=!!s.current&&!s.paused&&!s.idle;
  if(playing&&started&&!s.intermission&&nowPanel.hasAttribute('inert')&&$('lyrics-panel').hidden&&$('playlist-panel').hidden){
    setNowPanel(true);
  }
  const inactiveState=s.intermission?'intermission':(!s.current||s.idle?'stopped':'paused');
  playPauseIcon.setPlaying(playing,{inactiveState});
  peakMeter.setPlaying(playing);
  $('elapsed').textContent=time(s.position);$('duration').textContent=time(s.duration);
  updateSeekProgress(s);
  if(!s.idle&&document.activeElement!==volumeInput&&Number.isFinite(s.volume)){volumeInput.value=s.volume;renderVolumeMeter();}
});
const initialLibraryLoad=run(async()=>{
  try{update(await api.library());}
  finally{initialLibraryPending=false;}
  restoreLyricsContext();
  window.addEventListener('hashchange',()=>restoreLyricsContext({locationOnly:true}));
});

function updateWindowState(state){
  if(!state)return;
  const maximized=state.maximized,button=$('window-maximize');
  const root=document.documentElement;
  root.toggleAttribute('data-window-maximized',!!maximized);
  if(state.borderColor)root.style.setProperty('--window-border-rest',state.borderColor);
  if(state.borderHighlight)root.style.setProperty('--window-border-highlight',state.borderHighlight);
  button.dataset.maximized=String(!!maximized);
  // Avoid native tooltip popups over the animated controls.
  button.removeAttribute('title');
  button.setAttribute('aria-label',maximized?'Restore window':'Maximize window');
}
function controlWindow(action){
  return run(async()=>updateWindowState(await api.windowControl(action)));
}
for(const action of ['minimize','maximize','close'])$('window-'+action).onclick=()=>controlWindow(action);
api.subscribe('window-state',updateWindowState);
bindWindowGestures({
  drag:windowDrag,
  frame:windowFrame,
  send:(action,value)=>run(()=>api.windowGesture(action,value)),
  maximize:()=>void controlWindow('maximize'),
});

// Measure the album viewport even when the app opens on another category.
// Content padding sits outside the cover tracks. The scrollbar overlays the frame.
if (api.windowGesture) {
  const wasOverview = libraryScroll.classList.contains('music-albums');
  libraryScroll.classList.add('music-albums');
  const gridWidth = $('grid').getBoundingClientRect().width;
  // The empty-library message can still be visible above the grid during startup.
  const availableHeight = document.querySelector('.player').getBoundingClientRect().top
    - libraryScroll.getBoundingClientRect().top - parseFloat(getComputedStyle(libraryScroll).paddingTop);
  libraryScroll.classList.toggle('music-albums', wasOverview);
  const styles = getComputedStyle(document.documentElement);
  void run(() => api.windowGesture('fit-initial-grid', {
    gridWidth, availableHeight,
    coverSize: parseFloat(styles.getPropertyValue('--album-cover-size')),
    gap: parseFloat(styles.getPropertyValue('--album-grid-gap')),
  }));
}

// Capture scroll events from every scrolling panel, including dynamically added content.
const SCROLL_FEEDBACK_MS=500;
const scrollFeedbackTimers=new WeakMap();
document.addEventListener('scroll',event=>{
  const target=event.target===document?document.scrollingElement:event.target;
  if(!(target instanceof Element)||target.classList.contains('border-scroll-source'))return;
  clearTimeout(scrollFeedbackTimers.get(target));
  target.classList.add('scroll-feedback','is-scrolling');
  scrollFeedbackTimers.set(target,setTimeout(()=>{
    target.classList.remove('is-scrolling');
    scrollFeedbackTimers.delete(target);
  },SCROLL_FEEDBACK_MS));
},{capture:true,passive:true});
