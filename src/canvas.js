requestAnimationFrame(()=>animateVignette(document.body));
const releasePlaybackSpace=bindPlaybackSpace(document,()=>window.reelCanvas.togglePlayback().catch(error=>console.error('Playback shortcut:',error)));
window.addEventListener('pagehide',releasePlaybackSpace,{once:true});

const canvas=document.getElementById('developer-canvas');
if(canvas){
const context=canvas.getContext('2d',{alpha:true});
const opacity=document.getElementById('opacity');
const strokes=[];
let active=null;
function draw(stroke){
  const points=stroke.points;
  if(!points.length)return;
  context.strokeStyle='rgba(214,239,155,'+stroke.opacity+')';
  context.fillStyle=context.strokeStyle;context.lineWidth=5;context.lineCap='round';context.lineJoin='round';
  context.beginPath();
  if(points.length===1){context.arc(points[0].x,points[0].y,2.5,0,Math.PI*2);context.fill();return;}
  context.moveTo(points[0].x,points[0].y);
  for(const p of points.slice(1))context.lineTo(p.x,p.y);
  context.stroke();
}
function redraw(){
  context.clearRect(0,0,innerWidth,innerHeight);
  for(const stroke of strokes)draw(stroke);
}
function resize(){
  const ratio=devicePixelRatio||1;
  canvas.width=Math.round(innerWidth*ratio);canvas.height=Math.round(innerHeight*ratio);
  context.setTransform(ratio,0,0,ratio,0,0);
  redraw();
}
canvas.addEventListener('pointerdown',event=>{
  if(event.button!==0)return;
  active={pointer:event.pointerId,opacity:Number(opacity.value)/100,points:[{x:event.clientX,y:event.clientY}]};
  strokes.push(active);canvas.setPointerCapture(event.pointerId);redraw();
});
canvas.addEventListener('pointermove',event=>{
  if(!active||event.pointerId!==active.pointer)return;
  for(const p of event.getCoalescedEvents?.()||[event])active.points.push({x:p.clientX,y:p.clientY});
  redraw();
});
function finish(event){if(active?.pointer===event.pointerId)active=null;}
canvas.addEventListener('pointerup',finish);canvas.addEventListener('pointercancel',finish);canvas.addEventListener('lostpointercapture',finish);
document.getElementById('clear').onclick=()=>{strokes.length=0;active=null;redraw();};
document.getElementById('close').onclick=()=>window.reelCanvas.close();
opacity.oninput=()=>{document.getElementById('opacity-value').textContent=opacity.value+'%';};
window.addEventListener('resize',resize);
resize();

}
