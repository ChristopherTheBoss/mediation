
// Easing in these options applies across each entire animation.
// Keep the typed @property registrations in canvas.css for interpolation.
function vignetteTimeline(animations){
  const duration=Math.max(...animations.map(animation=>animation.effect.getComputedTiming().endTime));
  const clock=animations.find(animation=>animation.effect.getComputedTiming().endTime===duration);
  return {animations,clock,duration,finished:Promise.all(animations.map(animation=>animation.finished))};
}

// Dim: preserve the current developer-preview and fullscreen cover timings.
function animateVignette(element){
  return vignetteTimeline([
    element.animate([
      {'--inner-color':'#0000','--radius':'66%'},
      {'--inner-color':'#000f','--radius':'33%'}
    ],{delay:250,duration:750,easing:'ease-in',fill:'forwards'}),
    element.animate([
      {'--outer-color':'#0000'},
      {'--outer-color':'#000f'}
    ],{duration:1000,easing:'ease-in-out',fill:'forwards'})
  ]);
}

// Reveal: independent keyframes and timing, so the center can open faster.
// Edit the first track for the center/radius and the second for the edges.
function animateVignetteReveal(element){
  return vignetteTimeline([
    element.animate([
      {'--inner-color':'#000f','--radius':'33%'},
      {'--inner-color':'#0000','--radius':'66%'}
    ],{delay:0,duration:666,easing:'ease-in-out',fill:'both'}),
    element.animate([
      {'--outer-color':'#000f'},
      {'--outer-color':'#0000'}
    ],{delay:0,duration:1000,easing:'ease-in-out',fill:'both'})
  ]);
}
