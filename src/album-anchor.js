// A local displacement, not a modified scroll position: albums slow at the
// shoulders, accelerate underneath the cover, then return to their grid path.
function albumAnchorOffset(distance,horizontalDistance,size,strength=.6){
  if(!(size>0))return 0;
  const z=distance/(size*.47),x=horizontalDistance/(size*.65);
  return Math.min(.65,Math.max(0,strength))*Math.exp(-1.3*x*x)*distance*Math.exp(-z*z/2);
}
function albumAnchorGeometry(width,height,gap=22){
  const target=Math.max(96,Math.min(180,(height-250)/2));
  const columns=Math.max(3,Math.ceil((width+gap)/(target+gap)));
  const tile=(width-gap*(columns-1))/columns;
  return {columns,tile,size:tile*2+gap};
}
function createAlbumAnchor({scroll,grid,anchor,isEnabled}){
  let frame=null,layoutNeeded=true,positions=[],geometry=null,destroyed=false;
  const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)');
  function reset(){
    if(frame!==null)cancelAnimationFrame(frame);frame=null;
    for(const {node} of positions){node.style.removeProperty('transform');node.style.removeProperty('will-change');}
    positions=[];geometry=null;grid.style.removeProperty('grid-template-columns');grid.style.removeProperty('padding-block');
    anchor.hidden=true;
  }
  function layout(){
    const width=grid.clientWidth,height=scroll.clientHeight;
    if(!width||!height)return false;
    const gap=parseFloat(getComputedStyle(grid).columnGap)||22;
    const {columns,size}=albumAnchorGeometry(width,height,gap);
    grid.style.gridTemplateColumns='repeat('+columns+',minmax(0,1fr))';
    // Enough scroll room to bring even the first and last album past the anchor.
    grid.style.paddingBlock=Math.round(height*.3)+'px';
    anchor.style.setProperty('--album-anchor-size',size+'px');
    const main=scroll.getBoundingClientRect(),bounds=grid.getBoundingClientRect();
    const x=main.left+scroll.clientLeft+scroll.clientWidth/2;
    const y=main.top+120+(height-180)/2;
    anchor.style.left=x+'px';anchor.style.top=y+'px';
    geometry={x,y,size,left:bounds.left,top:bounds.top+scroll.scrollTop};
    positions=[...grid.children].map(node=>({node,x:node.offsetLeft+node.offsetWidth/2,y:node.offsetTop+node.offsetHeight/2}));
    return true;
  }
  function draw(){
    frame=null;if(destroyed)return;
    if(!isEnabled()||!grid.children.length){reset();return;}
    anchor.hidden=false;
    if(layoutNeeded||!geometry){layoutNeeded=false;if(!layout())return;}
    const {x,y,size,left,top}=geometry;
    for(const position of positions){
      const distance=top-scroll.scrollTop+position.y-y,dx=left+position.x-x;
      const offset=reduced?.matches?0:albumAnchorOffset(distance,dx,size);
      if(Math.abs(offset)>.03){
        position.node.style.transform='translateY('+offset.toFixed(3)+'px)';
        position.node.style.willChange='transform';
      }else{position.node.style.removeProperty('transform');position.node.style.removeProperty('will-change');}
    }
  }
  function schedule(){if(!destroyed&&frame===null)frame=requestAnimationFrame(draw);}
  function refresh(){layoutNeeded=true;if(!isEnabled())reset();else schedule();}
  function wheel(event){
    if(!isEnabled()||event.ctrlKey)return;
    const unit=event.deltaMode===1?16:event.deltaMode===2?scroll.clientHeight:1;
    scroll.scrollTop+=event.deltaY*unit;
    event.preventDefault();schedule();
  }
  function visibility(){if(document.hidden){if(frame!==null)cancelAnimationFrame(frame);frame=null;}else refresh();}
  scroll.addEventListener('scroll',schedule,{passive:true});
  anchor.addEventListener('wheel',wheel,{passive:false});
  window.addEventListener('resize',refresh);
  document.addEventListener('visibilitychange',visibility);
  reduced?.addEventListener('change',refresh);
  const observer=typeof ResizeObserver==='function'?new ResizeObserver(refresh):null;
  observer?.observe(scroll);observer?.observe(grid);
  return {refresh,destroy(){destroyed=true;reset();observer?.disconnect();scroll.removeEventListener('scroll',schedule);anchor.removeEventListener('wheel',wheel);window.removeEventListener('resize',refresh);document.removeEventListener('visibilitychange',visibility);reduced?.removeEventListener('change',refresh);}};
}
if(typeof module!=='undefined')module.exports={albumAnchorOffset,albumAnchorGeometry};
