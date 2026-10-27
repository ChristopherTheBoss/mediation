
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {createVideoScaleTransition}=require('../src/video-scale-transition.cjs');
function fixture({fail=false}={}){
  const original={x:120,y:180,width:800,height:500};
  const client={x:128,y:211,width:784,height:461};
  const frames=[];
  const host=new EventEmitter();
  Object.assign(host,{
    full:false,bounds:{...original},content:{...client},
    isDestroyed:()=>false,isFullScreen(){return this.full;},
    getBounds(){return {...this.bounds};},getContentBounds(){return {...this.content};},
    show(){},focus(){},
    setBounds(bounds){this.bounds={...bounds};this.content={...client};},
    setFullScreen(value){
      if(fail)throw Error('Native fullscreen failed');
      this.full=value;
      this.bounds=value?{x:0,y:0,width:1920,height:1080}:{...original};
      this.content=value?{...this.bounds}:{...client};
      this.emit(value?'enter-full-screen':'leave-full-screen');
    }
  });
  const controller=createVideoScaleTransition({screen:{getDisplayMatching:()=>({bounds:{x:0,y:0,width:1920,height:1080}})}},40);
  controller.register(host,{setViewport:rect=>frames.push(rect?{...rect}:null)});
  return {controller,host,frames,original,client};
}
test('live video scales toward the display center and returns to its original content rectangle',async()=>{
  const f=fixture();const first=f.controller.setFullscreen(f.host,true);
  assert.equal(f.controller.setFullscreen(f.host,true),first);
  await first;assert.equal(f.host.full,true);assert.equal(f.frames.at(-1),null);
  const enter=f.frames.filter(Boolean);
  assert.deepEqual(enter[0],f.client);assert.deepEqual(enter.at(-1),{x:0,y:0,width:1920,height:1080});
  assert.ok(enter.some(rect=>rect.width>f.client.width&&rect.width<1920));
  f.frames.length=0;await f.controller.setFullscreen(f.host,false);
  assert.equal(f.host.full,false);assert.deepEqual(f.host.bounds,f.original);assert.equal(f.frames.at(-1),null);
  const exit=f.frames.filter(Boolean);
  assert.deepEqual(exit[0],{x:0,y:0,width:1920,height:1080});assert.deepEqual(exit.at(-1),f.client);
});
test('a failed fullscreen change resets the viewport and permits another operation',async()=>{
  const f=fixture({fail:true});
  await assert.rejects(f.controller.setFullscreen(f.host,true),/Native fullscreen failed/);
  assert.equal(f.controller.isRunning(),false);assert.equal(f.frames.at(-1),null);
});
test('hiding video cancels scaling and releases the animated viewport',async()=>{
  const f=fixture();const pending=f.controller.setFullscreen(f.host,true);
  f.host.emit('hide');await pending;
  assert.equal(f.controller.isRunning(),false);assert.equal(f.frames.at(-1),null);
  assert.equal(f.host.listenerCount('hide'),0);
});
