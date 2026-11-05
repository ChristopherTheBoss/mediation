const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mediaBoundary,mediaBreakDuration,createMediaBreak}=require('../src/media-break.cjs');
const song=(disc=1,side,extra={})=>({kind:'music',path:'C:/Music/Album/song.flac',tags:{album:'Album',albumArtist:'Artist',discNumber:disc,...(side?{vinylSide:side}:{}),...extra}});
test('only known side or disc changes within a music album create a break',()=>{
  assert.equal(mediaBoundary(song(),song()),null);
  assert.deepEqual(mediaBoundary(song(1),song(2)),{kind:'disc',label:'Disc 2'});
  assert.deepEqual(mediaBoundary(song(1,'A'),song(1,'b')),{kind:'side',label:'Side B'});
  assert.equal(mediaBoundary(song(1),song(1,'B')),null,'missing side is not a guessed boundary');
  assert.equal(mediaBoundary(song(1),song(2,undefined,{album:'Another album'})),null);
  assert.equal(mediaBoundary(song(1),song(2,undefined,{albumArtist:'Another artist'})),null);
  assert.equal(mediaBoundary(song(),{...song(2),kind:'video'}),null);
  assert.equal(mediaBoundary(undefined,song()),null);
  const blank=(folder,side)=>({kind:'music',path:`C:/Music/Album/Side ${folder}/song.flac`,tags:{vinylSide:side}});
  assert.deepEqual(mediaBoundary(blank('A','A'),blank('B','B')),{kind:'side',label:'Side B'});
  assert.equal(mediaBoundary({...song(),tags:{album:'Untitled',discNumber:1}}, {...song(),path:'C:/Other/song.flac',tags:{album:'Untitled',discNumber:2}}),null);
});
test('default delay is three seconds, zero disables it, and invalid settings fall back safely',()=>{
  assert.equal(mediaBreakDuration({}),3000);
  assert.equal(mediaBreakDuration({music_media_break_ms:'0'}),0);
  assert.equal(mediaBreakDuration({music_media_break_ms:'4500'}),4500);
  assert.equal(mediaBreakDuration({music_media_break_ms:'120000'}),60000,'previously saved longer delays are capped');
  for(const value of ['-1','NaN','1.5'])assert.equal(mediaBreakDuration({music_media_break_ms:value}),3000);
});
function fixture(){
  let timer=0;const callbacks=new Map(),calls=[],states=[],failures=[];
  const controller=createMediaBreak({advance:next=>calls.push(next),changed:()=>states.push(controller.pending),failure:message=>failures.push(message),now:()=>1000,setTimer:(fn,ms)=>{callbacks.set(++timer,{fn,ms});return timer;},clearTimer:()=>{}});
  return {controller,calls,states,failures,callbacks};
}
test('a boundary waits before advancing once, and Play can finish that wait immediately',()=>{
  const f=fixture(),boundary={kind:'side',label:'Side B'};
  assert.equal(f.controller.start(boundary,2,3000),true);
  assert.deepEqual(f.controller.pending,{...boundary,next:2,until:4000});
  assert.deepEqual(f.calls,[]);assert.equal(f.callbacks.get(1).ms,3000);
  f.callbacks.get(1).fn();f.callbacks.get(1).fn();assert.deepEqual(f.calls,[2]);
  f.controller.start(boundary,3,3000);f.controller.finish();f.callbacks.get(2).fn();
  assert.deepEqual(f.calls,[2,3]);assert.equal(f.controller.pending,null);
});
test('selection, stop or replacement cancels even a callback already queued by the event loop',()=>{
  const f=fixture(),boundary={kind:'disc',label:'Disc 2'};
  f.controller.start(boundary,1,3000);f.controller.cancel();f.callbacks.get(1).fn();
  assert.deepEqual(f.calls,[]);
  f.controller.start(boundary,2,3000);f.controller.start(boundary,3,3000);
  f.callbacks.get(2).fn();assert.deepEqual(f.calls,[]);
  f.callbacks.get(3).fn();assert.deepEqual(f.calls,[3]);
  assert.equal(f.controller.start(null,4,3000),false);
  assert.equal(f.controller.start(boundary,4,0),false);
});
test('automatic playback failures are reported and release the pending break',async()=>{
  let callback,message;
  const controller=createMediaBreak({advance:async()=>{throw new Error('Load failed');},setTimer:fn=>(callback=fn,1),clearTimer:()=>{},failure:value=>message=value});
  controller.start({kind:'disc',label:'Disc 2'},1,3000);callback();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(message,'Load failed');assert.equal(controller.pending,null);
});
