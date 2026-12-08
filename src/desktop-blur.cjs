const {spawn}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
let win32;

function nativeMouse(){
  if(!win32){
    const koffi=require('koffi'),user32=koffi.load('user32.dll');
    win32={
      find:user32.func('void * __stdcall FindWindowW(const char16_t *className,const char16_t *title)'),
      post:user32.func('bool __stdcall PostMessageW(void *window,uint32_t message,uintptr_t wParam,intptr_t lParam)'),
    };
  }
  return win32;
}

function postNative(child,message,value=0){
  const api=nativeMouse();
  const window=api.find('MediationDesktopBlurDemo','Mediation desktop blur '+child.pid);
  return window&&api.post(window,message,value,0);
}

function createDesktopBlur(owner,{
  onFailure,spawnHelper=spawn,postMessage=postNative,
  executable=path.join(__dirname,'..','data','desktop-blur-demo','desktop-blur-underlay-v5.exe'),
}){
  let enabled=false,active=null,scheduled=false,rendererGone=false;

  function closeOverlay(immediate){
    if(!active)return;
    if(immediate){
      const {child,deadline}=active;
      active=null;
      clearTimeout(deadline);
      child.kill();
    }else if(!active.closing){
      const overlay=active;
      overlay.closing=true;
      if(!postMessage(overlay.child,0x0010))overlay.child.kill(); // WM_CLOSE retires the helper.
      else {
        overlay.deadline=setTimeout(()=>{
          if(active!==overlay)return;
          closeOverlay(true);
          scheduleSync();
        },1000);
        overlay.deadline.unref?.();
      }
    }
  }

  function fail(error){
    enabled=false;
    closeOverlay(true);
    onFailure(error);
  }

  function sync(){
    try{
      if(!enabled||rendererGone||owner.isDestroyed()){
        closeOverlay(false);
        return;
      }
      const zoom=owner.webContents.getZoomFactor?.() ?? 1;
      if(active){
        if(!active.closing)postMessage(active.child,0x8001,Math.round(zoom*1000)); // Refresh hover and placement.
        return;
      }
      const handle=owner.getNativeWindowHandle().readBigUInt64LE().toString();
      const child=spawnHelper(executable,['--behind',handle],{windowsHide:true,stdio:'ignore',env:{...process.env,MEDIATION_BLUR_ZOOM:String(zoom)}});
      const overlay={child,closing:false};
      active=overlay;
      child.once('error',error=>{if(active===overlay&&!overlay.closing)fail(error);});
      child.once('exit',code=>{
        if(active!==overlay)return;
        clearTimeout(overlay.deadline);
        active=null;
        if(!overlay.closing)fail(new Error('The desktop blur helper exited unexpectedly ('+code+').'));
        else scheduleSync();
      });
    }catch(error){fail(error);}
  }

  function scheduleSync(){
    if(!enabled||scheduled)return;
    scheduled=true;
    setImmediate(()=>{scheduled=false;sync();});
  }

  owner.webContents.on('ipc-message',(_event,channel)=>{
    if(channel==='desktop-blur:leave' && enabled && active && !active.closing)
      postMessage(active.child,0x8002);
  });
  owner.webContents.on('render-process-gone',()=>{
    rendererGone=true;
    closeOverlay(true);
  });
  owner.webContents.on('did-finish-load',()=>{
    rendererGone=false;
    scheduleSync();
  });
  for(const event of ['show','focus','restore','move','resize','hide','blur','minimize'])owner.on(event,scheduleSync);
  owner.on('closed',()=>closeOverlay(true));

  return {
    refresh:scheduleSync,
    get enabled(){return enabled;},
    setEnabled(value){
      if(typeof value!=='boolean')throw new Error('Invalid desktop blur setting.');
      if(value===enabled)return;
      if(value&&!fs.existsSync(executable))throw new Error('Build the desktop blur underlay with scripts/desktop-blur-demo.ps1 -ForMediation first.');
      enabled=value;
      sync();
    }
  };
}

module.exports={createDesktopBlur};
