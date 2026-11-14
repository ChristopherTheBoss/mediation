const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

test('a held client press starts a native drag only in the movable video viewport',async()=>{
  const calls=[],hooks=new Map();
  let buttonDown=true;
  const native={
    CreateWindowExW:()=>2n,
    GetClientRect:(_window,rect)=>Object.assign(rect,{right:640,bottom:360}),
    SetWindowPos:()=>true,
    GetCursorPos:point=>Object.assign(point,{x:-20,y:40}),
    GetSystemMetrics:()=>0,
    GetAsyncKeyState:()=>buttonDown?0x8000:0,
    ReleaseCapture:()=>calls.push('release'),
    PostMessageW:(...args)=>calls.push(args),
  };
  const koffi={
    address:handle=>handle,
    struct(){},
    load:()=>({func:signature=>native[signature.match(/(\w+)\(/)[1]]}),
  };
  const module={exports:{}};
  const source=fs.readFileSync(path.join(__dirname,'../src/video-surface.cjs'),'utf8');
  vm.runInNewContext(source,{module,require:()=>koffi,Buffer,setImmediate});
  const host=Object.assign(new EventEmitter(),{
    isDestroyed:()=>false,isVisible:()=>true,isFocused:()=>true,
    isFullScreen(){return !!this.fullscreen;},isMaximized(){return !!this.maximized;},
    getContentBounds:()=>({width:640,height:360}),
    getNativeWindowHandle:()=>Buffer.from([1,0,0,0,0,0,0,0]),
    hookWindowMessage:(message,callback)=>hooks.set(message,callback),
  });
  const surface=module.exports.createVideoSurface(host);
  const press=hooks.get(0x0201);
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  press();await flush();
  assert.deepEqual(calls,['release',[1n,0x00a1,2,0x0028ffecn]]);
  calls.length=0;
  host.fullscreen=true;press();await flush();host.fullscreen=false;
  host.maximized=true;press();await flush();host.maximized=false;
  surface.setViewport({x:20,y:20,width:600,height:320});press();await flush();surface.setViewport(null);
  press();buttonDown=false;await flush();
  assert.deepEqual(calls,[]);
});
