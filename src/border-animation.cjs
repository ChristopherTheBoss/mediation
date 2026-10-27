const BORDER_TRANSITION_MS=250;
function rgb(color){
  if(typeof color!=='string'||!/^#[0-9a-f]{6}$/i.test(color))return null;
  return [1,3,5].map(index=>parseInt(color.slice(index,index+2),16));
}
function blend(from,to,progress){
  const eased=progress*progress*(3-2*progress);
  return '#'+from.map((channel,index)=>Math.round(channel+(to[index]-channel)*eased).toString(16).padStart(2,'0')).join('');
}
function createBorderAnimator(host,{idleColor,hoverColor},{duration=BORDER_TRANSITION_MS,now=()=>performance.now()}={}){
  let current=idleColor,target=idleColor,animation=null,timer=null,disposed=false;
  function clear(){if(timer!==null){clearTimeout(timer);timer=null;}}
  function write(color){
    if(disposed||host.isDestroyed()||color===current)return;
    host.setAccentColor(color);current=color;
  }
  function advance(){
    if(!animation||disposed)return;
    if(host.isDestroyed()){animation=null;clear();return;}
    const progress=Math.max(0,Math.min(1,(now()-animation.started)/duration));
    write(progress===1?target:blend(animation.from,animation.to,progress));
    if(progress===1){animation=null;clear();}
  }
  function frame(){
    timer=null;advance();
    if(animation)timer=setTimeout(frame,Math.max(1,Math.min(16,duration-(now()-animation.started))));
  }
  function setHighlighted(highlighted){
    if(disposed)return;
    const next=highlighted?hoverColor:idleColor;
    if(next===target)return;
    clear();animation=null;target=next;
    const from=rgb(current),to=rgb(next);
    // If Windows only exposes an enabled/disabled flag, preserve the native fallback.
    if(duration<=0||!from||!to){write(next);return;}
    animation={from,to,started:now()};
    timer=setTimeout(frame,Math.min(16,duration));
  }
  function dispose(){
    if(disposed)return;
    clear();animation=null;
    if(!host.isDestroyed())write(idleColor);
    disposed=true;
  }
  return {setHighlighted,advance,dispose};
}
module.exports={createBorderAnimator,BORDER_TRANSITION_MS};
