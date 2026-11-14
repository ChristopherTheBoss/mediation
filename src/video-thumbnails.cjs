const path=require('node:path');
const {fork}=require('node:child_process');

const cacheLimit=128;
const retryDelay=30000;
const workerTimeout=8000;
const workerScript=path.join(__dirname,'windows-thumbnail.cjs');

class VideoThumbnails{
  constructor(nativeImage){
    this.nativeImage=nativeImage;
    this.cache=new Map();
    this.pending=new Map();
    this.queue=Promise.resolve();
    this.worker=null;
    this.active=null;
    this.closed=false;
  }

  get(item){
    if(this.closed||item?.kind!=='video')return Promise.resolve(null);
    const key=JSON.stringify([item.path,item.modified,item.bytes]);
    const cached=this.cache.get(key);
    if(cached){
      this.cache.delete(key);
      if(cached.expires>Date.now()){
        this.cache.set(key,cached);
        return Promise.resolve(cached.url);
      }
    }
    if(this.pending.has(key))return this.pending.get(key);
    if(this.pending.size>=cacheLimit)return Promise.resolve(null);

    const request=this.queue.then(async()=>{
      const bitmap=await this.load(item.path);
      if(!bitmap)return null;
      const {width,height,pixels}=bitmap;
      const image=this.nativeImage.createFromBitmap(Buffer.from(pixels,'base64'),{width,height});
      return image.isEmpty()?null:'data:image/jpeg;base64,'+image.toJPEG(85).toString('base64');
    }).catch(()=>null).then(url=>{
      if(!this.closed){
        this.cache.set(key,{url,expires:url?Infinity:Date.now()+retryDelay});
        if(this.cache.size>cacheLimit)this.cache.delete(this.cache.keys().next().value);
      }
      return url;
    }).finally(()=>this.pending.delete(key));
    this.pending.set(key,request);
    this.queue=request;
    return request;
  }

  startWorker(){
    // Some Shell thumbnail providers block while extracting a frame.
    const worker=fork(workerScript,[],{
      env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},execArgv:[],windowsHide:true,
      stdio:['ignore','ignore','ignore','ipc'],
    });
    this.worker=worker;
    worker.on('message',bitmap=>{if(this.worker===worker)this.finish(bitmap);});
    worker.on('error',()=>this.discard(worker));
    worker.on('exit',()=>this.discard(worker));
    return worker;
  }

  load(file){
    if(this.closed)return null;
    const worker=this.worker||this.startWorker();
    return new Promise(resolve=>{
      const deadline=setTimeout(()=>this.discard(worker),workerTimeout);
      this.active={resolve,deadline};
      try{worker.send(file,error=>{if(error)this.discard(worker);});}
      catch{this.discard(worker);}
    });
  }

  finish(bitmap){
    if(!this.active)return;
    const {resolve,deadline}=this.active;
    this.active=null;
    clearTimeout(deadline);
    resolve(bitmap);
  }

  discard(worker){
    if(!worker||this.worker!==worker)return;
    this.worker=null;
    worker.kill();
    this.finish(null);
  }

  close(){
    this.closed=true;
    this.cache.clear();
    this.discard(this.worker);
  }
}

module.exports={VideoThumbnails};
