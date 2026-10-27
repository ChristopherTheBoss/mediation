
const koffi=require('koffi');
let api;
function win32(){
  if(api)return api;
  const u=koffi.load('user32.dll');
  const rect=koffi.struct('ReelVideoRect',{left:'long',top:'long',right:'long',bottom:'long'});
  const point=koffi.struct('ReelCursorPoint',{x:'long',y:'long'});
  api={
    create:u.func('void * __stdcall CreateWindowExW(uint32_t exStyle, const char16_t *className, const char16_t *name, uint32_t style, int x, int y, int width, int height, void *parent, void *menu, void *instance, void *param)'),
    rect:u.func('bool __stdcall GetClientRect(void *window, _Out_ ReelVideoRect *rect)'),
    position:u.func('bool __stdcall SetWindowPos(void *window, void *after, int x, int y, int width, int height, uint32_t flags)'),
    destroy:u.func('bool __stdcall DestroyWindow(void *window)'),
    valid:u.func('bool __stdcall IsWindow(void *window)'),
    cursor:u.func('void * __stdcall SetCursor(void *cursor)'),
    arrow:u.func('void * __stdcall LoadCursorW(void *instance, uintptr_t name)'),
    cursorPosition:u.func('bool __stdcall GetCursorPos(_Out_ ReelCursorPoint *point)'),
    windowAt:u.func('void * __stdcall WindowFromPoint(ReelCursorPoint point)'),
    foreground:u.func('void * __stdcall GetForegroundWindow()'),
    child:u.func('bool __stdcall IsChild(void *parent, void *child)')
  };
  return api;
}
function createVideoSurface(host){
  const u=win32();
  const parent=host.getNativeWindowHandle().readBigUInt64LE(0);
  // WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS | WS_CLIPCHILDREN | SS_BLACKRECT.
  let hwnd=u.create(0,'STATIC','',0x56000004,0,0,1,1,parent,null,null,null);
  if(!hwnd)throw new Error('Windows could not create the video surface.');
  let queued=false,hiddenHere=false,viewport=null;
  function refreshCursor(){
    if(!hwnd||host.isDestroyed()||!host.isVisible())return;
    const foreground=u.foreground();
    if(!foreground||koffi.address(foreground)!==parent)return;
    const point={};if(!u.cursorPosition(point))return;
    const hit=u.windowAt(point);
    if(!hit||(koffi.address(hit)!==parent&&!u.child(parent,hit)))return;
    if(host.isFullScreen()){
      u.cursor(null);hiddenHere=true;
    }else if(hiddenHere){
      u.cursor(u.arrow(null,32512));hiddenHere=false;
    }
  }
  function scheduleCursor(){
    if(queued)return;
    queued=true;
    // Run after the default native handler, which otherwise restores the arrow.
    setImmediate(()=>{queued=false;refreshCursor();});
  }
  // Embedded mpv disables input on its video child. Cursor messages reach the
  // Electron host, so use Electron's supported native-message hooks.
  host.hookWindowMessage(0x20,scheduleCursor); // WM_SETCURSOR
  host.hookWindowMessage(0x200,scheduleCursor); // WM_MOUSEMOVE
  for(const event of ['enter-full-screen','leave-full-screen','show','focus','refresh-cursor'])host.on(event,scheduleCursor);
  function resize(){
    if(!hwnd||host.isDestroyed())return;
    const bounds={};
    if(!u.rect(parent,bounds))throw new Error('Could not measure the video window.');
    // HWND_TOP and SWP_NOACTIVATE keep video above Electron's content view.
    const content=host.getContentBounds();
    const ratioX=bounds.right/Math.max(1,content.width),ratioY=bounds.bottom/Math.max(1,content.height);
    const rect=viewport?{x:Math.round(viewport.x*ratioX),y:Math.round(viewport.y*ratioY),width:Math.round(viewport.width*ratioX),height:Math.round(viewport.height*ratioY)}:{x:0,y:0,width:bounds.right,height:bounds.bottom};
    if(!u.position(hwnd,null,rect.x,rect.y,Math.max(1,rect.width),Math.max(1,rect.height),0x10))throw new Error('Could not position the video surface.');
  }
  host.on('resize',resize);host.on('show',resize);
  host.once('closed',()=>{if(hwnd&&u.valid(hwnd))u.destroy(hwnd);hwnd=null;});
  resize();
  const handle=Buffer.alloc(8);handle.writeBigUInt64LE(koffi.address(hwnd));
  return {handle,resize,refreshCursor,setViewport:rect=>{viewport=rect;resize();}};
}
module.exports={createVideoSurface};
