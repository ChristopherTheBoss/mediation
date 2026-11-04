const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const {albumAnchorOffset,albumAnchorGeometry}=require('../src/album-anchor.js');

test('anchor spans exactly two columns across window sizes',()=>{
  for(const width of [280,500,900,1600])for(const height of [400,700,1100]){
    const g=albumAnchorGeometry(width,height);
    assert.equal(g.size,g.tile*2+22);
    assert.ok(g.columns>=3&&g.size<width&&g.tile>0);
    assert.ok(Math.abs(g.columns*g.tile+(g.columns-1)*22-width)<1e-8);
  }
});

test('flow slows the shoulders, speeds the center and returns to the original path without reversing',()=>{
  const size=320,step=.01;
  const speed=d=>1+(albumAnchorOffset(d+step,0,size)-albumAnchorOffset(d-step,0,size))/(2*step);
  assert.ok(speed(0)>1);
  assert.ok(speed(size*.8)<1);
  for(let d=-size*4;d<=size*4;d+=2)assert.ok(speed(d)>.7);
  assert.ok(Math.abs(albumAnchorOffset(size*4,0,size))<.001);
  assert.ok(Math.abs(albumAnchorOffset(100,size*2,size))<Math.abs(albumAnchorOffset(100,0,size))*.001);
  assert.equal(albumAnchorOffset(0,0,size),0);
});

test('controller keeps the cover fixed, forwards wheel input and cleans up on disabling',t=>{
  const dom=new JSDOM('<main><div id="grid"><section></section></div></main><aside></aside>',{runScripts:'outside-only',pretendToBeVisual:true});
  t.after(()=>dom.window.close());
  const w=dom.window,d=w.document,scroll=d.querySelector('main'),grid=d.querySelector('#grid'),anchor=d.querySelector('aside'),card=d.querySelector('section');
  let enabled=true,reduced=false,next=0;const frames=new Map();
  w.requestAnimationFrame=fn=>{frames.set(++next,fn);return next;};w.cancelAnimationFrame=id=>frames.delete(id);
  const flush=()=>{const pending=[...frames.values()];frames.clear();pending.forEach(fn=>fn());};
  w.matchMedia=()=>({get matches(){return reduced;},addEventListener(){},removeEventListener(){}});
  Object.defineProperties(scroll,{clientHeight:{value:700},clientWidth:{value:900},clientLeft:{value:0}});
  Object.defineProperty(grid,'clientWidth',{value:800});
  scroll.getBoundingClientRect=()=>({left:220,top:42});grid.getBoundingClientRect=()=>({left:264,top:180-scroll.scrollTop});
  Object.defineProperties(card,{offsetLeft:{value:300},offsetWidth:{value:150},offsetTop:{value:340},offsetHeight:{value:190}});
  w.eval(fs.readFileSync(path.join(__dirname,'../src/album-anchor.js'),'utf8'));
  const controller=w.createAlbumAnchor({scroll,grid,anchor,isEnabled:()=>enabled});
  controller.refresh();flush();
  assert.equal(anchor.hidden,false);assert.ok(card.style.transform);
  const top=anchor.style.top;
  const event=new w.WheelEvent('wheel',{deltaY:50,cancelable:true});anchor.dispatchEvent(event);flush();
  assert.equal(scroll.scrollTop,50);assert.equal(event.defaultPrevented,true);assert.equal(anchor.style.top,top);
  reduced=true;controller.refresh();flush();assert.equal(card.style.transform,'');
  enabled=false;controller.refresh();assert.equal(anchor.hidden,true);assert.equal(grid.style.gridTemplateColumns,'');
  controller.destroy();anchor.dispatchEvent(new w.WheelEvent('wheel',{deltaY:50,cancelable:true}));assert.equal(scroll.scrollTop,50);
});
