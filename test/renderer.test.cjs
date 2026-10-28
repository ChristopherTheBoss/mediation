
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
function loadRenderer(window){
  window.eval(fs.readFileSync(path.join(__dirname,'../node_modules/animejs/dist/bundles/anime.umd.min.js'),'utf8'));
  window.anime.engine.useDefaultMainLoop=false;
  window.eval(fs.readFileSync(path.join(__dirname,'../src/play-pause.js'),'utf8'));
  let icon;const create=window.createPlayPauseIcon;
  window.createPlayPauseIcon=button=>(icon=create(button));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/renderer.js'),'utf8'));
  return icon;
}

test('renderer imports a library, searches, favorites, starts queue and updates playback controls',async()=>{
  const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),{runScripts:'outside-only',pretendToBeVisual:true,url:'https://reel.local/'});
  const {window}=dom;
  const data={items:[{id:'a',title:'Morning light',folder:'Album',kind:'music',format:'FLAC',bytes:1024,path:'C:\\Music\\a.flac',modified:1},{id:'b',title:'Evening film',folder:'Movies',kind:'video',format:'MKV',bytes:2048,path:'C:\\Movies\\b.mkv',modified:2}],folders:['C:\\Media'],favorites:[],positions:{},queue:[],index:-1,engine:false,engineAvailable:true};
  const listeners={};const calls=[];let canvasOpened=false;
  window.reel={openCanvas:async()=>{canvasOpened=true;},library:async()=>structuredClone(data),subscribe:(name,fn)=>listeners[name]=fn,
    play:async(id,ids)=>{calls.push([id,ids]);return {...data,current:id,queue:ids,index:ids.indexOf(id)};},
    favorite:async id=>({...data,favorites:[id]}),control:async()=>data,addFolders:async()=>data,scan:async()=>data,chooseEngine:async()=>({...data,engine:true}),removeFolder:async()=>data};
  const playIcon=loadRenderer(window);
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

async function albumFixture(t,items){
  const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),{runScripts:'outside-only',pretendToBeVisual:true,url:'https://mumedia.local/'});
  t.after(()=>dom.window.close());
  const {window}=dom,document=window.document,listeners={},played=[];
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
  group.querySelector('.album-play').click();await f.flush();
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
test('scrubbing is never overwritten and normal animation resumes even while the range retains focus',async t=>{
  const f=await progressFixture(t);f.tick();f.input.focus();
  f.input.dispatchEvent(new f.window.Event('pointerdown'));f.input.value=2;f.input.dispatchEvent(new f.window.Event('input'));
  f.advance(200);f.tick({position:1.2});f.advance(100);assert.equal(Number(f.input.value),2);assert.equal(f.frames.size,0);
  f.input.dispatchEvent(new f.window.Event('change'));assert.deepEqual(f.calls,[['seek',2]]);
  f.tick({position:2});assert.equal(Number(f.input.value),2);
  f.advance(200);f.tick({position:2.2});f.advance(100);assert.ok(Math.abs(Number(f.input.value)-2.1)<1e-8);
  assert.equal(f.window.document.activeElement,f.input);
});
