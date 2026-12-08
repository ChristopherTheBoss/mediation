const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const source=fs.readFileSync(path.join(__dirname,'../src/media-seek.js'),'utf8');
function fixture(t,markup='<media-seek min="10" max="110" value="10" aria-label="Seek position"></media-seek>'){
  const dom=new JSDOM(markup,{url:'https://mumedia.local/',runScripts:'outside-only',pretendToBeVisual:true});
  t.after(()=>dom.window.close());const w=dom.window;w.eval(source);
  const seek=w.document.querySelector('media-seek'),root=seek.shadowRoot,rail=root.querySelector('.rail'),input=root.querySelector('input');
  rail.getBoundingClientRect=()=>({left:10,width:200});
  w.dispatchEvent(new w.Event('resize'));
  const captures=[];seek.setPointerCapture=id=>captures.push(['set',id]);seek.hasPointerCapture=()=>true;seek.releasePointerCapture=id=>captures.push(['release',id]);
  function pointer(type,x,{target=seek,id=1,button=0,primary=true}={}){
    const event=new w.MouseEvent(type,{bubbles:true,cancelable:true,composed:true,button,clientX:x});
    Object.defineProperties(event,{pointerId:{value:id},isPrimary:{value:primary}});
    target.dispatchEvent(event);return event;
  }
  return {w,seek,root,rail,input,captures,pointer,flush:()=>new Promise(resolve=>setImmediate(resolve))};
}
test('empty markup supplies three default parts and a native accessible range with a numeric API',t=>{
  const f=fixture(t);let inputs=0,changes=0;
  f.seek.addEventListener('input',()=>inputs++);f.seek.addEventListener('change',()=>changes++);
  assert.equal(f.seek.children.length,0);
  assert.deepEqual([...f.root.querySelectorAll('[part]')].map(part=>part.getAttribute('part')),['track','progress','playhead']);
  assert.ok([...f.root.querySelectorAll('[part]')].every(part=>part.hasAttribute('data-default')));
  assert.equal(f.root.querySelector('link').getAttribute('href'),'https://mumedia.local/media-seek.css');
  assert.equal(f.input.type,'range');assert.equal(f.input.getAttribute('aria-label'),'Seek position');
  f.seek.value=35.5;assert.equal(f.seek.valueAsNumber,35.5);assert.equal(f.rail.style.getPropertyValue('--seek-fraction'),'0.255');
  assert.equal(f.rail.style.getPropertyValue('--seek-offset'),'51px');
  assert.equal(f.input.getAttribute('aria-valuetext'),'0:35 of 1:50');
  f.seek.value=500;assert.equal(Number(f.seek.value),110);
  f.seek.max=40;assert.equal(Number(f.seek.value),40);assert.equal(f.seek.getAttribute('max'),'40');
  f.seek.setAttribute('value','20');assert.equal(Number(f.seek.value),20);
  f.seek.setAttribute('aria-label','Playback position');assert.equal(f.input.getAttribute('aria-label'),'Playback position');
  assert.equal(inputs,0);assert.equal(changes,0,'engine updates are not user seek requests');
});
test('custom children replace only the matching default and preserve the exposed part containers',async t=>{
  const f=fixture(t,'<media-seek><seek-playhead><span>custom</span></seek-playhead></media-seek>');
  const playhead=f.seek.firstElementChild,part=f.root.querySelector('[part=playhead]');
  assert.equal(playhead.slot,'playhead');assert.equal(part.hasAttribute('data-default'),false);
  assert.equal(part.querySelector('slot').assignedElements()[0],playhead);
  assert.equal(f.root.querySelector('[part=track]').hasAttribute('data-default'),true);
  const track=f.w.document.createElement('seek-track');f.seek.append(track);await f.flush();
  assert.equal(track.slot,'track');assert.equal(f.root.querySelector('[part=track]').hasAttribute('data-default'),false);
  playhead.remove();await f.flush();assert.equal(part.hasAttribute('data-default'),true);
  assert.equal(f.root.querySelector('[part=playhead]'),part,'removing custom content keeps the same styling target');
  f.seek.append(playhead);await f.flush();assert.equal(part.hasAttribute('data-default'),false);
  assert.equal(playhead.firstElementChild.textContent,'custom');
});
test('pointer scrubbing captures the pointer, clamps outside the rail and commits exactly once on release',t=>{
  const f=fixture(t),events=[];
  for(const type of ['input','change'])f.seek.addEventListener(type,event=>events.push([event.type,Number(f.seek.value)]));
  assert.equal(f.pointer('pointerdown',60).defaultPrevented,true);assert.equal(Number(f.seek.value),35);
  assert.equal(f.w.document.activeElement,f.seek);assert.equal(f.root.activeElement,f.input);
  f.pointer('pointermove',100,{id:2});assert.equal(Number(f.seek.value),35,'other pointers cannot take over');
  f.pointer('pointermove',500);assert.equal(Number(f.seek.value),110);
  f.pointer('pointerup',500,{target:f.w});f.pointer('pointerup',500,{target:f.w});
  assert.deepEqual(events,[['input',35],['input',110],['change',110]]);
  assert.deepEqual(f.captures,[['set',1],['release',1]]);
});
test('cancellation, focus loss and removal restore the starting value without committing a seek',t=>{
  const f=fixture(t);let commits=0,cancels=0;
  f.seek.addEventListener('change',()=>commits++);f.seek.addEventListener('seekcancel',()=>cancels++);
  f.seek.value=42;f.pointer('pointerdown',150);f.pointer('pointercancel',150,{target:f.w});
  assert.equal(Number(f.seek.value),42);assert.equal(commits,0);assert.equal(cancels,1);
  f.pointer('pointerdown',180);f.w.dispatchEvent(new f.w.Event('blur'));assert.equal(Number(f.seek.value),42);
  f.pointer('pointerup',180,{target:f.w});assert.equal(commits,0);
  f.pointer('pointerdown',190);f.seek.remove();f.pointer('pointerup',190,{target:f.w});
  assert.equal(Number(f.seek.value),42);assert.equal(commits,0);
  f.w.document.body.append(f.seek);f.pointer('pointerdown',110);f.pointer('pointerup',110,{target:f.w});
  assert.equal(commits,1,'reconnection does not duplicate handlers');
});
test('disabled controls and secondary pointers cannot seek, and disabling cancels a drag',t=>{
  const f=fixture(t);let changes=0;f.seek.addEventListener('change',()=>changes++);
  f.pointer('pointerdown',110,{button:2});f.pointer('pointermove',150);assert.equal(Number(f.seek.value),10);
  f.pointer('pointerdown',110,{primary:false});assert.equal(Number(f.seek.value),10);
  f.pointer('pointerdown',110);f.seek.disabled=true;assert.equal(Number(f.seek.value),10);assert.equal(f.input.disabled,true);
  f.pointer('pointerdown',110);f.pointer('pointerup',110,{target:f.w});assert.equal(changes,0);
  f.seek.disabled=false;assert.equal(f.input.disabled,false);
});
test('native seek events are forwarded once and Space toggles playback after a waveform click',t=>{
  const f=fixture(t);let inputs=0,changes=0,toggles=0;
  f.seek.addEventListener('input',event=>{inputs++;assert.equal(event.target,f.seek);});
  f.seek.addEventListener('change',()=>changes++);
  f.input.value='60';f.input.dispatchEvent(new f.w.Event('input',{bubbles:true,composed:true}));
  f.input.dispatchEvent(new f.w.Event('change',{bubbles:true}));
  assert.equal(inputs,1);assert.equal(changes,1);assert.equal(f.rail.style.getPropertyValue('--seek-fraction'),'0.5');
  f.w.eval(fs.readFileSync(path.join(__dirname,'../src/playback-shortcuts.js'),'utf8'));
  const release=f.w.bindPlaybackSpace(f.w.document,()=>toggles++);
  f.pointer('pointerdown',60);f.pointer('pointerup',60,{target:f.w});
  assert.equal(f.root.activeElement,f.input);
  const key=(type,key,code)=>f.input.dispatchEvent(new f.w.KeyboardEvent(type,{key,code,bubbles:true,composed:true,cancelable:true}));
  assert.equal(key('keydown',' ','Space'),false);
  assert.equal(key('keyup',' ','Space'),false);
  assert.equal(key('keydown','ArrowRight','ArrowRight'),true);
  assert.equal(toggles,1);release();
});
test('values set before registration survive upgrade',t=>{
  const dom=new JSDOM('<media-seek></media-seek>',{runScripts:'outside-only',url:'https://mumedia.local/'});t.after(()=>dom.window.close());
  const seek=dom.window.document.querySelector('media-seek');seek.max=10;seek.value=4;
  dom.window.eval(source);assert.equal(Number(seek.max),10);assert.equal(Number(seek.value),4);
});
