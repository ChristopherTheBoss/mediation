
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
function loadRenderer(window){
  window.eval(fs.readFileSync(path.join(__dirname,'../src/media-seek.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/waveform-seek.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/cover-palette.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/tag-artwork.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/tag-editor.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/batch-tag-editor.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../node_modules/animejs/dist/bundles/anime.umd.min.js'),'utf8'));
  window.anime.engine.useDefaultMainLoop=false;
  window.eval(fs.readFileSync(path.join(__dirname,'../src/play-pause.js'),'utf8'));
  let icon;const create=window.createPlayPauseIcon;
  window.createPlayPauseIcon=button=>(icon=create(button));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/grid-reflow.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/search-transition.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/playback-shortcuts.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/renderer.js'),'utf8'));
  return icon;
}

test('untracked music initiates batch review without writes, and Music settings reopen all files',async t=>{
  const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),{runScripts:'outside-only',pretendToBeVisual:true,url:'https://mumedia.local/'});t.after(()=>dom.window.close());
  const {window:w}=dom,doc=w.document;
  for(const dialog of doc.querySelectorAll('dialog')){dialog.showModal=()=>dialog.setAttribute('open','');dialog.close=()=>{dialog.removeAttribute('open');dialog.dispatchEvent(new w.Event('close'));};}
  const data={items:[{id:'a',kind:'music',title:'Review me',format:'FLAC',folder:'Music',path:'C:\\Music\\a.flac',bytes:100,tags:{title:'Review me'},tagging:{status:'untracked',engineVersion:'0.2.0'}},{id:'b',kind:'music',title:'Already processed',format:'FLAC',folder:'Music',path:'C:\\Music\\b.flac',bytes:100,tags:{title:'Already processed'},tagging:{status:'current',engineVersion:'0.2.0'}}],folders:['C:\\Music'],favorites:[],positions:{},queue:[],index:-1};
  let writes=0;w.reel={library:async()=>data,subscribe:()=>{},saveTags:async()=>{writes++;return data;}};loadRenderer(w);
  await new Promise(resolve=>setTimeout(resolve,400));assert.equal(doc.querySelector('#batch-tags').open,true);assert.equal(doc.querySelectorAll('.batch-tag-file').length,1);assert.equal(writes,0);
  doc.querySelector('#batch-tags-close').click();doc.querySelector('#settings-open').click();doc.querySelector('#settings-music-link').click();assert.match(doc.querySelector('#music-tag-review-status').textContent,/1 music files/);
  doc.querySelector('#music-batch-tags').click();assert.equal(doc.querySelector('#settings-panel').open,false);assert.equal(doc.querySelector('#batch-tags').open,true);assert.equal(doc.querySelectorAll('.batch-tag-file').length,2);assert.equal(writes,0);
});

test('renderer imports a library, searches, favorites, starts queue and updates playback controls',async()=>{
  const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),{runScripts:'outside-only',pretendToBeVisual:true,url:'https://reel.local/'});
  const {window}=dom;
  const data={items:[{id:'a',title:'Morning light',folder:'Album',kind:'music',format:'FLAC',bytes:1024,path:'C:\\Music\\a.flac',modified:1},{id:'b',title:'Evening film',folder:'Movies',kind:'video',format:'MKV',bytes:2048,path:'C:\\Movies\\b.mkv',modified:2}],folders:['C:\\Media'],favorites:[],positions:{},queue:[],index:-1,engine:false,engineAvailable:true};
  const listeners={};const calls=[];let canvasOpened=false,designerOpened=false;
  window.reel={openAnimationDesigner:async()=>{designerOpened=true;},openCanvas:async()=>{canvasOpened=true;},library:async()=>structuredClone(data),subscribe:(name,fn)=>listeners[name]=fn,
    play:async(id,ids)=>{calls.push([id,ids]);return {...data,current:id,queue:ids,index:ids.indexOf(id)};},
    favorite:async id=>({...data,favorites:[id]}),control:async()=>data,addFolders:async()=>data,scan:async()=>data,chooseEngine:async()=>({...data,engine:true}),removeFolder:async()=>data};
  const playIcon=loadRenderer(window);
  assert.ok(Array.isArray(window.paletteTweaks.default));
  assert.equal(typeof window.paletteTweaks.apply,'function');
  assert.equal(typeof window.paletteTweaks.reset,'function');
  const flush=()=>new Promise(r=>setImmediate(r));
  await flush();
  const document=window.document;
  assert.equal(document.querySelector('#engine-status').textContent,'libmpv · ready');
  listeners.library({engine:true});assert.equal(document.querySelector('#engine-status').textContent,'libmpv · connected');
  listeners.library({engine:false,engineAvailable:false});assert.equal(document.querySelector('#engine-status').textContent,'libmpv · setup needed');
  listeners.library({engineAvailable:true});
  assert.equal(document.querySelectorAll('.card').length,2);
  const search=document.querySelector('#search');search.value='morning';search.dispatchEvent(new window.Event('input'));
  assert.equal(document.querySelectorAll('.card').length,1);
  document.querySelector('.favorite').click();await flush();
  assert.ok(document.querySelector('.favorite').classList.contains('selected'));
  document.querySelector('.cover').click();await flush();
  assert.deepEqual(calls,[['a',['a']]]);
  assert.equal(document.querySelector('#play').getAttribute('aria-label'),'Play');
  const paths=[...document.querySelectorAll('#play path')];
  const tick={position:15,duration:125,paused:false,volume:60,idle:false,current:'a',queue:['a','b'],index:0};
  listeners.playback(tick);
  assert.equal(document.querySelector('#play').getAttribute('aria-label'),'Pause');
  playIcon.timeline.pause().seek(120);
  listeners.playback({...tick,position:16});
  assert.equal(playIcon.timeline.currentTime,120,'progress must not restart the icon');
  listeners.playback({...tick,paused:true});
  assert.equal(document.querySelector('#play').getAttribute('aria-label'),'Play');
  listeners.playback({...tick,current:null,idle:true});
  assert.equal(document.querySelector('#play').dataset.playbackState,'paused');
  assert.deepEqual([...document.querySelectorAll('#play path')],paths);
  listeners.playback(tick);
  assert.equal(document.querySelector('#now-title').textContent,'Morning light');
  assert.equal(document.querySelector('#elapsed').textContent,'0:15');
  assert.equal(document.querySelector('#duration').textContent,'2:05');
  assert.equal(document.querySelectorAll('.queue-item').length,2);
  document.querySelector('#queue-toggle').click();assert.equal(document.querySelector('#queue-panel').hidden,false);
  listeners.notice('Playback unavailable');assert.equal(document.querySelector('#notice').textContent,'Playback unavailable');
  document.querySelector('#developer-canvas-open').click();await flush();assert.equal(canvasOpened,true);
  const designer=document.querySelector('#developer-designer-open');
  assert.equal(designer.closest('section').id,'settings-developer');assert.equal(designer.textContent,'Animation Designer');
  designer.click();await flush();assert.equal(designerOpened,true);
  let refreshes=0,restarts=0;
  window.reel.refreshInterface=async()=>{refreshes++;};
  window.reel.restartApplication=async()=>{restarts++;};
  const refresh=document.querySelector('#developer-refresh');
  refresh.click();await flush();assert.equal(refreshes,1);assert.equal(restarts,0);
  const right=new window.MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2});
  refresh.dispatchEvent(right);await flush();assert.equal(right.defaultPrevented,false);assert.equal(restarts,0);
  const ctrlRight=new window.MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,ctrlKey:true});
  refresh.dispatchEvent(ctrlRight);assert.equal(ctrlRight.defaultPrevented,true);assert.equal(refresh.disabled,true);
  await flush();assert.equal(restarts,1);assert.equal(refreshes,1);assert.equal(refresh.disabled,false);
  refresh.dispatchEvent(new window.MouseEvent('click',{bubbles:true,button:0,ctrlKey:true}));
  await flush();assert.equal(refreshes,2);assert.equal(restarts,1,'Ctrl + left-click still only refreshes');
  dom.window.close();
});

test('Games view imports, searches, favorites and launches separately from media queues',async t=>{
 const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),{runScripts:'outside-only',pretendToBeVisual:true,url:'https://mumedia.local/'});
 t.after(()=>dom.window.close());
 const {window}=dom,document=window.document;
 let data={items:[
  {id:'song',title:'Z Music',folder:'Album',kind:'music',format:'FLAC',bytes:1024,path:'C:\\Music\\song.flac',modified:1},
  {id:'steam:100',appid:'100',title:'A Game',folder:'Steam',kind:'game',format:'STEAM',bytes:1073741824,path:'D:\\SteamLibrary\\steamapps\\common\\Game',modified:2,installed:true},
  {id:'steam:200',appid:'200',title:'B Partial',folder:'Steam',kind:'game',format:'STEAM',bytes:0,path:'D:\\SteamLibrary\\steamapps\\common\\Partial',modified:3,installed:false}
 ],folders:[],favorites:[],positions:{},queue:[],index:-1,engine:false};
 const played=[],launched=[];let imports=0,choices=0;
 window.reel={library:async()=>structuredClone(data),subscribe:()=>{},openCanvas:async()=>{},
  play:async(id,ids)=>{played.push([id,...ids]);return data;},
  launchGame:async id=>{launched.push(id);return data;},
  favorite:async id=>{data={...data,favorites:[id]};return data;},
  importSteam:async()=>{imports++;return data;},chooseSteam:async()=>{choices++;return data;},
  addFolders:async()=>data,scan:async()=>data,chooseEngine:async()=>data,removeFolder:async()=>data,control:async()=>data};
 loadRenderer(window);
 const flush=()=>new Promise(resolve=>setImmediate(resolve));await flush();
 assert.equal(document.querySelector('#game-count').textContent,'2');
 document.querySelector('.card.music .cover').click();await flush();assert.deepEqual(played,[['song','song']]);
 document.querySelector('.nav[data-view="game"]').click();
 assert.equal(document.querySelector('#crumb').textContent,'Games');assert.equal(document.querySelectorAll('.card').length,2);
 assert.equal(document.querySelector('#steam-import').hidden,false);
 assert.equal(document.querySelectorAll('.card .cover:disabled').length,1);
 document.querySelector('.cover:not(:disabled)').click();await flush();assert.deepEqual(launched,['steam:100']);assert.equal(played.length,1);
 document.querySelector('.favorite').click();await flush();assert.ok(document.querySelector('.favorite').classList.contains('selected'));
 const search=document.querySelector('#search');search.value='A Game';search.dispatchEvent(new window.Event('input'));assert.equal(document.querySelectorAll('.card').length,1);
 document.querySelector('#steam-import').click();await flush();assert.equal(imports,1);
 document.querySelector('#steam-choose').click();await flush();assert.equal(choices,1);
});

async function albumFixture(t,items,{font,magicAction}={}){
  const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),{runScripts:'outside-only',pretendToBeVisual:true,url:'https://mumedia.local/'});
  t.after(()=>dom.window.close());
  const {window}=dom,document=window.document,listeners={},played=[];
  if(font)window.localStorage.setItem('mumedia.developer.interfaceFont',font);
  if(magicAction)window.localStorage.setItem('mumedia.developer.magicAction',magicAction);
  let data={items,folders:[],favorites:[],positions:{},queue:[],index:-1,engineAvailable:true};
  window.reel={library:async()=>structuredClone(data),subscribe:(name,fn)=>listeners[name]=fn,
    play:async(id,ids)=>{played.push([id,[...ids]]);data={...data,current:id,queue:ids,index:ids.indexOf(id)};return data;},
    favorite:async id=>{data={...data,favorites:data.favorites.includes(id)?data.favorites.filter(x=>x!==id):[...data.favorites,id]};return data;},control:async()=>data,
    setTrackNumberPadding:async enabled=>{data={...data,musicTrackNumberPadding:enabled};return data;}};
  loadRenderer(window);
  const flush=()=>new Promise(resolve=>setImmediate(resolve));await flush();
  document.querySelector('.nav[data-view="music"]').click();
  return {window,document,listeners,played,flush};
}

test('the volume cone fills completely at maximum and its circular knob grows with live volume changes',async t=>{
  const f=await albumFixture(t,[song('one','First')]),{window,document,listeners}=f;
  const input=document.querySelector('#volume-control'),track=document.querySelector('#volume-meter-track'),fill=document.querySelector('#volume-meter-fill'),knob=document.querySelector('#volume-meter-knob'),calls=[];
  window.reel.control=async(...args)=>{calls.push(args);return {};};
  const set=value=>{input.value=String(value);input.dispatchEvent(new window.Event('input',{bubbles:true}));};
  const radius=()=>Number(knob.getAttribute('r'));
  assert.equal(fill.getAttribute('d'),track.getAttribute('d'),'100% must use the exact complete track shape');
  assert.match(track.getAttribute('d'),/^M 0 /,'the cone starts at the left edge of the SVG');
  set(20);const quietRadius=radius();set(80);assert.ok(radius()>quietRadius);assert.ok(radius()>0);assert.equal(knob.tagName,'circle');
  set(0);assert.equal(fill.getAttribute('d'),'');assert.ok(radius()>0,'mute retains a small visible handle');assert.equal(Number(knob.getAttribute('cx')),0);
  set(100);assert.equal(fill.getAttribute('d'),track.getAttribute('d'));assert.deepEqual(calls,[['volume',20],['volume',80],['volume',0],['volume',100]]);
  assert.equal(Number(knob.getAttribute('cx'))+radius(),100,'the full-volume cap reaches the SVG’s right edge');
  const state={current:'one',queue:['one'],index:0,paused:false,idle:false,position:1,duration:90,volume:35};listeners.playback(state);assert.equal(input.value,'35');const engineFill=fill.getAttribute('d');
  input.focus();set(70);const draggingFill=fill.getAttribute('d');listeners.playback({...state,volume:10});assert.equal(input.value,'70');assert.equal(fill.getAttribute('d'),draggingFill);
  input.blur();listeners.playback(state);assert.equal(input.value,'35');assert.equal(fill.getAttribute('d'),engineFill);assert.equal(fill.getAttribute('d').includes('NaN'),false);
});

test('Space toggles playback from focused buttons and Settings, while text editing stays untouched',async t=>{
  const f=await albumFixture(t,[song('one','First')]);let toggles=0;
  f.window.reel.control=async action=>{assert.equal(action,'pause');toggles++;return {};};
  f.listeners.playback({current:'one',queue:['one'],index:0,paused:false,idle:false,position:1,duration:90,volume:70});
  const key=(target,options={})=>{
    const event=new f.window.KeyboardEvent('keydown',{key:' ',code:'Space',bubbles:true,cancelable:true,...options});
    target.dispatchEvent(event);return event;
  };
  const button=f.document.querySelector('[data-view="music"]');button.focus();
  assert.equal(key(button).defaultPrevented,true);await f.flush();assert.equal(toggles,1);
  key(button,{repeat:true});await f.flush();assert.equal(toggles,1);
  f.document.querySelector('#settings-panel').setAttribute('open','');
  const close=f.document.querySelector('#settings-close');close.focus();key(close);await f.flush();assert.equal(toggles,2);
  for(const target of [f.document.querySelector('#search'),f.document.body.appendChild(f.document.createElement('textarea'))]){
    target.focus();assert.equal(key(target).defaultPrevented,false);
  }
  const editor=f.document.body.appendChild(f.document.createElement('code'));editor.setAttribute('contenteditable','plaintext-only');editor.tabIndex=0;editor.focus();
  assert.equal(key(editor).defaultPrevented,false);await f.flush();assert.equal(toggles,2);
  f.listeners['playback-shortcut']();await f.flush();assert.equal(toggles,3,'developer-window shortcut uses the same play action');
});

test('Developer sRGB preference saves while playback continues and reports the active versus pending mode',async t=>{
  const f=await albumFixture(t,[song('one','First')]),checkbox=f.document.getElementById('developer-force-srgb');
  const status=f.document.getElementById('developer-force-srgb-status'),saved=[];
  assert.equal(checkbox.closest('section').id,'settings-developer');assert.equal(checkbox.checked,true);
  f.listeners.playback({current:'one',queue:['one'],index:0,paused:false,idle:false,position:1,duration:90,volume:70});
  f.window.reel.setForceSrgb=async enabled=>{saved.push(enabled);return {forceSrgbEnabled:enabled,forceSrgbActive:true};};
  checkbox.click();assert.equal(checkbox.disabled,true);await f.flush();
  assert.deepEqual(saved,[false]);assert.equal(checkbox.checked,false);assert.equal(checkbox.disabled,false);
  assert.match(status.textContent,/Restart required/);assert.match(status.textContent,/Current output: forced sRGB/);
  assert.equal(f.document.getElementById('play').dataset.playbackState,'playing');assert.equal(f.played.length,0);
  checkbox.click();await f.flush();assert.deepEqual(saved,[false,true]);assert.equal(checkbox.checked,true);
  assert.doesNotMatch(status.textContent,/Restart required/,'returning to the current mode cancels the pending restart');
  f.listeners.library({forceSrgbEnabled:false,forceSrgbActive:false});
  assert.equal(checkbox.checked,false);assert.match(status.textContent,/automatic display color management/);
  assert.doesNotMatch(status.textContent,/Restart required/);
});

test('a failed sRGB preference save restores the checkbox and reports the error',async t=>{
  const f=await albumFixture(t,[]),checkbox=f.document.getElementById('developer-force-srgb');
  f.window.reel.setForceSrgb=async()=>{throw new Error('Unable to save display preference');};
  checkbox.click();await f.flush();
  assert.equal(checkbox.checked,true);assert.equal(checkbox.disabled,false);
  assert.match(f.document.getElementById('notice').textContent,/Unable to save display preference/);
  assert.doesNotMatch(f.document.getElementById('developer-force-srgb-status').textContent,/Restart required/);
});

test('Music side/disc delay saves seconds as milliseconds and restores the last value on failure',async t=>{
  const f=await albumFixture(t,[]),input=f.document.getElementById('music-media-break'),saved=[];
  assert.equal(input.closest('section').id,'settings-music');assert.equal(input.value,'3');assert.equal(input.max,'60');
  f.window.reel.setMediaBreak=async value=>{saved.push(value);return {musicMediaBreakMs:value};};
  input.value='4.5';input.dispatchEvent(new f.window.Event('change'));assert.equal(input.disabled,true);await f.flush();
  assert.deepEqual(saved,[4500]);assert.equal(input.value,'4.5');assert.equal(input.disabled,false);
  input.value='0';input.dispatchEvent(new f.window.Event('change'));await f.flush();assert.deepEqual(saved,[4500,0]);
  f.window.reel.setMediaBreak=async()=>{throw new Error('Save failed');};
  input.value='7';input.dispatchEvent(new f.window.Event('change'));await f.flush();assert.equal(input.value,'0');assert.equal(input.disabled,false);
  assert.match(f.document.getElementById('notice').textContent,/Save failed/);
  input.value='61';input.dispatchEvent(new f.window.Event('change'));await f.flush();assert.equal(input.value,'0');
  assert.match(f.document.getElementById('notice').textContent,/between 0 and 60/);
});

test('Play during a side/disc pause skips the wait instead of restarting the ended track',async t=>{
  const f=await albumFixture(t,[song('one','First'),song('two','Second')]),controls=[];
  f.window.reel.control=async action=>{controls.push(action);return {};};
  f.listeners.playback({current:'one',queue:['one','two'],index:0,paused:false,idle:true,position:90,duration:90,volume:70,intermission:{kind:'side',label:'Side B',until:Date.now()+3000,next:1}});
  assert.match(f.document.getElementById('now-detail').textContent,/Changing to Side B/);
  f.document.getElementById('play').click();await f.flush();assert.deepEqual(controls,['pause']);assert.equal(f.played.length,0);
});

test('vinyl sides retain their own track order and explicitly named side folders form one album',async t=>{
  const tracks=[
    {...song('b1','B first'),path:'C:/Music/Record/Side B/1.flac',folder:'Side B',tags:{vinylSide:'B',trackNumber:1}},
    {...song('a2','A second'),path:'C:/Music/Record/Side A/2.flac',folder:'Side A',tags:{vinylSide:'A',trackNumber:2}},
    {...song('a1','A first'),path:'C:/Music/Record/Side A/1.flac',folder:'Side A',tags:{vinylSide:'A',trackNumber:1}}
  ];
  const f=await albumFixture(t,tracks);
  assert.equal(f.document.querySelectorAll('.album-group').length,1);assert.equal(f.document.querySelector('.album-title').textContent,'Record');
  f.document.querySelector('.album-open').click();await f.flush();assert.deepEqual(f.played[0],['a1',['a1','a2','b1']]);
  rightClick(f.window,f.document.querySelector('.album-open'));
  assert.deepEqual([...f.document.querySelectorAll('.album-disc')].map(node=>node.textContent),['Side A','Side B']);
});
function rightClick(window,node){
  node.dispatchEvent(new window.MouseEvent('pointerdown',{button:2,bubbles:true}));
  node.dispatchEvent(new window.MouseEvent('pointerup',{button:2,bubbles:true}));
}
function song(id,title,tags={},extra={}){
  return {id,title,tags,path:'C:\\Music\\'+id+'.flac',folder:'Music',kind:'music',format:'FLAC',bytes:1024,modified:1,duration:90,...extra};
}

test('Music groups by album artist, orders discs/tracks, and plays an album queue',async t=>{
  const f=await albumFixture(t,[
    song('ten','A final track',{album:'Shared Album',albumArtist:'Various Artists',artist:'Singer A',trackNumber:10,discNumber:1}),
    song('disc2','B second disc',{album:'Shared Album',albumArtist:'Various Artists',artist:'Singer C',trackNumber:1,discNumber:2},{path:'D:\\Albums\\Disc 2\\song.flac'}),
    song('two','Z opening track',{album:'Shared Album',albumArtist:'Various Artists',artist:'Singer B',trackNumber:2,discNumber:1,year:2004,genre:'Electronic'}),
    song('other','Another release',{album:'Shared Album',albumArtist:'Different Artist',artist:'Singer B',trackNumber:1})
  ]);
  assert.equal(f.document.querySelectorAll('.album-group').length,2);
  const group=[...f.document.querySelectorAll('.album-group')].find(g=>g.querySelector('.album-detail').textContent.includes('Various Artists'));
  assert.deepEqual([...group.querySelectorAll('.album-track')].map(r=>r.dataset.mediaId),['two','ten','disc2']);
  assert.deepEqual([...group.querySelectorAll('.album-disc')].map(n=>n.textContent),['Disc 1','Disc 2']);
  assert.ok(group.querySelector('.album-detail').textContent.includes('2004'));
  assert.equal(f.document.querySelector('#result-count').textContent,'2 albums · 4 tracks');
  group.querySelector('.album-open').click();await f.flush();
  assert.deepEqual(f.played.at(-1),['two',['two','ten','disc2']]);
  const row=f.document.querySelector('[data-media-id="ten"]');
  row.querySelector('.track-play').click();await f.flush();
  assert.deepEqual(f.played.at(-1),['ten',['two','ten','disc2']]);
  assert.equal(f.document.querySelectorAll('.album-track.current').length,1);
  assert.equal(f.document.querySelector('.album-track.current').dataset.mediaId,'ten');
  f.document.querySelector('[data-media-id="ten"] .track-favorite').click();await f.flush();
  assert.equal(f.document.querySelector('[data-media-id="ten"] .track-favorite').getAttribute('aria-pressed'),'true');
  f.listeners.playback({current:'disc2',index:2,queue:['two','ten','disc2'],position:1,duration:90,paused:false,volume:80});
  assert.equal(f.document.querySelector('.album-track.current').dataset.mediaId,'disc2');
  assert.equal(f.document.querySelector('#now-detail').textContent,'Singer C · Shared Album · FLAC');
});

test('tag search finds albums, artists and genres while rendering tag text safely',async t=>{
  const title='Été <img src=x onerror=alert(1)>';
  const f=await albumFixture(t,[
    song('a',title,{album:'Safe Album',albumArtist:'Group Name',artist:'Performer',genre:'Ambient',trackNumber:1}),
    song('b','Other',{album:'Different Album',artist:'Someone else'})
  ]);
  const search=f.document.querySelector('#search');
  for(const query of ['group name','ambient','safe album','été']){
    search.value=query;search.dispatchEvent(new f.window.Event('input'));
    assert.equal(f.document.querySelectorAll('.album-track').length,1,query);
    assert.equal(f.document.querySelector('.track-title').textContent,title);
    assert.equal(f.document.querySelectorAll('.album-group img').length,0);
  }
  f.document.querySelector('.track-play').click();await f.flush();
  assert.deepEqual(f.played.at(-1),['a',['a']]);
  search.value='nothing matches';search.dispatchEvent(new f.window.Event('input'));
  assert.equal(f.document.querySelectorAll('.album-group').length,0);assert.equal(f.document.querySelector('#empty').hidden,false);
});

test('untagged folders stay separate and album sorting does not change track order',async t=>{
  const f=await albumFixture(t,[
    song('old','Old song',{}, {path:'C:\\Archive\\Music\\Old.flac',folder:'Music',modified:1,duration:null}),
    song('new','New song',{}, {path:'D:\\New\\Music\\New.flac',folder:'Music',modified:20,duration:null})
  ]);
  assert.equal(f.document.querySelectorAll('.album-group').length,2);
  const sort=f.document.querySelector('#sort');sort.value='recent';sort.dispatchEvent(new f.window.Event('change'));
  assert.equal(f.document.querySelector('.album-track').dataset.mediaId,'new');
  assert.equal(f.document.querySelector('.track-duration').textContent,'—');
  f.document.querySelector('.nav[data-view="all"]').click();
  assert.equal(f.document.querySelector('#grid').classList.contains('album-groups'),false);
  assert.equal(f.document.querySelectorAll('.card.music').length,2);
});

test('Music starts from album track order through the main play button',async t=>{
  const f=await albumFixture(t,[
    song('last','A last song',{album:'An Album',artist:'Artist',trackNumber:10}),
    song('first','Z first song',{album:'An Album',artist:'Artist',trackNumber:2})
  ]);
  f.document.querySelector('#play').click();await f.flush();
  assert.deepEqual(f.played.at(-1),['first',['first','last']]);
});

test('track padding expands past 100 and dims only generated zeros across disc resets',async t=>{
  const f=await albumFixture(t,[
    song('two','Second',{album:'Long Album',artist:'Artist',trackNumber:2,discNumber:1}),
    song('hundred','Hundredth',{album:'Long Album',artist:'Artist',trackNumber:100,discNumber:1}),
    song('disc2','Next disc',{album:'Long Album',artist:'Artist',trackNumber:1,discNumber:2}),
    song('ordinary','Only track',{album:'Short Album',artist:'Artist',trackNumber:7})
  ]);
  const labels=id=>f.document.querySelector('[data-media-id="'+id+'"] .track-number');
  assert.equal(labels('two').textContent,'002');
  assert.equal(labels('two').querySelector('.padding-zero').textContent,'00');
  assert.equal(labels('hundred').textContent,'100');
  assert.equal(labels('hundred').querySelector('.padding-zero'),null);
  assert.equal(labels('disc2').textContent,'001');
  assert.equal(labels('disc2').querySelector('.padding-zero').textContent,'00');
  assert.equal(labels('ordinary').textContent,'7');
  assert.equal(labels('ordinary').querySelector('.padding-zero'),null);
  assert.equal(labels('two').lastChild.nodeType,3);
  assert.equal(labels('two').lastChild.textContent,'2');
  assert.equal(labels('two').querySelector('.padding-zero').getAttribute('aria-hidden'),'true');
});

test('Music settings toggle zero padding immediately without restarting the album queue',async t=>{
  const f=await albumFixture(t,[
    song('one','First',{album:'Album',artist:'Artist',trackNumber:1}),
    song('ten','Last',{album:'Album',artist:'Artist',trackNumber:10})
  ]);
  const dialog=f.document.querySelector('#settings-panel');
  dialog.showModal=()=>dialog.setAttribute('open','');
  f.document.querySelector('.track-play').click();await f.flush();
  assert.equal(f.played.length,1);
  f.document.querySelector('#settings-open').click();
  f.document.querySelector('#settings-music-link').click();
  assert.equal(dialog.open,true);
  assert.equal(f.document.querySelector('#settings-music').hidden,false);
  assert.equal(f.document.querySelector('#settings-library').hidden,true);
  assert.equal(f.document.querySelector('#settings-developer').hidden,true);
  assert.equal(f.document.querySelector('#settings-music-link').getAttribute('aria-pressed'),'true');
  f.document.querySelector('#settings-theme-link').click();
  assert.equal(f.document.querySelector('#settings-theme').hidden,false);
  assert.equal(f.document.querySelector('#settings-music').hidden,true);
  assert.equal(f.document.querySelector('#settings-theme-link').getAttribute('aria-pressed'),'true');
  f.document.querySelector('#settings-donation-link').click();
  assert.equal(f.document.querySelector('#settings-donation').hidden,false);
  assert.equal(f.document.querySelector('#settings-theme').hidden,true);
  assert.equal(f.document.querySelector('#settings-donation-link').getAttribute('aria-pressed'),'true');
  f.document.querySelector('#settings-music-link').click();
  assert.equal(f.document.querySelector('#settings-donation').hidden,true);
  assert.equal(f.document.querySelector('#settings-theme').hidden,true);
  const checkbox=f.document.querySelector('#music-track-number-padding');
  assert.equal(checkbox.checked,true);
  assert.deepEqual([...f.document.querySelectorAll('.track-number')].map(n=>n.textContent),['01','10']);
  checkbox.click();assert.equal(checkbox.disabled,true);await f.flush();
  assert.equal(checkbox.checked,false);assert.equal(checkbox.disabled,false);
  assert.deepEqual([...f.document.querySelectorAll('.track-number')].map(n=>n.textContent),['1','10']);
  assert.equal(f.document.querySelectorAll('.padding-zero').length,0);
  assert.equal(f.played.length,1);assert.equal(f.document.querySelector('.album-track.current').dataset.mediaId,'one');
  checkbox.click();await f.flush();
  assert.equal(checkbox.checked,true);assert.equal(f.document.querySelector('.padding-zero').textContent,'0');
  f.listeners.library({musicTrackNumberPadding:false});
  assert.equal(checkbox.checked,false);assert.equal(f.document.querySelectorAll('.padding-zero').length,0);
});

test('a failed music preference save restores the checkbox and reports the error',async t=>{
  const f=await albumFixture(t,[
    song('one','First',{album:'Album',artist:'Artist',trackNumber:1}),
    song('ten','Last',{album:'Album',artist:'Artist',trackNumber:10})
  ]);
  const dialog=f.document.querySelector('#settings-panel');dialog.showModal=()=>dialog.setAttribute('open','');
  f.document.querySelector('#settings-open').click();f.document.querySelector('#settings-music-link').click();
  f.window.reel.setTrackNumberPadding=async()=>{throw Error('Unable to save music preference')};
  const checkbox=f.document.querySelector('#music-track-number-padding');
  checkbox.click();await f.flush();
  assert.equal(checkbox.checked,true);assert.equal(checkbox.disabled,false);
  assert.equal(f.document.querySelector('.padding-zero').textContent,'0');
  assert.equal(f.document.querySelector('#settings-notice').textContent,'Unable to save music preference');
});

async function progressFixture(t){
  const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),{runScripts:'outside-only',pretendToBeVisual:true,url:'https://mumedia.local/'});t.after(()=>dom.window.close());
  const {window}=dom,listeners={},calls=[],data={items:[],folders:[],favorites:[],positions:{},queue:['a'],index:0,current:'a',engine:true};
  window.reel={library:async()=>structuredClone(data),subscribe:(name,fn)=>listeners[name]=fn,control:async(...args)=>{calls.push(args);return data;}};
  loadRenderer(window);await new Promise(resolve=>setImmediate(resolve));
  let now=0,id=0;const frames=new Map();Object.defineProperty(window.performance,'now',{value:()=>now});
  window.requestAnimationFrame=fn=>{frames.set(++id,fn);return id;};window.cancelAnimationFrame=id=>frames.delete(id);
  const tick=overrides=>listeners.playback({position:1,duration:3,current:'a',index:0,queue:['a'],paused:false,idle:false,volume:75,...overrides});
  function advance(ms){now+=ms;const pending=[...frames.values()];frames.clear();for(const draw of pending)draw(now);}
  return {window,tick,advance,frames,calls,input:window.document.querySelector('#seek')};
}
test('full-width playhead interpolates short-media updates without 0.1-second rounding or running beyond the engine',async t=>{
  const f=await progressFixture(t);assert.equal(f.input.step,'any');f.tick();assert.equal(Number(f.input.value),1);
  f.advance(200);f.tick({position:1.2});assert.equal(Number(f.input.value),1);
  f.advance(50);assert.ok(Math.abs(Number(f.input.value)-1.05)<1e-8);
  f.advance(50);assert.ok(Math.abs(Number(f.input.value)-1.1)<1e-8);
  f.advance(100);assert.equal(Number(f.input.value),1.2);f.advance(1000);assert.equal(Number(f.input.value),1.2);assert.equal(f.frames.size,0);
});
test('playhead snaps and cancels old animation on pause, rewind, track switch and duration changes',async t=>{
  const f=await progressFixture(t);f.tick();f.advance(200);f.tick({position:1.2});f.advance(50);
  f.tick({position:1.17,paused:true});assert.equal(Number(f.input.value),1.17);assert.equal(f.frames.size,0);
  f.advance(200);f.tick({position:1.17});assert.equal(Number(f.input.value),1.17);
  f.advance(200);f.tick({position:.3});assert.equal(Number(f.input.value),.3);
  f.tick({current:'b',position:0,duration:6,queue:['b']});assert.equal(Number(f.input.value),0);assert.equal(Number(f.input.max),6);
  f.tick({current:'b',position:.1,duration:8,queue:['b']});assert.equal(Number(f.input.value),.1);assert.equal(Number(f.input.max),8);
});
test('scrubbing is never overwritten and normal animation resumes even while media-seek retains focus',async t=>{
  const f=await progressFixture(t);f.tick();f.input.focus();
  f.input.dispatchEvent(new f.window.Event('pointerdown'));f.input.value=2;f.input.dispatchEvent(new f.window.Event('input'));
  f.advance(200);f.tick({position:1.2});f.advance(100);assert.equal(Number(f.input.value),2);assert.equal(f.frames.size,0);
  f.input.dispatchEvent(new f.window.Event('change'));assert.deepEqual(f.calls,[['seek',2]]);
  f.tick({position:2});assert.equal(Number(f.input.value),2);
  f.advance(200);f.tick({position:2.2});f.advance(100);assert.ok(Math.abs(Number(f.input.value)-2.1)<1e-8);
  assert.equal(f.window.document.activeElement,f.input);
});

test('switching media during a captured drag cancels the old seek instead of seeking the new track',async t=>{
  const f=await progressFixture(t);f.tick();
  f.input.shadowRoot.querySelector('.rail').getBoundingClientRect=()=>({left:0,width:100});
  const pointer=type=>{const event=new f.window.MouseEvent(type,{button:0,clientX:70,bubbles:true,cancelable:true});Object.defineProperty(event,'pointerId',{value:1});return event;};
  f.input.dispatchEvent(pointer('pointerdown'));assert.ok(Number(f.input.value)>2);
  f.tick({current:'b',position:0,duration:6,queue:['b']});assert.equal(Number(f.input.value),0);
  f.window.dispatchEvent(pointer('pointerup'));assert.deepEqual(f.calls,[]);
});

test('album covers are shared across tracks and playback ticks, and a late result cannot replace idle artwork',async t=>{
  const f=await albumFixture(t,[song('a','First',{album:'Album',albumArtist:'Artist'}),song('b','Second',{album:'Album',albumArtist:'Artist'})]);
  const images=[],create=f.document.createElement.bind(f.document);f.document.createElement=(name,...args)=>{const el=create(name,...args);if(name==='img')images.push(el);return el;};
  let reads=0;f.window.reel.artwork=async()=>{reads++;return {url:'mumedia-art://cover/'+('a'.repeat(64))};};
  f.document.querySelector('.nav[data-view="music"]').click();
  const state={position:1,duration:90,current:'a',queue:['a','b'],index:0,paused:false,idle:false,volume:75};
  f.listeners.playback(state);f.listeners.playback({...state,current:null,idle:true});await f.flush();
  assert.equal(f.document.querySelector('#now-art img'),null,'stale load does not overwrite idle placeholder');
  f.listeners.playback(state);await f.flush();for(const image of images)image.dispatchEvent(new f.window.Event('load'));
  const cover=f.document.querySelector('#now-art img');assert.ok(cover);assert.match(cover.src,/^mumedia-art:/);
  f.listeners.playback({...state,position:2});f.listeners.playback({...state,current:'b',index:1,position:0});
  assert.equal(f.document.querySelector('#now-art img'),cover);assert.equal(reads,1);
});


test('album grid preserves browsing position and current-album highlighting without centering artwork',async t=>{
  const f=await albumFixture(t,[song('one','First',{album:'Alpha',artist:'Artist'}),song('two','Second',{album:'Beta',artist:'Other'})]);
  const {document,window,listeners}=f,grid=document.querySelector('#grid'),main=document.querySelector('main');
  assert.ok(grid.classList.contains('album-overview'));
  main.scrollTop=375;
  rightClick(window,document.querySelector('.album-open'));
  assert.equal(grid.classList.contains('album-overview'),false);
  assert.equal(document.querySelectorAll('.album-group:not([hidden])').length,1);
  assert.equal(document.querySelector('#albums-back').hidden,false);
  assert.equal(main.scrollTop,0);
  document.querySelector('#albums-back').click();
  assert.equal(main.scrollTop,375);
  assert.ok(grid.classList.contains('album-overview'));
  const tick={current:'two',queue:['two'],index:0,position:1,duration:90,paused:false,idle:false,volume:70};
  listeners.playback(tick);
  await new Promise(resolve=>window.requestAnimationFrame(resolve));
  assert.equal(document.querySelector('#album-anchor').hidden,true);
  assert.equal(grid.style.gridTemplateColumns,'');
  assert.equal(grid.style.paddingBlock,'');
  assert.ok([...grid.children].every(node=>!node.style.transform));
  assert.equal(document.querySelector('.current-album .album-title').textContent,'Beta');
  listeners.playback({...tick,paused:true});
  assert.equal(document.querySelector('#album-anchor').hidden,true,'paused playback keeps the normal grid');
  rightClick(window,document.querySelector('.current-album .album-open'));
  assert.equal(document.querySelector('#album-anchor').hidden,true);
  assert.equal(document.querySelector('.album-group:not([hidden]) .album-title').textContent,'Beta');
  document.querySelector('#albums-back').click();
  listeners.playback({...tick,idle:true,current:null});
  assert.equal(document.querySelector('#album-anchor').hidden,true);
});


test('album covers play only without active playback and right-click opens tracks without replacing playback',async t=>{
  const f=await albumFixture(t,[song('one','First',{album:'Alpha'}),song('two','Second',{album:'Beta'})]);
  const {document,window,listeners}=f;
  assert.equal(document.querySelector('.album-play'),null);
  document.querySelector('.album-open').click();await f.flush();
  assert.deepEqual(f.played,[['one',['one']]]);
  const playing={current:'one',queue:['one'],index:0,position:3,duration:90,paused:false,idle:false,volume:70};
  listeners.playback(playing);
  const cover=[...document.querySelectorAll('.album-group')].find(node=>node.querySelector('.album-title').textContent==='Beta').querySelector('.album-open');
  cover.click();await f.flush();assert.equal(f.played.length,1,'active playback is not replaced');
  const event=new window.MouseEvent('contextmenu',{bubbles:true,cancelable:true});
  cover.dispatchEvent(event);
  rightClick(window,cover);
  assert.equal(event.defaultPrevented,true);
  assert.equal(document.querySelector('.album-group:not([hidden]) .album-title').textContent,'Beta');
  assert.equal(f.played.length,1,'opening tracks does not start playback');
  document.querySelector('#albums-back').click();
  listeners.playback({...playing,paused:true});
  document.querySelectorAll('.album-open')[1].click();await f.flush();
  assert.deepEqual(f.played.at(-1),['two',['two']]);
  listeners.playback({...playing,current:'video'});
  document.querySelector('.album-open').click();await f.flush();
  assert.equal(f.played.length,2,'video playback also prevents album playback');
  listeners.playback({...playing,idle:true});
  document.querySelector('.album-open').click();await f.flush();
  assert.equal(f.played.length,3,'idle playback permits starting an album');
});


test('right-button hold opens a dismissible menu without opening tracks on release',async t=>{
  const f=await albumFixture(t,[song('one','First',{album:'Alpha',albumArtist:'A'}),song('two','Second',{album:'Alpha',albumArtist:'A'}),song('other','Other album',{album:'Beta'}),song('different','Different release',{album:'Alpha',albumArtist:'Different artist'})]);
  const {window,document,listeners}=f;
  let hold=null;const set=window.setTimeout.bind(window),clear=window.clearTimeout.bind(window);
  window.setTimeout=(fn,ms,...args)=>ms===300?(hold=fn,-1):set(fn,ms,...args);
  window.clearTimeout=id=>{if(id===-1)hold=null;else clear(id);};
  const cover=()=>document.querySelector('.album-open');
  const down=()=>cover().dispatchEvent(new window.MouseEvent('pointerdown',{button:2,bubbles:true,clientX:100,clientY:100}));
  down();
  cover().dispatchEvent(new window.MouseEvent('contextmenu',{button:2,bubbles:true,cancelable:true}));
  assert.ok(document.querySelector('#grid').classList.contains('album-overview'),'native contextmenu does not inspect on press');
  hold();
  const menu=document.querySelector('[role="menu"]');assert.ok(menu);
  document.dispatchEvent(new window.MouseEvent('pointerup',{button:2,bubbles:true}));
  assert.ok(document.querySelector('#grid').classList.contains('album-overview'));
  assert.equal(f.played.length,0);
  assert.equal(document.activeElement.textContent,'Open track list');
  menu.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  assert.equal(document.querySelector('[role="menu"]'),null);assert.equal(document.activeElement,cover());
  down();document.dispatchEvent(new window.MouseEvent('pointermove',{bubbles:true,clientX:120,clientY:100}));assert.equal(hold,null);
  down();window.dispatchEvent(new window.Event('blur'));assert.equal(hold,null);
  down();listeners.library({});assert.equal(hold,null,'rerender cancels detached targets');
  listeners.playback({current:'one',queue:['one'],index:0,paused:false,idle:false,position:1,duration:90,volume:70});
  down();hold();
  assert.equal(document.querySelectorAll('[role="menuitem"]')[1].disabled,true);
  document.dispatchEvent(new window.MouseEvent('pointerup',{button:2,bubbles:true}));
  document.querySelector('[role="menuitem"]').click();
  assert.equal(document.querySelector('#grid').classList.contains('album-overview'),false);
  assert.equal(document.querySelector('[role="menu"]'),null);
  document.querySelector('#albums-back').click();
  cover().dispatchEvent(new window.KeyboardEvent('keydown',{key:'F10',shiftKey:true,bubbles:true,cancelable:true}));
  assert.ok(document.querySelector('[role="menu"]'),'keyboard can open the actions');
  document.querySelector('[role="menu"]').dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  listeners.library({musicSaveUndoPatch:true});
  const search=document.querySelector('#search');search.value='First';search.dispatchEvent(new window.Event('input'));assert.equal(document.querySelectorAll('.album-track').length,1);
  const batch=document.querySelector('#batch-tags');batch.showModal=()=>batch.setAttribute('open','');
  cover().dispatchEvent(new window.KeyboardEvent('keydown',{key:'F10',shiftKey:true,bubbles:true,cancelable:true}));
  [...document.querySelectorAll('[role="menuitem"]')].find(button=>button.textContent==='Edit album tags').click();
  assert.equal(batch.open,true);assert.equal(document.querySelector('[role="menu"]'),null);assert.equal(f.played.length,0);
  assert.deepEqual([...batch.querySelectorAll('.batch-tag-file')].map(row=>row.dataset.mediaId).sort(),['one','two'],'album editing includes filtered-out tracks and excludes other albums/artists');
  assert.ok([...batch.querySelectorAll('.batch-tag-file input')].every(input=>input.checked));assert.ok([...batch.querySelectorAll('#batch-tags-fields select')].every(select=>select.value==='keep'));
  assert.equal(document.querySelector('#batch-tags-undo').checked,true);
});

test('the opening right-button gesture can move onto a menu action and release to activate it once',async t=>{
  const f=await albumFixture(t,[song('one','First',{album:'Alpha'})]),{window,document}=f;
  let hold;const set=window.setTimeout.bind(window);window.setTimeout=(fn,ms,...args)=>ms===300?(hold=fn,-1):set(fn,ms,...args);
  const pointer=(target,type,button=2,id=7)=>{const event=new window.MouseEvent(type,{button,buttons:type==='pointerup'?0:2,bubbles:true,cancelable:true,clientX:160,clientY:190});Object.defineProperty(event,'pointerId',{value:id});target.dispatchEvent(event);return event;};
  pointer(document.querySelector('.album-open'),'pointerdown');hold();
  const action=[...document.querySelectorAll('[role="menuitem"]')].find(button=>button.textContent==='Edit album tags');
  const batch=document.querySelector('#batch-tags');let opens=0;batch.showModal=()=>{opens++;batch.setAttribute('open','');};
  const moved=new window.MouseEvent('pointermove',{bubbles:true,buttons:2,clientX:220,clientY:240});Object.defineProperty(moved,'pointerId',{value:7});action.dispatchEvent(moved);
  pointer(action,'pointerup',2,8);assert.equal(batch.open,false,'a different pointer cannot finish the gesture');
  pointer(action,'pointerup',0);assert.equal(batch.open,false,'left release does not activate the right-button gesture');
  const released=pointer(action,'pointerup');assert.equal(released.defaultPrevented,true);assert.equal(batch.open,true);assert.equal(opens,1);assert.equal(document.querySelector('[role="menu"]'),null);assert.equal(f.played.length,0);
  pointer(document,'pointerup');assert.equal(opens,1,'a repeated release cannot activate again');
});

test('release hit-testing works when pointer capture keeps the release target on the album',async t=>{
  const f=await albumFixture(t,[song('one','First',{album:'Alpha'})]),{window,document}=f;
  let hold;const set=window.setTimeout.bind(window);window.setTimeout=(fn,ms,...args)=>ms===300?(hold=fn,-1):set(fn,ms,...args);
  const cover=document.querySelector('.album-open');cover.dispatchEvent(new window.MouseEvent('pointerdown',{button:2,bubbles:true,clientX:100,clientY:100}));hold();
  const action=[...document.querySelectorAll('[role="menuitem"]')].find(button=>button.textContent==='Open track list'),child=document.createElement('span');action.append(child);
  document.elementFromPoint=(x,y)=>{assert.equal(x,140);assert.equal(y,150);return child;};
  cover.dispatchEvent(new window.MouseEvent('pointerup',{button:2,bubbles:true,cancelable:true,clientX:140,clientY:150}));
  assert.equal(document.querySelector('#grid').classList.contains('album-overview'),false);assert.equal(document.querySelector('[role="menu"]'),null);assert.equal(f.played.length,0);
});

test('disabled actions, releases outside the menu, and dismissed gestures never activate an action',async t=>{
  const f=await albumFixture(t,[song('one','First',{album:'Alpha'})]),{window,document,listeners}=f;
  let hold;const set=window.setTimeout.bind(window);window.setTimeout=(fn,ms,...args)=>ms===300?(hold=fn,-1):set(fn,ms,...args);
  const cover=()=>document.querySelector('.album-open'),down=()=>{cover().dispatchEvent(new window.MouseEvent('pointerdown',{button:2,bubbles:true}));hold();};
  listeners.playback({current:'one',queue:['one'],index:0,paused:false,idle:false,position:1,duration:90,volume:70});down();
  const play=[...document.querySelectorAll('[role="menuitem"]')].find(button=>button.textContent==='Play album');assert.equal(play.disabled,true);
  document.elementFromPoint=()=>play;play.dispatchEvent(new window.MouseEvent('pointerup',{button:2,bubbles:true}));assert.equal(f.played.length,0);assert.ok(document.querySelector('[role="menu"]'));
  down();document.elementFromPoint=()=>document.body;document.dispatchEvent(new window.MouseEvent('pointerup',{button:2,bubbles:true}));assert.ok(document.querySelector('#grid').classList.contains('album-overview'));
  let open=document.querySelector('[role="menuitem"]');document.elementFromPoint=()=>open;open.dispatchEvent(new window.MouseEvent('pointerup',{button:2,bubbles:true}));assert.ok(document.querySelector('#grid').classList.contains('album-overview'),'a later right release cannot reuse an ended gesture');
  down();document.querySelector('[role="menu"]').dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  cover().dispatchEvent(new window.KeyboardEvent('keydown',{key:'F10',shiftKey:true,bubbles:true,cancelable:true}));open=document.querySelector('[role="menuitem"]');document.elementFromPoint=()=>open;open.dispatchEvent(new window.MouseEvent('pointerup',{button:2,bubbles:true}));
  assert.ok(document.querySelector('#grid').classList.contains('album-overview'),'a dismissed gesture cannot activate a replacement menu');assert.equal(f.played.length,0);
});


test('double-click switches albums, tracks and media cards while single-click protects active playback',async t=>{
  const f=await albumFixture(t,[song('one','First',{album:'Alpha',trackNumber:1}),song('two','Second',{album:'Alpha',trackNumber:2}),song('three','Third',{album:'Beta'}),song('film','Film',{}, {kind:'video'})]);
  const {window,document,listeners}=f;
  const tick=id=>listeners.playback({current:id,queue:[id],index:0,paused:false,idle:false,position:5,duration:90,volume:70});
  const double=node=>{node.click();node.click();node.dispatchEvent(new window.MouseEvent('dblclick',{button:0,bubbles:true}));};
  tick('one');
  double(document.querySelector('.current-album .album-open'));await f.flush();
  assert.equal(f.played.length,0,'double-clicking the current album does not restart it');
  const beta=[...document.querySelectorAll('.album-group')].find(n=>n.querySelector('.album-title').textContent==='Beta');
  beta.querySelector('.album-open').click();await f.flush();assert.equal(f.played.length,0);
  double(beta.querySelector('.album-open'));await f.flush();
  assert.deepEqual(f.played,[['three',['three']]],'a complete double-click sequence starts exactly once');
  tick('one');
  const track=document.querySelector('[data-media-id="two"] .track-play');
  track.click();await f.flush();assert.equal(f.played.length,1);
  double(track);await f.flush();assert.deepEqual(f.played.at(-1),['two',['one','two']]);
  tick('two');
  document.querySelector('.nav[data-view="all"]').click();
  const film=document.querySelector('.card.video .cover');
  film.click();await f.flush();assert.equal(f.played.length,2);
  double(film);await f.flush();assert.equal(f.played.at(-1)[0],'film');assert.equal(f.played.length,3);
  tick('film');
  double(document.querySelector('.card.video .cover'));await f.flush();assert.equal(f.played.length,3,'current video is not restarted');
});


test('pause/play preserves loaded grid covers and library rerenders reuse the decoded images',async t=>{
  const f=await albumFixture(t,[song('a','First',{album:'Alpha'}),song('b','Second',{album:'Beta'})]);
  const {window,document,listeners}=f;
  let reads=0;window.reel.artwork=async()=>{reads++;return {url:'mumedia-art://cover/'+('a'.repeat(64))};};
  document.querySelector('.nav[data-view="music"]').click();await f.flush();
  document.querySelectorAll('.album-art').forEach(art=>{const img=document.createElement('img');img.className='album-cover-image';img.src='mumedia-art://cover/'+('a'.repeat(64));art.replaceChildren(img);});
  const sections=[...document.querySelectorAll('.album-group')],arts=[...document.querySelectorAll('.album-art')],images=arts.map(art=>art.firstChild);
  let state={current:'a',queue:['a'],index:0,paused:false,idle:false,position:10,duration:90,volume:70};listeners.playback(state);
  window.reel.control=async action=>{assert.equal(action,'pause');state={...state,paused:!state.paused};listeners.playback(state);return {current:'a',queue:['a'],index:0};};
  for(let i=0;i<4;i++){
    document.querySelector('#play').click();await f.flush();
    assert.deepEqual([...document.querySelectorAll('.album-group')],sections,'pause does not rebuild the grid');
    assert.deepEqual([...document.querySelectorAll('.album-art img')],images);
  }
  listeners.library({});await f.flush();
  assert.deepEqual([...document.querySelectorAll('.album-art')],arts,'library updates retain the artwork containers');
  assert.deepEqual([...document.querySelectorAll('.album-art img')],images,'loaded covers remain visible through rerenders');
  assert.equal(reads,2,'each album was read once');
});


test('folder notifications refresh cover caches while keeping existing images visible until replacements load',async t=>{
  const f=await albumFixture(t,[song('a','First',{album:'Alpha'})]);const {window,document,listeners}=f;
  let reads=0;window.reel.artwork=async()=>({url:'mumedia-art://cover/'+((++reads===1?'a':'b').repeat(64))});
  const created=[],src=Object.getOwnPropertyDescriptor(window.HTMLImageElement.prototype,'src');
  Object.defineProperty(window.HTMLImageElement.prototype,'src',{...src,set(value){src.set.call(this,value);created.push(this);}});
  document.querySelector('.nav[data-view="music"]').click();await f.flush();created.splice(0).forEach(image=>image.onload());
  const state={current:'a',queue:['a'],index:0,paused:false,idle:false,position:10,duration:90,volume:70};
  listeners.playback(state);await f.flush();created.splice(0).forEach(image=>image.onload());
  const cover=document.querySelector('.album-art img'),now=document.querySelector('#now-art img');
  assert.equal(reads,1);listeners.library({artworkChanged:true});await f.flush();
  assert.equal(document.querySelector('.album-art img'),cover);assert.equal(document.querySelector('#now-art img'),now);
  assert.equal(reads,2,'one new artwork lookup is shared by the grid and player');
  created.splice(0).forEach(image=>image.onload());assert.match(document.querySelector('.album-art img').src,/b{64}/);assert.match(document.querySelector('#now-art img').src,/b{64}/);
  const newNow=document.querySelector('#now-art img');listeners.playback(state);assert.equal(document.querySelector('#now-art img'),newNow);assert.equal(f.played.length,0);
});

test('a removed playing file retains its now-playing metadata and cover without reappearing in the library',async t=>{
  const track=song('a','Still playing',{album:'Alpha'}),f=await albumFixture(t,[track]);const {window,document,listeners}=f;
  window.reel.artwork=async()=>({url:'mumedia-art://cover/'+('a'.repeat(64))});
  const state={current:'a',queue:['a'],index:0,paused:false,idle:false,position:10,duration:90,volume:70};listeners.playback(state);await f.flush();
  const image=document.createElement('img');image.src='mumedia-art://cover/'+('a'.repeat(64));document.querySelector('#now-art').replaceChildren(image);
  listeners.library({items:[],artworkChanged:true});listeners.playback({...state,position:11});
  assert.equal(document.querySelector('#now-title').textContent,'Still playing');assert.equal(document.querySelector('#now-art img'),image);
  assert.equal(document.querySelector('#play').dataset.playbackState,'playing');assert.equal(document.querySelectorAll('.card,.album-group').length,0);assert.equal(f.played.length,0);
});

test('right-clicking a track opens its tag editor and its undo default is saved in Music settings',async t=>{
  const track=song('a','First',{album:'Album'}),f=await albumFixture(t,[track]);const {window,document}=f;let reads=0,saved;
  const dialog=document.querySelector('#tag-editor');dialog.showModal=()=>dialog.setAttribute('open','');dialog.close=()=>dialog.removeAttribute('open');
  window.reel.readTags=async id=>{reads++;assert.equal(id,'a');return {tags:track.tags,sha256:'a'.repeat(64),writable:true,saveUndoPatch:true,undoPatches:[]};};
  window.reel.setUndoPatchDefault=async enabled=>{saved=enabled;return {musicSaveUndoPatch:enabled};};
  rightClick(window,document.querySelector('.album-open'));rightClick(window,document.querySelector('.track-play'));await f.flush();
  assert.equal(reads,1);assert.equal(document.querySelector('#tag-editor').open,true);assert.equal(document.querySelector('#tag-editor-undo').checked,true);assert.equal(f.played.length,0);
  document.querySelector('#tag-editor-close').click();document.querySelector('#music-save-undo-patch').click();await f.flush();assert.equal(saved,true);assert.equal(document.querySelector('#music-save-undo-patch').checked,true);
});

test('Developer font preference switches immediately, persists and restores without replacing the library',async t=>{
  const f=await albumFixture(t,[song('a','First')]);
  const select=f.document.querySelector('#developer-interface-font'),cover=f.document.querySelector('.album-open');
  assert.equal(select.closest('section').id,'settings-developer');assert.equal(select.value,'inter');
  select.value='sf-pro';select.dispatchEvent(new f.window.Event('change'));await f.flush();
  assert.equal(f.document.documentElement.dataset.interfaceFont,'sf-pro');
  assert.equal(f.window.localStorage.getItem('mumedia.developer.interfaceFont'),'sf-pro');
  assert.equal(f.document.querySelector('.album-open'),cover);assert.equal(f.played.length,0);
  const restored=await albumFixture(t,[],{font:f.window.localStorage.getItem('mumedia.developer.interfaceFont')});
  assert.equal(restored.document.querySelector('#developer-interface-font').value,'sf-pro');
  assert.equal(restored.document.documentElement.dataset.interfaceFont,'sf-pro');
  select.value='inter';select.dispatchEvent(new f.window.Event('change'));await f.flush();
  assert.equal(f.document.documentElement.dataset.interfaceFont,'inter');
  const invalid=await albumFixture(t,[],{font:'invalid'});assert.equal(invalid.document.documentElement.dataset.interfaceFont,'inter');
});


test('magic wand toggles signature loading and remembers its Developer action',async t=>{
  const f=await albumFixture(t,[song('a','First')]);const {window,document}=f;
  const wand=document.querySelector('#developer-magic'),select=document.querySelector('#developer-magic-action');let toggles=0;
  assert.equal(wand.closest('.app-controls')!==null,true);assert.equal(select.closest('section').id,'settings-developer');
  window.signatureBranding={loaded:true,toggleLoaded(){this.loaded=!this.loaded;toggles++;window.dispatchEvent(new window.Event('signature-loading-change'));}};
  wand.click();await f.flush();assert.equal(toggles,1);assert.equal(wand.getAttribute('aria-label'),'Load signature');
  wand.click();await f.flush();assert.equal(toggles,2);assert.equal(wand.getAttribute('aria-pressed'),'true');
  select.value='none';select.dispatchEvent(new window.Event('change'));await f.flush();
  assert.equal(wand.disabled,true);assert.equal(window.localStorage.getItem('mumedia.developer.magicAction'),'none');
  wand.click();await f.flush();assert.equal(toggles,2);assert.equal(f.played.length,0);
  const restored=await albumFixture(t,[],{magicAction:'none'});assert.equal(restored.document.querySelector('#developer-magic').disabled,true);
  select.value='signature-loading';select.dispatchEvent(new window.Event('change'));await f.flush();assert.equal(wand.disabled,false);
});
