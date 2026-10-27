
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
test('renderer imports a library, searches, favorites, starts queue and updates playback controls',async()=>{
  const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),{runScripts:'outside-only',url:'https://reel.local/'});
  const {window}=dom;
  const data={items:[{id:'a',title:'Morning light',folder:'Album',kind:'music',format:'FLAC',bytes:1024,path:'C:\\Music\\a.flac',modified:1},{id:'b',title:'Evening film',folder:'Movies',kind:'video',format:'MKV',bytes:2048,path:'C:\\Movies\\b.mkv',modified:2}],folders:['C:\\Media'],favorites:[],positions:{},queue:[],index:-1,engine:false,engineAvailable:true};
  const listeners={};const calls=[];let canvasOpened=false;
  window.reel={openCanvas:async()=>{canvasOpened=true;},library:async()=>structuredClone(data),subscribe:(name,fn)=>listeners[name]=fn,
    play:async(id,ids)=>{calls.push([id,ids]);return {...data,current:id,queue:ids,index:ids.indexOf(id)};},
    favorite:async id=>({...data,favorites:[id]}),control:async()=>data,addFolders:async()=>data,scan:async()=>data,chooseEngine:async()=>({...data,engine:true}),removeFolder:async()=>data};
  window.eval(fs.readFileSync(path.join(__dirname,'../src/renderer.js'),'utf8'));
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
  listeners.playback({position:15,duration:125,paused:false,volume:60,idle:false,current:'a',queue:['a','b'],index:0});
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
 const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),{runScripts:'outside-only',url:'https://mumedia.local/'});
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
 window.eval(fs.readFileSync(path.join(__dirname,'../src/renderer.js'),'utf8'));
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
