
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {createFullscreenTransition}=require('../src/fullscreen-transition.cjs');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function fixture({failSwitch=false,gateCue=false,gateReveal=false}={}){
  const calls=[],overlays=[];
  class Overlay extends EventEmitter{
    constructor(options){super();this.options=options;this.dead=false;overlays.push(this);
      this.webContents=new EventEmitter();
      this.webContents.setWindowOpenHandler=()=>{};
      this.webContents.executeJavaScript=source=>{
        if(source.includes('cover')){calls.push('cover');return new Promise((resolve,reject)=>{this.cover=()=>{calls.push('black');resolve();};this.reject=reject;});}
        if(source.includes('startReveal')){calls.push('reveal');return Promise.resolve();}
        if(source.includes('playbackCue')){calls.push('cue');return gateCue?new Promise((resolve,reject)=>{this.cue=resolve;this.rejectCue=reject;}):Promise.resolve(500);}
        calls.push('finish-reveal');return gateReveal?new Promise((resolve,reject)=>{this.finish=resolve;this.rejectFinish=reject;}):Promise.resolve();
      };
    }
    setMenu(){}setIgnoreMouseEvents(value){assert.equal(value,true);}
    async loadFile(){}showInactive(){calls.push('show-overlay');}
    isDestroyed(){return this.dead;}
    destroy(){this.dead=true;this.reject?.(Error('Window destroyed'));this.rejectCue?.(Error('Window destroyed'));this.rejectFinish?.(Error('Window destroyed'));this.emit('closed');calls.push('destroy');}
  }
  const video=new EventEmitter();
  Object.assign(video,{full:false,isDestroyed:()=>false,isFullScreen(){return this.full;},getBounds:()=>({x:100,y:100,width:800,height:500}),show(){},focus(){},
    setFullScreen(value){calls.push('switch');if(failSwitch)throw Error('Native switch failed');this.full=value;this.emit('enter-full-screen');}
  });
  const controller=createFullscreenTransition({BrowserWindow:Overlay,screen:{getDisplayMatching:()=>({bounds:{x:0,y:0,width:1920,height:1080}})}});
  return {calls,overlays,video,controller};
}
test('fullscreen waits for black, coalesces repeated requests, then reveals and destroys the overlay',async()=>{
  const f=fixture();const first=f.controller.enter(f.video);
  assert.equal(f.controller.enter(f.video),first);
  await flush();assert.equal(f.video.full,false);assert.equal(f.overlays.length,1);
  f.overlays[0].cover();await first;
  assert.deepEqual(f.calls,['show-overlay','cover','black','switch','reveal','cue','finish-reveal','destroy']);
  assert.equal(f.video.full,true);assert.equal(f.controller.isRunning(),false);
});
test('a failed fullscreen switch removes the black overlay and surfaces the failure',async()=>{
  const f=fixture({failSwitch:true});const pending=f.controller.enter(f.video);
  await flush();f.overlays[0].cover();await assert.rejects(pending,/Native switch failed/);
  assert.equal(f.overlays[0].dead,true);assert.equal(f.controller.isRunning(),false);
  assert.equal(f.calls.includes('reveal'),false);
});
test('cancelling or hiding the video during cover removes the overlay without entering fullscreen',async()=>{
  const f=fixture();const pending=f.controller.enter(f.video);
  await flush();f.video.emit('hide');await pending;
  assert.equal(f.video.full,false);assert.equal(f.overlays[0].dead,true);
  assert.equal(f.controller.isRunning(),false);
  const again=f.controller.enter(f.video);await flush();f.overlays[1].cover();await again;
  assert.equal(f.video.full,true);
});

test('playback stays held until the reveal cue and starts before the reveal finishes',async()=>{
  const f=fixture({gateCue:true,gateReveal:true});
  const pending=f.controller.enter(f.video,{hold:()=>f.calls.push('hold'),play:()=>f.calls.push('play'),restore:()=>f.calls.push('restore')});
  await flush();assert.equal(f.calls[0],'hold');f.overlays[0].cover();
  while(!f.overlays[0].cue)await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(f.calls.includes('play'),false);assert.equal(f.overlays[0].dead,false);
  f.overlays[0].cue(500);await flush();
  assert.equal(f.calls.includes('play'),true);assert.equal(f.overlays[0].dead,false);
  f.overlays[0].finish();await pending;
  assert.equal(f.calls.includes('restore'),false);assert.equal(f.overlays[0].dead,true);
});
test('cancelling during reveal restores playback and prevents the delayed play cue',async()=>{
  const f=fixture({gateCue:true,gateReveal:true});
  const pending=f.controller.enter(f.video,{hold:()=>f.calls.push('hold'),play:()=>f.calls.push('play'),restore:()=>f.calls.push('restore')});
  await flush();f.overlays[0].cover();
  while(!f.overlays[0].cue)await new Promise(resolve=>setTimeout(resolve,10));
  f.controller.cancel();await pending;
  assert.equal(f.calls.includes('restore'),true);assert.equal(f.calls.includes('play'),false);assert.equal(f.overlays[0].dead,true);
});

test('library video is shown and prepared only after the screen is black',async()=>{
  const f=fixture();let shown=false,prepared=false;
  f.video.show=()=>{assert.ok(f.calls.includes('black'));shown=true;};
  const pending=f.controller.enter(f.video,{showWhenCovered:true,prepare:()=>{assert.equal(shown,true);assert.ok(f.calls.includes('black'));prepared=true;}});
  await flush();assert.equal(shown,false);assert.equal(prepared,false);
  f.overlays[0].cover();await pending;
  assert.equal(prepared,true);assert.equal(f.video.full,true);
});
test('a new library selection in an already-fullscreen window still gets the cover and reveal',async()=>{
  const f=fixture();f.video.full=true;let prepared=false;
  const pending=f.controller.enter(f.video,{showWhenCovered:true,prepare:()=>{prepared=true;}});
  await flush();f.overlays[0].cover();await pending;
  assert.equal(prepared,true);assert.equal(f.calls.includes('switch'),false);
  assert.equal(f.calls.includes('reveal'),true);
});
