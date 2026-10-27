
const SCALE_DURATION_MS=360;
const easeInOut=progress=>progress<.5?4*progress**3:1-(-2*progress+2)**3/2;
function interpolateViewport(from,to,progress){
  if(progress<=0)return {...from};
  if(progress>=1)return {...to};
  const p=easeInOut(progress);
  const width=from.width+(to.width-from.width)*p;
  const height=from.height+(to.height-from.height)*p;
  const centerX=from.x+from.width/2+(to.x+to.width/2-from.x-from.width/2)*p;
  const centerY=from.y+from.height/2+(to.y+to.height/2-from.y-from.height/2)*p;
  return {x:centerX-width/2,y:centerY-height/2,width,height};
}
function createVideoScaleTransition(dependencies=require('electron'),duration=SCALE_DURATION_MS){
  const {screen}=dependencies;
  const players=new WeakMap();
  let active=null;
  function rememberWindow(host){
    const state=players.get(host);
    if(state&&!host.isDestroyed()&&!host.isFullScreen()&&active?.host!==host){
      state.windowed={...host.getBounds()};
      state.content={...host.getContentBounds()};
    }
  }
  function register(host,surface){
    players.set(host,{surface,windowed:null,content:null});
    rememberWindow(host);
  }
  function cancel(){active?.abort.abort();}
  function setFullscreen(host,fullscreen){
    if(active)return active.promise;
    const state=players.get(host);
    if(!state||host.isDestroyed()||host.isFullScreen()===fullscreen)return Promise.resolve();
    if(fullscreen)rememberWindow(host);
    const job={host,abort:new AbortController(),promise:null};
    active=job;
    const {signal}=job.abort;
    const stop=()=>job.abort.abort();
    host.on('hide',stop);host.on('closed',stop);
    const check=()=>{if(signal.aborted||host.isDestroyed())throw Error('Video scaling cancelled');};
    function changeFullscreen(value,onChanged){
      return new Promise((resolve,reject)=>{
        let timer;
        const event=value?'enter-full-screen':'leave-full-screen';
        const finish=error=>{
          clearTimeout(timer);host.removeListener(event,changed);signal.removeEventListener('abort',aborted);
          if(error)reject(error);else resolve();
        };
        const changed=()=>{try{onChanged?.();finish();}catch(error){finish(error);}};
        const aborted=()=>finish(Error('Video scaling cancelled'));
        host.once(event,changed);signal.addEventListener('abort',aborted,{once:true});
        timer=setTimeout(()=>{if(host.isFullScreen()===value)changed();else finish(Error('Could not change fullscreen state.'));},2000);
        try{host.setFullScreen(value);}catch(error){finish(error);}
      });
    }
    async function animate(from,to){
      state.surface.setViewport(from);
      const started=performance.now();
      while(true){
        check();
        const progress=Math.min(1,(performance.now()-started)/duration);
        state.surface.setViewport(interpolateViewport(from,to,progress));
        if(progress===1)return;
        await new Promise(resolve=>setTimeout(resolve,16));
      }
    }
    job.promise=(async()=>{
      try{
        check();host.show();host.focus();
        const display=screen.getDisplayMatching(host.getBounds()).bounds;
        const saved=state.content||host.getContentBounds();
        if(fullscreen){
          const from={x:saved.x-display.x,y:saved.y-display.y,width:saved.width,height:saved.height};
          state.surface.setViewport(from);
          await changeFullscreen(true);
          check();
          const content=host.getContentBounds();
          await animate(from,{x:0,y:0,width:content.width,height:content.height});
        }else{
          const content=host.getContentBounds();
          const from={x:0,y:0,width:content.width,height:content.height};
          const to={x:saved.x-content.x,y:saved.y-content.y,width:saved.width,height:saved.height};
          await animate(from,to);
          check();
          await changeFullscreen(false,()=>{
            // Restore the viewport in the native event, before a windowed paint.
            state.surface.setViewport(null);
            if(state.windowed)host.setBounds(state.windowed);
          });
        }
      }catch(error){if(!signal.aborted)throw error;}
      finally{
        host.removeListener('hide',stop);host.removeListener('closed',stop);
        if(!host.isDestroyed()){state.surface.setViewport(null);host.emit('refresh-cursor');}
        if(active===job)active=null;
      }
    })();
    return job.promise;
  }
  return {register,rememberWindow,setFullscreen,cancel,isRunning:()=>!!active,wait:()=>active?.promise||Promise.resolve()};
}
module.exports={createVideoScaleTransition,interpolateViewport};
