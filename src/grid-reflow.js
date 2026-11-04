// FLIP for the existing CSS grid. The browser owns layout; only the visual
// journey between layouts is animated, separately from cover hover transforms.
// Normal speed is 1; use 10 to inspect the full sequence at one-tenth speed.
const GRID_REFLOW_MOTION={duration:400,rowStagger:60,timeScale:1,easing:'cubic-bezier(.2,.8,.2,1)'};
function createGridReflow({grid,scroll,isEnabled=()=>true}){
  const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let states=new Map(),frame=null,destroyed=false;
  function matrix(node){
    const transform=getComputedStyle(node).transform;
    if(!transform||transform==='none')return {a:1,d:1,e:0,f:0};
    return new DOMMatrixReadOnly(transform);
  }
  function reset(){
    if(frame!==null)cancelAnimationFrame(frame);frame=null;
    for(const state of states.values()){state.animation?.cancel();state.fade?.cancel();}
    states.clear();
  }
  function refresh(){
    if(destroyed)return;
    if(!isEnabled()||document.hidden){reset();return;}
    const viewport=scroll.getBoundingClientRect(),next=new Map(),changes=[];
    // Read all geometry before writing animation effects. Coordinates stay in
    // scroll-content space, so scrolling is never mistaken for a grid reflow.
    for(const node of grid.children){
      if(node.hidden)continue;
      const previous=states.get(node),m=previous?.animation?matrix(node):{a:1,d:1,e:0,f:0};
      const bounds=node.getBoundingClientRect();
      const rect={x:bounds.left-m.e-viewport.left+scroll.scrollLeft,y:bounds.top-m.f-viewport.top+scroll.scrollTop,width:bounds.width/m.a,height:bounds.height/m.d};
      const state={rect,animation:previous?.animation||null,fade:previous?.fade||null,fadeTiming:previous?.fadeTiming||null};next.set(node,state);
      if(!previous)continue;
      const old=previous.rect;
      const changed=['x','y','width','height'].some(key=>Math.abs(rect[key]-old[key])>.25);
      if(!changed)continue;
      const from={x:old.x+m.e,y:old.y+m.f,width:old.width*m.a,height:old.height*m.d};
      const dx=rect.x-old.x,dy=rect.y-old.y;
      const crossing=dx*dy<0&&Math.abs(dx)>Math.min(old.width,rect.width)/2&&Math.abs(dy)>Math.min(old.height,rect.height)/2;
      const opacity=previous.fade?parseFloat(getComputedStyle(node).opacity):1;
      const fadeTime=Number(previous.fade?.currentTime)||0;
      const visible=Math.max(from.y+from.height,rect.y+rect.height)>=scroll.scrollTop&&Math.min(from.y,rect.y)<=scroll.scrollTop+scroll.clientHeight;
      const animate=!reduced?.matches&&visible&&!!node.animate&&[from.width,from.height,rect.width,rect.height].every(value=>value>0);
      const startFade=animate&&crossing&&(!state.fade||fadeTime>=state.fadeTiming.revealStart);
      changes.push({node,state,from,animate,startFade,fadeTime,opacity:Number.isFinite(opacity)?opacity:1});
    }
    for(const [node,state] of states)if(!next.has(node)){state.animation?.cancel();state.fade?.cancel();}
    states=next;
    // Fade every departing cover immediately. Only the reveal is staggered,
    // ordered by destination row rather than DOM order or travel direction.
    const rows=[];
    for(const y of changes.filter(change=>change.startFade).map(change=>change.state.rect.y).sort((a,b)=>a-b)){
      if(!rows.length||Math.abs(y-rows[rows.length-1])>1)rows.push(y);
    }
    for(const {node,state,from,animate,startFade,fadeTime,opacity} of changes){
      state.animation?.cancel();state.animation=null;
      const to=state.rect;
      if(!animate){
        state.fade?.cancel();state.fade=null;state.fadeTiming=null;continue;
      }
      const before=`translate(${from.x-to.x}px,${from.y-to.y}px) scale(${from.width/to.width},${from.height/to.height})`;
      const after='translate(0px,0px) scale(1,1)';
      // Opacity has its own clock. Updating geometry must not restart the fade.
      // A genuine second row crossing during fade-in may begin a new transition.
      const total=GRID_REFLOW_MOTION.duration*GRID_REFLOW_MOTION.timeScale;
      let elapsed=fadeTime;
      if(startFade){
        state.fade?.cancel();elapsed=0;
        const row=rows.findIndex(y=>Math.abs(y-to.y)<=1);
        const delay=row*GRID_REFLOW_MOTION.rowStagger*GRID_REFLOW_MOTION.timeScale;
        const timing={outEnd:total*.49,relocateEnd:total*.51,revealStart:total*.51+delay,duration:total+delay};
        state.fadeTiming=timing;
        const fade=node.animate([
          {offset:0,opacity,easing:GRID_REFLOW_MOTION.easing},
          {offset:timing.outEnd/timing.duration,opacity:0},
          {offset:timing.revealStart/timing.duration,opacity:0,easing:GRID_REFLOW_MOTION.easing},
          {offset:1,opacity:1}
        ],{duration:timing.duration,easing:'linear',fill:'both'});
        state.fade=fade;
        fade.onfinish=()=>{if(states.get(node)?.fade===fade){fade.cancel();states.get(node).fade=null;states.get(node).fadeTiming=null;}};
      }
      const timing=state.fadeTiming;
      const remaining=state.fade?Math.max(1,timing.duration-elapsed):total;
      // Once fully transparent, use the new CSS layout immediately. There is
      // no visible position to preserve or motion to tween during this wait.
      if(state.fade&&elapsed>=timing.outEnd&&elapsed<timing.revealStart)continue;
      // Hold the current visible position until the existing fade reaches zero,
      // then snap within its invisible interval. After that, only retarget
      // geometry over the remaining time; never send fade-in back to fade-out.
      const relocating=state.fade&&elapsed<timing.relocateEnd;
      const frames=relocating?[
        {offset:0,transform:before},
        {offset:Math.max(0,(timing.outEnd-elapsed)/remaining),transform:before,easing:'steps(1,end)'},
        {offset:Math.max(0,(timing.relocateEnd-elapsed)/remaining),transform:after},
        {offset:1,transform:after}
      ]:[{transform:before},{transform:after}];
      for(const frame of frames)frame.transformOrigin='0 0';
      const animation=node.animate(frames,{duration:remaining,easing:relocating?'linear':GRID_REFLOW_MOTION.easing,fill:'both'});
      state.animation=animation;
      // A retargeted animation otherwise starts on the next rendering frame,
      // after the opacity clock has advanced. Pin its origin to that clock so
      // the snap cannot slip past the invisible interval into the reveal.
      const fade=state.fade;
      if(fade){
        const alignClock=()=>{
          const current=states.get(node);
          if(current?.animation===animation&&current.fade===fade&&typeof fade.startTime==='number'){
            animation.startTime=fade.startTime+elapsed;
          }
        };
        alignClock();
        if(animation.ready&&fade.ready)Promise.all([animation.ready,fade.ready]).then(alignClock,()=>{});
      }
      animation.onfinish=()=>{
        if(states.get(node)?.animation===animation){animation.cancel();states.get(node).animation=null;}
      };
    }
  }
  function schedule(){
    if(!destroyed&&frame===null)frame=requestAnimationFrame(()=>{frame=null;refresh();});
  }
  function preferenceChanged(){reset();refresh();}
  function visibilityChanged(){if(document.hidden)reset();else refresh();}
  // ResizeObserver runs after layout and before painting, avoiding a frame in
  // which the tiles would flash at their new positions before FLIP is applied.
  const observer=typeof ResizeObserver==='function'?new ResizeObserver(refresh):null;
  observer?.observe(grid);
  if(!observer)window.addEventListener('resize',schedule);
  reduced?.addEventListener('change',preferenceChanged);
  document.addEventListener('visibilitychange',visibilityChanged);
  return {refresh,reset,destroy(){destroyed=true;reset();observer?.disconnect();window.removeEventListener('resize',schedule);reduced?.removeEventListener('change',preferenceChanged);document.removeEventListener('visibilitychange',visibilityChanged);}};
}
