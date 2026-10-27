
const paint=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
let vignette=null,revealAnimation=null,playbackCue=null;
function waitForPlaybackCue(animation){
  // Measure from the animation timeline, rather than IPC or a native timeout.
  const elapsedAtStart=Number(animation.currentTime??0);
  const startedAt=performance.now()-elapsedAtStart;
  return new Promise(resolve=>{
    function frame(){
      const elapsed=Math.max(Number(animation.currentTime??0),performance.now()-startedAt);
      if(elapsed>=500){document.body.dataset.playbackCue=String(elapsed);resolve(elapsed);}
      else requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  });
}
window.fullscreenTransition={
  async cover(){
    document.body.dataset.phase='covering';
    vignette=animateVignette(document.body);
    await vignette.finished;
    document.body.style.background='#000';
    await paint();
    document.body.dataset.phase='covered';
  },
  async startReveal(){
    if(!vignette)throw new Error('The vignette must cover the screen before revealing.');
    document.body.dataset.phase='revealing';
    revealAnimation=animateVignetteReveal(document.body);
    // Both properties are still opaque here; restore the gradient underneath them.
    document.body.style.removeProperty('background');
    await Promise.all(revealAnimation.animations.map(animation=>animation.ready));
    playbackCue=waitForPlaybackCue(revealAnimation.clock);
    return revealAnimation.duration;
  },
  async playbackCue(){
    if(!playbackCue)throw new Error('The reveal has not started.');
    return playbackCue;
  },
  async finishReveal(){
    if(!revealAnimation)throw new Error('The reveal has not started.');
    await revealAnimation.finished;
    await paint();
    document.body.dataset.phase='finished';
  },
  async reveal(){
    await this.startReveal();
    await Promise.all([this.playbackCue(),this.finishReveal()]);
  }
};
