const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {createRequire}=require('node:module');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {fixture}=require('./helpers/backend.cjs');

test('library selection and next-track playback continue when saving bookmarks fails',async t=>{
  const f=fixture(t),handlers=new Map(),notices=[],players=[],windows=[],events=[];
  const source=path.resolve(__dirname,'../src/main.cjs'),actualRequire=createRequire(source);
  const items=['a','b','c'].map(id=>({id,title:id,path:id+'.flac',kind:'music'}));
  items[0].tags={title:'Stars & Sky',artist:'A+B',album:'Live / 2026'};
  items.push({id:'movie',title:'Movie',path:'movie.mkv',kind:'video'});
  const data={protocolVersion:1,state:{positions:{},positionSavedAt:{},dll:'',folders:[],favorites:[]},items,settings:{developer_desktop_blur:'1'},hasIndex:true};
  const blurChanges=[];
  let storageUnavailable=false,transportOptions,initialized;
  const ready=new Promise(resolve=>initialized=resolve);
  class Backend extends EventEmitter{
    constructor(directory,options){super();transportOptions=options;}
    initialize(){return Promise.resolve(data);}
    sequenceOf(){return 0;}
    async call(method,params){
      if(method==='playback.save'){if(storageUnavailable)throw new Error('Rust library operation timed out: playback.save');return {saved:true};}
      if(method==='library.reconcile')return {changed:false};
      if(method==='steam.discover')return null;
      if(method==='settings.set'){
        if(storageUnavailable)throw new Error('Could not save settings');
        assert.ok(['developer_desktop_blur','music_media_break_ms'].includes(params.key));
        data.settings={...data.settings,[params.key]:params.key==='music_media_break_ms'?String(params.value):(params.value?'1':'0')};
        return data;
      }
      throw new Error('Unexpected backend call: '+method);
    }
  }
  class Window extends EventEmitter{
    constructor(){super();windows.push(this);this.webContents=new EventEmitter();Object.assign(this.webContents,{mainFrame:{},setWindowOpenHandler(){},send:(channel,value)=>{events.push([channel,value]);if(channel==='notice')notices.push(value);}});}
    isDestroyed(){return false;}setAppDetails(){}setMenu(menu){this.menu=menu;}setTitle(){}getAccentColor(){return false;}
    show(){this.visible=true;}hide(){this.visible=false;this.emit('hide');}focus(){this.focused=true;}
    isFullScreen(){return !!this.fullscreen;}
    isVisible(){return !!this.visible;}isMinimized(){return false;}
    setAccentColor(){}
    setFullScreen(value){this.fullscreen=value;this.emit(value?'enter-full-screen':'leave-full-screen');}
    close(){this.emit('close',{preventDefault(){}});}
    loadFile(){return Promise.resolve();}
  }
  class Mpv extends EventEmitter{
    setPeakMeterActive(){}
    constructor(){super();this.ctx=true;this.pitch=1;this.commands=[];this.entries=[];this.serial=0;this.pos=0;players.push(this);}
    command(...args){
      this.commands.push(args);
      if(args[0]==='loadfile'){
        if(args[2]==='replace'){this.entries=[];this.pos=0;}
        this.entries.push(String(++this.serial));
      }
      if(args[0]==='playlist-remove'){this.entries.splice(args[1],1);if(this.pos>args[1])this.pos--;}
      if(args[0]==='set'&&args[1]==='pitch')this.pitch=args[2];
    }
    get(name){
      if(name==='playlist-playing-pos')return String(this.pos);
      if(/^playlist\/\d+\/id$/.test(name))return this.entries[Number(name.split('/')[1])]??null;
      if(name==='volume-gain')return '0';
      if(name==='pitch')return String(this.pitch);
      if(name==='seekable')return 'yes';
      return name==='hwdec-current'&&this.hwdec?'d3d11va':'no';
    }
  }
  const app=new EventEmitter();Object.assign(app,{getPath:()=>f.data,getVersion:()=>'0.1.0',setPath(){},setName(){},setAppUserModelId(){},removeAsDefaultProtocolClient:()=>true,whenReady:()=>Promise.resolve(),quit(){},commandLine:{}});
  const opened=[];
  const powerMonitor=new EventEmitter(),electron={app,shell:{openExternal:async uri=>opened.push(uri)},BrowserWindow:Window,BaseWindow:Window,powerMonitor,protocol:{registerSchemesAsPrivileged(){},handle(){}},ipcMain:{handle:(name,fn)=>handlers.set(name,fn)},Menu:{buildFromTemplate:template=>template,setApplicationMenu(){}},dialog:{showErrorBox:(title,message)=>assert.fail(title+': '+message)}};
  const transition={isRunning:()=>false,register(){},cancel(){},wait:()=>Promise.resolve()};
  const mocks={
    electron,
    './windows-shortcut.cjs':{prepareShortcutLaunch:()=>({ok:true}),windowRelaunchDetails:()=>({})},
    './color-profile.cjs':{createColorProfilePreference:()=>({enabled:true,active:true})},
    './backend.cjs':{LibraryBackend:Backend},
    './mpv.cjs':{Mpv,findMpvLibrary:()=>true},
    './window-accent.cjs':{readDefaultAccentColor:()=>null},
    './resize-border.cjs':{attachResizeBorder(){}},
    './video-surface.cjs':{createVideoSurface:()=>({handle:0})},
    './fullscreen-transition.cjs':{createFullscreenTransition:()=>transition},
    './video-scale-transition.cjs':{createVideoScaleTransition:()=>transition},
    './developer-tools.cjs':{attachDeveloperTools:()=>({})},
    './developer-canvas.cjs':{createDeveloperCanvas:()=>({})},
    './desktop-blur.cjs':{createDesktopBlur:()=>({refresh(){},setEnabled:enabled=>blurChanges.push(enabled)})},
    './designer.cjs':{createAnimationDesigner:()=>({})},
  };
  const requests=[],responses=[];
  const fetch=async(url,options)=>{requests.push({url,options});return responses.shift();};
  const context=vm.createContext({require:name=>Object.hasOwn(mocks,name)?mocks[name]:actualRequire(name),__dirname:path.dirname(source),process:{platform:'win32',argv:[],env:{REEL_DATA_DIR:f.data}},console,fetch,URL,AbortSignal,setTimeout,clearTimeout,clearInterval(){},setInterval(){initialized();return 1;}});
  vm.runInContext('(function(){\n'+fs.readFileSync(source,'utf8')+'\n})();',context,{filename:source});await ready;
  assert.equal(transportOptions.autoRestart,true);assert.equal(transportOptions.powerMonitor,powerMonitor);
  const contents=windows[0].webContents,event={sender:contents,senderFrame:contents.mainFrame};
  await t.test('shadow enables native click-through until re-entry or renderer replacement',()=>{
    const calls=[];
    windows[0].setIgnoreMouseEvents=(...args)=>calls.push(args);
    const hover=value=>contents.emit('ipc-message',event,'window:shadow-pass-through',value);
    hover(true);hover(true);hover(false);hover(true);
    contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});
    assert.deepEqual(calls.map(([ignore,options])=>[ignore,options.forward]),[
      [true,true],[false,undefined],[true,true],[false,undefined],
    ]);
  });
  await t.test('Spotify album launch passes only a validated album URI to the shell',async()=>{
    const launch=handlers.get('music:open-spotify-album');
    assert.match((await launch(event,'https://example.com')).error,/Invalid Spotify album ID/);
    assert.deepEqual(opened,[]);
    assert.equal((await launch(event,'0sNOF9WDwhWunNAHPD3Baj')).ok,true);
    assert.deepEqual(opened,['spotify:album:0sNOF9WDwhWunNAHPD3Baj']);
  });
  await t.test('Bandcamp launches an album-only search when a release group is unknown',async()=>{
    const launch=handlers.get('music:open-bandcamp');
    assert.equal((await launch(event,{artist:'A+B',title:'Live / 2026'})).ok,true);
    const url=new URL(opened.at(-1));
    assert.equal(url.origin+url.pathname,'https://bandcamp.com/search');
    assert.deepEqual(Object.fromEntries(url.searchParams),{q:'A+B Live / 2026',item_type:'a'});
    assert.match((await launch(event,{artist:'Artist'})).error,/album title/);
  });
  await t.test('desktop blur restores the saved setting and only applies changes after saving',async()=>{
    assert.deepEqual(blurChanges,[true]);
    const toggle=handlers.get('developer:desktop-blur');
    storageUnavailable=true;
    try{assert.match((await toggle(event,false)).error,/Could not save settings/);}
    finally{storageUnavailable=false;}
    assert.deepEqual(blurChanges,[true]);
    const disabled=await toggle(event,false);
    assert.equal(disabled.value.desktopBlurEnabled,false);
    assert.equal(data.settings.developer_desktop_blur,'0');
    assert.deepEqual(blurChanges,[true,false]);
  });
  await t.test('Ctrl plus, equals, minus and zero control library zoom',()=>{
    let level=0;
    contents.getZoomLevel=()=>level;
    contents.setZoomLevel=value=>{level=value;};
    function press(key,options={}){
      let prevented=false;
      contents.emit('before-input-event',{preventDefault(){prevented=true;}},{type:'keyDown',control:true,key,...options});
      return prevented;
    }
    assert.equal(press('='),true);
    assert.equal(press('+',{shift:true,code:'Equal'}),true);
    assert.equal(press('+',{code:'NumpadAdd'}),true);
    assert.equal(level,3);
    assert.equal(press('-'),true);
    assert.equal(level,2);
    assert.equal(press('0'),true);
    assert.equal(press('-',{code:'NumpadSubtract'}),true);
    assert.equal(level,-1);
    assert.equal(press('=',{control:false}),false);
    assert.equal(press('=',{alt:true}),false);
    assert.equal(press('=',{type:'keyUp'}),false);
    assert.equal(level,-1);
  });
  await t.test('LRCLIB lookup uses song tags, prefers timed lyrics and honors retry delays',async()=>{
    const lookup=handlers.get('lyrics:fetch');
    responses.push(Response.json({syncedLyrics:'[00:01.25] A line',plainLyrics:'A line'}));
    assert.equal((await lookup(event,'a')).value,'[00:01.25] A line');
    assert.equal(requests[0].url.origin+requests[0].url.pathname,'https://lrclib.net/api/get');
    assert.deepEqual(Object.fromEntries(requests[0].url.searchParams),{
      track_name:'Stars & Sky',artist_name:'A+B',album_name:'Live / 2026',
    });
    assert.equal(requests[0].options.headers['User-Agent'],'Mediation/0.1.0');
    responses.push(Response.json({syncedLyrics:null,plainLyrics:'Untimed line'}));
    assert.equal((await lookup(event,'a')).value,'Untimed line');
    responses.push(new Response(null,{status:404}));
    assert.equal((await lookup(event,'a')).value,null);
    assert.match((await lookup(event,'b')).error,/track title and artist/);
    responses.push(new Response(null,{status:429,headers:{'Retry-After':'30'}}));
    assert.match((await lookup(event,'a')).error,/30 seconds/);
    assert.match((await lookup(event,'a')).error,/wait/);
    assert.equal(requests.length,4);
  });
  const control=handlers.get('player:control');
  const transport=player=>player.commands.filter(([action,file,mode])=>action!=='playlist-remove'&&!(action==='loadfile'&&mode==='append'));
  const volumeCommands=player=>transport(player).filter(([action,name])=>action==='loadfile'||name==='volume');
  assert.equal((await control(event,'volume',42)).ok,true);
  assert.equal((await control(event,'speed',0.75)).value.playbackRate,0.75);
  assert.equal((await control(event,'speed',0)).ok,false);
  assert.equal(players.length,0);
  const first=await handlers.get('player:play')(event,'a',['a','b','c']);assert.equal(first.ok,true);
  assert.deepEqual(volumeCommands(players[0])[0],['set','volume',42]);
  assert.equal(volumeCommands(players[0])[1][0],'loadfile');
  assert.ok(players[0].commands.some(([action,name,value])=>action==='set'&&name==='speed'&&value===0.75));
  players[0].emit('state',{position:34,duration:200,paused:false,idle:false});
  assert.equal((await control(event,'volume',58)).ok,true);
  assert.deepEqual(players[0].commands.at(-1),['set','volume',58]);
  assert.equal((await control(event,'speed',1.5)).value.playbackRate,1.5);
  assert.deepEqual(players[0].commands.at(-1),['set','speed',1.5]);
  assert.equal((await control(event,'seek-relative',-0.1)).ok,true);
  assert.deepEqual(players[0].commands.at(-1),['seek',-0.1,'relative+exact']);
  await t.test('native scrub changes direction and restores playback at the released position',async()=>{
    const player=players[0],send=(phase,value)=>control(event,'scrub',{phase,id:'a',token:1,...value});
    assert.equal((await send('start',{position:33.5,rate:-3})).value.scrubbing,true);
    assert.deepEqual(transport(player).slice(-7),[
      ['set','keep-open','always'],['set','pause','yes'],['set','volume-gain',20*Math.log10(.5)],['set','play-direction','backward'],
      ['set','speed',3],['seek',33.5,'absolute+exact'],['set','pause','no'],
    ]);
    assert.equal((await send('move',{position:33,rate:0})).ok,true);
    assert.deepEqual(player.commands.at(-1),['set','pause','yes']);
    assert.equal((await send('move',{position:33.25,rate:2})).ok,true);
    assert.deepEqual(player.commands.slice(-4),[
      ['set','play-direction','forward'],['set','speed',2],['seek',33.25,'absolute+exact'],['set','pause','no'],
    ]);
    assert.equal((await control(event,'volume',40)).ok,true);
    assert.deepEqual(player.commands.at(-1),['set','volume',40]);
    assert.equal((await send('finish',{position:34})).ok,true);
    assert.deepEqual(transport(player).slice(-6),[
      ['set','pause','yes'],['set','volume-gain',0],['set','speed',1.5],['seek',34,'absolute+exact'],['set','keep-open','no'],['set','pause','no'],
    ]);
    player.emit('state',{position:34,duration:200,paused:true,idle:false});
    assert.equal((await send('start',{position:33.5,rate:-3})).value.scrubbing,true);
    assert.equal((await send('cancel')).ok,true);
    assert.deepEqual(transport(player).slice(-6),[
      ['set','volume-gain',0],['set','play-direction','forward'],['set','speed',1.5],['seek',34,'absolute+exact'],['set','keep-open','no'],['set','pause','yes'],
    ]);
    player.emit('state',{position:34,duration:200,paused:false,idle:false});
  });
  await t.test('transcription halves the pitch shift only for its active song',async()=>{
    const player=players[0],setPitchTrack=handlers.get('lyrics:pitch');
    assert.equal((await setPitchTrack(event,'b')).ok,true);
    assert.equal(player.pitch,1);
    assert.equal((await setPitchTrack(event,'a')).ok,true);
    assert.equal(player.pitch,1/Math.sqrt(1.5));
    assert.equal((await control(event,'speed',2)).ok,true);
    assert.equal(player.pitch,1/Math.sqrt(2));
    assert.equal((await control(event,'speed',0.5)).ok,true);
    assert.equal(player.pitch,1/Math.sqrt(0.5));
    const scrub=(phase,position,rate)=>control(event,'scrub',{phase,id:'a',token:3,position,rate});
    assert.equal((await scrub('start',33.5,-3)).ok,true);
    assert.equal(player.pitch,1);
    assert.equal((await scrub('finish',34)).ok,true);
    assert.equal(player.pitch,1/Math.sqrt(0.5));
    assert.equal((await setPitchTrack(event,null)).ok,true);
    assert.equal(player.pitch,1);
    assert.equal((await control(event,'speed',1.5)).ok,true);
  });
  await t.test('a lyric loop uses precise native A–B markers and can be turned off',async()=>{
    const player=players[0];
    assert.equal((await control(event,'lyrics-loop',{id:'b',start:12345,end:15678})).ok,false);
    assert.equal((await control(event,'lyrics-loop',{id:'a',start:12345,end:200001})).ok,false);
    assert.equal((await control(event,'lyrics-loop',{id:'a',start:12345,end:15678})).ok,true);
    assert.deepEqual(player.commands.slice(-3),[
      ['set','ab-loop-a',12.345],['set','ab-loop-b',15.678],['seek',12.345,'absolute+exact'],
    ]);
    assert.equal((await control(event,'lyrics-loop',{id:'a',start:12_345,end:16_250})).ok,true);
    assert.deepEqual(player.commands.slice(-4),[
      ['set','ab-loop-b','no'],['set','ab-loop-a',12.345],['set','ab-loop-b',16.25],['seek',12.345,'absolute+exact'],
    ]);
    assert.equal((await control(event,'lyrics-loop',{id:'a'})).ok,true);
    assert.deepEqual(player.commands.at(-1),['set','ab-loop-b','no']);
    assert.equal((await control(event,'lyrics-loop',{id:'a',start:12345,end:15678})).ok,true);
  });
  storageUnavailable=true;
  events.length=0;
  const selected=await handlers.get('player:play')(event,'b',['a','b','c']);
  assert.equal(selected.ok,true);assert.equal(selected.value.current,'b');assert.equal(selected.value.positions.a,34);
  assert.deepEqual(transport(players[0]).at(-5),['set','ab-loop-b','no']);
  assert.deepEqual(transport(players[0]).at(-2),['set','speed',1.5]);
  const next=await handlers.get('player:control')(event,'next');
  assert.equal(next.ok,true);assert.equal(next.value.current,'c');
  const paused=await control(event,'pause');
  assert.equal(paused.ok,true);
  for(const response of [selected,next,paused])assert.equal(Object.hasOwn(response.value,'items'),false);
  assert.equal(events.some(([channel])=>channel==='library'),false);
  assert.deepEqual(events.filter(([channel])=>channel==='playback').map(([,event])=>event.current),['b','c']);
  assert.deepEqual(transport(players[0]).filter(command=>command[0]==='loadfile').map(command=>command[1]),['a.flac','b.flac','c.flac']);
  players[0].emit('state',{position:0,duration:0,idle:true});
  const commandsBeforeIdleChange=players[0].commands.length;
  assert.equal((await control(event,'volume',0)).ok,true);
  assert.equal(players[0].commands.length,commandsBeforeIdleChange);
  assert.equal((await handlers.get('player:play')(event,'a',['a','b','c'])).ok,true);
  assert.deepEqual(volumeCommands(players[0]).at(-2),['set','volume',0]);
  assert.ok(notices.some(message=>message.includes('Could not save playback position')));
  await t.test('native handoffs advance repeated songs once without loading them twice or waiting for bookmarks',async()=>{
    const player=players[0],old=player.entries.slice(),play=handlers.get('player:play');
    const start=player.commands.length;
    await play(event,'a',['a','b','b']);
    events.length=0;
    player.emit('ended',old[0]);player.emit('file-started',old[1]);
    assert.equal(events.length,0,'ignore old queue events after replacement');
    for(let i=1;i<=2;i++){
      const [from,to]=player.entries;
      assert.ok(from&&to&&from!==to);
      player.pos=1;player.emit('ended',from);player.emit('file-started',to);player.emit('file-loaded',to);
      const status=events.filter(([c])=>c==='playback').at(-1)[1];
      assert.equal(status.index,i);assert.equal(status.current,'b');assert.equal(status.idle,false);
      assert.equal(status.position,0);
    }
    assert.deepEqual(player.commands.slice(start).filter(([op])=>op==='loadfile').map(c=>c.slice(1,3)),[
      ['a.flac','replace'],['b.flac','append'],['b.flac','append'],
    ]);
    player.emit('ended',player.entries[0]);await new Promise(resolve=>setImmediate(resolve));
    assert.ok(notices.includes('Queue finished'));
  });
  await t.test('music lookahead respects live disc-pause changes and does not append video',async()=>{
    storageUnavailable=false;
    const player=players[0],play=handlers.get('player:play'),delay=handlers.get('music:media-break');
    items.find(x=>x.id==='b').tags={album:'Pair',discNumber:1};
    items.find(x=>x.id==='c').tags={album:'Pair',discNumber:2};
    await play(event,'b',['b','c','movie']);
    assert.equal(player.entries.length,1);
    await delay(event,0);assert.equal(player.entries.length,2);
    await delay(event,3000);assert.equal(player.entries.length,1);
    player.emit('ended',player.entries[0]);
    assert.equal(events.filter(([c])=>c==='playback').at(-1)[1].intermission.kind,'disc');
    await control(event,'pause');
    assert.equal(player.entries.length,1,'video remains on the explicit playback path');
    assert.equal(player.commands.filter(([op])=>op==='loadfile').at(-1)[1],'c.flac');
  });
  await t.test('hardware-decoded video uses forward previews and seeks on backward release',async()=>{
    await handlers.get('player:play')(event,'a',['a','movie']);
    assert.equal((await control(event,'next')).value.current,'movie');
    const player=players[0];
    player.hwdec=true;
    player.emit('state',{position:20,duration:90,paused:false,idle:false});
    const send=(phase,value)=>control(event,'scrub',{phase,id:'movie',token:2,...value});
    const start=player.commands.length;
    assert.equal((await send('start',{position:18,rate:-2})).value.scrubbing,true);
    assert.ok(!player.commands.slice(start).some(([action,name])=>action==='seek'||name==='play-direction'));
    assert.equal((await send('move',{position:19,rate:2})).value.scrubbing,true);
    assert.deepEqual(player.commands.slice(-3),[['set','speed',2],['seek',19,'absolute+exact'],['set','pause','no']]);
    assert.equal((await send('finish',{position:15})).value.scrubbing,true);
    assert.deepEqual(player.commands.at(-3),['seek',15,'absolute+exact']);
  });
  await t.test('Escape closes windowed and fullscreen video and pauses playback',()=>{
    const [library,video]=windows;
    const escape=video.menu[0].submenu.find(item=>item.accelerator==='Escape');
    for(const fullscreen of [false,true]){
      library.focused=false;
      video.show();
      video.setFullScreen(fullscreen);
      escape.click();
      assert.equal(video.visible,false);
      assert.equal(video.isFullScreen(),false);
      assert.equal(library.focused,true);
      assert.deepEqual(players[0].commands.at(-1),['set','pause','yes']);
    }
  });
});
