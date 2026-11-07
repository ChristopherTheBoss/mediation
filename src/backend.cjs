const {spawn}=require('node:child_process');
const {EventEmitter}=require('node:events');
const fs=require('node:fs');
const path=require('node:path');

function backendExecutable(){
  const root=path.resolve(__dirname,'..');
  const name='mumedia-library'+(process.platform==='win32'?'.exe':'');
  const candidates=[process.env.MUMEDIA_BACKEND_PATH,path.join(root,'native',name),path.join(root,'backend','target','release',name),path.join(root,'backend','target','debug',name)].filter(Boolean);
  const executable=candidates.find(file=>fs.existsSync(file));
  if(!executable)throw new Error('The Rust library backend is missing. Run npm run build:backend, then restart µmedia.');
  return executable;
}

// Each request has an ID so several Electron actions can safely await the same process.
// Rust serializes storage operations; no network port or renderer filesystem access is needed.
class LibraryBackend extends EventEmitter{
  constructor(directory,{executable=backendExecutable(),timeoutMs=120000,watchFolders=false,autoRestart=false,powerMonitor,spawnProcess=spawn}={}){
    super();
    this.pending=new Map();this.nextId=1;this.buffer='';this.stderr='';this.failure=null;this.closing=false;
    this.timeoutMs=timeoutMs;
    this.directory=directory;this.executable=executable;this.watchFolders=watchFolders;
    this.autoRestart=autoRestart;this.spawnProcess=spawnProcess;this.suspended=false;
    this.responseSequences=new WeakMap();
    this.powerMonitor=powerMonitor;
    this.onSuspend=()=>this.suspendTimeouts();this.onResume=()=>this.resumeTimeouts();
    powerMonitor?.on('suspend',this.onSuspend);powerMonitor?.on('resume',this.onResume);
    this.start();
  }
  start(){
    this.failure=null;this.exited=false;this.buffer='';this.stderr='';
    const child=this.child=this.spawnProcess(this.executable,['--data-dir',this.directory,...(this.watchFolders?['--watch-folders']:[])],{cwd:path.resolve(__dirname,'..'),windowsHide:true,stdio:['pipe','pipe','pipe']});
    this.closed=new Promise(resolve=>child.once('close',(code,signal)=>{
      if(this.child!==child){resolve();return;}
      this.exited=true;
      if(!this.closing||this.pending.size)this.fail(new Error('Rust library backend stopped ('+(signal||code)+'). '+this.stderr.trim()));
      resolve();
    }));
    child.on('error',error=>{if(this.child===child)this.fail(new Error('Could not start Rust library backend: '+error.message));});
    child.stdin.on('error',error=>{if(this.child===child)this.fail(new Error('Rust library connection failed: '+error.message));});
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stderr.on('data',chunk=>{if(this.child===child)this.stderr=(this.stderr+chunk).slice(-8192);});
    child.stdout.on('data',chunk=>{
      if(this.child!==child||this.failure)return;
      this.buffer+=chunk;
      if(this.buffer.length>64*1024*1024){this.fail(new Error('Rust backend response is too large'));this.child.kill();return;}
      let end;
      while((end=this.buffer.indexOf('\n'))>=0){
        const line=this.buffer.slice(0,end);this.buffer=this.buffer.slice(end+1);
        if(!line.trim())continue;
        try{
          const response=JSON.parse(line);
          if(response.event==='library.changed'){
            const change=response.value;
            if(!change||!Array.isArray(change.paths)||!change.paths.every(path=>typeof path==='string')||typeof change.overflow!=='boolean'||(change.warning!==undefined&&typeof change.warning!=='string'))throw new Error('Invalid library notification');
            if(!this.closing)this.emit('library-change',change);
            continue;
          }
          const request=this.pending.get(response.id);
          if(!request||typeof response.ok!=='boolean')throw new Error('Unexpected backend response');
          this.pending.delete(response.id);clearTimeout(request.timer);
          if(response.ok){
            if(response.value&&typeof response.value==='object')this.responseSequences.set(response.value,response.id);
            request.resolve(response.value);
          }
          else request.reject(new Error(response.error||'Rust library operation failed'));
        }catch(error){this.fail(new Error('Invalid Rust backend protocol: '+error.message));this.child.kill();return;}
      }
    });
  }
  armTimeout(request,delay=request.remainingMs){
    clearTimeout(request.timer);request.remainingMs=delay;
    if(this.suspended)return;
    request.deadline=Date.now()+delay;
    request.timer=setTimeout(()=>{
      if(this.suspended||this.pending.get(request.id)!==request)return;
      this.fail(new Error('Rust library operation timed out: '+request.method));
      this.child.kill();
    },delay);
  }
  suspendTimeouts(){
    if(this.suspended)return;
    this.suspended=true;
    for(const request of this.pending.values()){
      request.remainingMs=Math.max(0,request.deadline-Date.now());
      clearTimeout(request.timer);
    }
  }
  resumeTimeouts(){
    if(!this.suspended)return;
    this.suspended=false;
    // Let queued pipe responses and storage devices settle after waking.
    for(const request of this.pending.values())this.armTimeout(request,Math.max(request.remainingMs,5000));
  }
  fail(error){
    if(this.failure)return;
    this.failure=error;
    for(const request of this.pending.values()){clearTimeout(request.timer);request.reject(error);}
    this.pending.clear();
    if(!this.closing)this.emit('failure',error.message);
  }
  sequenceOf(value){return value&&typeof value==='object'?this.responseSequences.get(value)||0:0;}
  call(method,params={},timeoutMs=this.timeoutMs){
    if(!this.closing&&(this.recovery||(this.failure&&this.autoRestart)))return this.recover().then(()=>this.request(method,params,timeoutMs));
    return this.request(method,params,timeoutMs);
  }
  recover(){
    if(this.recovery)return this.recovery;
    // Never replay a failed write: its result may already have reached disk.
    // Only subsequent requests use the replacement process.
    this.recovery=(async()=>{
      this.child.kill();await this.closed;
      if(this.closing)throw new Error('Rust library backend is shutting down');
      this.start();
      const value=await this.request('library.get');
      if(value.protocolVersion!==1){
        const error=new Error('Unsupported Rust library backend version. Rebuild the backend.');
        this.fail(error);this.child.kill();throw error;
      }
      this.emit('recovered',value);
    })().finally(()=>{this.recovery=null;});
    return this.recovery;
  }
  request(method,params={},timeoutMs=this.timeoutMs){
    if(this.failure)return Promise.reject(this.failure);
    if(this.exited)return Promise.reject(new Error('Rust library backend is closed'));
    if(this.closing&&method!=='shutdown')return Promise.reject(new Error('Rust library backend is shutting down'));
    const id=this.nextId++;
    let line;
    try{line=JSON.stringify({id,method,params})+'\n';}catch(error){return Promise.reject(error);}
    if(Buffer.byteLength(line)>16*1024*1024)return Promise.reject(new Error('Library request is too large'));
    return new Promise((resolve,reject)=>{
      const request={id,method,resolve,reject,remainingMs:timeoutMs};
      this.pending.set(id,request);this.armTimeout(request);
      const child=this.child;
      child.stdin.write(line,error=>{if(error&&this.child===child)this.fail(new Error('Could not send library request: '+error.message));});
    });
  }
  async initialize(){
    const value=await this.call('library.get');
    if(value.protocolVersion!==1)throw new Error('Unsupported Rust library backend version. Rebuild the backend.');
    return value;
  }
  close(){
    if(this.closePromise)return this.closePromise;
    this.closing=true;
    this.powerMonitor?.removeListener('suspend',this.onSuspend);this.powerMonitor?.removeListener('resume',this.onResume);
    this.resumeTimeouts();
    this.closePromise=(async()=>{
      try{
        await this.recovery?.catch(()=>{});
        if(!this.exited&&!this.failure)await this.call('shutdown',{},5000);
      }finally{
        this.child.stdin.end();
        if(!this.exited){
          const timer=setTimeout(()=>this.child.kill(),3000);
          await this.closed;clearTimeout(timer);
        }
      }
    })();
    return this.closePromise;
  }
}
module.exports={LibraryBackend,backendExecutable};
