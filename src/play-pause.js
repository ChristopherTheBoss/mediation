// Inspection slows the icon timelines only; audio and peak meters keep real time.
const PLAY_PAUSE_TIME_SCALE=document.documentElement.hasAttribute('data-inspect-play-pause')?10:1;

// Tip retreat, bar growth, and rightward translation share one progress value.
// This redistributes the triangle's area continuously into the bar.
const PLAY_PAUSE_MOTION={
  redistribute:{duration:222.5,ease:'inOutCubic'},
  spread:{duration:222.5,ease:'outCubic'}
};
const PLAY_PAUSE_OVERLAP_MS=25;
const PLAY_PAUSE_EYE_SCALE=.88;
const PLAY_PAUSE_HOLD={duration:255,ease:'outCubic',radius:1.8,lift:1.5,spread:1};

function createPlayPauseIcon(button){
  const paths=[...button.querySelectorAll('.play-icon path')];
  const smiles=[...button.querySelectorAll('.play-smile path')];
  // The duplicate corners start on the triangle's left edge. As the tip
  // retreats, these corners open rightward and the whole contour shifts right.
  // A 12-by-16 triangle and a 6-by-16 bar both have area 96. With this point
  // correspondence redistribution preserves area. Separation begins during
  // its last 25 ms and contributes its own movement toward the pause icon.
  const shapes={
    play:['M8 4 L8 4 L20 12 L8 12 L8 12 Z','M8 12 L8 12 L20 12 L8 20 L8 20 Z'],
    bar:['M9 4 L15 4 L15 12 L15 20 L9 20 Z','M9 4 L15 4 L15 12 L15 20 L9 20 Z'],
    pause:['M6 4 L10 4 L10 12 L10 20 L6 20 Z','M14 4 L18 4 L18 12 L18 20 L14 20 Z']
  };
  const vertices=Object.fromEntries(Object.entries(shapes).map(([name,halves])=>
    [name,halves.map(d=>d.match(/-?\d+(?:\.\d+)?/g).map(Number))]));
  // Scale each finished bar around its own center, before the separate hold offsets.
  vertices.pause=vertices.pause.map((coordinates,half)=>coordinates.map((value,index)=>{
    const center=index%2?12:half?16:8;
    return center+(value-center)*PLAY_PAUSE_EYE_SCALE;
  }));
  let redistribution=0,separation=0,hold=0;
  function render(){
    paths.forEach((path,half)=>{
      // Independent displacements add together: overlapping d tweens would
      // replace each other and cut off the unfinished redistribution.
      const coordinates=vertices.play[half].map((value,index)=>Number((value+
        (vertices.bar[half][index]-value)*redistribution+
        (vertices.pause[half][index]-vertices.bar[half][index])*separation).toFixed(6)));
      const d=coordinates.map((value,index)=>(index%2?' ':index?' L':'M')+value).join('')+' Z';
      const emphasis=hold*separation;
      path.setAttribute('d',emphasis>0?roundedPlayPausePath(coordinates,PLAY_PAUSE_HOLD.radius*PLAY_PAUSE_EYE_SCALE*emphasis):d);
      if(emphasis>0)path.setAttribute('transform','translate('+Number(((half?1:-1)*PLAY_PAUSE_HOLD.spread*emphasis).toFixed(6))+' '+Number((-PLAY_PAUSE_HOLD.lift*emphasis).toFixed(6))+')');
      else path.removeAttribute('transform');
    });
    // Grow all seven shallow rainbow arcs symmetrically from their centers.
    // pathLength=1 keeps their angular reveal aligned despite different radii.
    const smileAmount=Number((hold*separation).toFixed(6));
    for(const smile of smiles){
      smile.style.strokeDasharray=smileAmount+' '+Number((1-smileAmount).toFixed(6));
      smile.style.strokeDashoffset=String(Number((-(1-smileAmount)/2).toFixed(6)));
      smile.style.opacity=String(smileAmount);
    }
  }
  // Setters render even during muted seeks, initial sync, and reversals.
  const progress={
    get redistribute(){return redistribution;},
    set redistribute(value){redistribution=value;render();},
    get spread(){return separation;},
    set spread(value){separation=value;render();},
    get hold(){return hold;},
    set hold(value){hold=value;render();}
  };
  const timeline=anime.createTimeline({autoplay:false});
  const redistributionEnd=PLAY_PAUSE_MOTION.redistribute.duration*PLAY_PAUSE_TIME_SCALE;
  const separationStart=redistributionEnd-PLAY_PAUSE_OVERLAP_MS*PLAY_PAUSE_TIME_SCALE;
  timeline.label('redistribute',0);
  timeline.label('redistributeEnd',redistributionEnd);
  timeline.label('spread',separationStart);
  timeline.add(progress,{redistribute:[0,1],...PLAY_PAUSE_MOTION.redistribute,duration:redistributionEnd},0);
  timeline.add(progress,{spread:[0,1],...PLAY_PAUSE_MOTION.spread,duration:PLAY_PAUSE_MOTION.spread.duration*PLAY_PAUSE_TIME_SCALE},separationStart);
  timeline.seek(0,true);
  const reducedMotion=window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const holdTimeline=anime.createTimeline({autoplay:false});
  holdTimeline.add(progress,{hold:[0,1],duration:PLAY_PAUSE_HOLD.duration*PLAY_PAUSE_TIME_SCALE,ease:PLAY_PAUSE_HOLD.ease},0);
  holdTimeline.seek(0,true);
  function runDirection(motion,forward){
    // Anime 4.5 can retain a late frame's unbounded internal time after completion.
    // Reversing that time schedules the animation in the future. Seek its public,
    // bounded position first, preserving the visible shape and interruption point.
    motion.pause().seek(motion.currentTime,true);
    if(forward)motion.play();else motion.reverse();
  }
  let playing=false,heldPointer=null,holdTarget=false,suppressContextMenu=false;
  function snapHold(){
    const end=holdTimeline.reversed?!holdTarget:holdTarget;
    holdTimeline.pause().seek(end?holdTimeline.duration:0,true);
  }
  function setHold(next,animate=true){
    animate=animate&&!document.hidden;
    button.dataset.pauseHeld=String(next);
    if(next===holdTarget){if(!animate)snapHold();return;}
    holdTarget=next;
    if(!animate||reducedMotion?.matches)snapHold();
    else runDirection(holdTimeline,next);
  }
  function releaseHold(animate=true){
    const pointer=heldPointer;heldPointer=null;
    setHold(false,animate);
    if(pointer!==null&&button.hasPointerCapture?.(pointer))button.releasePointerCapture(pointer);
  }
  function capturePointer(pointer){
    try{button.setPointerCapture?.(pointer);}catch{}
  }
  function pointerDown(event){
    if(!event.composedPath().includes(button)){
      if(heldPointer===null)suppressContextMenu=false;
      return;
    }
    if(event.button!==2||!playing||heldPointer!==null)return;
    suppressContextMenu=true;
    event.preventDefault();heldPointer=event.pointerId;setHold(true);
    // Window listeners remain a fallback when capture is unavailable.
    capturePointer(event.pointerId);
  }
  function pointerUp(event){
    if(heldPointer!==null&&event.pointerId===heldPointer&&(event.button===2||!(event.buttons&2)))releaseHold();
  }
  function pointerMove(event){
    if(heldPointer!==null&&event.pointerId===heldPointer&&!(event.buttons&2))releaseHold();
  }
  function pointerCancel(event){if(event.pointerId===heldPointer)releaseHold();}
  function lostCapture(event){
    if(event.pointerId!==heldPointer)return;
    // Chromium can drop right-button capture while that button is still down.
    // Keep the pose and reacquire capture; global release listeners also remain.
    if(event.buttons&2)capturePointer(event.pointerId);
    else releaseHold();
  }
  function blur(){releaseHold();}
  function visibility(){
    // Hidden Electron documents can suspend frames while playback IPC continues.
    // Settle before hiding and again on return so no stale morph waits for RAF.
    releaseHold(false);
    snap();
  }
  function contextMenu(event){
    if(event.composedPath().includes(button)||suppressContextMenu){
      event.preventDefault();
      if(heldPointer===null)suppressContextMenu=false;
    }
  }
  window.addEventListener('pointerdown',pointerDown,true);
  button.addEventListener('lostpointercapture',lostCapture);
  window.addEventListener('contextmenu',contextMenu,true);
  window.addEventListener('pointerup',pointerUp,true);
  window.addEventListener('pointermove',pointerMove,true);
  window.addEventListener('pointercancel',pointerCancel,true);
  window.addEventListener('blur',blur);
  document.addEventListener('visibilitychange',visibility);
  function snap(){
    // seek() measures time in the current direction, including after a reversal.
    const end=timeline.reversed?!playing:playing;
    timeline.pause().seek(end?timeline.duration:0,true);
  }
  function setPlaying(next,{animate=true,inactiveState='paused'}={}){
    next=!!next;
    animate=animate&&!document.hidden;
    button.dataset.playbackState=next?'playing':inactiveState;
    button.setAttribute('aria-label',next?'Pause':'Play');
    if(!next)releaseHold(animate);
    if(next===playing){if(!animate)snap();return;}
    playing=next;
    if(!animate||reducedMotion?.matches)snap();
    else runDirection(timeline,playing);
  }
  function motionChanged(){if(reducedMotion.matches){snap();snapHold();}}
  reducedMotion?.addEventListener('change',motionChanged);
  setPlaying(false,{animate:false,inactiveState:'stopped'});
  return {
    setPlaying,
    timeline,
    holdTimeline,
    destroy(){
      releaseHold(false);timeline.cancel();holdTimeline.cancel();
      window.removeEventListener('pointerdown',pointerDown,true);
      button.removeEventListener('lostpointercapture',lostCapture);
      window.removeEventListener('contextmenu',contextMenu,true);
      window.removeEventListener('pointerup',pointerUp,true);
      window.removeEventListener('pointermove',pointerMove,true);
      window.removeEventListener('pointercancel',pointerCancel,true);
      window.removeEventListener('blur',blur);
      document.removeEventListener('visibilitychange',visibility);
      reducedMotion?.removeEventListener('change',motionChanged);
    }
  };
}

// Round only the held pose; at rest the original straight path is preserved.
function roundedPlayPausePath(coordinates,radius){
  let points=[];
  for(let index=0;index<coordinates.length;index+=2){
    const point=[coordinates[index],coordinates[index+1]],last=points.at(-1);
    if(!last||Math.hypot(point[0]-last[0],point[1]-last[1])>1e-6)points.push(point);
  }
  if(points.length>1&&Math.hypot(points[0][0]-points.at(-1)[0],points[0][1]-points.at(-1)[1])<1e-6)points.pop();
  // The pause paths contain a redundant point halfway down their right edge.
  points=points.filter((point,index,list)=>{
    const previous=list[(index+list.length-1)%list.length],next=list[(index+1)%list.length];
    return Math.abs((point[0]-previous[0])*(next[1]-point[1])-(point[1]-previous[1])*(next[0]-point[0]))>1e-6;
  });
  const corners=points.map((point,index)=>{
    const previous=points[(index+points.length-1)%points.length],next=points[(index+1)%points.length];
    const incoming=Math.hypot(previous[0]-point[0],previous[1]-point[1]);
    const outgoing=Math.hypot(next[0]-point[0],next[1]-point[1]);
    const inset=Math.min(radius,incoming/2,outgoing/2);
    return {point,start:point.map((value,axis)=>value+(previous[axis]-value)*inset/incoming),
      end:point.map((value,axis)=>value+(next[axis]-value)*inset/outgoing)};
  });
  const pair=point=>point.map(value=>Number(value.toFixed(6))).join(' ');
  return corners.map((corner,index)=>(index?' L':'M')+pair(corner.start)+' Q'+pair(corner.point)+' '+pair(corner.end)).join('')+' Z';
}
