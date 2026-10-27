
const path=require('node:path');
function createFullscreenTransition(dependencies=require('electron')){
  const {BrowserWindow,screen}=dependencies;
  let active=null;
  function cancel(){
    if(!active)return;
    active.abort.abort();
    if(active.overlay&&!active.overlay.isDestroyed())active.overlay.destroy();
  }
  function enter(video,playback={}){
    if(active)return active.promise;
    if(video.isDestroyed()||(video.isFullScreen()&&!playback.prepare))return Promise.resolve();
    const job={abort:new AbortController(),overlay:null,promise:null};
    active=job;
    const {signal}=job.abort;
    const check=()=>{if(signal.aborted||video.isDestroyed())throw new Error('Fullscreen transition cancelled');};
    const stop=()=>cancel();
    video.on('hide',stop);video.on('closed',stop);
    job.promise=(async()=>{
      let watchdog,held=false,playbackStarted=false;
      try{
        playback.hold?.();held=true;
        const display=screen.getDisplayMatching(video.getBounds());
        const overlay=new BrowserWindow({
          ...display.bounds,title:'µmedia · Fullscreen transition',frame:false,
          transparent:true,backgroundColor:'#00000000',resizable:false,
          maximizable:false,fullscreenable:false,movable:false,
          show:false,focusable:false,alwaysOnTop:true,skipTaskbar:true,hasShadow:false,
          webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,backgroundThrottling:false}
        });
        job.overlay=overlay;
        overlay.setMenu(null);
        overlay.setIgnoreMouseEvents(true);
        overlay.webContents.setWindowOpenHandler(()=>({action:'deny'}));
        overlay.webContents.on('will-navigate',event=>event.preventDefault());
        overlay.once('closed',()=>job.abort.abort());
        // Also release the screen if Chromium or an animation stops responding.
        watchdog=setTimeout(()=>job.abort.abort(),6500);
        signal.addEventListener('abort',()=>{if(!overlay.isDestroyed())overlay.destroy();},{once:true});
        await overlay.loadFile(path.join(__dirname,'fullscreen-transition.html'));
        check();
        if(!playback.showWhenCovered){video.show();video.focus();}
        overlay.showInactive();
        await overlay.webContents.executeJavaScript('window.fullscreenTransition.cover()');
        check();
        if(playback.showWhenCovered){video.show();video.focus();}
        await playback.prepare?.();
        check();
        if(!video.isFullScreen())await new Promise((resolve,reject)=>{
          let timer;
          const finish=error=>{
            clearTimeout(timer);
            video.removeListener('enter-full-screen',entered);
            signal.removeEventListener('abort',aborted);
            error?reject(error):resolve();
          };
          const entered=()=>finish();
          const aborted=()=>finish(new Error('Fullscreen transition cancelled'));
          video.once('enter-full-screen',entered);
          signal.addEventListener('abort',aborted,{once:true});
          timer=setTimeout(()=>finish(video.isFullScreen()?null:new Error('The video could not enter fullscreen.')),2500);
          try{video.setFullScreen(true);}catch(error){finish(error);}
        });
        check();
        // Let the native video surface resize and present before revealing it.
        await new Promise(resolve=>setTimeout(resolve,120));
        check();
        await overlay.webContents.executeJavaScript('window.fullscreenTransition.startReveal()');
        check();
        await Promise.all([
          overlay.webContents.executeJavaScript('window.fullscreenTransition.playbackCue()').then(()=>{
            check();
            playback.play?.();
            playbackStarted=true;
          }),
          overlay.webContents.executeJavaScript('window.fullscreenTransition.finishReveal()')
        ]);
      }catch(error){
        if(!signal.aborted)throw error;
      }finally{
        clearTimeout(watchdog);
        video.removeListener('hide',stop);video.removeListener('closed',stop);
        if(job.overlay&&!job.overlay.isDestroyed())job.overlay.destroy();
        if(active===job)active=null;
        if(held&&!playbackStarted)playback.restore?.();
      }
    })();
    return job.promise;
  }
  return {enter,cancel,isRunning:()=>!!active,wait:()=>active?.promise||Promise.resolve()};
}
module.exports={createFullscreenTransition};
