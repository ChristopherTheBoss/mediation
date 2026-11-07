
const $=id=>document.getElementById(id);
const api=window.reel;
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
let interfaceFont='inter';
try{if(localStorage.getItem(INTERFACE_FONT_STORAGE_KEY)==='sf-pro')interfaceFont='sf-pro';}catch{}
function applyInterfaceFont(font){
  interfaceFont=font;document.documentElement.dataset.interfaceFont=font;$('developer-interface-font').value=font;
}
applyInterfaceFont(interfaceFont);
$('developer-interface-font').onchange=()=>run(async()=>{
  const select=$('developer-interface-font'),font=select.value;
  try{
    if(!['inter','sf-pro'].includes(font))throw new Error('Unsupported interface font');
    localStorage.setItem(INTERFACE_FONT_STORAGE_KEY,font);applyInterfaceFont(font);
  }catch(error){select.value=interfaceFont;throw error;}
});
const playPauseIcon=createPlayPauseIcon($('play'));
window.addEventListener('pagehide',()=>playPauseIcon.destroy(),{once:true});
let library={items:[],folders:[],favorites:[],queue:[],index:-1,positions:{},musicTrackNumberPadding:true},view='all',playback={},noticeTimer;
let nowPlayingItem=null;
function currentItem(id=library.current){return library.items.find(item=>item.id===id)||(nowPlayingItem?.id===id?nowPlayingItem:null);}
const waveformSeek=createWaveformSeek({seek:$('seek'),load:api.waveform});
const coverPalette=createCoverPalettePreview({panel:$('cover-palette'),load:api.coverPalette,key:artworkKey});
window.paletteTweaks=coverPalette.tweaks;
window.addEventListener('pagehide',()=>coverPalette.destroy(),{once:true});
const tagEditor=createTagEditor({dialog:$('tag-editor'),api,onSaved:data=>update(data),notice:message=>notify(message)});
const batchTagEditor=createBatchTagEditor({dialog:$('batch-tags'),api,onSaved:data=>update(data),notice:message=>notify(message)});
window.addEventListener('pagehide',()=>batchTagEditor.destroy(),{once:true});
window.addEventListener('pagehide',()=>tagEditor.destroy(),{once:true});
window.addEventListener('pagehide',()=>waveformSeek.destroy(),{once:true});
let openAlbumKey=null,albumBrowseScroll=0,mediaPlayPending=false;
const gridReflow=createGridReflow({grid:$('grid'),scroll:document.querySelector('main'),isEnabled:()=>!openAlbumKey});
window.addEventListener('pagehide',()=>gridReflow.destroy(),{once:true});
const isMediaPlaying=()=>!!(playback.current&&!playback.paused&&!playback.idle);
function bindPlaybackInitiation(button,id,ids,{isCurrent=()=>playback.current===id}={}){
  const start=()=>{
    if(mediaPlayPending)return;
    mediaPlayPending=true;
    return run(async()=>{try{update(await api.play(id,ids));}finally{mediaPlayPending=false;}});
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
  mediaMenu=menu;document.body.append(menu);
  menu.style.left=Math.max(8,Math.min(x,window.innerWidth-menu.offsetWidth-8))+'px';
  menu.style.top=Math.max(8,Math.min(y,window.innerHeight-menu.offsetHeight-8))+'px';
  if(!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)mediaMenuFade=menu.animate?.([{opacity:0},{opacity:1}],{duration:160});
  menu.querySelector('button:not(:disabled)')?.focus({preventScroll:true});
}
function bindMediaContext(target,{inspect,menu}){
  target.onpointerdown=event=>{
    if(event.button!==2)return;
    cancelMediaGesture();closeMediaMenu();
    const gesture={pointerId:event.pointerId,x:event.clientX,y:event.clientY,held:false,inspect};mediaGesture=gesture;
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
  if(!gesture.held){gesture.inspect();return;}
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
/* Centered artwork experiment parked while we refine the album grid.
let anchorArtworkKey=null,anchorVisible=false;
const albumAnchor=createAlbumAnchor({scroll:document.querySelector('main'),grid:$('grid'),anchor:$('album-anchor'),isEnabled:()=>view==='music'&&!openAlbumKey&&!playback.idle&&library.items.some(item=>item.id===library.current&&item.kind==='music')});
window.addEventListener('pagehide',()=>albumAnchor.destroy(),{once:true});
*/
function openAlbum(key){
  if(!openAlbumKey)albumBrowseScroll=document.querySelector('main').scrollTop;
  openAlbumKey=key;render();document.querySelector('main').scrollTop=0;$('albums-back').focus();
}
$('albums-back').onclick=()=>{
  const key=openAlbumKey;openAlbumKey=null;render();document.querySelector('main').scrollTop=albumBrowseScroll;
  [...document.querySelectorAll('.album-group')].find(node=>node.dataset.albumKey===key)?.querySelector('.album-open')?.focus({preventScroll:true});
};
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
function time(value){const seconds=Math.max(0,Math.floor(value||0));return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');}
// Interpolate between actual engine samples; never predict beyond the latest
// timestamp, which would drift during buffering or the pause/resume speed ramps.
let seekFrame=null,seekSample=null,seekInteracting=false,seekNeedsSnap=false;
function cancelSeekFrame(){if(seekFrame!==null)cancelAnimationFrame(seekFrame);seekFrame=null;}
function updateSeekProgress(state,{snap=false}={}){
  cancelSeekFrame();
  const input=$('seek'),sampleTime=performance.now(),previous=seekSample;
  seekSample={...state,received:sampleTime};
  if(seekInteracting&&previous&&state.current!==previous.current){input.cancel();seekInteracting=false;}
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
window.addEventListener('pointerup',()=>{seekInteracting=false;});
window.addEventListener('pointercancel',()=>{seekInteracting=false;seekNeedsSnap=true;});
window.addEventListener('blur',()=>{seekInteracting=false;seekNeedsSnap=true;cancelSeekFrame();});
$('seek').addEventListener('blur',()=>{seekInteracting=false;});
$('seek').addEventListener('seekcancel',()=>{
  seekInteracting=false;seekNeedsSnap=true;cancelSeekFrame();
  if(seekSample)updateSeekProgress(seekSample,{snap:true});
});
window.addEventListener('pagehide',cancelSeekFrame,{once:true});
document.addEventListener('visibilitychange',()=>{if(document.hidden)cancelSeekFrame();else updateSeekProgress(playback,{snap:true});});
function filtered(){
  const query=$('search').value.toLowerCase().trim();
  return library.items.filter(x=>(view==='all'||(view==='favorites'?library.favorites.includes(x.id):x.kind===view))&&(!query||([x.title,x.folder,x.format,x.path,...Object.values(x.tags||{})].join(' ')).toLowerCase().includes(query))).sort($('sort').value==='recent'?(a,b)=>b.modified-a.modified:(a,b)=>a.title.localeCompare(b.title));
}
function element(tag,className,text){const el=document.createElement(tag);if(className)el.className=className;if(text!==undefined)el.textContent=text;return el;}
function update(data,{playbackOnly=false}={}){
  library={...library,...data};
  if(data.artworkChanged){
    resetArtwork({keepCurrent:true});
    const item=library.items.find(item=>item.id===library.current);
    if(item){currentArtworkKey=artworkKey(item);loadAlbumArtwork($('now-art'),item);}
    coverPalette.update(item,{force:true});
  }
  if(playbackOnly){syncPlayingTracks();renderQueue();}else render();
  if(data.warnings?.length)notify('Some folders or files could not be read: '+data.warnings.slice(0,3).join('; '));
  if(!playbackOnly)batchTagEditor.consider(library.items,{saveUndoPatch:!!library.musicSaveUndoPatch});
}
function setView(next){view=next;openAlbumKey=null;render();}
function mediaDetail(item){
  if(item.kind==='game')return 'Steam · '+(item.installed?'Installed':'Unavailable')+' · '+(item.bytes/1073741824).toFixed(1)+' GB';
  const tags=item.tags||{};
  return [tags.artist,tags.album].filter(Boolean).join(' · ')||item.folder+' · '+(item.bytes/1048576).toFixed(1)+' MB';
}
const collator=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
const albumKey=value=>String(value||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
function musicAlbums(items){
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
  groupsList.sort($('sort').value==='recent'?(a,b)=>b.modified-a.modified||collator.compare(a.title,b.title):(a,b)=>collator.compare(a.title,b.title)||collator.compare(a.artist,b.artist)||collator.compare(a.key,b.key));
  return groupsList;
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
  const playing=library.items.find(item=>item.id===library.current&&item.kind==='music');
  const key=playing?artworkKey(playing):null;
  document.querySelectorAll('.album-group').forEach(node=>node.classList.toggle('current-album',node.dataset.albumKey===key));
  document.querySelectorAll('.album-track').forEach(row=>{
    const current=row.dataset.mediaId===library.current;
    row.classList.toggle('current',current);
    if(current)row.setAttribute('aria-current','true');else row.removeAttribute('aria-current');
  });
}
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
  for(const entry of entries)if(entry.isIntersecting){artworkObserver.unobserve(entry.target);entry.target.loadAlbumArtwork?.();}
},{rootMargin:'200px'}):null;
function artworkKey(item){
  const tags=item.tags||{},file=String(item.path||'').replace(/\\/g,'/'),folder=file.slice(0,file.lastIndexOf('/'));
  return JSON.stringify(tags.album?['album',albumKey(tags.album),albumKey(tags.albumArtist||tags.artist)||albumKey(folder)]:['folder',albumKey(folder)]);
}
function loadAlbumArtwork(container,item,{lazy=false}={}){
  if(!api.artwork||item?.kind!=='music')return;
  if(container.artworkRequest&&container.artworkKey===artworkKey(item)&&container.artworkPromise&&container.artworkPromise===artworkRequests.get(container.artworkKey))return;
  const key=artworkKey(item),request={};container.artworkKey=key;container.artworkRequest=request;
  container.loadAlbumArtwork=()=>{
    if(!artworkRequests.has(key))artworkRequests.set(key,api.artwork(item.id).catch(()=>null));
    container.artworkPromise=artworkRequests.get(key);
    artworkRequests.get(key).then(art=>{
      if(container.artworkRequest!==request)return;
      if(!art){container.textContent='♫';return;}
      const image=document.createElement('img');image.className='album-cover-image';image.alt='';image.decoding='async';
      image.onload=()=>{if(container.artworkRequest===request)container.replaceChildren(image);};
      image.src=art.url;
    });
  };
  if(lazy&&artworkObserver)artworkObserver.observe(container);else container.loadAlbumArtwork();
}
function resetArtwork({keepCurrent=false}={}){artworkRequests.clear();coverPalette.invalidate();if(!keepCurrent){currentArtworkKey=null;$('now-art').artworkRequest=null;}}
function albumSection(album,previousArtwork){
  const section=element('section','album-group'),header=element('div','album-heading'),art=previousArtwork||element('div','album-art','♫');
  section.dataset.albumKey=album.key;
  section.classList.toggle('expanded',openAlbumKey===album.key);
  section.hidden=!!openAlbumKey&&openAlbumKey!==album.key;
  const ids=album.tracks.map(track=>track.id);
  const open=element('button','album-open');
  open.setAttribute('aria-label','Play '+album.title+' by '+album.artist+'; double-click to switch during playback; right-click for tracks; hold right-click for actions');
  open.title='Click to play when idle · Double-click to switch during playback · Right-click for tracks · Hold right-click for actions';
  bindPlaybackInitiation(open,ids[0],ids,{isCurrent:()=>ids.includes(playback.current)});
  bindMediaContext(header,{inspect:()=>openAlbum(album.key),menu:(x,y)=>showMediaMenu(open,x,y,[
    {label:'Open track list',run:()=>openAlbum(album.key)},
    {label:'Play album',disabled:mediaPlayPending||isMediaPlaying(),run:()=>open.onclick()},
    {label:'Edit album tags',run:()=>editAlbumTags(album.key)}
  ])});
  open.append(art);
  art.setAttribute('aria-hidden','true');
  section.setAttribute('aria-label',album.title+' by '+album.artist);
  const info=element('div','album-info'),title=element('span','album-title',album.title);
  title.setAttribute('role','heading');title.setAttribute('aria-level','3');
  const first=album.tracks[0],tags=first.tags||{};
  loadAlbumArtwork(art,first,{lazy:true});
  const details=[album.artist,tags.year,tags.genre,album.tracks.length+' '+(album.tracks.length===1?'track':'tracks')];
  if(album.tracks.every(track=>Number.isFinite(track.duration)&&track.duration>0))details.push(time(album.tracks.reduce((sum,track)=>sum+track.duration,0)));
  info.append(title,element('span','album-artist',album.artist),element('span','album-detail',details.filter(Boolean).join(' · ')));
  header.append(open,info);section.append(header);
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
    const button=element('button','track-play');button.setAttribute('aria-label','Play '+item.title);
    button.title=[item.path,itemTags.genre,itemTags.year].filter(Boolean).join(' · ');
    const text=element('span','track-info');text.append(element('strong','track-title',item.title),element('span','track-artist',itemTags.artist||album.artist));
    button.append(trackNumberLabel(number,numberWidth),text,element('span','track-format',item.format),element('span','track-duration',Number.isFinite(item.duration)&&item.duration>0?time(item.duration):'—'));
    bindPlaybackInitiation(button,item.id,ids);
    bindMediaContext(row,{inspect:()=>tagEditor.open(item),menu:(x,y)=>showMediaMenu(button,x,y,[{label:'Edit tags…',run:()=>tagEditor.open(item)}])});
    const favorite=element('button','track-favorite'+(library.favorites.includes(item.id)?' selected':''),library.favorites.includes(item.id)?'♥':'♡');
    favorite.setAttribute('aria-label','Toggle favorite for '+item.title);favorite.setAttribute('aria-pressed',String(library.favorites.includes(item.id)));
    favorite.onclick=()=>run(async()=>update(await api.favorite(item.id)));
    row.append(button,favorite);list.append(row);
  }
  section.append(list);return section;
}

function mediaCard(item,queueItems){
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
    if(item.kind==='music')bindMediaContext(card,{inspect:()=>tagEditor.open(item),menu:(x,y)=>showMediaMenu(cover,x,y,[{label:'Edit tags…',run:()=>tagEditor.open(item)}])});
    return card;
}

function render(){
  waveformSeek.update(currentItem());
  coverPalette.update(currentItem());
  gridReflow.reset();
  dismissMediaInteraction();
  const albumArtwork=new Map([...document.querySelectorAll('.album-group')].map(section=>[section.dataset.albumKey,section.querySelector('.album-art')]));
  artworkObserver?.disconnect();
  const labels={all:'Library',music:'Music',video:'Videos',game:'Games',favorites:'Favorites'};
  $('crumb').textContent=labels[view];$('heading').replaceChildren(document.createTextNode(view==='all'?'Your library':labels[view]),element('span',null,'.'));
  document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===view));
  $('total').textContent=library.items.length;
  $('developer-refresh').hidden=!library.developerRefreshEnabled;
  $('developer-refresh-enabled').checked=!!library.developerRefreshEnabled;
  const forceSrgbEnabled=library.forceSrgbEnabled!==false,forceSrgbActive=library.forceSrgbActive!==false;
  $('developer-force-srgb').checked=forceSrgbEnabled;
  $('developer-force-srgb-status').textContent=(forceSrgbEnabled!==forceSrgbActive?'Restart required. ':'')+
    'Current output: '+(forceSrgbActive?'forced sRGB.':'automatic display color management.');
  $('music-track-number-padding').checked=library.musicTrackNumberPadding!==false;
  $('music-media-break').value=(library.musicMediaBreakMs??3000)/1000;
  $('music-save-undo-patch').checked=!!library.musicSaveUndoPatch;
  const pendingTags=batchTagEditor.pending(library.items);
  $('music-tag-review-status').textContent=pendingTags.length+' music files need tag review.';
  $('music-review-tags').disabled=!pendingTags.length;
  $('music-batch-tags').disabled=!library.items.some(item=>item.kind==='music');
  $('music-count').textContent=library.items.filter(x=>x.kind==='music').length;
  $('video-count').textContent=library.items.filter(x=>x.kind==='video').length;
  $('game-count').textContent=library.items.filter(x=>x.kind==='game').length;
  $('steam-import').hidden=view!=='game';$('steam-choose').hidden=view!=='game';
  $('description').textContent=view==='game'?'Your Steam games, together in your collection.':'A home for your music, films, games, and everything in between.';
  $('folder-count').textContent=library.folders.length;
  const engineStatus=library.engine?'libmpv · connected':library.engineAvailable?'libmpv · ready':'libmpv · setup needed';
  $('engine-status').textContent=engineStatus;$('settings-engine-status').textContent=engineStatus;
  $('folders').replaceChildren(...library.folders.map(folder=>{
    const row=element('div','folder');row.title=folder;
    row.append(element('span',null,'▱ '+folder.split(/[\\/]/).filter(Boolean).at(-1)));
    const remove=element('button',null,'×');remove.title='Remove folder from library (keeps files)';remove.setAttribute('aria-label','Remove '+folder+' from library');remove.onclick=()=>run(async()=>update(await api.removeFolder(folder)));row.append(remove);return row;
  }));
  const visible=filtered();
  $('section-title').textContent=view==='all'?'All media':labels[view];
  $('result-count').textContent=visible.length+' '+(visible.length===1?'item':'items');
  $('empty').hidden=visible.length>0;
  if(!visible.length){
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
  const albums=view==='music'?musicAlbums(visible):[];
  if(openAlbumKey&&!albums.some(album=>album.key===openAlbumKey))openAlbumKey=null;
  grid.classList.toggle('album-overview',view==='music'&&!openAlbumKey);
  document.querySelector('main').classList.toggle('music-albums',view==='music'&&!openAlbumKey);
  $('albums-back').hidden=view!=='music'||!openAlbumKey;
  if(view==='music')$('result-count').textContent=albums.length+' '+(albums.length===1?'album':'albums')+' · '+visible.length+' '+(visible.length===1?'track':'tracks');
  grid.replaceChildren(...(view==='music'?albums.map(album=>albumSection(album,albumArtwork.get(album.key))):visible.map(item=>mediaCard(item,visible))));
  gridReflow.refresh();
  syncPlayingTracks();
  // syncAlbumAnchor(true); // Centered artwork experiment.
  renderQueue();
}
function renderQueue(){
  $('queue-list').replaceChildren(...library.queue.map((id,i)=>{
    const item=library.items.find(x=>x.id===id);const button=element('button','queue-item'+(i===library.index?' current':''),(i+1)+'. '+(item?.title||'Unavailable file'));
    button.onclick=()=>run(async()=>update(await api.play(id,library.queue)));return button;
  }));
  if(!library.queue.length)$('queue-list').textContent='Play something to start a queue.';
}
async function add(){const buttons=[$('add'),$('empty-add'),$('rescan')];buttons.forEach(b=>b.disabled=true);try{resetArtwork();update(await api.addFolders());}finally{buttons.forEach(b=>b.disabled=false);}}
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>setView(b.dataset.view));
$('add').onclick=()=>run(add);
$('empty-add').onclick=()=>run(view==='game'?importSteam:()=>openSettings('library'));
async function importSteam(choose=false){const buttons=[$('steam-import'),$('steam-choose'),$('empty-add')];buttons.forEach(b=>b.disabled=true);try{update(await (choose?api.chooseSteam():api.importSteam()));}finally{buttons.forEach(b=>b.disabled=false);}}
$('steam-import').onclick=()=>run(()=>importSteam());$('steam-choose').onclick=()=>run(()=>importSteam(true));
$('rescan').onclick=()=>run(async()=>{ $('rescan').disabled=true;try{resetArtwork();update(await api.scan());notify('Library refreshed.');}finally{$('rescan').disabled=false;}});
function selectSettings(section){
  document.querySelectorAll('[data-settings-view]').forEach(button=>{
    const selected=button.dataset.settingsView===section;
    $(button.getAttribute('aria-controls')).hidden=!selected;
    button.setAttribute('aria-pressed',String(selected));
  });
}
function openSettings(section='library'){$('settings-notice').textContent='';selectSettings(section);if(!$('settings-panel').open)$('settings-panel').showModal();}
$('settings-open').onclick=()=>openSettings();
document.querySelectorAll('[data-settings-view]').forEach(button=>button.onclick=()=>selectSettings(button.dataset.settingsView));
$('settings-close').onclick=()=>$('settings-panel').close();
function openBatchTags(pendingOnly=false){
  const candidates=pendingOnly?batchTagEditor.pending(library.items):library.items;
  $('settings-panel').close();batchTagEditor.open(candidates,{saveUndoPatch:!!library.musicSaveUndoPatch});
}
$('music-review-tags').onclick=()=>openBatchTags(true);
$('music-batch-tags').onclick=()=>openBatchTags();
$('settings-panel').addEventListener('close',()=>$('settings-open').focus());
$('engine').onclick=()=>run(async()=>{$('engine').disabled=true;try{update(await api.chooseEngine());if(library.engine)notify('libmpv connected. Pick something to play.');}finally{$('engine').disabled=false;}});
$('developer-refresh-enabled').onchange=()=>run(async()=>{const checkbox=$('developer-refresh-enabled');checkbox.disabled=true;try{update(await api.setRefreshButton(checkbox.checked));}catch(error){checkbox.checked=!!library.developerRefreshEnabled;throw error;}finally{checkbox.disabled=false;}});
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
$('search').oninput=render;$('sort').onchange=render;
const control=action=>run(async()=>update(await api.control(action),{playbackOnly:true}));
for(const [id,action] of Object.entries({previous:'previous',next:'next','show-video':'show',fullscreen:'fullscreen',subtitles:'subtitles',audio:'audio'}))$(id).onclick=()=>control(action);
$('play').onclick=()=>{if(playback.intermission){control('pause');}else if(playback.idle && library.current){run(async()=>update(await api.play(library.current,library.queue)));}else if(!library.current){const playable=playableItems(),first=playable[0];if(first)run(async()=>update(await api.play(first.id,playable.map(x=>x.id))));else notify(view==='game'?'Use a game tile to launch it in Steam.':'Add a media folder to get started.');}else control('pause');};
$('seek').onchange=()=>{seekInteracting=false;seekNeedsSnap=true;cancelSeekFrame();return run(()=>api.control('seek',Number($('seek').value)));};
const volumeInput=$('volume-control');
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
}
volumeInput.oninput=()=>{renderVolumeMeter();return run(()=>api.control('volume',Number(volumeInput.value)));};
renderVolumeMeter();
$('queue-toggle').onclick=()=>{$('queue-panel').hidden=!$('queue-panel').hidden;};$('close-queue').onclick=()=>{$('queue-panel').hidden=true;};
const releasePlaybackSpace=bindPlaybackSpace(document,()=>$('play').click());
window.addEventListener('pagehide',releasePlaybackSpace,{once:true});
document.addEventListener('keydown',e=>{
  if($('settings-panel').open||isPlaybackInput(document.activeElement)||e.composedPath().some(isPlaybackInput)||document.activeElement.tagName==='BUTTON')return;
  if(e.key==='ArrowRight')run(()=>api.control('seek',(playback.position||0)+10));
  if(e.key==='ArrowLeft')run(()=>api.control('seek',(playback.position||0)-10));
  if(e.key==='F11'){e.preventDefault();control('fullscreen');}
});
api.subscribe('playback-shortcut',()=>$('play').click());
api.subscribe('library',update);api.subscribe('notice',notify);
api.subscribe('playback',s=>{
  const changed=library.current!==s.current || library.index!==s.index || library.queue.length!==s.queue.length || library.queue.some((id,i)=>id!==s.queue[i]);
  playback=s;library.current=s.current;library.queue=s.queue;library.index=s.index;
  // syncAlbumAnchor(); // Centered artwork experiment.
  if(changed){renderQueue();syncPlayingTracks();}
  const item=currentItem(s.current);nowPlayingItem=item;
  waveformSeek.update(item);
  coverPalette.update(item);
  $('now-title').textContent=item?.title||'Nothing playing yet';
  $('now-detail').textContent=item?[item.tags?.artist||item.folder,item.tags?.album,item.format].filter(Boolean).join(' · '):'Find something you love.';
  if(s.intermission)$('now-detail').textContent='Changing to '+s.intermission.label+' · '+Math.max(0,Math.ceil((s.intermission.until-Date.now())/1000))+'s · Play to continue now';
  const nextArtworkKey=item?.kind==='music'?artworkKey(item):item?.id||null;
  if(currentArtworkKey!==nextArtworkKey){
    currentArtworkKey=nextArtworkKey;$('now-art').artworkKey=null;$('now-art').artworkRequest=null;$('now-art').textContent=item?.kind==='video'?'▷':'♫';
    loadAlbumArtwork($('now-art'),item);
  }
  playPauseIcon.setPlaying(!!s.current&&!s.paused&&!s.idle);
  $('elapsed').textContent=time(s.position);$('duration').textContent=time(s.duration);
  updateSeekProgress(s);
  if(document.activeElement!==volumeInput&&Number.isFinite(s.volume)){volumeInput.value=s.volume;renderVolumeMeter();}
});
run(async()=>update(await api.library()));

function updateWindowState(state){
  if(!state)return;
  const maximized=state.maximized,button=$('window-maximize');
  button.dataset.maximized=String(!!maximized);
  // Avoid native tooltip popups over the animated controls.
  button.removeAttribute('title');
  button.setAttribute('aria-label',maximized?'Restore window':'Maximize window');
}
for(const action of ['minimize','maximize','close']){
  $('window-'+action).onclick=()=>run(async()=>updateWindowState(await api.windowControl(action)));
}
api.subscribe('window-state',updateWindowState);

// Capture scroll events from every scrolling panel, including dynamically added content.
const SCROLL_FEEDBACK_MS=500;
const scrollFeedbackTimers=new WeakMap();
document.addEventListener('scroll',event=>{
  const target=event.target===document?document.scrollingElement:event.target;
  if(!(target instanceof Element))return;
  clearTimeout(scrollFeedbackTimers.get(target));
  target.classList.add('scroll-feedback','is-scrolling');
  scrollFeedbackTimers.set(target,setTimeout(()=>{
    target.classList.remove('is-scrolling');
    scrollFeedbackTimers.delete(target);
  },SCROLL_FEEDBACK_MS));
},{capture:true,passive:true});
