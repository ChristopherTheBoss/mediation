const {createBorderAnimator}=require('./border-animation.cjs');
const RESIZE_INTENT_MS=150;
const RESIZE_SAMPLE_MS=50;
const WM_SIZING=0x0214;
const WM_EXITSIZEMOVE=0x0232;
const RESIZE_HITS=new Set([10,11,12,13,14,15,16,17]);
let nativeApi;

// Query Windows at the real pointer position. Do not change native hit testing
// or depend on which mouse messages Chromium chooses to forward.
function readPointerTarget(host,pointOverride){
  if(!nativeApi){
    const koffi=require('koffi'),user32=koffi.load('user32.dll');
    const point=koffi.struct('MuMediaBorderPoint',{x:'long',y:'long'});
    nativeApi={
      address:koffi.address,
      cursor:user32.func('int __stdcall GetCursorPos(_Out_ MuMediaBorderPoint *point)'),
      windowAt:user32.func('void * __stdcall WindowFromPoint(MuMediaBorderPoint point)'),
      root:user32.func('void * __stdcall GetAncestor(void *window,uint32_t flags)'),
      hit:user32.func('intptr_t __stdcall SendMessageW(void *window,uint32_t message,uintptr_t wParam,intptr_t lParam)')
    };
  }
  const point=pointOverride||{};
  if(!pointOverride&&!nativeApi.cursor(point))return null;
  const hwnd=host.getNativeWindowHandle().readBigUInt64LE(0);
  const target=nativeApi.windowAt(point);
  if(!target)return null;
  const root=nativeApi.root(target,2); // GA_ROOT: reject other windows covering this one.
  return root&&nativeApi.address(root)===hwnd?{point,hwnd}:null;
}

function readNativeResizeHit(host,pointOverride){
  const target=readPointerTarget(host,pointOverride);
  if(!target)return 0;
  const {point,hwnd}=target;
  const packed=((BigInt(point.y)&65535n)<<16n)|(BigInt(point.x)&65535n);
  return Number(nativeApi.hit(hwnd,0x84,0,packed)); // WM_NCHITTEST
}

function attachResizeBorder(host,{idleColor,hoverColor},readHit=readNativeResizeHit,animationOptions){
  const animator=createBorderAnimator(host,{idleColor,hoverColor},animationOptions);
  let resizing=false,hovering=false,applied=false,pending=null,intentTimer=null,sampler=null,disposed=false;
  const canResize=()=>!host.isDestroyed()&&host.isVisible()&&host.isFocused()&&host.isResizable()&&!host.isFullScreen()&&!host.isMaximized();
  function apply(){
    if(disposed||host.isDestroyed())return;
    const next=(resizing||(hovering&&intentTimer===null))&&canResize();
    if(next===applied)return;
    animator.setHighlighted(next);applied=next;
  }
  function queueApply(){
    if(pending!==null)return;
    pending=setImmediate(()=>{pending=null;apply();});
  }
  function beginResize(){
    if(disposed||!canResize())return;
    if(resizing){animator.advance();return;}
    resizing=true;hovering=true;
    if(intentTimer!==null){clearTimeout(intentTimer);intentTimer=null;}
    // Confirmed resizing bypasses hover intent; native sizing messages also advance the fade.
    apply();
  }
  function endResize(){
    if(disposed||!resizing)return;
    resizing=false;
    sample();queueApply();
  }
  function setHover(value){
    const next=value&&canResize();
    if(disposed||hovering===next)return;
    hovering=next;
    if(intentTimer!==null){clearTimeout(intentTimer);intentTimer=null;}
    if(next){
      intentTimer=setTimeout(()=>{intentTimer=null;sample();queueApply();},RESIZE_INTENT_MS);
    }else queueApply();
  }
  function sample(){
    if(disposed)return;
    if(!canResize()){resizing=false;setHover(false);queueApply();return;}
    if(resizing){animator.advance();return;}
    try{setHover(RESIZE_HITS.has(readHit(host)));}
    catch{setHover(false);}
  }
  function start(){
    if(disposed||!canResize())return;
    sample();
    if(sampler===null){sampler=setInterval(sample,RESIZE_SAMPLE_MS);sampler.unref?.();}
  }
  function stop(){
    resizing=false;
    if(sampler!==null){clearInterval(sampler);sampler=null;}
    setHover(false);queueApply();
  }
  // WM_SIZING confirms a resize, unlike WM_ENTERSIZEMOVE which also includes dragging.
  host.hookWindowMessage(WM_SIZING,beginResize);
  host.hookWindowMessage(WM_EXITSIZEMOVE,endResize);
  const starts=['show','focus','restore','unmaximize','leave-full-screen'];
  const stops=['blur','hide','minimize','maximize','enter-full-screen'];
  for(const event of starts)host.on(event,start);
  for(const event of stops)host.on(event,stop);
  function dispose(){
    if(disposed)return;
    stop();disposed=true;
    if(pending!==null)clearImmediate(pending);
    if(intentTimer!==null)clearTimeout(intentTimer);
    if(!host.isDestroyed()){
      host.unhookWindowMessage(WM_SIZING);host.unhookWindowMessage(WM_EXITSIZEMOVE);

    }
    animator.dispose();
    for(const event of starts)host.removeListener(event,start);
    for(const event of stops)host.removeListener(event,stop);
    host.removeListener('closed',dispose);
  }
  host.once('closed',dispose);
  start();
  return {dispose};
}
module.exports={attachResizeBorder,readNativeResizeHit,RESIZE_INTENT_MS,RESIZE_SAMPLE_MS};
