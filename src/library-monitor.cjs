// Coalesce native events without losing changes received during reconciliation.
function createLibraryMonitor({reconcile,publish,notice=()=>{},delayMs=500,maxDelayMs=2000,retryMs=2000}){
  let pending=new Set(),full=false,force=false,idle=null,maximum=null,running=null,stopped=false;
  const retries=new Map(),retryTimers=new Set();
  const dirty=()=>full||pending.size>0;
  function clear(){clearTimeout(idle);clearTimeout(maximum);idle=maximum=null;}
  function schedule(){
    clearTimeout(idle);idle=setTimeout(flush,delayMs);
    if(maximum===null)maximum=setTimeout(flush,maxDelayMs);
  }
  function changed(change={}){
    if(stopped)return;
    if(change.warning)notice(change.warning);
    full||=!!change.full||!!change.overflow;force||=!!change.force||!!change.overflow;
    for(const path of change.paths||[]){if(!change.retry)retries.delete(path);if(!full)pending.add(path);}
    if(pending.size>2048){pending.clear();full=true;}
    if(dirty())schedule();
  }
  function retry(paths){
    const again=paths.filter(path=>{
      const count=(retries.get(path)||0)+1;retries.set(path,count);return count<=3;
    });
    if(retries.size>4096)retries.clear();
    if(!again.length)return;
    const timer=setTimeout(()=>{retryTimers.delete(timer);changed({paths:again,retry:true});},retryMs);
    retryTimers.add(timer);
  }
  function flush(){
    clear();
    if(stopped||running||!dirty())return running||Promise.resolve();
    const batch={paths:[...pending],full,force};pending.clear();full=force=false;
    running=Promise.resolve().then(()=>stopped?null:reconcile(batch)).then(value=>{
      if(stopped||!value)return;
      const failed=value.retryPaths||[];
      for(const path of batch.paths)if(!failed.includes(path))retries.delete(path);
      if(value.changed!==false)publish(value);
      retry(failed);
    }).catch(error=>{if(!stopped)notice('Library update: '+error.message);}).finally(()=>{
      running=null;if(!stopped&&dirty())schedule();
    });
    return running;
  }
  return {changed,flush,stop(){stopped=true;clear();for(const timer of retryTimers)clearTimeout(timer);retryTimers.clear();retries.clear();pending.clear();}};
}
module.exports={createLibraryMonitor};
