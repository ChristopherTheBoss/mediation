
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
function loadRenderer(window,{width=520,height=850}={}){
  const main=window.document.querySelector('main'),grid=window.document.querySelector('#grid');
  Object.defineProperties(main,{clientWidth:{get:()=>width},clientHeight:{get:()=>height}});
  grid.getBoundingClientRect=()=>({top:48-main.scrollTop,width});
  const style=grid.style;
  style.setProperty('--album-cover-size','150px');
  style.setProperty('--album-heading-gap','12px');
  style.setProperty('--album-caption-height','42px');
  style.setProperty('--album-caption-display','block');
  style.columnGap='24px';style.rowGap='24px';
  window.eval(fs.readFileSync(path.join(__dirname,'../node_modules/.cache/mumedia/virtual-core.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/album-reflow.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/snap-motion.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/album-grid.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/border-scrollbar.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/media-seek.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/waveform-seek.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/cover-palette.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/tag-artwork.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/tag-editor.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/batch-tag-editor.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/lyrics.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../node_modules/animejs/dist/bundles/anime.umd.min.js'),'utf8'));
  window.anime.engine.useDefaultMainLoop=false;
  window.eval(fs.readFileSync(path.join(__dirname,'../src/play-pause.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/stereo-peak-meter.js'),'utf8'));
  let icon;const create=window.createPlayPauseIcon;
  window.createPlayPauseIcon=button=>(icon=create(button));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/grid-reflow.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/scrobble-library.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/search-transition.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/playback-shortcuts.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/window-gestures.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/database-panel.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/playlist-panel.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/renderer.js'),'utf8'));
  return icon;
}

function dragPlaylistSource(w,node,target,edge='top'){
  const data=new Map();
  const transfer={
    get types(){return [...data.keys()];},
    setData:(type,value)=>data.set(type,value),
    getData:type=>data.get(type)||'',
    clearData:()=>data.clear(),
    setDragImage(){},
  };
  const event=new w.Event('dragstart',{bubbles:true,cancelable:true});
  Object.defineProperty(event,'dataTransfer',{value:transfer});
  node.dispatchEvent(event);
  assert.equal(w.isPlaylistDrag(transfer),true);
  const source=structuredClone(w.readPlaylistDrop(transfer));
  assert.equal(transfer.effectAllowed,source.kind==='playlist-entry'?'move':'copy');
  if(target){
    for(const type of ['dragenter','dragover','drop']){
      const drag=new w.Event(type,{bubbles:true,cancelable:true});
      Object.defineProperty(drag,'dataTransfer',{value:transfer});
      Object.defineProperty(drag,'clientY',{value:edge==='top'?-1:1});
      const surface=target.id==='playlist-toggle'&&type!=='dragenter'?w.document.querySelector('#playlist-panel'):target;
      surface.dispatchEvent(drag);
      assert.ok(drag.defaultPrevented);
      if(type==='dragover'&&target.dataset.entryId)assert.equal(target.dataset.dropEdge,edge);
    }
  }
  node.dispatchEvent(new w.Event('dragend',{bubbles:true}));
  assert.equal(w.readPlaylistDrop(transfer),null);
  return source;
}

test('Developer databases gate catalog actions on the matching server and refresh after starting it',async t=>{
  const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),{runScripts:'outside-only',pretendToBeVisual:true});
  const w=dom.window,doc=w.document;
  t.after(()=>w.close());
  let checks=0,online=false;
  const calls=[];
  const api={
    async databaseStatus(){
      checks++;
      const db=(id,kind,state)=>({id,kind,state,name:id,location:id,detail:'status'});
      return {job:null,databases:[db('primary','PostgreSQL',online?'online':'offline'),db('archive','PostgreSQL','online'),
        db('library','SQLite','online'),db('catalog','SQLite','missing')]};
    },
    async runDatabaseScript(id,action){
      calls.push([id,action]);online=true;
      return {phase:'done',label:'Start server',message:'Database is online.'};
    },
    subscribe(){},
  };
  w.eval(fs.readFileSync(path.join(__dirname,'../src/database-panel.js'),'utf8'));
  const panel=w.createDatabasePanel(doc.querySelector('#settings-developer-database'),api);
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  const match=doc.querySelector('[data-db-action="match"]');
  assert.equal(checks,0);
  panel.setActive(true);await flush();
  assert.equal(match.disabled,true);
  assert.equal(doc.querySelector('[data-db-action="links"]').disabled,true);
  const start=doc.querySelector('[aria-label="Start server · primary"]');
  assert.equal(start.hidden,false);start.click();await flush();
  assert.deepEqual(calls,[['primary','start']]);assert.equal(start.hidden,true);
  assert.equal(match.disabled,false);assert.equal(doc.querySelector('[data-db-action="links"]').disabled,true);
  const checked=checks;
  panel.setActive(false);doc.dispatchEvent(new w.Event('visibilitychange'));await flush();
  assert.equal(checks,checked);
});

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

test('Music setting shows ghost covers and imported play counts beside local albums',async t=>{
  const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),{
    runScripts:'outside-only',pretendToBeVisual:true,url:'https://mumedia.local/',
  });
  t.after(()=>dom.window.close());
  const {window:w}=dom,doc=w.document;
  const data={items:[song('local','Song',{album:'Owned',artist:'Band'})],folders:[],favorites:[],positions:{},queue:[],index:-1};
  const remoteTrack={id:'remote-song',recordingMbid:'01234567-89ab-cdef-0123-000000000003',title:'Remote song',artist:'Band',plays:2,aliases:[]};
  const spotifyId='0sNOF9WDwhWunNAHPD3Baj',spotifyOpened=[],listeners={};
  const spotifyLookups=[],spotifyAnswers=[],bandcampOpened=[],groupsOpened=[];
  let ghostPlaytime=180000;
  w.reel={library:async()=>data,subscribe:(name,fn)=>listeners[name]=fn,
    openBandcampAlbum:async album=>bandcampOpened.push(album),
    openMusicBrainzGroup:async id=>groupsOpened.push(id),
    openSpotifyAlbum:async id=>spotifyOpened.push(id),setScrobbleDisplay:async enabled=>({...data,musicShowScrobbles:enabled}),
    findSpotifyMatch:async (...args)=>{
      spotifyLookups.push(args);
      return {status:'confirm',token:'match-token',expected:'Remote song · Band',found:'Remote song - Remaster · Band'};
    },
    confirmSpotifyMatch:async (...args)=>spotifyAnswers.push(args),
    scrobbleLibrary:async()=>({albums:[
      {id:'owned',releaseId:'one',title:'Owned',artist:'Band',playtimeMs:360000,aliases:[],tracks:[
        {id:'song',title:'Song',artist:'Band',plays:4,aliases:[]},remoteTrack,
      ]},
      {id:'ghost',releaseId:'two',title:'Listened',artist:'Band',playtimeMs:ghostPlaytime,aliases:[],tracks:[remoteTrack],spotifyAlbumId:spotifyId},
    ],counts:[]}),
  };
  loadRenderer(w);
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  await flush();
  doc.querySelector('[data-view="music"]').click();
  const toggle=doc.querySelector('#music-show-scrobbles');
  assert.equal(doc.querySelector('#settings-music input'),toggle);
  assert.equal(doc.querySelectorAll('.ghost-album-cover').length,0);
  toggle.click();
  await flush();
  assert.equal(doc.querySelectorAll('.album-group').length,2);
  for(const cover of doc.querySelectorAll('.album-open')){
    cover.dispatchEvent(new w.KeyboardEvent('keydown',{key:'F10',shiftKey:true,bubbles:true,cancelable:true}));
    [...doc.querySelectorAll('[role="menuitem"]')].find(button=>button.textContent==='Open MusicBrainz release group').click();
    await flush();
    cover.dispatchEvent(new w.KeyboardEvent('keydown',{key:'F10',shiftKey:true,bubbles:true,cancelable:true}));
    [...doc.querySelectorAll('[role="menuitem"]')].find(button=>button.textContent==='Find on Bandcamp').click();
    await flush();
  }
  assert.deepEqual(groupsOpened,['owned','ghost']);
  assert.deepEqual(bandcampOpened.map(album=>[album.id,album.title,album.artist]),[
    ['owned','Owned','Band'],['ghost','Listened','Band'],
  ]);
  assert.equal(doc.querySelector('.album-title').textContent,'Owned');
  ghostPlaytime=540000;
  listeners['scrobble-library-changed']('history');
  await flush();
  assert.equal(doc.querySelector('.album-title').textContent,'Listened');
  rightClick(w,doc.querySelector('.album-group:not(.ghost-album) .album-open'));
  assert.equal(doc.querySelector('.album-track .track-play-count').textContent,'4 plays');
  doc.querySelector('#albums-back').click();
  const ghostCover=doc.querySelector('.ghost-album .album-open');
  assert.deepEqual(dragPlaylistSource(w,ghostCover),{kind:'ghost-album',albumId:'ghost'});
  ghostCover.click();
  await flush();
  assert.deepEqual(spotifyOpened,[spotifyId]);
  listeners.playback({current:'local',paused:false,idle:false,queue:['local'],index:0});
  ghostCover.click();
  await flush();
  assert.equal(spotifyOpened.length,1,'a single click does not open Spotify during playback');
  ghostCover.dispatchEvent(new w.MouseEvent('dblclick',{bubbles:true}));
  await flush();
  assert.deepEqual(spotifyOpened,[spotifyId,spotifyId]);
  rightClick(w,ghostCover);
  assert.deepEqual(dragPlaylistSource(w,doc.querySelector('.ghost-track .track-title')),
    {kind:'ghost-track',albumId:'ghost',trackId:remoteTrack.id});
  assert.equal(doc.querySelector('.ghost-track .track-play-count').textContent,'2 plays');
  assert.equal(doc.querySelector('.ghost-album .track-play'),null);
  const matchDialog=doc.querySelector('#spotify-match');
  matchDialog.showModal=()=>matchDialog.setAttribute('open','');
  matchDialog.close=()=>matchDialog.removeAttribute('open');
  doc.querySelector('.ghost-track button').dispatchEvent(new w.MouseEvent('dblclick',{bubbles:true}));
  await flush();
  assert.deepEqual(spotifyLookups,[['ghost',remoteTrack.id]]);
  assert.equal(matchDialog.open,true);
  assert.match(doc.querySelector('#spotify-match-found').textContent,/Remote song - Remaster/);
  doc.querySelector('#spotify-match-no').click();
  await flush();
  assert.deepEqual(spotifyAnswers,[['match-token',false]]);
  assert.equal(matchDialog.open,false);
  doc.querySelector('#albums-back').click();
  const search=doc.querySelector('#search');
  search.value='Remote song';search.dispatchEvent(new w.Event('input'));
  assert.equal(doc.querySelector('.ghost-album .album-title').textContent,'Listened');
  assert.equal(doc.querySelector('#empty').hidden,true);
  toggle.click();
  await flush();
  assert.equal(doc.querySelectorAll('.ghost-album-cover,.track-play-count').length,0);
});

test('virtual albums reuse covers warmed outside the DOM, and mount only rows near the viewport',async t=>{
  const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),{
    runScripts:'outside-only',pretendToBeVisual:true,url:'https://mumedia.local/',
  });
  t.after(()=>dom.window.close());
  const {window:w}=dom,doc=w.document;
  const target='album-50',key='release-'+target;
  const decoded=[],requests=[];
  const coverUrl='data:image/png;base64,aW1hZ2U=';
  w.HTMLImageElement.prototype.decode=function(){
    decoded.push(this);
    return Promise.resolve();
  };
  const data={items:[],folders:[],favorites:[],positions:{},queue:[],index:-1,musicShowScrobbles:true};
  w.reel={library:async()=>data,subscribe:()=>{},scrobbleCover:async(id,release,cacheOnly)=>{
    requests.push({id,release,cacheOnly});
    return id===target?coverUrl:null;
  },scrobbleLibrary:async()=>({
    albums:Array.from({length:160},(_,i)=>({
      id:'album-'+i,releaseId:'release',title:'Album '+i,artist:'Band',aliases:[],tracks:[],
    })),
    cachedCovers:[key,'release-album-22'],
  })};
  loadRenderer(w,{width:520,height:160});
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  await flush();
  doc.querySelector('[data-view="music"]').click();
  const main=doc.querySelector('main'),tile=index=>doc.querySelector(`[data-album-index="${index}"]`);
  const scrollTo=index=>{
    main.scrollTop=48+Math.floor(index/3)*(150+12+42+24);
    main.dispatchEvent(new w.Event('scroll'));
  };
  scrollTo(20);
  scrollTo(22);
  await flush();
  assert.equal(decoded.length,0);
  main.dispatchEvent(new w.Event('scrollend'));
  await flush();
  const [image]=decoded;
  assert.ok(image,'the cached cover warms as soon as motion stops');
  assert.equal(image.src,coverUrl);
  assert.deepEqual(requests.filter(request=>request.id===target),[{id:target,release:'release',cacheOnly:true}]);
  assert.ok(requests.some(request=>request.id!==target),'nearby missing artwork was checked');
  assert.equal(decoded.length,1,'missing artwork never starts an image decode');
  assert.equal(tile(22).querySelector('.album-art').childNodes.length,0,'missing artwork leaves the CSS placeholder');
  assert.equal(image.isConnected,false);
  assert.equal(tile(50),null,'warming a cover does not mount its tile');
  assert.ok(doc.querySelectorAll('.album-group').length<50);
  const overlap=tile(24);
  scrollTo(27);
  assert.equal(tile(24),overlap,'overlapping tiles keep their DOM identity');
  scrollTo(50);
  await flush();
  assert.equal(tile(50).querySelector('img'),image);
  const touchedTile=tile(50);
  assert.equal(touchedTile.classList.contains('touched'),false);
  touchedTile.dispatchEvent(new w.MouseEvent('mouseenter'));
  touchedTile.dispatchEvent(new w.MouseEvent('mouseleave'));
  assert.equal(touchedTile.classList.contains('touched'),true);

  scrollTo(22);
  await flush();
  assert.equal(image.isConnected,false);
  scrollTo(50);
  await flush();
  assert.equal(tile(50).querySelector('img'),image,'detaching within the wider range preserves the prepared image');
  assert.notEqual(tile(50),touchedTile);
  assert.equal(tile(50).classList.contains('touched'),true,'remounting preserves the touched class');

  scrollTo(159);
  await flush();
  assert.equal(image.isConnected,false);
  scrollTo(50);
  await flush();
  assert.equal(decoded.length,1,'an evicted cover does not reload during scrolling');
  main.dispatchEvent(new w.Event('scrollend'));
  await flush();
  assert.equal(decoded.length,2);
  assert.equal(tile(50).querySelector('img'),decoded[1],'leaving the wider range releases the prepared image');
  w.dispatchEvent(new w.Event('pagehide'));
});

test('count-sized album browsing fills ahead while idle and prioritizes a scroll jump',async t=>{
  const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),{
    runScripts:'outside-only',pretendToBeVisual:true,url:'https://mumedia.local/',
  });
  t.after(()=>dom.window.close());
  const {window:w}=dom,doc=w.document,requests=[],reads=[];
  const data={items:[],folders:[],favorites:[],positions:{},queue:[],index:-1,musicShowScrobbles:true};
  const album=index=>({id:'remote-'+index,releaseId:'release',title:'Album '+index,artist:'Band',playtimeMs:1500-index});
  w.reel={
    library:async()=>data,subscribe:()=>{},
    scrobbleBrowse:async()=>({session:1,count:1500,tracks:1500,counts:[],cachedCovers:[]}),
    scrobbleRange:async(_session,start,end)=>{
      requests.push([start,end]);
      if(requests.length===1)await new Promise(resolve=>reads.push(resolve));
      return Array.from({length:end-start},(_,index)=>album(start+index));
    },
    scrobbleAlbum:async id=>({...album(Number(id.slice(7))),tracks:[{id:'track',title:'Deferred track list',artist:'Band',aliases:[],plays:2}]}),
  };
  loadRenderer(w,{width:520,height:160});
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  await flush();
  doc.querySelector('[data-view="music"]').click();
  await flush();
  assert.equal(doc.querySelector('#settings-music #music-library-totals').textContent,'1500 albums · 1500 tracks');
  assert.ok(parseFloat(doc.querySelector('#grid').style.height)>100000);
  assert.ok(doc.querySelector('.album-grid-placeholder'));
  assert.equal(doc.querySelector('.album-title'),null);
  reads.shift()();
  await flush();
  assert.equal(doc.querySelector('.album-title').textContent,'Album 0');
  const afterFirst=requests.length;
  await new Promise(resolve=>setTimeout(resolve,125));
  assert.ok(requests.length>afterFirst,'background batches continue without scrolling');
  const main=doc.querySelector('main');
  const stride=150+12+42+24;
  main.scrollTop=48+Math.floor(1200/3)*stride;
  const beforeJump=requests.length;
  main.dispatchEvent(new w.Event('scroll'));
  await flush();
  assert.ok(requests[beforeJump][0]>=1197);
  const tile=doc.querySelector('[data-album-index="1200"] .album-open');
  assert.ok(tile,'the jump loads the destination before the middle');
  rightClick(w,tile);
  await flush();
  assert.equal(doc.querySelector('.ghost-track .track-title').textContent,'Deferred track list');
  doc.querySelector('#albums-back').click();
  assert.ok(doc.querySelector('[data-album-index="1200"] .album-open'));
  w.dispatchEvent(new w.Event('pagehide'));
});

test('view transitions wait for the visible albums and yield to the latest navigation',async t=>{
  const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),{
    runScripts:'outside-only',pretendToBeVisual:true,url:'https://mumedia.local/',
  });
  t.after(()=>dom.window.close());
  const {window:w}=dom,doc=w.document,transitions=[],browse=[],ranges=[];
  const data={items:[song('film','Visible video',{}, {kind:'video'})],folders:[],favorites:[],
    positions:{},queue:[],index:-1,musicShowScrobbles:true};
  const album=index=>({id:'remote-'+index,releaseId:'release',title:'Album '+index,artist:'Band'});
  doc.startViewTransition=options=>{
    const callback=typeof options==='function'?options:options.update;
    const transition={skipTransition(){}};
    transition.updateCallbackDone=Promise.resolve().then(callback);
    transition.ready=transition.finished=transition.updateCallbackDone;
    transitions.push(transition);
    return transition;
  };
  w.reel={
    library:async()=>data,subscribe:()=>{},scrobbleCounts:async()=>[],closeScrobbleBrowse:async()=>{},
    scrobbleBrowse:()=>new Promise(resolve=>{
      const session=browse.length+1;
      browse.push(()=>resolve({session,count:1500,tracks:1500,counts:[],cachedCovers:[]}));
    }),
    scrobbleRange:(session,start,end)=>new Promise(resolve=>{
      ranges.push({session,start,deliver:()=>resolve(Array.from({length:end-start},(_,index)=>album(start+index)))});
    }),
  };
  loadRenderer(w,{width:520,height:160});
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  const navigate=view=>doc.querySelector('.nav[data-view="'+view+'"]').click();
  const category=()=>doc.querySelector('.nav.active').dataset.view;
  await flush();

  navigate('music');
  await flush();
  assert.equal(transitions.length,0,'the outgoing view stays interactive during the count request');
  assert.equal(category(),'all');
  browse[0]();
  await flush();
  assert.equal(transitions.length,0,'the count alone does not start the transition');
  assert.equal(category(),'all');
  assert.equal(ranges[0].start,0);
  ranges[0].deliver();
  await flush();
  assert.equal(doc.querySelector('.album-title').textContent,'Album 0');
  assert.equal(transitions.length,1,'the entrance proceeds once the visible rows are ready');

  navigate('video');
  await flush();
  assert.equal(category(),'video');
  navigate('music');
  await flush();
  assert.equal(transitions.length,2,'a second Music request is still waiting');
  navigate('favorites');
  await flush();
  assert.equal(category(),'favorites');
  assert.equal(transitions.length,3);
  browse[1]();
  await flush();
  assert.equal(category(),'favorites','a stale browse response cannot restore the abandoned view');
  assert.equal(transitions.length,3);
  w.dispatchEvent(new w.Event('pagehide'));
});

test('playback and a Last.fm refresh keep the visible album rows mounted',async t=>{
  const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),{
    runScripts:'outside-only',pretendToBeVisual:true,url:'https://mumedia.local/',
  });
  t.after(()=>dom.window.close());
  const {window:w}=dom,doc=w.document,listeners={};
  const items=[song('a','First',{album:'Alpha'}),song('b','Second',{album:'Beta'})];
  const data={items,folders:[],favorites:[],positions:{},queue:[],index:-1,musicShowScrobbles:true};
  let sessions=0,allowRefresh;
  const rowsBySession=new Map();
  w.reel={
    library:async()=>structuredClone(data),subscribe:(name,fn)=>listeners[name]=fn,
    scrobbleBrowse:async({local})=>{
      const session=++sessions;
      const rows=[
        ...local.map(({key,title,artist})=>({key,title,artist})),
        ...['Ghost A','Ghost B'].map((title,index)=>({id:'ghost-'+index,title,artist:'Band',releaseId:'release'})),
      ].map((row,index)=>({...row,playtimeMs:100*session-index}));
      rowsBySession.set(session,rows);
      return {session,count:rows.length,tracks:4,counts:[],cachedCovers:[]};
    },
    scrobbleRange:async(session,start,end)=>{
      if(session===2)await new Promise(resolve=>allowRefresh=resolve);
      return structuredClone(rowsBySession.get(session).slice(start,end));
    },
    play:async(id,queue)=>structuredClone({...data,current:id,queue,index:queue.indexOf(id)}),
    control:async()=>structuredClone({...data,current:'a',queue:['a'],index:0}),
  };
  loadRenderer(w);
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  await flush();
  doc.querySelector('[data-view="music"]').click();
  await flush();
  const currentTiles=()=>[...doc.querySelectorAll('.album-group')];
  const original=currentTiles();
  assert.equal(original.length,4);
  original[0].querySelector('.album-open').click();
  await flush();
  listeners.playback({current:'a',queue:['a'],index:0,paused:false,idle:false,position:10,duration:90,volume:70});
  doc.querySelector('#play').click();
  await flush();
  original[1].querySelector('.album-open').dispatchEvent(new w.MouseEvent('dblclick',{bubbles:true}));
  await flush();
  assert.equal(sessions,1,'playback responses never start a new browse');
  assert.deepEqual(currentTiles(),original);
  assert.equal(doc.querySelector('.current-album'),original[1]);

  listeners['scrobble-library-changed']('history');
  await flush();
  assert.equal(typeof allowRefresh,'function');
  assert.deepEqual(currentTiles(),original,'old tiles stay up until the replacement rows arrive');
  assert.equal(doc.querySelector('.album-grid-placeholder'),null);
  allowRefresh();
  await flush();
  assert.deepEqual(currentTiles(),original,'unchanged albums keep their DOM nodes');
  assert.equal(original[0].album.playtimeMs,200);
  w.dispatchEvent(new w.Event('pagehide'));
});

test('Favorites shows Last.fm loved tracks with local matches and external links',async t=>{
  const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),{
    runScripts:'outside-only',pretendToBeVisual:true,url:'https://mumedia.local/',
  });
  t.after(()=>dom.window.close());
  const {window:w}=dom,doc=w.document,listeners={},played=[],opened=[];
  const items=[song('a','Local song',{artist:'The Band'}),song('b','My favorite',{artist:'Elsewhere'})];
  const library={items,folders:[],favorites:['b'],positions:{},queue:[],index:-1};
  const remoteUrl='https://www.last.fm/music/Another+Band/_/Remote+song';
  let loved=[{title:'local SONG',artist:'The  Band'},
    {title:'Remote song',artist:'Another Band',url:remoteUrl}];
  w.reel={library:async()=>library,subscribe:(name,fn)=>listeners[name]=fn,
    lastFmLovedTracks:async()=>loved,openLastFmTrack:async url=>opened.push(url),
    play:async (id,ids)=>{played.push([id,[...ids]]);return {...library,current:id,queue:ids,index:0};},
  };
  loadRenderer(w);
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  await flush();
  doc.querySelector('[data-view=favorites]').click();
  const cards=()=>[...doc.querySelectorAll('.card h3')].map(title=>title.textContent);
  assert.deepEqual(cards(),['Local song','My favorite','Remote song']);
  assert.match(doc.querySelector('.card:not(.lastfm-loved)').textContent,/Loved on Last.fm/);
  doc.querySelector('.card:not(.lastfm-loved) .cover').click();
  doc.querySelector('.lastfm-loved .cover').click();
  await flush();
  assert.deepEqual(played,[['a',['a','b']]]);
  assert.deepEqual(opened,[remoteUrl]);
  const search=doc.querySelector('#search');
  search.value='Another Band';search.dispatchEvent(new w.Event('input'));
  assert.deepEqual(cards(),['Remote song']);
  search.value='';search.dispatchEvent(new w.Event('input'));
  loved=[];listeners['lastfm-loved-changed']();await flush();
  assert.deepEqual(cards(),['My favorite']);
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
  assert.equal(document.querySelector('#settings-engine-status').textContent,'libmpv · ready');
  listeners.library({engine:true});assert.equal(document.querySelector('#settings-engine-status').textContent,'libmpv · connected');
  listeners.library({engine:false,engineAvailable:false});assert.equal(document.querySelector('#settings-engine-status').textContent,'libmpv · setup needed');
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
 const settings=document.querySelector('#settings-panel');
 settings.showModal=()=>settings.setAttribute('open','');
 document.querySelector('#settings-open').click();
 document.querySelector('#settings-accounts-link').click();
 assert.equal(document.querySelector('#settings-accounts').hidden,false);
 assert.equal(document.querySelector('#settings-library').hidden,true);
 assert.equal(document.querySelector('#accounts-steam-status').textContent,'2 games indexed');
 const accountImport=document.querySelector('#accounts-steam-import');
 const accountChoose=document.querySelector('#accounts-steam-choose');
 accountImport.click();
 assert.equal(accountChoose.disabled,true);
 assert.equal(document.querySelector('#steam-import').disabled,true);
 await flush();
 assert.equal(imports,2);
 assert.equal(accountChoose.disabled,false);
 accountChoose.click();
 await flush();
 assert.equal(choices,2);
});

async function albumFixture(t,items,{font,magicAction,volume,control,waveform,readLyrics,setLyricsPitch,lyricsContext,localState={},url='https://mumedia.local/'}={}){
  const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),{runScripts:'outside-only',pretendToBeVisual:true,url});
  t.after(()=>dom.window.close());
  const {window}=dom,document=window.document,listeners={},played=[];
  for(const [key,value] of Object.entries(localState))window.localStorage.setItem(key,value);
  if(font)window.localStorage.setItem('mumedia.developer.interfaceFont',font);
  if(magicAction)window.localStorage.setItem('mumedia.developer.magicAction',magicAction);
  if(volume!==undefined)window.localStorage.setItem('mumedia.volume',volume);
  if(lyricsContext)window.localStorage.setItem('mumedia.lyricsContext',lyricsContext);
  let data={items,folders:[],favorites:[],positions:{},queue:[],index:-1,engineAvailable:true};
  window.reel={library:async()=>structuredClone(data),subscribe:(name,fn)=>listeners[name]=fn,waveform,readLyrics,setLyricsPitch,
    play:async(id,ids)=>{played.push([id,[...ids]]);data={...data,current:id,queue:ids,index:ids.indexOf(id)};return data;},
    favorite:async id=>{data={...data,favorites:data.favorites.includes(id)?data.favorites.filter(x=>x!==id):[...data.favorites,id]};return data;},control:control??(async()=>data),
    setTrackNumberPadding:async enabled=>{data={...data,musicTrackNumberPadding:enabled};return data;}};
  loadRenderer(window);
  const flush=()=>new Promise(resolve=>setImmediate(resolve));await flush();
  document.querySelector('.nav[data-view="music"]').click();
  return {window,document,listeners,played,flush};
}

test('dragging a filtered album copies every track in album order, and dragging a song copies only it',async t=>{
  const f=await albumFixture(t,[
    song('second','Needle',{album:'Record',artist:'Artist',trackNumber:2}),
    song('first','Opening',{album:'Record',artist:'Artist',trackNumber:1}),
  ]);
  const search=f.document.querySelector('#search');
  search.value='Needle';search.dispatchEvent(new f.window.Event('input'));
  const cover=f.document.querySelector('.album-open');
  assert.deepEqual(dragPlaylistSource(f.window,cover),{kind:'local-album',ids:['first','second']});
  rightClick(f.window,cover);
  assert.deepEqual(dragPlaylistSource(f.window,f.document.querySelector('.track-play')),{kind:'local-track',id:'second'});
  assert.deepEqual(f.played,[]);
});

test('dropping onto the collapsed playlist tab creates a playlist and queues a second drop into it',async t=>{
  const items=[song('first','Opening',{album:'Record',artist:'Artist',trackNumber:1}),
    song('second','Closing',{album:'Record',artist:'Artist',trackNumber:2})];
  const f=await albumFixture(t,items);
  let store;
  t.after(()=>store?.close());
  const {data}=require('./helpers/backend.cjs').fixture(t);
  const {createPlaylists}=require('../src/playlists.cjs');
  store=createPlaylists(data,{musicItems:()=>items});
  Object.assign(f.window.reel,{listPlaylists:store.list,createPlaylist:store.create,addToPlaylist:store.append,
    renamePlaylist:store.rename,removePlaylistTrack:store.remove,movePlaylistTrack:store.move});
  const el=id=>f.document.getElementById('playlist-'+id);
  const cover=f.document.querySelector('.album-open');
  dragPlaylistSource(f.window,cover,el('toggle'));
  assert.equal(el('panel').hidden,false);
  rightClick(f.window,cover);
  dragPlaylistSource(f.window,f.document.querySelector('.track-play'),el('panel'));
  await f.flush();
  const titles=()=>Array.from(el('tracks').querySelectorAll('.playlist-track-title'),e=>e.textContent);
  assert.deepEqual(titles(),['Opening','Closing','Opening']);
  assert.equal(el('name').value,'Playlist 1');
  el('name').value='Driving';
  el('name').dispatchEvent(new f.window.Event('input'));
  el('create').requestSubmit();
  await f.flush();
  el('tracks').querySelector('.playlist-remove').click();
  await f.flush();
  assert.deepEqual(titles(),['Closing','Opening']);
  el('play').click();
  await f.flush();
  assert.deepEqual(f.played,[['second',['second','first']]]);
  const [saved]=await store.list();
  assert.equal(saved.name,'Driving');
  assert.deepEqual(saved.tracks.map(track=>track.id),['second','first']);
  const row=index=>el('tracks').children[index];
  dragPlaylistSource(f.window,row(1).firstElementChild,row(0));
  await f.flush();
  assert.deepEqual(titles(),['Opening','Closing']);
  dragPlaylistSource(f.window,f.document.querySelector('.track-play'),row(0),'bottom');
  await f.flush();
  assert.deepEqual(titles(),['Opening','Opening','Closing']);
  dragPlaylistSource(f.window,row(0),row(2),'bottom');
  await f.flush();
  assert.deepEqual(titles(),['Opening','Closing','Opening']);
  assert.equal((await store.list())[0].tracks.at(-1).entryId,saved.tracks[1].entryId);
});

test('album wheel detents scroll by measured rows and fine pixel deltas stay native',async t=>{
  const {window,document}=await albumFixture(t,[song('one','First')]);
  const main=document.querySelector('main');
  function wheel(deltaY,wheelDeltaY){
    const event=new window.WheelEvent('wheel',{deltaY,bubbles:true,cancelable:true});
    Object.defineProperty(event,'wheelDeltaY',{value:wheelDeltaY});
    main.dispatchEvent(event);
    return event.defaultPrevented;
  }
  const initial=main.scrollTop;
  const moves=[];
  Object.defineProperty(main,'scrollHeight',{value:3000});
  main.scrollTo=({top,behavior})=>moves.push([top,behavior]);
  let step;
  window.requestAnimationFrame=callback=>{step=callback;return 1;};
  window.cancelAnimationFrame=()=>{};
  Object.defineProperty(window.performance,'now',{value:()=>1000});
  assert.equal(wheel(100,-120),true);
  assert.equal(wheel(100,-120),true);
  step(1110);
  assert.deepEqual(moves.at(-1),[initial+114,'instant']);
  step(1220);
  assert.deepEqual(moves.at(-1),[initial+456,'instant']);
  main.scrollTop=300;
  assert.equal(wheel(-100,120),true);
  step(1220);
  assert.deepEqual(moves.at(-1),[72,'instant']);
  assert.equal(wheel(3,-3),false);
});

test('manual queue scrolling defers only requested centering until 30 seconds of inactivity',async t=>{
  const {window,document,listeners}=await albumFixture(t,[song('one','First'),song('two','Second')]);
  const pending=new Map(),centered=[];
  const schedule=window.setTimeout.bind(window),cancel=window.clearTimeout.bind(window);
  window.setTimeout=(fn,ms,...args)=>{
    if(ms!==30000)return schedule(fn,ms,...args);
    const id=Symbol();pending.set(id,fn);return id;
  };
  window.clearTimeout=id=>{if(!pending.delete(id))cancel(id);};
  const expire=()=>{
    assert.equal(pending.size,1);
    const [id,fn]=pending.entries().next().value;
    pending.delete(id);fn();
  };
  const panel=document.getElementById('queue-panel');
  window.HTMLElement.prototype.scrollIntoView=function(){
    if(this.matches('.queue-item'))centered.push(this.querySelector('.queue-title').textContent);
  };
  const play=index=>listeners.playback({queue:['one','two'],current:['one','two'][index],index,
    paused:false,idle:false,position:0,duration:90,volume:70});
  Object.defineProperties(panel,{clientHeight:{value:100},scrollHeight:{value:800}});
  const scroll=()=>panel.querySelector('.queue-title').dispatchEvent(
    new window.WheelEvent('wheel',{deltaY:100,bubbles:true,cancelable:true}));
  play(0);
  centered.length=0;
  scroll();expire();
  assert.equal(panel.scrollTop,100);
  assert.deepEqual(centered,[]);
  scroll();play(1);
  assert.deepEqual([...panel.querySelectorAll('[aria-current="true"] .queue-title')].map(node=>node.textContent),['Second']);
  const original=pending.keys().next().value;
  scroll();play(0);
  assert.equal(pending.has(original),false);
  assert.deepEqual(centered,[]);
  expire();
  assert.deepEqual(centered,['First']);
  play(1);
  assert.deepEqual(centered,['First','Second']);
});

test('left border scrollbar follows lyrics, transcription, and panel overflow independently',async t=>{
  const {window,document}=await albumFixture(t,[song('one','First')]);
  const get=id=>document.getElementById(id);
  const rail=get('lyrics-scrollbar'),lines=get('lyrics-lines'),rows=get('lyrics-rows'),panel=get('lyrics-panel');
  assert.equal(rail.dataset.side,'left');
  rail.getBoundingClientRect=()=>({left:27,right:28,top:50,bottom:250,height:200});
  const size=(node,height,total)=>Object.defineProperties(node,{
    clientHeight:{value:height,configurable:true},scrollHeight:{value:total,configurable:true},
  });
  size(lines,100,400);
  lines.dispatchEvent(new window.Event('scroll'));
  assert.equal(rail.getAttribute('aria-controls'),lines.id);
  assert.equal(rail.firstElementChild.style.height,'50px');
  const wheel=new window.WheelEvent('wheel',{clientX:32,clientY:220,deltaY:40,bubbles:true,cancelable:true});
  document.body.dispatchEvent(wheel);
  assert.equal(wheel.defaultPrevented,true);
  assert.equal(lines.scrollTop,40);
  const line=document.createElement('span');
  lines.append(line);
  line.dispatchEvent(new window.WheelEvent('wheel',{deltaY:20,bubbles:true,cancelable:true}));
  assert.equal(lines.scrollTop,60,'wheel over a lyric scrolls once despite nested panels');
  let centered=false;
  rail.requestCenter(()=>{centered=true;});
  assert.equal(centered,false,'wheel over the empty track defers lyric centering');
  rail.dispatchEvent(new window.KeyboardEvent('keydown',{key:'End'}));
  assert.equal(lines.scrollTop,300);
  size(lines,0,0);
  size(rows,120,600);
  rows.append(document.createElement('div'));
  await Promise.resolve();
  assert.equal(rail.getAttribute('aria-controls'),rows.id);
  rail.dispatchEvent(new window.WheelEvent('wheel',{deltaY:50,cancelable:true}));
  assert.equal(rows.scrollTop,50);
  assert.equal(lines.scrollTop,300);
  size(panel,200,350);
  panel.dispatchEvent(new window.Event('scroll'));
  assert.equal(rail.getAttribute('aria-controls'),panel.id);
  size(panel,200,200);
  size(rows,120,120);
  rows.replaceChildren();
  await Promise.resolve();
  assert.equal(rail.hasAttribute('data-scrollable'),false);
});

test('queue border scrollbar follows queue changes and scrolls independently',async t=>{
  const {window,document}=await albumFixture(t,[song('one','First')]);
  const panel=document.getElementById('queue-panel'),rail=document.getElementById('queue-scrollbar');
  document.getElementById('queue-toggle').click();
  Object.defineProperties(panel,{clientHeight:{value:200},scrollHeight:{value:800}});
  rail.getBoundingClientRect=()=>({top:300,height:200});
  panel.append(document.createElement('button'));
  await Promise.resolve();
  assert.equal(rail.firstElementChild.style.height,'50px');
  const main=document.querySelector('main'),before=main.scrollTop;
  let frame;
  window.requestAnimationFrame=fn=>{frame=fn;return 1;};
  window.cancelAnimationFrame=()=>{};
  Object.defineProperty(window.performance,'now',{value:()=>1000});
  panel.scrollTo=({top})=>{panel.scrollTop=top;};
  for(const target of [panel.lastElementChild,rail]){
    const event=new window.WheelEvent('wheel',{deltaY:100,bubbles:true,cancelable:true});
    Object.defineProperty(event,'wheelDeltaY',{value:-120});
    target.dispatchEvent(event);
  }
  frame(1110);
  assert.equal(panel.scrollTop,50,'halfway through quadratic ease-in');
  frame(1220);
  assert.equal(panel.scrollTop,200,'content and rail accumulate successive notches');
  rail.dispatchEvent(new window.KeyboardEvent('keydown',{key:'End'}));
  assert.equal(panel.scrollTop,600);
  assert.equal(main.scrollTop,before);
});

test('album grid snaps scrollbar and autoscroll endings to the padded top of a row',async t=>{
  const {window,document,listeners}=await albumFixture(t,[song('one','First')]);
  const main=document.querySelector('main');
  main.getBoundingClientRect=()=>({top:0,left:0,bottom:850,right:530});
  document.elementFromPoint=()=>main;
  Object.defineProperty(main,'scrollHeight',{value:3000});
  // The fixture's first row starts at 48 px, with a 24 px inset requested at rest.
  main.style.paddingTop='24px';
  window.dispatchEvent(new window.Event('resize'));
  const moves=[];
  main.scrollTo=options=>moves.push(options);
  const end=()=>main.dispatchEvent(new window.Event('scrollend'));
  const native=listeners['native-scroll-input'];

  const rail=document.getElementById('library-scrollbar');
  rail.getBoundingClientRect=()=>({top:0,height:850});
  rail.setPointerCapture=()=>{};
  main.dispatchEvent(new window.Event('scroll'));
  assert.equal(rail.getAttribute('aria-valuemax'),String(3000-main.clientHeight));
  const pointer=(target,type,clientY)=>target.dispatchEvent(new window.MouseEvent(type,{clientY,bubbles:true}));
  pointer(rail.firstElementChild,'pointerdown',10);
  const y=10+260*850/3000;
  pointer(rail,'pointermove',y);
  end();
  assert.equal(moves.length,0);
  pointer(rail,'pointerup',y);
  assert.deepEqual(moves.map(({top,behavior})=>[top,behavior]),[[252,'smooth']]);

  rail.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Home'}));
  pointer(rail.firstElementChild,'pointerdown',10);
  pointer(rail,'pointerup',900);
  main.dispatchEvent(new window.Event('scroll'));
  assert.equal(main.scrollTop,3000-main.clientHeight);
  assert.equal(rail.getAttribute('aria-valuenow'),rail.getAttribute('aria-valuemax'));
  assert.equal(moves.length,1,'the bottom stays reachable even between row stops');

  native({autoscrolling:true});
  main.scrollTop=495;
  end();
  assert.equal(moves.length,1,'the grid stays put when autoscrolling pauses');
  native({autoscrolling:false});
  assert.equal(moves.at(-1).top,480);

  native({autoscrolling:true});
  main.scrollTop=690;
  native({autoscrolling:false});
  assert.equal(moves.length,2,'the final scroll event determines the position after exit');
  end();
  assert.equal(moves.at(-1).top,708);

  main.scrollTop=750;
  end();
  assert.equal(moves.length,3);
});

test('lyrics deep links open the requested song and restarts restore the transcription context',async t=>{
  const items=[song('one','First'),song('two','Second')];
  const readLyrics=async id=>`First line for ${id}\nSecond line for ${id}`;
  const key='mumedia.lyricsContext';
  const linked=await albumFixture(t,items,{
    url:'https://mumedia.local/music?nowplaying=two#lyrics#transcribe',readLyrics,
    lyricsContext:JSON.stringify({trackId:'one',pinned:true,transcribe:false,line:0}),
  });
  const get=(fixture,id)=>fixture.document.getElementById('lyrics-'+id);
  assert.equal(get(linked,'panel').hidden,false);
  assert.equal(get(linked,'editor').hidden,false);
  assert.equal(get(linked,'track').textContent,'Second');
  assert.equal(linked.played.length,0);
  get(linked,'rows').querySelectorAll('.lyrics-text')[1].focus();
  const context=linked.window.localStorage.getItem(key);
  assert.deepEqual(JSON.parse(context),{trackId:'two',pinned:true,transcribe:true,line:1,tab:'manual'});

  const pitchTracks=[];
  const reopened=await albumFixture(t,items,{lyricsContext:context,readLyrics,setLyricsPitch:async id=>pitchTracks.push(id)});
  assert.equal(get(reopened,'panel').hidden,false);
  assert.equal(get(reopened,'editor').hidden,false);
  assert.equal(get(reopened,'rows').querySelector('.selected .lyrics-text').textContent,'Second line for two');
  assert.equal(reopened.window.location.search,'?nowplaying=two');
  assert.equal(reopened.window.location.hash,'#lyrics#transcribe');
  assert.equal(reopened.played.length,0);
  assert.deepEqual(pitchTracks,['two']);
  get(reopened,'done').click();
  assert.equal(reopened.window.location.hash,'#lyrics');
  assert.deepEqual(pitchTracks,['two',null]);
  get(reopened,'edit').click();
  get(reopened,'close').click();
  assert.deepEqual(pitchTracks,['two',null,'two',null]);
  assert.equal(reopened.window.location.hash,'');
  assert.equal(reopened.window.location.search,'');
  assert.equal(reopened.window.localStorage.getItem(key),null);

  reopened.window.location.hash='#lyrics#transcribe';
  await new Promise(resolve=>reopened.window.addEventListener('hashchange',resolve,{once:true}));
  reopened.listeners.playback({current:'one',position:10,queue:['one'],index:0,duration:60,paused:true,idle:false,volume:60});
  await reopened.flush();
  assert.equal(get(reopened,'editor').hidden,false);
  assert.equal(get(reopened,'track').textContent,'First');
  assert.equal(reopened.window.location.search,'');
  const following=await albumFixture(t,items,{lyricsContext:reopened.window.localStorage.getItem(key),readLyrics});
  assert.equal(get(following,'editor').hidden,false);
  assert.equal(get(following,'track').textContent,'First','restore the last song before playback is available');
  following.listeners.playback({current:'two',position:0,queue:['two'],index:0,duration:60,paused:true,idle:false,volume:60});
  await following.flush();
  assert.equal(get(following,'track').textContent,'Second','the unpinned Lyrics panel still follows playback');
});

test('lyrics tabs keep manual edits and restore the automatic pane from its saved context',async t=>{
  const items=[song('one','First')],calls=[];
  const readLyrics=async()=>'Original lyric';
  const f=await albumFixture(t,items,{
    url:'https://mumedia.local/music?nowplaying=one#lyrics#transcribe',readLyrics,
    control:async(...args)=>{calls.push(args);return {};},
  });
  const get=(fixture,id)=>fixture.document.getElementById('lyrics-'+id);
  const manual=get(f,'manual-tab'),automatic=get(f,'automatic-tab');
  const field=()=>get(f,'rows').querySelector('.lyrics-text');
  f.listeners.playback({current:'one',position:10,queue:['one'],index:0,duration:60,paused:true,idle:false,volume:60});
  assert.equal(manual.getAttribute('aria-selected'),'true');
  field().textContent='Manual draft';
  field().dispatchEvent(new f.window.Event('input',{bubbles:true}));
  manual.focus();
  const right=new f.window.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true});
  manual.dispatchEvent(right);
  assert.equal(right.defaultPrevented,true);
  assert.deepEqual(calls,[],'tab navigation does not seek playback');
  assert.equal(f.document.activeElement,automatic);
  assert.equal(automatic.getAttribute('aria-selected'),'true');
  assert.equal(manual.tabIndex,-1);
  assert.equal(get(f,'manual').hidden,true);
  assert.equal(get(f,'automatic').hidden,false);
  assert.equal(get(f,'loop').hidden,true);
  assert.equal(f.window.location.hash,'#lyrics#transcribe#automatic');
  const context=f.window.localStorage.getItem('mumedia.lyricsContext');
  assert.equal(JSON.parse(context).tab,'automatic');
  const reopened=await albumFixture(t,items,{lyricsContext:context,readLyrics});
  assert.equal(get(reopened,'automatic').hidden,false);
  assert.equal(reopened.window.location.hash,'#lyrics#transcribe#automatic');
  get(reopened,'done').click();
  assert.equal(reopened.window.location.hash,'#lyrics');

  manual.click();
  assert.equal(get(f,'manual').hidden,false);
  assert.equal(get(f,'automatic').hidden,true);
  assert.equal(field().textContent,'Manual draft');
  assert.equal(f.window.location.hash,'#lyrics#transcribe');
});

test('lyrics undo and redo cover transcription edits and restore unsaved history across a restart',async t=>{
  const items=[song('one','First')];
  let saved=JSON.stringify({version:1,lines:[{start:10000,text:'Lyric',end:30000}]});
  const readLyrics=async()=>saved;
  const url='https://mumedia.local/music?nowplaying=one#lyrics#transcribe';
  const key='mumedia.lyricsHistory.one';
  const first=await albumFixture(t,items,{url,readLyrics});
  const get=(fixture,id)=>fixture.document.getElementById('lyrics-'+id);
  const text=fixture=>get(fixture,'rows').querySelector('.lyrics-text');
  const end=fixture=>get(fixture,'rows').querySelector('[data-boundary="end"]');
  const rowCount=fixture=>get(fixture,'rows').querySelectorAll('.lyrics-edit-row').length;
  const press=(fixture,node,key,modifiers={})=>{
    node.focus();
    const event=new fixture.window.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...modifiers});
    node.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const write=(fixture,value)=>{
    const field=text(fixture);
    field.focus();
    field.textContent=value;
    field.dispatchEvent(new fixture.window.Event('input',{bubbles:true}));
  };

  assert.equal(get(first,'undo').disabled,true);
  write(first,'Lyric e');
  write(first,'Lyric edit');
  assert.equal(press(first,text(first),'z',{ctrlKey:true}),true);
  assert.equal(text(first).textContent,'Lyric','one undo reverses a typing burst');
  assert.equal(press(first,text(first),'Z',{ctrlKey:true,shiftKey:true}),true);
  assert.equal(text(first).textContent,'Lyric edit');
  assert.equal(press(first,end(first),'ArrowRight'),true);
  assert.equal(end(first).value,'00:31.000');
  get(first,'add').click();
  get(first,'remove').click();
  assert.equal(rowCount(first),1);
  get(first,'undo').click();
  assert.equal(rowCount(first),2);
  get(first,'undo').click();
  assert.equal(rowCount(first),1);

  const reopen=fixture=>albumFixture(t,items,{url,readLyrics,localState:{[key]:fixture.window.localStorage.getItem(key)}});
  const reopened=await reopen(first);
  assert.equal(text(reopened).textContent,'Lyric edit');
  assert.equal(end(reopened).value,'00:31.000');
  assert.equal(get(reopened,'save').disabled,false);
  assert.equal(press(reopened,end(reopened),'y',{ctrlKey:true}),true);
  assert.equal(rowCount(reopened),2,'redo survives the restart');
  get(reopened,'undo').click();
  get(reopened,'undo').click();
  assert.equal(end(reopened).value,'00:30.000','undo survives the restart');
  write(reopened,'Revised lyric');
  assert.equal(get(reopened,'redo').disabled,true,'a new edit discards the old redo branch');
  reopened.window.reel.saveLyrics=async(id,value)=>{assert.equal(id,'one');saved=value;};
  get(reopened,'save').click();
  await reopened.flush();

  const afterSave=await reopen(reopened);
  assert.equal(get(afterSave,'save').disabled,true);
  get(afterSave,'undo').click();
  assert.equal(text(afterSave).textContent,'Lyric edit','saving keeps history available');
  assert.equal(get(afterSave,'save').disabled,false);

  saved=JSON.stringify({version:1,lines:[{start:10000,text:'Newer saved lyric',end:30000}]});
  const recovered=await reopen(afterSave);
  assert.equal(text(recovered).textContent,'Lyric edit','the local draft survives a changed saved revision');
  get(recovered,'undo').click();
  assert.equal(text(recovered).textContent,'Newer saved lyric');
  assert.equal(get(recovered,'save').disabled,true);
});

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
  assert.equal(window.localStorage.getItem('mumedia.volume'),'70');
  set(0);
  listeners.playback({...state,idle:true,volume:35});assert.equal(input.value,'0');
  const startupCalls=[];
  const reopened=await albumFixture(t,[song('one','First')],{
    volume:window.localStorage.getItem('mumedia.volume'),
    control:async(...args)=>{startupCalls.push(args);return {};},
  });
  assert.equal(reopened.document.querySelector('#volume-control').value,'0');
  assert.deepEqual(startupCalls,[['volume',0]]);
});

test('fetching lyrics previews an undoable draft and preserves edits made during a lookup',async t=>{
  const {document,window,flush}=await albumFixture(t,[song('one','First')],{
    url:'https://mumedia.local/music?nowplaying=one#lyrics',readLyrics:async()=>'Original lyric',
  });
  const get=id=>document.getElementById('lyrics-'+id);
  const saved=[];
  window.reel.saveLyrics=async(id,value)=>saved.push([id,JSON.parse(value)]);
  let resolveFetch;
  window.reel.fetchLyrics=id=>{
    assert.equal(id,'one');
    return new Promise(resolve=>resolveFetch=resolve);
  };
  assert.equal(get('fetch').nextElementSibling,get('edit'));
  get('fetch').click();
  assert.equal(get('fetch').disabled,true);
  assert.match(get('status').textContent,/Fetching lyrics/);
  resolveFetch('[00:12.34] Imported lyric');
  await flush();
  assert.equal(get('lines').querySelector('button').title,'Seek to 00:12.340');
  assert.equal(get('preview-actions').hidden,true);
  assert.equal(get('import-actions').hidden,false);
  assert.equal(saved.length,0);
  get('import-undo').click();
  assert.equal(get('import-actions').hidden,true);
  get('edit').click();
  assert.equal(get('rows').querySelector('.lyrics-text').textContent,'Original lyric');
  get('redo').click();
  get('done').click();
  get('import-save').click();
  await flush();
  assert.equal(get('import-actions').hidden,true);
  assert.deepEqual(saved,[['one',{version:1,lines:[{start:12340,text:'Imported lyric',end:null}]}]]);

  get('done').click();
  get('fetch').click();
  get('edit').click();
  const field=get('rows').querySelector('.lyrics-text');
  field.textContent='Edited during lookup';
  field.dispatchEvent(new window.Event('input',{bubbles:true}));
  resolveFetch('[00:01.00] Late result');
  await flush();
  assert.equal(get('rows').querySelector('.lyrics-text').textContent,'Edited during lookup');
  assert.match(get('status').textContent,/Lyrics changed during the lookup/);
});

test('lyrics panel transcribes, stamps and saves the current song with timed playback',async t=>{
  const waveformCalls=[];
  const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2048 32"><path d="M0 16 L2048 16"/></svg>';
  let resolveWaveform;
  const pendingWaveform=new Promise(resolve=>{resolveWaveform=resolve;});
  const f=await albumFixture(t,[song('one','First'),song('two','Second')],{
    waveform:async id=>{
      waveformCalls.push(id);
      return id==='one'?pendingWaveform:{svg,duration:128};
    },
  });
  const {window,document,listeners,flush}=f;
  const get=id=>document.getElementById(id),calls=[],saved=[];
  window.reel.readLyrics=async()=> '';
  window.reel.saveLyrics=async(id,text)=>saved.push([id,text]);
  window.reel.control=async(...args)=>{
    calls.push(args);
    return args[0]==='speed'?{playbackRate:args[1]}:{};
  };
  const tick=(current,position,lyricLoop=null)=>listeners.playback({
    current,position,queue:['one','two'],index:current==='one'?0:1,duration:120,paused:false,idle:false,volume:60,lyricLoop,
  });

  get('lyrics-toggle').click();
  assert.equal(get('lyrics-panel').hidden,false);
  assert.match(get('lyrics-track').textContent,/Play a song/);
  tick('one',12.34);
  await flush();
  assert.equal(get('lyrics-waveform').hidden,true);
  get('lyrics-edit').click();
  assert.equal(get('lyrics-waveform').hidden,false);
  assert.deepEqual(waveformCalls,['one'],'the seek bar and lyrics share the in-flight waveform');
  resolveWaveform({svg,duration:128});
  await flush();
  const lyricWaveform=get('lyrics-waveform-graphic').querySelector('svg');
  const viewBox=()=>lyricWaveform.getAttribute('viewBox').split(' ').map(Number);
  assert.ok(Math.abs(viewBox()[0]+42.56)<0.001);
  assert.deepEqual(viewBox().slice(1),[0,480,32],'480 SVG units cover 30 seconds at 16 units per second');
  assert.match(decodeURIComponent(get('seek').style.getPropertyValue('--waveform-mask')),/viewBox="0 0 2048 32"/);
  const lyricRows=()=>[...get('lyrics-rows').querySelectorAll('.lyrics-edit-row')];
  const boundary=(index,edge)=>lyricRows()[index].querySelector(`[data-boundary="${edge}"]`);
  const field=index=>lyricRows()[index].querySelector('span[contenteditable]');
  const key=(node,options={})=>node.dispatchEvent(new window.KeyboardEvent('keydown',{
    key:'Enter',bubbles:true,cancelable:true,...options,
  }));
  const range=lyricWaveform.querySelector('.lyrics-waveform-range');
  const loop=get('lyrics-loop');
  const zoom=get('lyrics-waveform-zoom'),waveformPlayhead=get('lyrics-waveform-playhead');
  assert.equal(zoom.closest('#lyrics-playback'),get('lyrics-time').closest('#lyrics-playback'));
  assert.equal(get('lyrics-play').nextElementSibling,get('lyrics-rate'));
  assert.equal(get('lyrics-rate').nextElementSibling,loop);
  const rate=get('lyrics-rate');
  assert.equal(rate.value,'1');
  rate.value='0.75';
  rate.dispatchEvent(new window.Event('change'));
  await flush();
  assert.equal(rate.value,'0.75');
  assert.deepEqual(calls.pop(),['speed',0.75]);
  assert.equal(loop.disabled,true);
  assert.equal(zoom.disabled,true);
  assert.equal(range.getAttribute('visibility'),'hidden');
  const paste=new window.Event('paste',{bubbles:true,cancelable:true});
  Object.defineProperty(paste,'clipboardData',{value:{getData:()=> 'First line\nSecond line'}});
  field(0).dispatchEvent(paste);
  assert.equal(paste.defaultPrevented,true);
  assert.equal(field(0).textContent,'First line');
  assert.equal(field(1).textContent,'Second line');
  field(0).focus();
  get('lyrics-stamp').click();
  assert.equal(boundary(0,'start').value,'00:12.340');
  assert.equal(range.getAttribute('visibility'),'hidden');
  assert.equal(zoom.disabled,true);
  const firstEnd=boundary(0,'end');
  firstEnd.value='00:16.125';
  key(firstEnd);
  assert.equal(range.getAttribute('visibility'),'visible');
  assert.ok(Math.abs(Number(range.getAttribute('x'))-197.44)<0.001);
  assert.ok(Math.abs(Number(range.getAttribute('width'))-60.56)<0.001);
  assert.equal(zoom.disabled,false);
  zoom.click();
  assert.equal(zoom.getAttribute('aria-pressed'),'true');
  assert.equal(zoom.title,'Zoom out');
  assert.deepEqual(viewBox(),[197.44,0,60.56,32]);
  assert.equal(waveformPlayhead.style.left,'0%');
  assert.match(get('lyrics-waveform').querySelector('figcaption').textContent,/00:12\.340.*00:16\.125/);
  tick('one',13.097);
  assert.deepEqual(viewBox(),[197.44,0,60.56,32],'the selected range stays fixed during playback');
  assert.ok(Math.abs(parseFloat(waveformPlayhead.style.left)-20)<0.001);
  tick('one',0);
  assert.equal(waveformPlayhead.hidden,true);
  zoom.click();
  assert.equal(zoom.title,'Zoom in');
  assert.equal(waveformPlayhead.hidden,false);
  assert.equal(waveformPlayhead.style.left,'50%');
  assert.deepEqual(viewBox(),[-240,0,480,32]);
  tick('one',12.34);
  zoom.click();
  field(1).focus();
  assert.equal(range.getAttribute('visibility'),'hidden');
  assert.equal(zoom.disabled,true);
  assert.equal(zoom.getAttribute('aria-pressed'),'false');
  field(0).focus();
  assert.equal(range.getAttribute('visibility'),'visible');
  assert.deepEqual(calls,[],'selecting a line leaves playback where it is');
  assert.equal(loop.disabled,false);
  const lyricLoop={id:'one',start:12340,end:16125};
  loop.click();
  assert.equal(loop.getAttribute('aria-pressed'),'true','the accent appears while the player is confirming the loop');
  assert.equal(loop.disabled,false,'pending confirmation does not dim the accent');
  await flush();
  tick('one',12.34,lyricLoop);
  assert.equal(loop.getAttribute('aria-pressed'),'true');
  assert.deepEqual(structuredClone(calls.pop()),['lyrics-loop',lyricLoop]);
  const loopTimers=new Map();
  const set=window.setTimeout.bind(window),clear=window.clearTimeout.bind(window);
  let timerId=0;
  window.setTimeout=(fn,ms,...args)=>{
    if(ms!==100)return set(fn,ms,...args);
    loopTimers.set(--timerId,fn);
    return timerId;
  };
  window.clearTimeout=id=>{if(id<0)loopTimers.delete(id);else clear(id);};
  const finishLoopEdit=()=>{
    assert.equal(loopTimers.size,1);
    loopTimers.values().next().value();
  };
  firstEnd.value='00:16.250';
  key(firstEnd);
  const firstTimer=timerId;
  assert.deepEqual(calls,[]);
  const adjustedLoop={...lyricLoop,end:16500};
  firstEnd.value='00:16.500';
  key(firstEnd);
  assert.equal(loopTimers.has(firstTimer),false,'the second edit restarts the grace period');
  assert.equal(loop.getAttribute('aria-pressed'),'true','editing a boundary keeps the loop active');
  assert.deepEqual(calls,[]);
  finishLoopEdit();
  assert.deepEqual(structuredClone(calls.pop()),['lyrics-loop',adjustedLoop]);
  await flush();
  tick('one',12.34,adjustedLoop);
  firstEnd.value='00:16.125';
  key(firstEnd);
  finishLoopEdit();
  assert.deepEqual(structuredClone(calls.pop()),['lyrics-loop',lyricLoop]);
  await flush();
  tick('one',12.34,lyricLoop);
  loop.click();
  assert.equal(loop.getAttribute('aria-pressed'),'false');
  await flush();
  tick('one',12.34);
  assert.equal(loop.getAttribute('aria-pressed'),'false');
  assert.deepEqual(structuredClone(calls.pop()),['lyrics-loop',{id:'one'}]);
  loop.click();
  await flush();
  tick('one',12.34,lyricLoop);
  assert.deepEqual(structuredClone(calls.pop()),['lyrics-loop',lyricLoop]);
  firstEnd.value='00:16.500';
  key(firstEnd);
  firstEnd.value='00:16.125';
  key(firstEnd);
  field(1).focus();
  assert.equal(loopTimers.size,0,'changing lines cancels the pending restart');
  assert.equal(loop.disabled,true);
  assert.equal(loop.getAttribute('aria-pressed'),'false');
  assert.deepEqual(structuredClone(calls.pop()),['lyrics-loop',{id:'one'}]);
  tick('one',0);
  assert.deepEqual(viewBox(),[-240,0,480,32],'the playhead stays centered at the start of the song');
  tick('two',2);
  await flush();
  assert.equal(get('lyrics-editor').hidden,true);
  tick('one',17.25);
  get('lyrics-edit').click();
  assert.equal(field(0).textContent,'First line');
  assert.equal(boundary(0,'end').value,'00:16.125');
  field(1).focus();
  key(field(1),{ctrlKey:true});
  assert.equal(boundary(1,'start').value,'00:17.250');
  tick('one',20);
  key(field(1),{ctrlKey:true,shiftKey:true});
  assert.equal(boundary(1,'end').value,'00:20.000');
  get('lyrics-save').click();
  await flush();
  assert.equal(saved[0][0],'one');
  assert.deepEqual(JSON.parse(saved[0][1]),{version:1,lines:[
    {start:12340,text:'First line',end:16125},
    {start:17250,text:'Second line',end:20000},
  ]});
  assert.equal(get('lyrics-status').textContent,'Lyrics saved.');

  get('lyrics-done').click();
  assert.equal(get('lyrics-waveform').hidden,true);
  tick('one',14);
  assert.equal(get('lyrics-lines').querySelector('[aria-current="true"]').textContent,'First line');
  tick('one',16.125);
  assert.equal(get('lyrics-lines').querySelector('[aria-current="true"]'),null);
  get('lyrics-lines').querySelectorAll('button')[1].click();
  get('lyrics-play').click();
  await flush();
  assert.deepEqual(calls,[['seek',17.25],['pause']]);
  assert.equal(get('queue-panel').hidden,false);
  assert.equal(get('lyrics-panel').parentElement,get('now-panel'));
  get('queue-toggle').click();
  assert.equal(get('lyrics-panel').hidden,true);
  assert.equal(get('queue-panel').hidden,true);

  const reopened=await albumFixture(t,[song('one','First')]);
  reopened.window.reel.readLyrics=async()=>saved[0][1];
  reopened.document.getElementById('lyrics-toggle').click();
  reopened.listeners.playback({current:'one',position:14,queue:['one'],index:0,duration:120,paused:true,idle:false,volume:60});
  await reopened.flush();
  reopened.document.getElementById('lyrics-edit').click();
  assert.equal(reopened.document.querySelector('[data-boundary="end"]').value,'00:16.125');
  assert.equal(reopened.document.getElementById('lyrics-save').disabled,true);
});

test('clicking the lyrics waveform seeks within the visible time range at either zoom level',async t=>{
  const calls=[];
  const {window,document,listeners,flush}=await albumFixture(t,[song('one','First')],{
    readLyrics:async()=>JSON.stringify({version:1,lines:[{start:30000,text:'Lyric',end:50000}]}),
    waveform:async()=>({svg:'<svg viewBox="0 0 2048 32"><path d="M0 16 L2048 16"/></svg>',duration:120}),
    control:async(...args)=>{calls.push(args);return {};},
  });
  const get=id=>document.getElementById('lyrics-'+id);
  const tick=position=>listeners.playback({
    current:'one',position,queue:['one'],index:0,duration:120,paused:true,idle:false,volume:60,
  });
  tick(40);
  get('toggle').click();
  await flush();
  get('edit').click();
  const graphic=get('waveform-graphic');
  graphic.getBoundingClientRect=()=>({left:100,width:400});
  const click=(clientX,button=0)=>graphic.dispatchEvent(new window.MouseEvent('click',{bubbles:true,button,clientX}));
  click(350);
  assert.deepEqual(calls,[],'the waveform waits for geometry before seeking');
  await flush();

  click(350,2);
  assert.deepEqual(calls,[]);
  click(350);
  assert.deepEqual(calls.pop(),['seek',43.75]);
  assert.equal(get('time').value,'00:43.750');
  tick(43.75);
  get('waveform-zoom').click();
  click(200);
  assert.deepEqual(calls.pop(),['seek',35]);
  assert.equal(get('time').value,'00:35.000');
  assert.equal(get('waveform-playhead').style.left,'25%');

  get('waveform-zoom').click();
  tick(35);
  tick(2);
  click(100);
  assert.deepEqual(calls.pop(),['seek',0]);
  tick(0);
  tick(119);
  click(500);
  assert.deepEqual(calls.pop(),['seek',120]);
  assert.deepEqual(calls,[]);
});

test('dragging moves the waveform under a centered playhead and hands off one final position',async t=>{
  const updates=[];
  const {window,document,listeners,flush}=await albumFixture(t,[song('one','First')],{
    readLyrics:async()=>'',
    waveform:async()=>({svg:'<svg viewBox="0 0 1920 32"><path d="M0 16 L1920 16"/></svg>',duration:120}),
    control:async(action,value)=>{updates.push([action,value]);return {scrubbing:true};},
  });
  const get=id=>document.getElementById('lyrics-'+id);
  const tick=position=>listeners.playback({
    current:'one',position,queue:['one'],index:0,duration:120,paused:true,idle:false,volume:60,
  });
  tick(40);
  get('toggle').click();
  await flush();
  get('edit').click();
  await flush();
  const graphic=get('waveform-graphic');
  graphic.getBoundingClientRect=()=>({left:100,width:400});
  const pointer=(type,clientX,timeStamp)=>{
    const event=new window.MouseEvent(type,{bubbles:true,clientX});
    Object.defineProperties(event,{pointerId:{value:1},timeStamp:{value:timeStamp}});
    graphic.dispatchEvent(event);
  };
  pointer('pointerdown',300,0);
  pointer('pointermove',301,20);
  assert.deepEqual(updates,[],'small movements remain a click');
  pointer('pointermove',304,100);
  assert.equal(updates[0][0],'scrub');
  assert.equal(updates[0][1].phase,'start');
  assert.ok(Math.abs(updates[0][1].rate+3)<1e-9);
  assert.equal(get('time').value,'00:39.700');
  assert.equal(get('waveform-playhead').style.left,'50%');
  const viewBox=()=>graphic.querySelector('svg').getAttribute('viewBox');
  const draggedView=viewBox();
  tick(38);
  assert.equal(viewBox(),draggedView,'playback samples do not move the viewport during a drag');
  assert.equal(get('time').value,'00:39.700');
  pointer('pointermove',292,400);
  assert.equal(updates[1][1].phase,'move');
  assert.ok(Math.abs(updates[1][1].rate-3)<1e-9);
  pointer('pointerup',290,410);
  pointer('click',290,411);
  assert.equal(updates.length,3,'releasing the drag does not also click to seek');
  assert.equal(updates[2][1].phase,'finish');
  assert.equal(updates[2][1].position,40.75);
  assert.equal(get('time').value,'00:40.750');
  tick(40.75);
  const set=window.setTimeout.bind(window),clear=window.clearTimeout.bind(window);
  let hold;
  window.setTimeout=(fn,ms,...args)=>ms===100?(hold=fn,-1):set(fn,ms,...args);
  window.clearTimeout=id=>{if(id===-1)hold=null;else clear(id);};
  pointer('pointerdown',300,500);
  pointer('pointermove',304,600);
  hold();
  assert.equal(updates.at(-1)[1].phase,'move');
  assert.equal(updates.at(-1)[1].rate,0);
  pointer('pointercancel',304,610);
  assert.equal(updates.at(-1)[1].phase,'cancel');
  assert.equal(get('time').value,'00:40.750');
});

test('the lyrics timestamp accepts typed seeks and accumulates 1 ms wheel nudges',async t=>{
  const f=await albumFixture(t,[song('one','First')]);
  const {window,document,listeners,flush}=f,calls=[];
  const get=id=>document.getElementById(id);
  window.reel.readLyrics=async()=> '';
  window.reel.control=async(...args)=>calls.push(args);
  const tick=position=>listeners.playback({
    current:'one',position,queue:['one'],index:0,duration:120,paused:true,idle:false,volume:60,
  });
  get('lyrics-toggle').click();
  tick(12.345);
  await flush();
  const timestamp=get('lyrics-time');
  assert.equal(timestamp.value,'00:12.345');
  const type=value=>{
    timestamp.focus();
    timestamp.value=value;
    timestamp.dispatchEvent(new window.Event('input',{bubbles:true}));
  };
  const key=value=>timestamp.dispatchEvent(new window.KeyboardEvent('keydown',{key:value,bubbles:true,cancelable:true}));
  const wheel=deltaY=>{
    const event=new window.WheelEvent('wheel',{deltaY,bubbles:true,cancelable:true});
    timestamp.dispatchEvent(event);
    assert.equal(event.defaultPrevented,true);
  };
  type('00:15.004');
  tick(12.346);
  assert.equal(timestamp.value,'00:15.004');
  key('Enter');
  timestamp.blur();
  tick(15.004);
  wheel(-100);
  wheel(-100);
  tick(15.004);
  wheel(100);
  assert.equal(timestamp.value,'00:15.005');
  assert.deepEqual(calls,[['seek',15.004],['seek',15.005],['seek',15.006],['seek',15.005]]);

  type('00:99.000');
  key('Enter');
  assert.equal(timestamp.validity.valid,false);
  assert.equal(calls.length,4);
  key('Escape');
  assert.equal(timestamp.value,'00:15.005');
  get('lyrics-edit').click();
  get('lyrics-stamp').click();
  assert.equal(get('lyrics-rows').querySelector('[data-boundary="start"]').value,'00:15.005');
});

test('seek arrows adjust the focused lyrics timestamp with the standard steps',async t=>{
  const calls=[];
  const {window,document,listeners,flush}=await albumFixture(t,[song('one','First')],{
    readLyrics:async()=>JSON.stringify({version:1,lines:[{start:10000,text:'Lyric',end:30000}]}),
    control:async(...args)=>{calls.push(args);return {};},
  });
  const get=id=>document.getElementById('lyrics-'+id);
  const tick=position=>listeners.playback({
    current:'one',position,queue:['one'],index:0,duration:120,paused:true,idle:false,volume:60,
  });
  const press=(input,key,modifiers={})=>{
    input.focus();
    const event=new window.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...modifiers});
    input.dispatchEvent(event);
    return event.defaultPrevented;
  };
  tick(15);
  get('toggle').click();
  await flush();
  const time=get('time');
  assert.equal(press(time,'ArrowLeft'),true);
  tick(15);
  assert.equal(press(time,'ArrowRight',{ctrlKey:true}),true);
  assert.equal(press(time,'ArrowRight',{shiftKey:true}),true);
  assert.equal(time.value,'00:19.100');
  assert.deepEqual(calls,[['seek',14],['seek',14.1],['seek',19.1]]);

  get('edit').click();
  const start=get('rows').querySelector('[data-boundary="start"]');
  const end=get('rows').querySelector('[data-boundary="end"]');
  assert.equal(press(start,'ArrowRight',{shiftKey:true}),true);
  assert.equal(press(start,'ArrowLeft',{ctrlKey:true}),true);
  assert.equal(press(end,'ArrowLeft'),true);
  assert.equal(press(end,'ArrowRight',{ctrlKey:true,shiftKey:true}),false);
  assert.equal(start.value,'00:14.900');
  assert.equal(end.value,'00:29.000');
  assert.equal(calls.length,3,'editing a boundary does not seek playback');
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

test('playback arrows use exact relative steps without intercepting text editing',async t=>{
  const f=await albumFixture(t,[song('one','First')]);
  const {window,document,listeners}=f,calls=[];
  window.reel.control=async(...args)=>calls.push(args);
  listeners.playback({current:'one',queue:['one'],index:0,paused:true,idle:false,position:12,duration:90,volume:60});
  const key=(target,name,modifiers={})=>{
    const event=new window.KeyboardEvent('keydown',{key:name,bubbles:true,composed:true,cancelable:true,...modifiers});
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const play=document.getElementById('play');
  play.focus();
  assert.equal(key(play,'ArrowLeft'),true);
  assert.equal(key(play,'ArrowRight',{ctrlKey:true}),true);
  assert.equal(key(play,'ArrowLeft',{shiftKey:true}),true);
  const seek=document.getElementById('seek');
  seek.focus();
  assert.equal(key(seek.shadowRoot.querySelector('input'),'ArrowRight'),true);
  const search=document.getElementById('search');
  search.focus();
  assert.equal(key(search,'ArrowLeft',{ctrlKey:true}),false);
  assert.deepEqual(calls,[['seek-relative',-1],['seek-relative',0.1],['seek-relative',-5],['seek-relative',1]]);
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
  assert.equal(group.querySelector('.album-track'),null);
  assert.ok(group.querySelector('.album-detail').textContent.includes('2004'));
  assert.equal(f.document.querySelector('#section-title').parentElement.hidden,true);
  assert.equal(f.document.querySelector('#settings-music #music-library-totals').textContent,'2 albums · 4 tracks');
  group.querySelector('.album-open').click();await f.flush();
  assert.deepEqual(f.played.at(-1),['two',['two','ten','disc2']]);
  const cover=[...f.document.querySelectorAll('.album-group')].find(node=>node.dataset.albumKey===group.dataset.albumKey);
  rightClick(f.window,cover.querySelector('.album-open'));
  assert.deepEqual([...f.document.querySelectorAll('.album-track')].map(r=>r.dataset.mediaId),['two','ten','disc2']);
  assert.deepEqual([...f.document.querySelectorAll('.album-disc')].map(n=>n.textContent),['Disc 1','Disc 2']);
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
    assert.equal(f.document.querySelector('.album-title').textContent,'Safe Album',query);
    rightClick(f.window,f.document.querySelector('.album-open'));
    assert.equal(f.document.querySelectorAll('.album-track').length,1,query);
    assert.equal(f.document.querySelector('.track-title').textContent,title);
    assert.equal(f.document.querySelectorAll('.album-group img').length,0);
    f.document.querySelector('#albums-back').click();
  }
  rightClick(f.window,f.document.querySelector('.album-open'));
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
  rightClick(f.window,f.document.querySelector('.album-open'));
  assert.equal(f.document.querySelector('.album-track').dataset.mediaId,'new');
  assert.equal(f.document.querySelector('.track-duration').textContent,'—');
  f.document.querySelector('.nav[data-view="all"]').click();
  assert.equal(f.document.querySelector('#grid').classList.contains('album-groups'),false);
  assert.equal(f.document.querySelectorAll('.card.music').length,2);
});

test('album and artist sorting skips opening punctuation and The while displaying the full names',async t=>{
  const f=await albumFixture(t,[
    song('z','Track',{album:'(Zebra)',artist:'Artist'}),
    song('t','Track',{album:'Theremin',artist:'Artist'}),
    song('b','Track',{album:'The “Blue”',artist:'Artist'}),
    song('a','Track',{album:"('Alpha')",artist:'Artist'}),
    song('echo-z','Track',{album:'Echo',artist:'"The Zebras"'}),
    song('echo-m','Track',{album:'Echo',artist:'Mice'}),
    song('echo-a','Track',{album:'Echo',artist:'The Ants'}),
  ]);
  const titles=[...f.document.querySelectorAll('.album-title')].map(node=>node.textContent);
  assert.deepEqual(titles,["('Alpha')",'The “Blue”','Echo','Echo','Echo','Theremin','(Zebra)']);
  const echoArtists=[...f.document.querySelectorAll('.album-group')]
    .filter(node=>node.querySelector('.album-title').textContent==='Echo')
    .map(node=>node.querySelector('.album-artist').textContent);
  assert.deepEqual(echoArtists,['The Ants','Mice','"The Zebras"']);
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
  rightClick(f.window,f.document.querySelector('.album-open'));
  assert.equal(labels('two').textContent,'002');
  assert.equal(labels('two').querySelector('.padding-zero').textContent,'00');
  assert.equal(labels('hundred').textContent,'100');
  assert.equal(labels('hundred').querySelector('.padding-zero'),null);
  assert.equal(labels('disc2').textContent,'001');
  assert.equal(labels('disc2').querySelector('.padding-zero').textContent,'00');
  assert.equal(labels('two').lastChild.nodeType,3);
  assert.equal(labels('two').lastChild.textContent,'2');
  assert.equal(labels('two').querySelector('.padding-zero').getAttribute('aria-hidden'),'true');
  f.document.querySelector('#albums-back').click();
  rightClick(f.window,f.document.querySelectorAll('.album-open')[1]);
  assert.equal(labels('ordinary').textContent,'7');
  assert.equal(labels('ordinary').querySelector('.padding-zero'),null);
});

test('Ctrl+Tab cycles sidebar categories without adding them to the Tab order',async t=>{
  const {window,document}=await albumFixture(t,[]);
  const library=[...document.querySelectorAll('.sidebar nav [data-view]')];
  const settings=[...document.querySelectorAll('.sidebar nav [data-settings-view]')];
  assert.ok([...library,...settings].every(button=>button.tabIndex===-1));
  function key(options={}){
    const event=new window.KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true,...options});
    document.activeElement.dispatchEvent(event);
    return event.defaultPrevented;
  }
  const active=buttons=>buttons.find(button=>button.classList.contains('active'));
  const search=document.querySelector('#search');
  search.focus();
  assert.equal(key(),false);
  assert.equal(key({ctrlKey:true}),true);
  assert.equal(active(library).dataset.view,'video');
  assert.equal(document.activeElement,search);
  assert.equal(key({ctrlKey:true,shiftKey:true}),true);
  assert.equal(active(library).dataset.view,'music');
  library[0].click();
  key({ctrlKey:true,shiftKey:true});
  assert.equal(active(library).dataset.view,'favorites');
  key({ctrlKey:true});
  assert.equal(active(library).dataset.view,'all');
  const dialog=document.querySelector('#settings-panel');
  dialog.showModal=()=>dialog.setAttribute('open','');
  document.querySelector('#settings-open').click();
  key({ctrlKey:true,shiftKey:true});
  assert.equal(active(settings).dataset.settingsView,'developer');
  key({ctrlKey:true});
  assert.equal(active(settings).dataset.settingsView,'library');
  assert.equal(active(library).dataset.view,'all');
});

test('Settings shares sidebar navigation and keeps the window controls available',async t=>{
  const {window,document,flush}=await albumFixture(t,[]);
  const dialog=document.getElementById('settings-panel');
  const opener=document.getElementById('settings-open');
  const windowControls=document.querySelector('.window-controls');
  const windowDrag=document.querySelector('.window-drag');
  const windowFrame=document.querySelector('.window-frame');
  const windowSurface=document.querySelector('.window-surface');
  const settingsSurface=dialog.querySelector('.settings-surface');
  dialog.showModal=()=>dialog.setAttribute('open','');
  dialog.close=()=>{
    dialog.removeAttribute('open');
    dialog.dispatchEvent(new window.Event('close'));
  };
  const actions=[];
  window.reel.windowControl=async action=>{actions.push(action);return {maximized:true};};

  opener.click();
  assert.equal(windowControls.parentElement,settingsSurface);
  assert.equal(windowDrag.parentElement,settingsSurface);
  assert.equal(windowFrame.parentElement,dialog);
  assert.equal(dialog.querySelector('.sidebar .nav.active').id,'settings-library-link');
  document.getElementById('settings-developer-link').click();
  assert.equal(dialog.querySelector('.sidebar .nav.active').id,'settings-developer-link');
  assert.equal(document.getElementById('settings-developer').hidden,false);
  assert.equal(document.getElementById('settings-library').hidden,true);
  document.getElementById('window-maximize').click();
  await flush();
  assert.deepEqual(actions,['maximize']);
  assert.equal(document.getElementById('window-maximize').getAttribute('aria-label'),'Restore window');

  document.getElementById('settings-close').click();
  assert.equal(dialog.open,false);
  assert.equal(windowControls.parentElement,windowSurface);
  assert.equal(windowDrag.parentElement,windowSurface);
  assert.equal(windowFrame.parentElement,document.body);
  assert.equal(document.activeElement,opener);
});

test('Music settings toggle zero padding immediately without restarting the album queue',async t=>{
  const f=await albumFixture(t,[
    song('one','First',{album:'Album',artist:'Artist',trackNumber:1}),
    song('ten','Last',{album:'Album',artist:'Artist',trackNumber:10})
  ]);
  const dialog=f.document.querySelector('#settings-panel');
  dialog.showModal=()=>dialog.setAttribute('open','');
  rightClick(f.window,f.document.querySelector('.album-open'));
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
  rightClick(f.window,f.document.querySelector('.album-open'));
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

test('main seek bar previews a drag and commits it once even when released at the original position',async t=>{
  const f=await progressFixture(t);
  f.window.reel.control=async(...args)=>{f.calls.push(args);return {scrubbing:true};};
  f.tick({duration:20,position:10});
  f.input.shadowRoot.querySelector('.rail').getBoundingClientRect=()=>({left:0,width:100});
  const pointer=(type,x,at)=>{
    const event=new f.window.MouseEvent(type,{button:0,clientX:x,bubbles:true,cancelable:true});
    Object.defineProperties(event,{pointerId:{value:1},timeStamp:{value:at}});
    f.input.dispatchEvent(event);
  };
  pointer('pointerdown',70,0);
  assert.deepEqual(f.calls,[]);
  pointer('pointermove',60,500);
  const [action,start]=f.calls[0];
  assert.equal(action,'scrub');
  assert.equal(start.phase,'start');
  assert.equal(start.position,12);
  assert.equal(start.rate,-4);
  f.tick({duration:20,position:11});
  assert.equal(f.input.valueAsNumber,12,'the playhead stays with the pointer');
  pointer('pointerup',50,600);
  assert.deepEqual(f.calls.map(([action,value])=>[action,value.phase,value.position]),[
    ['scrub','start',12],['scrub','finish',10],
  ]);
  assert.equal(f.calls[1][1].token,start.token);
  pointer('pointerdown',60,700);
  pointer('pointerup',60,710);
  assert.deepEqual(f.calls.at(-1),['seek',12]);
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

test('visible video cards use Shell thumbnails and keep the placeholder when no preview is available',async t=>{
  const items=['with-preview','no-preview'].map(id=>({id,kind:'video',title:id,format:'MKV',path:`C:\\Videos\\${id}.mkv`,bytes:2000}));
  const f=await albumFixture(t,items);
  const {window,document}=f;
  const created=[],requested=[];
  const src=Object.getOwnPropertyDescriptor(window.HTMLImageElement.prototype,'src');
  Object.defineProperty(window.HTMLImageElement.prototype,'src',{...src,set(value){src.set.call(this,value);created.push(this);}});
  window.reel.videoThumbnail=async id=>{
    requested.push(id);
    return id==='with-preview'?'data:image/jpeg;base64,/9j/':null;
  };
  document.querySelector('.nav[data-view="video"]').click();await f.flush();
  assert.deepEqual(requested.sort(),['no-preview','with-preview']);
  assert.equal(created.length,1);
  created[0].onload();
  const preview=document.querySelector('[aria-label="Play with-preview"]');
  assert.equal(preview.querySelector('img.card-thumbnail'),created[0]);
  assert.equal(preview.querySelector('.format').textContent,'MKV');
  const fallback=document.querySelector('[aria-label="Play no-preview"]');
  assert.match(fallback.textContent,/▷/);
  assert.equal(fallback.querySelector('img'),null);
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
  const search=document.querySelector('#search');search.value='First';search.dispatchEvent(new window.Event('input'));assert.equal(document.querySelectorAll('.album-open').length,1);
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
  rightClick(window,document.querySelector('.current-album .album-open'));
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

test('song titles open their lyrics on right-button release and show actions on hold',async t=>{
  const f=await albumFixture(t,[song('one','First',{album:'Album'}),song('two','Second',{album:'Album'})]);
  const {window,document,listeners,flush}=f;
  window.reel.readLyrics=async id=>'[00:01.00] Lyrics for '+id;
  const get=id=>document.getElementById(id);
  const tick=current=>listeners.playback({
    current,queue:['one','two'],index:current==='one'?0:1,position:12,duration:90,paused:false,idle:false,volume:60,
  });
  tick('one');
  await flush();
  assert.equal(get('lyrics-lines').textContent,'Lyrics for one');
  assert.equal(get('lyrics-playback').hidden,true);
  assert.equal(window.location.hash,'');
  rightClick(window,document.querySelector('.album-open'));
  const title=id=>document.querySelector('[data-media-id="'+id+'"] .track-title');
  rightClick(window,title('two'));
  await flush();
  assert.equal(get('lyrics-panel').hidden,false);
  assert.equal(get('lyrics-track').textContent,'Second');
  assert.equal(get('lyrics-lines').textContent,'Lyrics for two');
  assert.equal(get('lyrics-play').disabled,true);
  tick('one');
  assert.equal(get('lyrics-track').textContent,'Second');
  get('lyrics-close').click();

  let hold;
  const set=window.setTimeout.bind(window);
  window.setTimeout=(fn,ms,...args)=>ms===300?(hold=fn,-1):set(fn,ms,...args);
  title('one').dispatchEvent(new window.MouseEvent('pointerdown',{button:2,bubbles:true}));
  hold();
  title('one').dispatchEvent(new window.MouseEvent('pointerup',{button:2,bubbles:true}));
  assert.equal(get('lyrics-panel').hidden,false);
  assert.equal(get('lyrics-lines').textContent,'Lyrics for one');
  const actions=[...document.querySelectorAll('[role="menuitem"]')];
  assert.deepEqual(actions.map(button=>button.textContent),['Open lyrics','Edit tags…']);
  actions[0].click();
  await flush();
  assert.equal(get('lyrics-track').textContent,'First');
  assert.equal(get('lyrics-play').disabled,false);

  rightClick(window,document.querySelectorAll('.queue-item')[1]);
  assert.equal(get('queue-panel').hidden,false);
  assert.equal(get('lyrics-track').textContent,'Second');
  rightClick(window,get('now-title'));
  assert.equal(get('lyrics-track').textContent,'First');
  document.querySelector('.nav[data-view="all"]').click();
  rightClick(window,[...document.querySelectorAll('.card.music h3')].find(node=>node.textContent==='Second'));
  assert.equal(get('lyrics-track').textContent,'Second');
  get('lyrics-close').click();
  get('lyrics-toggle').click();
  assert.equal(get('lyrics-track').textContent,'First');
  assert.deepEqual(f.played,[]);
});

test('Theme lowercase is optional, persists, and preserves source text',async t=>{
  const key='mumedia.theme.lowercase';
  const {document,window}=await albumFixture(t,[]);
  assert.equal(document.documentElement.hasAttribute('data-lowercase'),false);
  document.querySelector('#settings-theme #theme-lowercase').click();
  assert.equal(document.documentElement.hasAttribute('data-lowercase'),true);
  assert.equal(document.querySelector('.lyrics-empty').textContent,'Lyrics?');
  const restored=await albumFixture(t,[],{localState:{[key]:window.localStorage.getItem(key)}});
  const toggle=restored.document.querySelector('#theme-lowercase');
  assert.equal(toggle.checked,true);
  toggle.click();
  assert.equal(restored.document.documentElement.hasAttribute('data-lowercase'),false);
});

test('Developer font preference switches immediately, persists and restores without replacing the library',async t=>{
  const f=await albumFixture(t,[song('a','First')]);
  const select=f.document.querySelector('#theme-interface-font'),cover=f.document.querySelector('.album-open');
  assert.equal(select.closest('section').id,'settings-developer');assert.equal(select.value,'inter');
  select.value='sf-pro';select.dispatchEvent(new f.window.Event('change'));await f.flush();
  assert.equal(f.document.documentElement.dataset.interfaceFont,'sf-pro');
  assert.equal(f.window.localStorage.getItem('mumedia.developer.interfaceFont'),'sf-pro');
  assert.equal(f.document.querySelector('.album-open'),cover);assert.equal(f.played.length,0);
  const restored=await albumFixture(t,[],{font:f.window.localStorage.getItem('mumedia.developer.interfaceFont')});
  assert.equal(restored.document.querySelector('#theme-interface-font').value,'sf-pro');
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
