
const $=id=>document.getElementById(id);
const api=window.reel;
let library={items:[],folders:[],favorites:[],queue:[],index:-1,positions:{}},view='all',playback={},noticeTimer;
function notify(message){if($('settings-panel').open)$('settings-notice').textContent=message;$('notice').textContent=message;$('notice').hidden=false;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$('notice').hidden=true,9000);}
async function run(fn){try{return await fn();}catch(e){notify(e.message);}}
function time(value){const seconds=Math.max(0,Math.floor(value||0));return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');}
function filtered(){
  const query=$('search').value.toLowerCase().trim();
  return library.items.filter(x=>(view==='all'||(view==='favorites'?library.favorites.includes(x.id):x.kind===view))&&(!query||(x.title+' '+x.folder+' '+x.format).toLowerCase().includes(query))).sort($('sort').value==='recent'?(a,b)=>b.modified-a.modified:(a,b)=>a.title.localeCompare(b.title));
}
function element(tag,className,text){const el=document.createElement(tag);if(className)el.className=className;if(text!==undefined)el.textContent=text;return el;}
function update(data){library={...library,...data};render();if(data.warnings?.length)notify('Some folders or files could not be read: '+data.warnings.slice(0,3).join('; '));}
function setView(next){view=next;render();}
function render(){
  const labels={all:'Library',music:'Music',video:'Videos',game:'Games',favorites:'Favorites'};
  $('crumb').textContent=labels[view];$('heading').replaceChildren(document.createTextNode(view==='all'?'Your library':labels[view]),element('span',null,'.'));
  document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===view));
  $('total').textContent=library.items.length;
  $('developer-refresh').hidden=!library.developerRefreshEnabled;
  $('developer-refresh-enabled').checked=!!library.developerRefreshEnabled;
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
  $('grid').replaceChildren(...visible.map(item=>{
    const card=element('article','card '+item.kind);
    const cover=element('button','cover',item.kind==='game'?'🎮':item.kind==='music'?'♫':'▷');
    const action=item.kind==='game'?'Launch ':'Play ';
    cover.title=action+item.title;cover.setAttribute('aria-label',action+item.title);
    if(item.kind==='game'&&!item.installed){cover.disabled=true;cover.title='Installation incomplete or unavailable';}
    cover.append(element('span','format',item.format));
    cover.onclick=()=>run(async()=>update(item.kind==='game'?await api.launchGame(item.id):await api.play(item.id,visible.filter(x=>x.kind!=='game').map(x=>x.id))));
    const favorite=element('button','favorite'+(library.favorites.includes(item.id)?' selected':''),library.favorites.includes(item.id)?'♥':'♡');
    favorite.title='Toggle favorite';favorite.setAttribute('aria-label','Toggle favorite for '+item.title);favorite.onclick=()=>run(async()=>update(await api.favorite(item.id)));
    const title=element('h3',null,item.title);title.title=item.path;
    card.append(cover,favorite,title,element('p',null,item.kind==='game'?'Steam · '+(item.installed?'Installed':'Unavailable')+' · '+(item.bytes/1073741824).toFixed(1)+' GB':item.folder+' · '+(item.bytes/1048576).toFixed(1)+' MB'));return card;
  }));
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
  for(const name of ['library','developer'])$('settings-'+name).hidden=name!==section;
  document.querySelectorAll('[data-settings-view]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.settingsView===section)));
}
function openSettings(section='library'){$('settings-notice').textContent='';selectSettings(section);if(!$('settings-panel').open)$('settings-panel').showModal();}
$('settings-open').onclick=()=>openSettings();
document.querySelectorAll('[data-settings-view]').forEach(button=>button.onclick=()=>selectSettings(button.dataset.settingsView));
$('settings-close').onclick=()=>$('settings-panel').close();
$('settings-panel').addEventListener('close',()=>$('settings-open').focus());
$('engine').onclick=()=>run(async()=>{$('engine').disabled=true;try{update(await api.chooseEngine());if(library.engine)notify('libmpv connected. Pick something to play.');}finally{$('engine').disabled=false;}});
$('developer-refresh-enabled').onchange=()=>run(async()=>{const checkbox=$('developer-refresh-enabled');checkbox.disabled=true;try{update(await api.setRefreshButton(checkbox.checked));}catch(error){checkbox.checked=!!library.developerRefreshEnabled;throw error;}finally{checkbox.disabled=false;}});
$('developer-refresh').onclick=()=>run(async()=>{$('developer-refresh').disabled=true;try{await api.refreshInterface();}finally{$('developer-refresh').disabled=false;}});
$('developer-tools-open').onclick=()=>run(async()=>{if($('settings-panel').open)$('settings-panel').close();return api.openDevTools();});
$('developer-canvas-open').onclick=()=>run(async()=>{if($('settings-panel').open)$('settings-panel').close();return api.openCanvas();});
$('search').oninput=render;$('sort').onchange=render;
const control=action=>run(async()=>update(await api.control(action)));
for(const [id,action] of Object.entries({previous:'previous',next:'next','show-video':'show',fullscreen:'fullscreen',subtitles:'subtitles',audio:'audio'}))$(id).onclick=()=>control(action);
$('play').onclick=()=>{if(playback.idle && library.current){run(async()=>update(await api.play(library.current,library.queue)));}else if(!library.current){const first=filtered().find(x=>x.kind!=='game');if(first)run(async()=>update(await api.play(first.id,filtered().filter(x=>x.kind!=='game').map(x=>x.id))));else notify(view==='game'?'Use a game tile to launch it in Steam.':'Add a media folder to get started.');}else control('pause');};
$('seek').onchange=()=>run(()=>api.control('seek',Number($('seek').value)));
$('volume').onchange=()=>run(()=>api.control('volume',Number($('volume').value)));
$('queue-toggle').onclick=()=>{$('queue-panel').hidden=!$('queue-panel').hidden;};$('close-queue').onclick=()=>{$('queue-panel').hidden=true;};
document.addEventListener('keydown',e=>{if($('settings-panel').open)return;if(['INPUT','SELECT','BUTTON'].includes(document.activeElement.tagName))return;if(e.code==='Space'){e.preventDefault();$('play').click();}if(e.key==='ArrowRight')run(()=>api.control('seek',(playback.position||0)+10));if(e.key==='ArrowLeft')run(()=>api.control('seek',(playback.position||0)-10));if(e.key==='F11'){e.preventDefault();control('fullscreen');}});
api.subscribe('library',update);api.subscribe('notice',notify);
api.subscribe('playback',s=>{
  const changed=library.current!==s.current || library.index!==s.index || library.queue.length!==s.queue.length || library.queue.some((id,i)=>id!==s.queue[i]);
  playback=s;library.current=s.current;library.queue=s.queue;library.index=s.index;
  if(changed)renderQueue();
  const item=library.items.find(x=>x.id===s.current);
  $('now-title').textContent=item?.title||'Nothing playing yet';
  $('now-detail').textContent=item?item.folder+' · '+item.format:'Find something you love.';
  $('now-art').textContent=item?.kind==='video'?'▷':'♫';
  $('play').textContent=s.paused||s.idle?'▶':'Ⅱ';
  $('elapsed').textContent=time(s.position);$('duration').textContent=time(s.duration);
  if(document.activeElement!==$('seek')){$('seek').max=s.duration||1;$('seek').value=s.position;}
  if(document.activeElement!==$('volume'))$('volume').value=s.volume;
});
run(async()=>update(await api.library()));

function updateWindowState(state){
  if(!state)return;
  const maximized=state.maximized,button=$('window-maximize');
  button.textContent=maximized?'❐':'□';
  button.title=maximized?'Restore':'Maximize';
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
