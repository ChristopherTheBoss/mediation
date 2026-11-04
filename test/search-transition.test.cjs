const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');

function fixture(t,{reduced=false,animate=true,focused=false}={}){
  const dom=new JSDOM('<input id="search"><button>Other control</button>',{runScripts:'outside-only',pretendToBeVisual:true});
  const {window}=dom,input=window.document.querySelector('input'),motions=[],listeners=new Set();
  const preference={matches:reduced,addEventListener:(_,fn)=>listeners.add(fn),removeEventListener:(_,fn)=>listeners.delete(fn)};
  window.matchMedia=()=>preference;
  let active=null;
  window.getComputedStyle=()=>({getPropertyValue:()=>active?String(active.visible):input.style.getPropertyValue('--search-focus')});
  if(animate)input.animate=(frames,options)=>{
    const motion={frames,options,visible:frames[0]['--search-focus'],cancelled:false,
      cancel(){this.cancelled=true;if(active===this)active=null;},
      finish(){if(active===this)active=null;this.onfinish?.();}};
    motions.push(motion);active=motion;return motion;
  };
  input.style.animation='rotate 60s linear infinite, breathe 2s ease-in-out infinite alternate';
  if(focused)input.focus();
  window.eval(fs.readFileSync(path.join(__dirname,'../src/search-transition.js'),'utf8'));
  const controller=window.createSearchTransition(input);
  t.after(()=>{controller.destroy();dom.window.close();});
  return {input,motions,controller,listeners,setReduced(matches){preference.matches=matches;for(const fn of listeners)fn();}};
}

test('focus and blur share a tween while preserving the independent idle animations',t=>{
  const f=fixture(t),original=f.input.style.animation;
  f.input.focus();
  const focus=f.motions[0];
  assert.equal(focus.frames[0]['--search-focus'],0);assert.equal(focus.frames[1]['--search-focus'],1);
  assert.equal(focus.options.duration,500);assert.ok(f.input.hasAttribute('data-search-tweening'));
  focus.finish();
  assert.equal(f.input.style.getPropertyValue('--search-focus'),'1');assert.equal(f.input.hasAttribute('data-search-tweening'),false);
  f.input.blur();assert.equal(f.motions[1].frames[0]['--search-focus'],1);
  f.motions[1].finish();
  assert.equal(f.input.style.getPropertyValue('--search-focus'),'0');assert.equal(f.input.hasAttribute('data-search-tweening'),false,'idle state releases the gradient rule');
  assert.equal(f.input.style.animation,original,'state changes do not reset hue or breathing clocks');
});

test('rapid reversals snapshot the visible value before cancelling the previous tween',t=>{
  const f=fixture(t);
  f.input.focus();const first=f.motions[0];first.visible=.4;
  f.input.blur();const second=f.motions[1];
  assert.ok(first.cancelled);assert.equal(second.frames[0]['--search-focus'],.4);
  assert.equal(second.frames[1]['--search-focus'],0);assert.equal(second.options.duration,200);
  first.onfinish();assert.ok(f.input.hasAttribute('data-search-tweening'),'stale completion cannot clear the new transition');
  second.visible=.15;f.input.focus();const third=f.motions[2];
  assert.ok(second.cancelled);assert.equal(third.frames[0]['--search-focus'],.15);
  assert.equal(third.frames[1]['--search-focus'],1);assert.equal(third.options.duration,425);
  assert.equal(f.motions.filter(motion=>!motion.cancelled).length,1);
});

test('reduced motion settles the correct state, including a preference change mid-tween',t=>{
  const calm=fixture(t,{reduced:true});
  calm.input.focus();assert.equal(calm.input.style.getPropertyValue('--search-focus'),'1');
  calm.input.blur();assert.equal(calm.input.style.getPropertyValue('--search-focus'),'0');assert.equal(calm.motions.length,0);
  const f=fixture(t);f.input.focus();f.motions[0].visible=.3;
  f.setReduced(true);assert.ok(f.motions[0].cancelled);
  assert.equal(f.input.style.getPropertyValue('--search-focus'),'1');assert.equal(f.input.hasAttribute('data-search-tweening'),false);
  f.input.blur();assert.equal(f.input.style.getPropertyValue('--search-focus'),'0');assert.equal(f.motions.length,1);
});

test('initial focus, missing animation support and cleanup preserve normal input behavior',t=>{
  const f=fixture(t,{focused:true});assert.equal(f.input.style.getPropertyValue('--search-focus'),'1');assert.equal(f.motions.length,0);
  let changes=0;f.input.oninput=()=>changes++;
  f.input.blur();f.controller.destroy();
  assert.ok(f.motions[0].cancelled);assert.equal(f.input.hasAttribute('data-search-tweening'),false);
  assert.equal(f.input.style.getPropertyValue('--search-focus'),'');assert.equal(f.listeners.size,0);
  f.input.focus();assert.equal(f.motions.length,1,'destroy removes focus listeners');
  f.input.dispatchEvent(new f.input.ownerDocument.defaultView.Event('input'));assert.equal(changes,1);
  const fallback=fixture(t,{animate:false});fallback.input.focus();assert.equal(fallback.input.style.getPropertyValue('--search-focus'),'1');
  fallback.input.blur();assert.equal(fallback.input.style.getPropertyValue('--search-focus'),'0');
});
