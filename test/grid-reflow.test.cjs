const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');

function fixture(t,{timeScale=null,getTiles}={}){
  const dom=new JSDOM('<main><div id="grid"><article></article></div></main>',{runScripts:'outside-only',pretendToBeVisual:true});
  t.after(()=>dom.window.close());
  const w=dom.window,d=w.document,scroll=d.querySelector('main'),grid=d.querySelector('#grid'),node=d.querySelector('article');
  let reduced=false,enabled=true,preference,resize,disconnected=false;
  w.matchMedia=()=>({get matches(){return reduced;},addEventListener(type,fn){preference=fn;},removeEventListener(){}});
  w.ResizeObserver=class{constructor(fn){resize=fn;}observe(){}disconnect(){disconnected=true;}};
  Object.defineProperty(scroll,'clientHeight',{value:600});
  scroll.getBoundingClientRect=()=>({left:220,top:42});
  const identity={a:1,d:1,e:0,f:0};
  w.getComputedStyle=element=>({opacity:String(element.fade?.opacity??1),transform:element.active?`matrix(${element.active.matrix.a},0,0,${element.active.matrix.d},${element.active.matrix.e},${element.active.matrix.f})`:'none'});
  w.DOMMatrixReadOnly=class{constructor(value){const n=value.match(/matrix\((.*)\)/)[1].split(',').map(Number);[this.a,,,this.d,this.e,this.f]=n;}};
  const animations=[];
  function setupTile(node,layout){
  node.layout=layout;
  node.getBoundingClientRect=()=>{
    const m=node.active?.matrix||identity,r=node.layout;
    return {left:220+r.x+m.e-scroll.scrollLeft,top:42+r.y+m.f-scroll.scrollTop,width:r.width*m.a,height:r.height*m.d};
  };
  node.animate=(frames,options)=>{
    const type=frames[0].transform?'move':'fade';
    const n=type==='move'?frames[0].transform.match(/-?[\d.]+/g).map(Number):null;
    const animation={node,type,frames,options,currentTime:0,opacity:frames[0].opacity,matrix:n?{a:n[2],d:n[3],e:n[0],f:n[1]}:null,cancelled:false,cancel(){this.cancelled=true;if(node.active===this)node.active=null;if(node.fade===this)node.fade=null;}};
    if(type==='move')node.active=animation;else node.fade=animation;
    animations.push(animation);return animation;
  };
  return node;
  }
  setupTile(node,{x:200,y:0,width:150,height:180});
  w.eval(fs.readFileSync(path.join(__dirname,'../src/grid-reflow.js'),'utf8')+(timeScale===null?'':`\nGRID_REFLOW_MOTION.timeScale=${timeScale};`));
  const controller=w.createGridReflow({grid,scroll,isEnabled:()=>enabled,getTiles});controller.refresh();
  return {w,scroll,grid,node,controller,animations,addTile(layout){return setupTile(grid.appendChild(d.createElement('article')),layout);},get moves(){return animations.filter(a=>a.type==='move');},get fades(){return animations.filter(a=>a.type==='fade');},resize:()=>resize(),reduced:()=>{reduced=true;preference();},disable:()=>{enabled=false;controller.refresh();},get disconnected(){return disconnected;}};
}

test('same-row FLIP animates position and size without replacing the tile',t=>{
  const f=fixture(t);assert.equal(f.animations.length,0);
  f.node.layout={x:170,y:0,width:100,height:120};f.resize();
  assert.equal(f.moves.length,1);assert.equal(f.fades.length,0);
  const a=f.moves[0];assert.equal(a.frames[0].transform,'translate(30px,0px) scale(1.5,1.5)');
  assert.equal(a.options.duration,400);assert.equal(f.grid.firstChild,f.node);
  f.resize();assert.equal(f.moves.length,1);
  a.onfinish();assert.equal(a.cancelled,true);assert.equal(f.node.active,null);
});

test('resize measures only buffered tiles and primes new tiles when the buffer moves',t=>{
  let tiles=[];
  const f=fixture(t,{getTiles:()=>tiles});
  const other=f.addTile({x:0,y:1300,width:150,height:180});
  const measure=other.getBoundingClientRect;
  let reads=0;
  other.getBoundingClientRect=()=>{reads++;return measure();};
  tiles=[f.node];
  f.controller.prime();
  f.node.layout={x:170,y:0,width:100,height:120};
  f.resize();
  assert.equal(reads,0);
  assert.equal(f.moves.length,1);
  tiles=[other];
  f.controller.prime();
  assert.equal(reads,1);
  assert.equal(f.moves[0].cancelled,true);
  f.resize();
  assert.equal(reads,2);
  assert.equal(f.moves.length,1,'a newly buffered tile does not animate from stale geometry');
});

test('continuous same-row resizing retargets from the visible intermediate geometry',t=>{
  const f=fixture(t);f.node.layout={x:100,y:0,width:100,height:120};f.resize();
  const old=f.moves[0];old.matrix={a:1.25,d:1.25,e:50,f:0};
  f.node.layout={x:80,y:0,width:80,height:100};f.resize();
  const next=f.moves[1];assert.equal(old.cancelled,true);
  assert.equal(next.frames[0].transform,'translate(70px,0px) scale(1.5625,1.5)');
  old.onfinish();assert.equal(next.cancelled,false);assert.equal(f.fades.length,0);
});

test('scrolling does not look like reflow and offscreen tiles do not animate',t=>{
  const f=fixture(t);f.scroll.scrollTop=150;f.resize();assert.equal(f.animations.length,0);
  f.node.layout={x:200,y:1200,width:150,height:180};f.controller.reset();f.controller.refresh();
  f.node.layout={x:0,y:1300,width:100,height:120};f.resize();assert.equal(f.animations.length,0);
});

test('reduced motion, view resets and destruction release all effects and observers',t=>{
  const f=fixture(t);f.node.layout={x:0,y:200,width:150,height:180};f.resize();
  assert.equal(f.animations.length,2);f.reduced();assert.ok(f.animations.every(a=>a.cancelled));
  f.node.layout.x=50;f.resize();assert.equal(f.animations.length,2);
  f.controller.reset();f.node.layout.x=100;f.controller.refresh();assert.equal(f.animations.length,2);
  f.disable();f.node.layout.x=200;f.resize();assert.equal(f.animations.length,2);
  f.controller.destroy();assert.equal(f.disconnected,true);
  f.node.layout.x=300;f.resize();assert.equal(f.animations.length,2);
});

test('row crossings fade out in place, snap invisibly and fade back in in either direction',t=>{
  const f=fixture(t);f.node.layout={x:0,y:200,width:150,height:180};f.resize();
  const fade=f.fades[0],move=f.moves[0];
  assert.deepEqual(Array.from(fade.frames,frame=>frame.opacity),[1,0,0,1]);
  assert.equal(move.frames[0].transform,move.frames[1].transform);
  assert.equal(move.frames[2].transform,move.frames[3].transform);
  assert.equal(move.frames[1].easing,'steps(1,end)','no interpolated position between rows');
  assert.match(move.frames[0].transform,/scale\(1,1\)/);
  assert.equal(move.options.duration,400);assert.equal(fade.options.duration,400);
  fade.onfinish();move.onfinish();
  f.node.layout={x:200,y:0,width:150,height:180};f.resize();
  assert.equal(f.fades.length,2);assert.deepEqual(Array.from(f.fades[1].frames,frame=>frame.opacity),[1,0,0,1]);
  assert.equal(f.moves[1].frames[1].easing,'steps(1,end)');
});

test('resize during fade-out updates geometry without restarting the opacity clock',t=>{
  const f=fixture(t);f.node.layout={x:0,y:200,width:150,height:180};f.resize();
  const fade=f.fades[0];fade.currentTime=fade.options.duration*.32;fade.opacity=.3;
  f.node.layout={x:0,y:210,width:140,height:168};f.resize();
  assert.equal(f.fades.length,1);assert.equal(fade.cancelled,false);assert.equal(fade.currentTime,fade.options.duration*.32);
  const move=f.moves.at(-1);assert.ok(Math.abs(move.options.duration-fade.options.duration*.68)<1e-8);
  assert.ok(Math.abs(move.frames[1].offset-(.49-.32)/.68)<1e-8,'relocation stays aligned with the original fade');
  assert.ok(move.frames.every(frame=>frame.opacity===undefined),'geometry cannot override opacity');
});

test('retargeted geometry shares the fade clock so a delayed frame cannot reveal the old position',t=>{
  const f=fixture(t);f.node.layout={x:0,y:200,width:150,height:180};f.resize();
  const fade=f.fades[0];fade.startTime=1000;fade.currentTime=128;fade.opacity=.3;
  f.node.layout={x:0,y:210,width:140,height:168};f.resize();
  const move=f.moves.at(-1);
  assert.equal(move.startTime,1128,'geometry starts from the same absolute clock, not a later rendering frame');
  const snap=move.startTime+move.frames[2].offset*move.options.duration;
  const hidden=fade.startTime+fade.frames[1].offset*fade.options.duration;
  const reveal=fade.startTime+fade.frames[2].offset*fade.options.duration;
  assert.ok(snap>=hidden&&snap<=reveal,'snap is entirely within the invisible interval');
});

test('pending animation clocks align when ready and stale callbacks cannot retime a replacement',async t=>{
  const f=fixture(t);f.node.layout={x:0,y:200,width:150,height:180};f.resize();
  const fade=f.fades[0];let ready;fade.startTime=null;fade.ready=new Promise(resolve=>{ready=resolve;});fade.currentTime=80;
  f.node.layout={x:0,y:210,width:140,height:168};f.resize();
  const stale=f.moves.at(-1);
  // Supply ready promises to new effects, as native WAAPI does.
  const animate=f.node.animate;f.node.animate=(...args)=>{const animation=animate(...args);animation.ready=Promise.resolve();return animation;};
  fade.currentTime=100;f.node.layout.y=220;f.resize();const pending=f.moves.at(-1);
  fade.currentTime=120;f.node.layout.y=230;f.resize();const latest=f.moves.at(-1);
  fade.startTime=1000;ready();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(pending.startTime,undefined,'cancelled retarget is not revived');
  assert.equal(latest.startTime,1120,'current retarget follows the resolved opacity clock');
  assert.equal(stale.cancelled,true);
});

test('resize during fade-in never sends the cover back into fade-out or postpones its arrival',t=>{
  const f=fixture(t);f.node.layout={x:0,y:200,width:150,height:180};f.resize();
  const fade=f.fades[0];f.moves[0].matrix={a:1,d:1,e:0,f:0};
  for(const elapsed of [150,180,210,240]){
    fade.currentTime=fade.options.duration*elapsed/250;fade.opacity=(elapsed-125)/125;
    f.node.layout={x:0,y:200+elapsed/10,width:150-elapsed/20,height:180-elapsed/25};f.resize();
    assert.equal(f.fades.length,1);assert.equal(fade.currentTime,fade.options.duration*elapsed/250);assert.equal(fade.cancelled,false);
    assert.ok(Math.abs(f.moves.at(-1).options.duration-fade.options.duration*(1-elapsed/250))<1e-8);
    assert.equal(f.moves.at(-1).frames.length,2,'fade-in only retargets movement');
    f.moves.at(-1).matrix={a:1,d:1,e:0,f:0};
  }
  fade.onfinish();f.moves.at(-1).onfinish();assert.equal(f.node.fade,null);assert.equal(f.node.active,null);
});

test('a genuinely new row crossing during fade-in can begin a new fade from visible opacity',t=>{
  const f=fixture(t);f.node.layout={x:0,y:200,width:150,height:180};f.resize();
  const old=f.fades[0];old.currentTime=old.options.duration*.72;old.opacity=.5;f.moves[0].matrix={a:1,d:1,e:0,f:0};
  f.node.layout={x:200,y:0,width:150,height:180};f.resize();
  assert.equal(f.fades.length,2);assert.equal(old.cancelled,true);assert.equal(f.fades[1].frames[0].opacity,.5);
  old.onfinish();assert.equal(f.fades[1].cancelled,false);
});

test('covers disappear together and reveal by destination row with overlapping fades',t=>{
  const f=fixture(t);
  // DOM order deliberately differs from destination order. Include both
  // crossing directions and two covers arriving in the same row.
  const upper=f.addTile({x:0,y:400,width:150,height:180});
  const middle=f.addTile({x:200,y:0,width:150,height:180});
  const peer=f.addTile({x:0,y:400,width:150,height:180});
  const offscreen=f.addTile({x:200,y:1200,width:150,height:180});
  f.controller.refresh();
  f.node.layout={x:0,y:400,width:150,height:180};
  upper.layout={x:200,y:0,width:150,height:180};
  middle.layout={x:0,y:200,width:150,height:180};
  peer.layout={x:200,y:200,width:150,height:180};
  offscreen.layout={x:0,y:1400,width:150,height:180};
  f.resize();
  const fades=[upper.fade,middle.fade,f.node.fade];
  assert.equal(f.fades.length,4,'offscreen crossings do not participate');
  assert.equal(peer.fade.options.duration,middle.fade.options.duration,'same row reveals together');
  for(const [i,fade] of fades.entries()){
    const time=index=>fade.frames[index].offset*fade.options.duration;
    assert.equal(fade.frames[0].opacity,1);
    assert.ok(Math.abs(time(1)-196)<1e-8,'all covers finish fading out together');
    assert.ok(Math.abs(time(2)-(204+i*60))<1e-8,'reveal progresses top to bottom');
    assert.equal(fade.options.duration,400+i*60);
    assert.ok(Math.abs(fade.options.duration-time(2)-196)<1e-8,'each row has the same fade-in duration');
    if(i)assert.ok(time(2)<fades[i-1].options.duration,'neighboring reveals overlap');
    const move=fade.node.active;
    assert.ok(Math.abs(move.frames[2].offset*move.options.duration-204)<1e-8,'relocation completes while hidden');
  }
});

test('resize and another crossing while waiting for a staggered reveal keep its original clock',t=>{
  const f=fixture(t);
  const upper=f.addTile({x:0,y:400,width:150,height:180});f.controller.refresh();
  f.node.layout={x:0,y:400,width:150,height:180};upper.layout={x:200,y:0,width:150,height:180};f.resize();
  const fade=f.node.fade;
  fade.opacity=0;f.node.active.matrix={a:1,d:1,e:0,f:0};
  const duration=fade.options.duration;
  for(const [index,elapsed] of [198,220,250].entries()){
    fade.currentTime=elapsed;
    f.node.layout=index%2?{x:0,y:400,width:150,height:180}:{x:200,y:200,width:150,height:180};f.resize();
    assert.equal(f.node.fade,fade,'crossing before delayed reveal does not restart the fade');
    assert.equal(fade.currentTime,elapsed);
    assert.equal(fade.options.duration,duration,'original end time is retained');
    assert.equal(f.node.active,null,'hidden retargets immediately use the new layout without movement');
  }
  fade.currentTime=300;fade.opacity=.3;
  f.node.layout={x:0,y:400,width:150,height:180};f.resize();
  assert.notEqual(f.node.fade,fade,'new crossing after reveal begins may start a new fade');
  assert.equal(fade.cancelled,true);assert.equal(f.node.fade.frames[0].opacity,.3);
  f.reduced();assert.ok(f.animations.every(animation=>animation.cancelled));
});

test('slow-motion inspection scales fades, row delays and interrupted movement together',t=>{
  const f=fixture(t,{timeScale:10});
  const upper=f.addTile({x:0,y:400,width:150,height:180});f.controller.refresh();
  f.node.layout={x:0,y:400,width:150,height:180};upper.layout={x:200,y:0,width:150,height:180};f.resize();
  const fade=f.node.fade;
  assert.equal(upper.fade.options.duration,4000);
  assert.equal(fade.options.duration,4600);
  assert.equal(fade.frames[1].offset*fade.options.duration,1960);
  assert.equal(fade.frames[2].offset*fade.options.duration,2640);
  fade.currentTime=2400;fade.opacity=0;f.node.active.matrix={a:1,d:1,e:0,f:0};
  f.node.layout={x:200,y:200,width:150,height:180};f.resize();
  assert.equal(f.node.fade,fade);
  assert.equal(f.node.active,null,'slow motion also snaps hidden geometry immediately');
  assert.equal(fade.options.duration,4600);
});
