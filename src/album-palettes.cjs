// Rust does the decoding/extraction on its own thread. Keep only the latest
// waiting cover here, and share results across every track using that artwork.
class AlbumPalettes {
  constructor(extract){this.extract=extract;this.cache=new Map();this.active=null;this.queued=null;this.closed=false;}
  get(cover){
    if(this.closed||!cover)return Promise.resolve(null);
    const asset=/^mumedia-art:\/\/cover\/([a-f0-9]{64})$/.exec(cover.url||'')?.[1];
    if(!asset)return Promise.reject(new Error('Invalid album cover asset'));
    if(this.cache.has(asset)){
      const result=this.cache.get(asset);this.cache.delete(asset);this.cache.set(asset,result);
      return Promise.resolve({...result,cached:true});
    }
    if(this.active?.asset===asset)return this.active.promise;
    if(this.queued?.asset===asset)return this.queued.promise;
    this.queued?.resolve(null);
    const job={asset,cover:cover.url};job.promise=new Promise((resolve,reject)=>Object.assign(job,{resolve,reject}));
    this.queued=job;this.pump();return job.promise;
  }
  async pump(){
    if(this.active||!this.queued||this.closed)return;
    const job=this.queued;this.queued=null;this.active=job;
    try{
      const value=await this.extract(job.asset),result={...value,cover:job.cover};
      this.cache.set(job.asset,result);
      if(this.cache.size>64)this.cache.delete(this.cache.keys().next().value);
      job.resolve(result);
    }catch(error){job.reject(error);}
    finally{this.active=null;this.pump();}
  }
  async close(){this.closed=true;this.queued?.resolve(null);this.queued=null;await this.active?.promise.catch(()=>{});this.cache.clear();}
}
module.exports={AlbumPalettes};
