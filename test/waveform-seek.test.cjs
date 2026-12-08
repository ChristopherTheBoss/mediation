const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2048 32"><path d="M0 16 L1024 0 L2048 16 L1024 32 Z" fill="white"/></svg>';
function fixture(t,load){
  const dom=new JSDOM('<media-seek min="0" max="100" value="37"></media-seek>',{runScripts:'outside-only',url:'https://mumedia.local/'});t.after(()=>dom.window.close());
  const w=dom.window;for(const file of ['media-seek.js','waveform-seek.js'])w.eval(fs.readFileSync(path.join(__dirname,'../src',file),'utf8'));
  const seek=w.document.querySelector('media-seek'),controller=w.createWaveformSeek({seek,load});t.after(()=>controller.destroy());return {w,seek,controller};
}
const item=(id,modified=1)=>({id,kind:'music',path:id+'.mp3',bytes:123,modified});

test('SVG slots replace the track and progress while position, native controls, and playhead stay intact',async t=>{
  let calls=0;const {seek,controller}=fixture(t,async()=>{calls++;return {svg};});
  const native=seek.shadowRoot.querySelector('input'),head=seek.shadowRoot.querySelector('[part=playhead]');
  await controller.update(item('a'));await new Promise(resolve=>setImmediate(resolve));
  assert.equal(seek.dataset.waveformState,'ready');assert.equal(seek.children.length,2);
  const mask=decodeURIComponent(seek.style.getPropertyValue('--waveform-mask'));
  assert.match(mask,/data:image\/svg\+xml,<svg/);
  assert.match(mask,/preserveAspectRatio="none"/);
  assert.match(mask,/M0 16 L1024 0 L2048 16 L1024 32 Z/);
  assert.equal(seek.shadowRoot.querySelector('[part=track]').hasAttribute('data-default'),false);
  assert.equal(seek.shadowRoot.querySelector('[part=playhead]'),head);assert.equal(seek.shadowRoot.querySelector('input'),native);assert.equal(seek.valueAsNumber,37);
  for(let tick=0;tick<5;tick++){seek.value=tick;await controller.update(item('a'));}assert.equal(calls,1);
  await controller.update(item('b'));await controller.update(item('a'));assert.equal(calls,2);
  await controller.update(item('a',2));assert.equal(calls,3,'changed source invalidates the frontend cache');
  await controller.update({id:'v',kind:'video'});assert.equal(seek.children.length,0);assert.equal(seek.dataset.waveformState,undefined);
  assert.equal(seek.style.getPropertyValue('--waveform-mask'),'');
});

test('late responses cannot replace a newer song or resurrect a destroyed waveform',async t=>{
  const requests=[];const {seek,controller}=fixture(t,id=>new Promise(resolve=>requests.push({id,resolve})));
  const a=controller.update(item('a')),b=controller.update(item('b'));
  requests[1].resolve({svg});await b;const track=seek.firstElementChild;
  requests[0].resolve({svg});await a;assert.equal(seek.firstElementChild,track);
  const c=controller.update(item('c'));controller.destroy();requests[2].resolve({svg});await c;assert.equal(seek.children.length,0);
});

test('unavailable and unexpected SVGs retain the default bar and never insert active markup',async t=>{
  const {seek,controller,w}=fixture(t,async id=>id==='none'?null:{svg:'<svg viewBox="0 0 2048 32"><script>window.pwned=true</script></svg>'});
  w.console.warn=()=>{};await controller.update(item('none'));assert.equal(seek.dataset.waveformState,'unavailable');
  await controller.update(item('unsafe'));assert.equal(seek.dataset.waveformState,'unavailable');assert.equal(seek.children.length,0);assert.equal(w.pwned,undefined);
});
