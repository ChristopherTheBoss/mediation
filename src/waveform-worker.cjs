const {LibraryBackend}=require('./backend.cjs');

// Decoding must not queue behind or block library scans, settings, and bookmarks.
// One active job and one latest waiting song also bound work during rapid skipping.
class WaveformWorker{
  constructor(directory,{powerMonitor,createBackend=()=>new LibraryBackend(directory,{timeoutMs:600000,powerMonitor})}={}){
    this.createBackend=createBackend;this.backend=null;this.active=null;this.queued=null;this.closing=false;
  }
  get(id){
    if(this.closing)return Promise.resolve(null);
    if(this.active?.id===id)return this.active.promise;
    if(this.queued?.id===id)return this.queued.promise;
    this.queued?.resolve(null);
    const job={id};job.promise=new Promise((resolve,reject)=>Object.assign(job,{resolve,reject}));
    this.queued=job;this.pump();return job.promise;
  }
  async pump(){
    if(this.active||!this.queued||this.closing)return;
    const job=this.queued;this.queued=null;this.active=job;
    try{
      this.backend??=this.createBackend();
      job.resolve(await this.backend.call('waveform.generate',{id:job.id}));
    }catch(error){
      if(this.backend?.failure){await this.backend.close().catch(()=>{});this.backend=null;}
      job.reject(error);
    }finally{this.active=null;this.pump();}
  }
  close(){
    if(this.closePromise)return this.closePromise;
    this.closing=true;this.queued?.resolve(null);this.queued=null;
    this.closePromise=this.backend?.close()||Promise.resolve();return this.closePromise;
  }
}
module.exports={WaveformWorker};
