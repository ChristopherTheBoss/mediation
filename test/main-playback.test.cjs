const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {createRequire}=require('node:module');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {fixture}=require('./helpers/backend.cjs');

test('library selection and next-track playback continue when saving bookmarks fails',async t=>{
  const f=fixture(t),handlers=new Map(),notices=[],players=[],windows=[];
  const source=path.resolve(__dirname,'../src/main.cjs'),actualRequire=createRequire(source);
  const data={protocolVersion:1,state:{positions:{},positionSavedAt:{},dll:'',folders:[],favorites:[]},items:['a','b','c'].map(id=>({id,title:id,path:id+'.flac',kind:'music'})),settings:{},hasIndex:true};
  let storageUnavailable=false,transportOptions,initialized;
  const ready=new Promise(resolve=>initialized=resolve);
  class Backend extends EventEmitter{
    constructor(directory,options){super();transportOptions=options;}
    initialize(){return Promise.resolve(data);}
    sequenceOf(){return 0;}
    async call(method){
      if(method==='playback.save'){if(storageUnavailable)throw new Error('Rust library operation timed out: playback.save');return {saved:true};}
      if(method==='library.reconcile')return {changed:false};
      if(method==='steam.discover')return null;
      throw new Error('Unexpected backend call: '+method);
    }
  }
  class Window extends EventEmitter{
    constructor(){super();windows.push(this);this.webContents=new EventEmitter();Object.assign(this.webContents,{mainFrame:{},setWindowOpenHandler(){},send:(channel,value)=>{if(channel==='notice')notices.push(value);}});}
    isDestroyed(){return false;}setAppDetails(){}setMenu(){}setTitle(){}show(){}hide(){}isFullScreen(){return false;}getAccentColor(){return false;}
    loadFile(){return Promise.resolve();}
  }
  class Mpv extends EventEmitter{
    constructor(){super();this.ctx=true;this.commands=[];players.push(this);}
    command(...args){this.commands.push(args);}
    get(){return 'no';}
  }
  const app=new EventEmitter();Object.assign(app,{getPath:()=>f.data,setPath(){},setName(){},setAppUserModelId(){},whenReady:()=>Promise.resolve(),quit(){},commandLine:{}});
  const powerMonitor=new EventEmitter(),electron={app,BrowserWindow:Window,BaseWindow:Window,powerMonitor,protocol:{registerSchemesAsPrivileged(){},handle(){}},ipcMain:{handle:(name,fn)=>handlers.set(name,fn)},Menu:{buildFromTemplate(){},setApplicationMenu(){}},dialog:{showErrorBox:(title,message)=>assert.fail(title+': '+message)}};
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
    './designer.cjs':{createAnimationDesigner:()=>({})},
  };
  const context=vm.createContext({require:name=>Object.hasOwn(mocks,name)?mocks[name]:actualRequire(name),__dirname:path.dirname(source),process:{platform:'win32',argv:[],env:{REEL_DATA_DIR:f.data}},console,setTimeout,clearTimeout,clearInterval(){},setInterval(){initialized();return 1;}});
  vm.runInContext('(function(){\n'+fs.readFileSync(source,'utf8')+'\n})();',context,{filename:source});await ready;
  assert.equal(transportOptions.autoRestart,true);assert.equal(transportOptions.powerMonitor,powerMonitor);
  const contents=windows[0].webContents,event={sender:contents,senderFrame:contents.mainFrame};
  const first=await handlers.get('player:play')(event,'a',['a','b','c']);assert.equal(first.ok,true);
  players[0].emit('state',{position:34,duration:200,paused:false,idle:false});
  storageUnavailable=true;
  const selected=await handlers.get('player:play')(event,'b',['a','b','c']);
  assert.equal(selected.ok,true);assert.equal(selected.value.current,'b');assert.equal(selected.value.positions.a,34);
  const next=await handlers.get('player:control')(event,'next');
  assert.equal(next.ok,true);assert.equal(next.value.current,'c');
  assert.deepEqual(players[0].commands.filter(command=>command[0]==='loadfile').map(command=>command[1]),['a.flac','b.flac','c.flac']);
  assert.ok(notices.some(message=>message.includes('Could not save playback position')));
});
