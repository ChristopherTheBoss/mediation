// A full idle/focus transition takes 500 ms; interrupted legs use the remaining distance.
const SEARCH_STATE_MOTION={duration:500,easing:'ease-in-out'};

function createSearchTransition(input){
  const property='--search-focus';
  const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let motion=null;
  const focused=()=>document.activeElement===input;
  function settle(target){
    motion?.cancel();motion=null;
    input.style.setProperty(property,String(target));
    input.removeAttribute('data-search-tweening');
  }
  function retarget(){
    const target=focused()?1:0;
    // Snapshot before cancelling: the inline style already holds the old destination.
    const visible=Number.parseFloat(getComputedStyle(input).getPropertyValue(property));
    const from=Number.isFinite(visible)?Math.min(1,Math.max(0,visible)):target;
    settle(target);
    if(reduced?.matches||!input.animate||Math.abs(target-from)<.00001)return;
    input.setAttribute('data-search-tweening','');
    const next=input.animate([{[property]:from},{[property]:target}],{
      duration:SEARCH_STATE_MOTION.duration*Math.abs(target-from),easing:SEARCH_STATE_MOTION.easing
    });
    motion=next;
    next.onfinish=()=>{
      if(motion!==next)return;
      motion=null;input.removeAttribute('data-search-tweening');
    };
  }
  function preferenceChanged(){if(reduced.matches)settle(focused()?1:0);}
  settle(focused()?1:0);
  input.addEventListener('focus',retarget);
  input.addEventListener('blur',retarget);
  reduced?.addEventListener('change',preferenceChanged);
  return {destroy(){
    input.removeEventListener('focus',retarget);input.removeEventListener('blur',retarget);
    reduced?.removeEventListener('change',preferenceChanged);
    settle(focused()?1:0);input.style.removeProperty(property);
  }};
}
