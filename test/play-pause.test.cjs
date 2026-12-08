const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');

function fixture(t,{reduced=false,timeScale=1,frameLoop=false}={}){
  const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),{runScripts:'outside-only',pretendToBeVisual:true});
  const {window}=dom,button=window.document.getElementById('play');
  const listeners=new Set();
  const preference={matches:reduced,addEventListener:(_event,fn)=>listeners.add(fn),removeEventListener:(_event,fn)=>listeners.delete(fn)};
  window.matchMedia=()=>preference;
  let clock=10000,frameId=0;
  const frames=new Map();
  if(frameLoop){
    window.Date.now=()=>clock;
    window.requestAnimationFrame=callback=>{frames.set(++frameId,callback);return frameId;};
    window.cancelAnimationFrame=id=>frames.delete(id);
  }
  window.eval(fs.readFileSync(path.join(__dirname,'../node_modules/animejs/dist/bundles/anime.umd.min.js'),'utf8'));
  // Use the real animation engine, but advance its timeline deterministically.
  window.anime.engine.useDefaultMainLoop=frameLoop;
  window.document.documentElement.toggleAttribute('data-inspect-play-pause',timeScale===10);
  window.eval(fs.readFileSync(path.join(__dirname,'../src/play-pause.js'),'utf8'));
  const icon=window.createPlayPauseIcon(button);
  t.after(()=>{icon.destroy();window.close();});
  return {icon,button,window,
    stall(milliseconds){clock+=milliseconds;},
    advance(milliseconds){
      for(let elapsed=0;elapsed<milliseconds;elapsed+=16){
        clock+=16;
        if(window.document.hidden)continue; // Chromium suspends hidden documents' frames.
        const callbacks=[...frames.values()];frames.clear();
        for(const callback of callbacks)callback(clock);
      }
    },
    visibility(hidden,{notify=true}={}){
      Object.defineProperty(window.document,'hidden',{configurable:true,value:hidden});
      if(notify)window.document.dispatchEvent(new window.Event('visibilitychange'));
    },
    pointer(target,type,options={}){
      const event=new window.Event(type,{bubbles:true,cancelable:true});
      Object.assign(event,{pointerId:7,button:2,buttons:2,...options});target.dispatchEvent(event);return event;
    },paths:()=>[...button.querySelectorAll('.play-icon path')].map(p=>p.getAttribute('d')),
    motion(value){preference.matches=value;for(const fn of listeners)fn();}};
}
function points(d){return d.match(/-?\d+(?:\.\d+)?/g).map(Number);}
function bounds(d){
  const values=points(d),xs=values.filter((_n,i)=>i%2===0),ys=values.filter((_n,i)=>i%2===1);
  return {left:Math.min(...xs),right:Math.max(...xs),top:Math.min(...ys),bottom:Math.max(...ys)};
}

test('nose retreat overlaps bar growth and rightward translation while preserving filled area',t=>{
  const f=fixture(t),tl=f.icon.timeline,initial=f.paths();
  const nodes=[...f.button.querySelectorAll('.play-icon path')];
  const {spread}=tl.labels;
  const base=bounds(initial[0]).left;
  const height=bounds(initial[0]).bottom-bounds(initial[0]).top+bounds(initial[1]).bottom-bounds(initial[1]).top;
  const initialTip=points(initial[0])[4];
  const initialArea=(initialTip-base)*height/2;
  assert.equal(nodes.length,2);
  for(const d of initial){
    const vertices=points(d);
    const offEdge=vertices.filter((value,index)=>index%2===0&&value!==base);
    assert.equal(offEdge.length,1,'the bar-forming corners start on the left edge');
  }
  let previousTip=initialTip,previousCorner=base,previousLeft=base;
  for(const fraction of [.1,.25,.5,.75,.9]){
    tl.seek(spread*fraction);
    const [upper,lower]=f.paths().map(points);
    const left=upper[0],corner=upper[2],tip=upper[4];
    assert.equal(tip,lower[4],'the two halves keep one shared nose');
    assert.equal(upper[5],12);assert.equal(lower[5],12,'the nose stays at mid-height');
    assert.ok(tip<previousTip,'the nose moves inward');
    assert.ok(corner>previousCorner,'the bar pushes outward while the nose retreats');
    assert.ok(left>previousLeft,'the contour translates right at the same time');
    assert.ok(tip>corner,'the intermediate contour keeps its pointed nose');
    assert.equal(left,lower[0]);assert.equal(corner,lower[2]);
    assert.ok(upper[7]>=lower[1],'the halves meet or overlap throughout the morph');
    // The visible envelope is a rectangle plus its remaining triangular nose.
    const area=(corner-left)*height+(tip-corner)*height/2;
    assert.ok(Math.abs(area-initialArea)<.02,'area is redistributed into the bar rather than disappearing');
    previousTip=tip;previousCorner=corner;previousLeft=left;
  }
  tl.seek(spread);
  const [left,right]=f.paths().map(points);
  assert.ok(left[4]>left[2],'the nose remains pointed when the overlapping separation starts');
  assert.equal(left[0],right[0],'the halves have not separated at the start boundary');
  tl.seek(tl.duration);
  const a=bounds(f.paths()[0]),b=bounds(f.paths()[1]);
  assert.ok(Math.abs((a.right-a.left)-(b.right-b.left))<1e-6);
  assert.ok(Math.abs((a.right-a.left)-4*.88)<1e-6,'bars are 88% of their original width');
  assert.ok(Math.abs((a.bottom-a.top)-16*.88)<1e-6,'bars are 88% of their original height');
  assert.equal((a.left+a.right)/2,8);assert.equal((b.left+b.right)/2,16,'individual centers keep their spacing');
  assert.equal((a.top+a.bottom)/2,12);
  assert.ok(b.left>a.right,'pause has a visible gap');
  assert.equal(a.top,b.top);assert.equal(a.bottom,b.bottom);
  assert.equal((a.left+b.right)/2,12,'pause stays centered');
  assert.deepEqual([...f.button.querySelectorAll('.play-icon path')],nodes);
});

test('25 ms overlap keeps a 420 ms timeline and blends both motions continuously',t=>{
  for(const timeScale of [1,10]){
    const f=fixture(t,{timeScale}),tl=f.icon.timeline;
    const start=tl.labels.spread,end=tl.labels.redistributeEnd;
    assert.equal(tl.duration,420*timeScale);
    assert.equal(start,197.5*timeScale);
    assert.equal(end,222.5*timeScale);
    assert.equal(end-start,25*timeScale);
    function sample(time){
      tl.pause().seek(time,true);
      const [left,right]=f.paths().map(points);
      return {nose:left[4]-left[2],separation:right[0]-left[0],coordinates:[...left,...right]};
    }
    const before=sample(start-.001*timeScale);
    const boundary=sample(start);
    const after=sample(start+.001*timeScale);
    assert.ok(boundary.nose>0,'redistribution is unfinished when separation starts');
    assert.equal(boundary.separation,0);
    assert.ok(Math.max(...after.coordinates.map((value,index)=>Math.abs(value-before.coordinates[index])))<.001,'the overlap begins without snapping to a completed bar');
    const middle=sample((start+end)/2);
    assert.ok(middle.nose>0&&middle.nose<boundary.nose,'the nose keeps moving throughout the overlap');
    assert.ok(middle.separation>0,'separation is moving at the same time');
    const finishedRedistribution=sample(end);
    assert.ok(Math.abs(finishedRedistribution.nose)<.000001);
    assert.ok(finishedRedistribution.separation>middle.separation);
    const pause=sample(tl.duration);
    sample(0);
    assert.deepEqual(sample(tl.duration).coordinates,pause.coordinates,'muted seeks reliably restore both blended components');
  }
});

test('repeated state does not restart the icon and rapid changes reverse without jumps',t=>{
  const f=fixture(t),tl=f.icon.timeline;
  const {spread,redistributeEnd}=tl.labels;
  for(const position of [spread*.25,spread*.75,(spread+redistributeEnd)/2,spread+(tl.duration-spread)/2]){
    f.icon.setPlaying(true);
    tl.pause().seek(position);
    const shape=f.paths();
    f.icon.setPlaying(true);
    assert.equal(tl.currentTime,position);
    assert.deepEqual(f.paths(),shape);
    f.icon.setPlaying(false);
    assert.equal(tl.reversed,true);
    assert.deepEqual(f.paths(),shape);
    assert.equal(f.button.getAttribute('aria-label'),'Play');
    f.icon.setPlaying(true);
    assert.equal(tl.reversed,false);
    assert.deepEqual(f.paths(),shape);
    assert.equal(f.button.getAttribute('aria-label'),'Pause');
  }
  tl.pause().seek(tl.duration);
  f.icon.setPlaying(false);
  tl.pause().seek(tl.duration);
  assert.equal(f.button.dataset.playbackState,'paused');
  f.icon.setPlaying(true);
  tl.pause().seek(tl.duration);
  assert.equal(f.button.dataset.playbackState,'playing');
  assert.ok(bounds(f.paths()[1]).left>bounds(f.paths()[0]).right);
});

test('reduced motion snaps to the correct icon in either direction and during an animation',t=>{
  const f=fixture(t,{reduced:true}),tl=f.icon.timeline,play=f.paths();
  f.icon.setPlaying(true);
  const pause=f.paths();
  assert.notDeepEqual(pause,play);assert.equal(tl.paused,true);
  f.icon.setPlaying(false);
  assert.deepEqual(f.paths(),play);assert.equal(tl.paused,true);
  f.motion(false);
  f.icon.setPlaying(true);
  tl.pause().seek(100);
  f.motion(true);
  assert.deepEqual(f.paths(),pause);
  f.motion(false);
  f.icon.setPlaying(false);
  tl.pause().seek(100);
  f.motion(true);
  assert.deepEqual(f.paths(),play);assert.equal(tl.paused,true);
  f.icon.setPlaying(true,{animate:false});
  assert.deepEqual(f.paths(),pause);
});

test('frame loop revives completed icons after idle, hold gestures and visibility changes',t=>{
  const f=fixture(t,{frameLoop:true}),tl=f.icon.timeline,play=f.paths();
  f.icon.setPlaying(true);f.advance(1000);
  const pause=f.paths();
  assert.notDeepEqual(pause,play);
  assert.equal(tl.completed,true);
  assert.equal(tl.cancelled,true,'the engine removes completed timelines');
  for(let cycle=0;cycle<4;cycle++){
    f.pointer(f.button,'pointerdown');f.advance(400);
    assert.ok(f.paths().every(d=>d.includes(' Q')));
    f.pointer(f.window,'pointerup',{buttons:0});f.advance(400);
    assert.deepEqual(f.paths(),pause);
    f.advance(10000);
    Object.defineProperty(f.window.document,'hidden',{configurable:true,value:true});
    f.window.document.dispatchEvent(new f.window.Event('visibilitychange'));
    f.icon.setPlaying(false);f.advance(1000);
    Object.defineProperty(f.window.document,'hidden',{configurable:true,value:false});
    f.window.document.dispatchEvent(new f.window.Event('visibilitychange'));
    f.advance(1000);
    assert.deepEqual(f.paths(),play,'paused state finishes at the triangle');
    f.icon.setPlaying(true);f.advance(1000);
    assert.deepEqual(f.paths(),pause,'playing state finishes at the bars');
  }
});

test('hidden playback updates settle without frames and returning visible permits new animations',t=>{
  const f=fixture(t,{frameLoop:true}),tl=f.icon.timeline,play=f.paths();
  f.icon.setPlaying(true);f.advance(1000);
  const pause=f.paths();
  f.visibility(true);
  f.icon.setPlaying(false);
  assert.deepEqual(f.paths(),play,'hidden pause must not depend on suspended frames');
  assert.equal(tl.paused,true);
  f.icon.setPlaying(true);
  assert.deepEqual(f.paths(),pause,'hidden resume must update the SVG immediately');
  assert.equal(tl.paused,true);
  f.advance(10000);f.visibility(false);
  f.icon.setPlaying(false);f.advance(160);
  assert.notDeepEqual(f.paths(),pause,'visible reversal animates again');
  assert.notDeepEqual(f.paths(),play,'the existing morph is retained');
  f.advance(1000);assert.deepEqual(f.paths(),play);
});

test('a late completion frame cannot turn reversal into a future start time',t=>{
  const f=fixture(t,{frameLoop:true}),tl=f.icon.timeline,play=f.paths();
  f.icon.setPlaying(true);f.advance(100);
  f.stall(120000);f.advance(32);
  const pause=f.paths();
  assert.notDeepEqual(pause,play);
  assert.equal(tl.currentTime,tl.duration);
  f.icon.setPlaying(false);
  assert.deepEqual(f.paths(),pause,'reversal starts at the displayed pause shape');
  f.advance(1000);
  assert.deepEqual(f.paths(),play,'reversal finishes in 420 ms, rather than waiting out the stalled clock');
  f.icon.setPlaying(true);f.advance(1000);
  assert.deepEqual(f.paths(),pause,'both directions remain reusable after the stall');
  f.icon.setPlaying(false);f.advance(100);f.stall(120000);f.advance(32);
  assert.deepEqual(f.paths(),play);
  f.icon.setPlaying(true);f.advance(1000);
  assert.deepEqual(f.paths(),pause,'late completion in reverse also permits the next forward motion');
});

test('a late smile completion frame does not strand the held pose after release',t=>{
  const f=fixture(t,{frameLoop:true});
  f.icon.setPlaying(true,{animate:false});const pause=f.paths();
  f.pointer(f.button,'pointerdown');f.advance(100);f.stall(120000);f.advance(32);
  assert.ok(f.paths().every(d=>d.includes(' Q')));
  f.pointer(f.window,'pointerup',{buttons:0});f.advance(1000);
  assert.deepEqual(f.paths(),pause);
  assert.ok([...f.button.querySelectorAll('.play-icon path')].every(p=>!p.hasAttribute('transform')));
});

test('visibility changes settle an interrupted morph and release held decoration without frames',t=>{
  const f=fixture(t,{frameLoop:true}),tl=f.icon.timeline,play=f.paths();
  f.icon.setPlaying(true,{animate:false});const pause=f.paths();
  f.icon.setPlaying(false);f.advance(120);
  f.visibility(true);
  assert.deepEqual(f.paths(),play);
  assert.equal(tl.paused,true);
  f.icon.setPlaying(true);f.visibility(false);
  f.pointer(f.button,'pointerdown');f.advance(120);
  assert.ok(f.paths().every(d=>d.includes(' Q')));
  f.visibility(true);
  assert.deepEqual(f.paths(),pause,'the smile and eye offsets are removed synchronously');
  assert.equal(f.icon.holdTimeline.paused,true);
  f.visibility(false);
  // Also cover a state update arriving before the visibility notification.
  f.icon.setPlaying(false);f.visibility(true,{notify:false});
  f.icon.setPlaying(false);
  assert.deepEqual(f.paths(),play,'a repeated hidden state repairs a queued reversal');
  f.visibility(false);
});

test('right hold only decorates a playing pause icon and restores it on release elsewhere',t=>{
  const f=fixture(t),button=f.button,icon=f.icon,hold=icon.holdTimeline;
  const event=f.pointer(button,'pointerdown');
  assert.equal(event.defaultPrevented,false,'paused playback does not enter the held pose');
  assert.equal(button.dataset.pauseHeld,'false');
  icon.setPlaying(true,{animate:false});
  const original=f.paths();
  for(const pressed of [0,1]){
    f.pointer(button,'pointerdown',{button:pressed,buttons:pressed===0?1:4});
    assert.equal(button.dataset.pauseHeld,'false','left and middle presses keep the normal icon');
  }
  assert.equal(f.pointer(button,'pointerdown').defaultPrevented,true);
  hold.pause().seek(hold.duration,true);
  assert.ok(f.paths().every(d=>d.includes(' Q')),'both pause bars have rounded corners');
  assert.deepEqual([...button.querySelectorAll('.play-icon path')].map(p=>p.getAttribute('transform')),['translate(-1 -1.5)','translate(1 -1.5)']);
  assert.equal(button.getAttribute('aria-label'),'Pause');
  assert.equal(icon.timeline.duration,420,'the playback morph timing is unchanged');
  assert.equal(f.pointer(button,'contextmenu').defaultPrevented,true);
  f.pointer(button,'lostpointercapture',{buttons:2});
  assert.equal(button.dataset.pauseHeld,'true','losing capture while the right button remains down keeps holding');
  f.pointer(f.window,'pointerup',{pointerId:99,buttons:0});
  assert.equal(button.dataset.pauseHeld,'true','a different pointer does not release the hold');
  f.pointer(f.window,'pointerup',{buttons:0});
  hold.pause().seek(hold.duration,true);
  assert.equal(button.dataset.pauseHeld,'false');
  assert.deepEqual(f.paths(),original);
  assert.ok([...button.querySelectorAll('.play-icon path')].every(p=>!p.hasAttribute('transform')));
  assert.equal(f.pointer(f.window,'contextmenu').defaultPrevented,true,'release outside suppresses the same gesture’s context menu');
  f.pointer(f.window,'pointerdown');
  assert.equal(f.pointer(f.window,'contextmenu').defaultPrevented,false,'a new right click elsewhere keeps its normal context menu');
});

test('held pose is released on cancellation, capture loss, blur, hidden page, pause and disposal',t=>{
  const f=fixture(t),icon=f.icon,button=f.button,hold=icon.holdTimeline;
  icon.setPlaying(true,{animate:false});
  const original=f.paths();
  const releases=[
    ()=>f.pointer(f.window,'pointercancel'),
    ()=>f.pointer(button,'lostpointercapture',{buttons:0}),
    ()=>f.window.dispatchEvent(new f.window.Event('blur')),
    ()=>f.pointer(f.window,'pointermove',{buttons:0}),
    ()=>{Object.defineProperty(f.window.document,'hidden',{configurable:true,value:true});f.window.document.dispatchEvent(new f.window.Event('visibilitychange'));Object.defineProperty(f.window.document,'hidden',{configurable:true,value:false});}
  ];
  for(const release of releases){
    f.pointer(button,'pointerdown');hold.pause().seek(hold.reversed?0:hold.duration,true);
    assert.equal(button.dataset.pauseHeld,'true');
    release();hold.pause().seek(hold.reversed?hold.duration:0,true);
    assert.equal(button.dataset.pauseHeld,'false');
    assert.deepEqual(f.paths(),original);
  }
  f.pointer(button,'pointerdown');hold.pause().seek(hold.reversed?0:hold.duration,true);
  icon.setPlaying(false,{animate:false});
  assert.equal(button.dataset.pauseHeld,'false');
  assert.ok(f.paths().every(d=>!d.includes(' Q')));
  icon.setPlaying(true,{animate:false});
  assert.deepEqual(f.paths(),original,'resuming does not restore a stale held pose');
  f.pointer(button,'pointerdown');hold.pause().seek(hold.reversed?0:hold.duration,true);
  icon.destroy();
  assert.deepEqual(f.paths(),original);
  f.pointer(button,'pointerdown');
  assert.equal(button.dataset.pauseHeld,'false','disposed controls no longer react');
});

test('held pose reverses continuously and honors reduced-motion preferences',t=>{
  const f=fixture(t),icon=f.icon,hold=icon.holdTimeline;
  icon.setPlaying(true,{animate:false});
  f.pointer(f.button,'pointerdown');hold.pause().seek(90,true);
  const appearance=()=>({paths:f.paths(),transforms:[...f.button.querySelectorAll('.play-icon path')].map(p=>p.getAttribute('transform'))});
  const midway=appearance();
  f.pointer(f.window,'pointerup',{buttons:0});
  assert.deepEqual(appearance(),midway,'release reverses from the current pose');
  hold.pause().seek(130,true);
  const returning=appearance();
  f.pointer(f.button,'pointerdown');
  assert.deepEqual(appearance(),returning,'pressing again reverses the return without a jump');
  f.motion(true);
  assert.equal(hold.paused,true);
  assert.ok(f.paths().every(d=>d.includes(' Q')));
  f.pointer(f.window,'pointerup',{buttons:0});
  assert.equal(hold.paused,true);
  assert.ok(f.paths().every(d=>!d.includes(' Q')));
  assert.ok([...f.button.querySelectorAll('.play-icon path')].every(p=>!p.hasAttribute('transform')));
});

test('seven relaxed rainbow arcs grow together from their centers and retract on release',t=>{
  const f=fixture(t),mouths=[...f.button.querySelectorAll('.play-smile path')],hold=f.icon.holdTimeline;
  assert.equal(mouths.length,7);
  assert.deepEqual(mouths.map(p=>p.dataset.color),['red','orange','yellow','green','blue','indigo','violet']);
  assert.equal(new Set(mouths.map(p=>p.getAttribute('stroke'))).size,7);
  let previousRadius=Infinity;
  for(const mouth of mouths){
    assert.equal(mouth.getAttribute('pathLength'),'1');
    assert.equal(Number(mouth.style.opacity),0);
    const values=points(mouth.getAttribute('d')),radius=values[2],width=values[7]-values[0];
    const sag=radius-Math.sqrt(radius*radius-(width/2)**2);
    assert.ok(radius<previousRadius,'red is outermost and violet innermost');
    assert.ok(sag<width/4,'the curve is shallower than the old U-shaped semicircle');
    previousRadius=radius;
  }
  f.icon.setPlaying(true,{animate:false});
  f.pointer(f.button,'pointerdown');hold.pause().seek(45,true);
  const first=mouths[0],dash=first.style.strokeDasharray.split(/[ ,]+/).map(Number);
  assert.ok(dash[0]>0&&dash[0]<1);
  assert.ok(Math.abs(dash[0]+dash[1]-1)<.000001);
  assert.ok(Math.abs(Number(first.style.strokeDashoffset)+(1-dash[0])/2)<.000001);
  for(const mouth of mouths){
    assert.equal(mouth.style.strokeDasharray,first.style.strokeDasharray);
    assert.equal(mouth.style.strokeDashoffset,first.style.strokeDashoffset,'all colors grow symmetrically together');
  }
  hold.pause().seek(hold.duration,true);
  for(const mouth of mouths){
    assert.equal(Number(mouth.style.opacity),1);
    assert.equal(Number(mouth.style.strokeDashoffset),0);
    assert.deepEqual(mouth.style.strokeDasharray.split(/[ ,]+/).map(Number),[1,0]);
  }
  f.pointer(f.window,'pointerup',{buttons:0});hold.pause().seek(hold.duration,true);
  assert.ok(mouths.every(p=>Number(p.style.opacity)===0));
  f.motion(true);f.pointer(f.button,'pointerdown');
  assert.ok(mouths.every(p=>Number(p.style.opacity)===1),'reduced motion reveals the whole rainbow directly');
  f.icon.setPlaying(false,{animate:false});
  assert.ok(mouths.every(p=>Number(p.style.opacity)===0),'pausing clears all seven arcs');
});
