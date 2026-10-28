
const $=id=>document.getElementById(id);
const api=window.reel;
const playPauseIcon=createPlayPauseIcon($('play'));
window.addEventListener('pagehide',()=>playPauseIcon.destroy(),{once:true});
let library={items:[],folders:[],favorites:[],queue:[],index:-1,positions:{},musicTrackNumberPadding:true},view='all',playback={},noticeTimer;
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
window.addEventListener('pagehide',cancelSeekFrame,{once:true});
document.addEventListener('visibilitychange',()=>{if(document.hidden)cancelSeekFrame();else updateSeekProgress(playback,{snap:true});});
function filtered(){
  const query=$('search').value.toLowerCase().trim();
  return library.items.filter(x=>(view==='all'||(view==='favorites'?library.favorites.includes(x.id):x.kind===view))&&(!query||([x.title,x.folder,x.format,x.path,...Object.values(x.tags||{})].join(' ')).toLowerCase().includes(query))).sort($('sort').value==='recent'?(a,b)=>b.modified-a.modified:(a,b)=>a.title.localeCompare(b.title));
}
function element(tag,className,text){const el=document.createElement(tag);if(className)el.className=className;if(text!==undefined)el.textContent=text;return el;}
function update(data){library={...library,...data};render();if(data.warnings?.length)notify('Some folders or files could not be read: '+data.warnings.slice(0,3).join('; '));}
function setView(next){view=next;render();}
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
    const folder=path.slice(0,path.lastIndexOf('/'))||item.folder||item.id;
    const artist=tags.albumArtist||tags.artist||'';
    // Album tags span disc folders; absent album tags stay scoped to their own folder.
    const key=JSON.stringify(tags.album?['album',albumKey(tags.album),albumKey(artist)||albumKey(folder)]:['folder',albumKey(folder)]);
    if(!groups.has(key))groups.set(key,{key,title:tags.album||item.folder||'Unknown album',artist:artist||'Unknown artist',tracks:[],modified:0});
    const group=groups.get(key);group.tracks.push(item);group.modified=Math.max(group.modified,item.modified||0);
  }
  const groupsList=[...groups.values()];
  for(const group of groupsList){
    const artists=[...new Set(group.tracks.map(track=>track.tags?.albumArtist||track.tags?.artist).filter(Boolean))];
    if(artists.length===1)group.artist=artists[0];
    else if(artists.length>1)group.artist='Various artists';
    group.tracks.sort((a,b)=>(a.tags?.discNumber||1)-(b.tags?.discNumber||1)||(a.tags?.trackNumber||Infinity)-(b.tags?.trackNumber||Infinity)||collator.compare(a.title,b.title)||collator.compare(a.path||'',b.path||''));
  }
  groupsList.sort($('sort').value==='recent'?(a,b)=>b.modified-a.modified||collator.compare(a.title,b.title):(a,b)=>collator.compare(a.title,b.title)||collator.compare(a.artist,b.artist)||collator.compare(a.key,b.key));
  return groupsList;
}
function playableItems(){
  const items=filtered().filter(item=>item.kind!=='game');
  return view==='music'?musicAlbums(items).flatMap(album=>album.tracks):items;
}
function syncPlayingTracks(){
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
function albumSection(album){
  const section=element('section','album-group'),header=element('div','album-heading'),art=element('div','album-art','♫');
  art.setAttribute('aria-hidden','true');
  section.setAttribute('aria-label',album.title+' by '+album.artist);
  const info=element('div','album-info'),title=element('h3','album-title',album.title);
  const first=album.tracks[0],tags=first.tags||{};
  const details=[album.artist,tags.year,tags.genre,album.tracks.length+' '+(album.tracks.length===1?'track':'tracks')];
  if(album.tracks.every(track=>Number.isFinite(track.duration)&&track.duration>0))details.push(time(album.tracks.reduce((sum,track)=>sum+track.duration,0)));
  info.append(title,element('p','album-detail',details.filter(Boolean).join(' · ')));
  const play=element('button','album-play','▶ Play album');
  play.setAttribute('aria-label','Play '+album.title+' by '+album.artist);
  const ids=album.tracks.map(track=>track.id);
  play.onclick=()=>run(async()=>update(await api.play(ids[0],ids)));
  header.append(art,info,play);section.append(header);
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
  const discs=new Set(numbered.map(track=>track.disc));let displayedDisc=null;
  for(const {item,disc,number} of numbered){
    const itemTags=item.tags||{};
    if(disc!==displayedDisc&&(discs.size>1||disc>1))list.append(element('h4','album-disc','Disc '+disc));
    displayedDisc=disc;
    const row=element('div','album-track');row.dataset.mediaId=item.id;row.setAttribute('role','listitem');
    const button=element('button','track-play');button.setAttribute('aria-label','Play '+item.title);
    button.title=[item.path,itemTags.genre,itemTags.year].filter(Boolean).join(' · ');
    const text=element('span','track-info');text.append(element('strong','track-title',item.title),element('span','track-artist',itemTags.artist||album.artist));
    button.append(trackNumberLabel(number,numberWidth),text,element('span','track-format',item.format),element('span','track-duration',Number.isFinite(item.duration)&&item.duration>0?time(item.duration):'—'));
    button.onclick=()=>run(async()=>update(await api.play(item.id,ids)));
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
    cover.onclick=()=>run(async()=>update(item.kind==='game'?await api.launchGame(item.id):await api.play(item.id,queueItems.filter(x=>x.kind!=='game').map(x=>x.id))));
    const favorite=element('button','favorite'+(library.favorites.includes(item.id)?' selected':''),library.favorites.includes(item.id)?'♥':'♡');
    favorite.title='Toggle favorite';favorite.setAttribute('aria-label','Toggle favorite for '+item.title);favorite.onclick=()=>run(async()=>update(await api.favorite(item.id)));
    const title=element('h3',null,item.title);title.title=item.path;
    card.append(cover,favorite,title,element('p',null,mediaDetail(item)));return card;
}

function render(){
  const labels={all:'Library',music:'Music',video:'Videos',game:'Games',favorites:'Favorites'};
  $('crumb').textContent=labels[view];$('heading').replaceChildren(document.createTextNode(view==='all'?'Your library':labels[view]),element('span',null,'.'));
  document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===view));
  $('total').textContent=library.items.length;
  $('developer-refresh').hidden=!library.developerRefreshEnabled;
  $('developer-refresh-enabled').checked=!!library.developerRefreshEnabled;
  $('music-track-number-padding').checked=library.musicTrackNumberPadding!==false;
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
  if(view==='music')$('result-count').textContent=albums.length+' '+(albums.length===1?'album':'albums')+' · '+visible.length+' '+(visible.length===1?'track':'tracks');
  grid.replaceChildren(...(view==='music'?albums.map(albumSection):visible.map(item=>mediaCard(item,visible))));
  syncPlayingTracks();
  renderQueue();
}
function renderQueue(){
  $('queue-list').replaceChildren(...library.queue.map((id,i)=>{
    const item=library.items.find(x=>x.id===id);const button=element('button','queue-item'+(i===library.index?' current':''),(i+1)+'. '+(item?.title||'Unavailable file'));
    button.onclick=()=>run(async()=>update(await api.play(id,library.queue)));return button;
  }));
  if(!library.queue.length)$('queue-list').textContent='Play something to start a queue.';
}
async function add(){const buttons=[$('add'),$('empty-add'),$('rescan')];buttons.forEach(b=>b.disabled=true);try{update(await api.addFolders());}finally{buttons.forEach(b=>b.disabled=false);}}
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>setView(b.dataset.view));
$('add').onclick=()=>run(add);
$('empty-add').onclick=()=>run(view==='game'?importSteam:()=>openSettings('library'));
async function importSteam(choose=false){const buttons=[$('steam-import'),$('steam-choose'),$('empty-add')];buttons.forEach(b=>b.disabled=true);try{update(await (choose?api.chooseSteam():api.importSteam()));}finally{buttons.forEach(b=>b.disabled=false);}}
$('steam-import').onclick=()=>run(()=>importSteam());$('steam-choose').onclick=()=>run(()=>importSteam(true));
$('rescan').onclick=()=>run(async()=>{ $('rescan').disabled=true;try{update(await api.scan());notify('Library refreshed.');}finally{$('rescan').disabled=false;}});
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
$('settings-panel').addEventListener('close',()=>$('settings-open').focus());
$('engine').onclick=()=>run(async()=>{$('engine').disabled=true;try{update(await api.chooseEngine());if(library.engine)notify('libmpv connected. Pick something to play.');}finally{$('engine').disabled=false;}});
$('developer-refresh-enabled').onchange=()=>run(async()=>{const checkbox=$('developer-refresh-enabled');checkbox.disabled=true;try{update(await api.setRefreshButton(checkbox.checked));}catch(error){checkbox.checked=!!library.developerRefreshEnabled;throw error;}finally{checkbox.disabled=false;}});
$('music-track-number-padding').onchange=()=>run(async()=>{
  const checkbox=$('music-track-number-padding');checkbox.disabled=true;
  try{update(await api.setTrackNumberPadding(checkbox.checked));}
  catch(error){checkbox.checked=library.musicTrackNumberPadding!==false;throw error;}
  finally{checkbox.disabled=false;}
});
$('developer-refresh').onclick=()=>run(async()=>{$('developer-refresh').disabled=true;try{await api.refreshInterface();}finally{$('developer-refresh').disabled=false;}});
$('developer-tools-open').onclick=()=>run(async()=>{if($('settings-panel').open)$('settings-panel').close();return api.openDevTools();});
$('developer-canvas-open').onclick=()=>run(async()=>{if($('settings-panel').open)$('settings-panel').close();return api.openCanvas();});
$('search').oninput=render;$('sort').onchange=render;
const control=action=>run(async()=>update(await api.control(action)));
for(const [id,action] of Object.entries({previous:'previous',next:'next','show-video':'show',fullscreen:'fullscreen',subtitles:'subtitles',audio:'audio'}))$(id).onclick=()=>control(action);
$('play').onclick=()=>{if(playback.idle && library.current){run(async()=>update(await api.play(library.current,library.queue)));}else if(!library.current){const playable=playableItems(),first=playable[0];if(first)run(async()=>update(await api.play(first.id,playable.map(x=>x.id))));else notify(view==='game'?'Use a game tile to launch it in Steam.':'Add a media folder to get started.');}else control('pause');};
$('seek').onchange=()=>{seekInteracting=false;seekNeedsSnap=true;cancelSeekFrame();return run(()=>api.control('seek',Number($('seek').value)));};
$('volume').onchange=()=>run(()=>api.control('volume',Number($('volume').value)));
$('queue-toggle').onclick=()=>{$('queue-panel').hidden=!$('queue-panel').hidden;};$('close-queue').onclick=()=>{$('queue-panel').hidden=true;};
document.addEventListener('keydown',e=>{if($('settings-panel').open)return;if(['INPUT','SELECT','BUTTON'].includes(document.activeElement.tagName))return;if(e.code==='Space'){e.preventDefault();$('play').click();}if(e.key==='ArrowRight')run(()=>api.control('seek',(playback.position||0)+10));if(e.key==='ArrowLeft')run(()=>api.control('seek',(playback.position||0)-10));if(e.key==='F11'){e.preventDefault();control('fullscreen');}});
api.subscribe('library',update);api.subscribe('notice',notify);
api.subscribe('playback',s=>{
  const changed=library.current!==s.current || library.index!==s.index || library.queue.length!==s.queue.length || library.queue.some((id,i)=>id!==s.queue[i]);
  playback=s;library.current=s.current;library.queue=s.queue;library.index=s.index;
  if(changed){renderQueue();syncPlayingTracks();}
  const item=library.items.find(x=>x.id===s.current);
  $('now-title').textContent=item?.title||'Nothing playing yet';
  $('now-detail').textContent=item?[item.tags?.artist||item.folder,item.tags?.album,item.format].filter(Boolean).join(' · '):'Find something you love.';
  $('now-art').textContent=item?.kind==='video'?'▷':'♫';
  playPauseIcon.setPlaying(!!s.current&&!s.paused&&!s.idle);
  $('elapsed').textContent=time(s.position);$('duration').textContent=time(s.duration);
  updateSeekProgress(s);
  if(document.activeElement!==$('volume'))$('volume').value=s.volume;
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
