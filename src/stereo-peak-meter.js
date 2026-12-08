// The morph owns the paths. This separate frame loop only paints their fills.
function createStereoPeakMeter(button){
  const clips=['left','right'].map(side=>button.querySelector('#peak-'+side+' rect'));
  const floor=-60,shown=[floor,floor],target=[floor,floor],pending=[floor,floor];
  const painted=[null,null];
  let playing=false,frame=null,previous=null,fallMs=350;
  function draw(time){
    frame=null;
    const drop=(time-previous)*-floor/fallMs;
    previous=time;
    for(let i=0;i<2;i++){
      shown[i]=Math.max(target[i],pending[i],shown[i]-Math.max(0,drop));
      pending[i]=floor;
      // Give the top of the scale more travel in these very short bars.
      const top=(1-((shown[i]-floor)/-floor)**2).toFixed(4);
      if(top!==painted[i]){
        clips[i].setAttribute('y',top);
        painted[i]=top;
      }
    }
    if(shown.some((value,i)=>value>target[i]))frame=requestAnimationFrame(draw);
    else previous=null;
  }
  function reset(){
    if(frame!==null)cancelAnimationFrame(frame);
    frame=previous=null;
    shown.fill(floor);target.fill(floor);pending.fill(floor);
    button.removeAttribute('data-meter-active');
  }
  function sample(levels){
    if(!playing||document.hidden)return;
    if(!Array.isArray(levels)||levels.length!==2){reset();return;}
    let changed=!button.hasAttribute('data-meter-active');
    for(let i=0;i<2;i++){
      const value=Number.isFinite(levels[i])?Math.min(0,Math.max(floor,levels[i])):floor;
      changed ||= target[i]!==value;
      target[i]=value;
      // A second IPC sample before the next repaint must not erase a peak.
      pending[i]=Math.max(pending[i],value);
    }
    if(changed&&frame===null){
      previous=performance.now();
      frame=requestAnimationFrame(draw);
    }
    if(!button.hasAttribute('data-meter-active'))button.setAttribute('data-meter-active','');
  }
  function visibility(){if(document.hidden)reset();}
  document.addEventListener('visibilitychange',visibility);
  return {
    sample,
    setPlaying(next){if(playing&&!next)reset();playing=next;},
    setFallMs(value){if(Number.isFinite(value))fallMs=Math.max(80,Math.min(1000,value));},
    destroy(){reset();document.removeEventListener('visibilitychange',visibility);}
  };
}
