const fs=require('node:fs/promises');
const path=require('node:path');
const {imageType}=require('./artwork.cjs');

const imageLimit=4*1024*1024;
const cdn='https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/';
const capsuleNames=/^library_(?:600x900|capsule)(?:_2x)?\.(?:jpe?g|png|webp)$/i;

class SteamArtwork{
  constructor(directory,{inspect,fetch=globalThis.fetch}){
    this.directory=path.join(directory,'steam-artwork');
    this.inspect=inspect;
    this.fetch=fetch;
    this.pending=new Map();
    this.misses=new Map();
  }

  portrait(data){
    const mime=imageType(data);
    if(!mime)return null;
    const {width,height}=this.inspect(data);
    return width>0&&height>width?{data,mime,area:width*height}:null;
  }

  async read(file){
    try{
      const stat=await fs.stat(file);
      if(stat.isFile()&&stat.size<=imageLimit)return this.portrait(await fs.readFile(file));
    }catch{}
    return null;
  }

  async local(source,appid){
    if(!source)return null;
    const cache=path.join(path.dirname(source),'..','appcache','librarycache');
    const appDirectory=path.join(cache,appid);
    const list=directory=>fs.readdir(directory,{withFileTypes:true}).catch(()=>[]);
    const entries=await list(appDirectory);
    const candidates=entries.filter(entry=>entry.isFile()&&capsuleNames.test(entry.name)).map(entry=>path.join(appDirectory,entry.name));
    const hashedDirectories=entries.filter(entry=>entry.isDirectory()&&/^[a-f0-9]{32,64}$/i.test(entry.name));
    for(const entry of hashedDirectories){
      const directory=path.join(appDirectory,entry.name);
      for(const asset of await list(directory))if(asset.isFile()&&capsuleNames.test(asset.name))candidates.push(path.join(directory,asset.name));
    }
    for(const name of ['library_600x900_2x.jpg','library_600x900.jpg','library_600x900.png'])candidates.push(path.join(cache,appid+'_'+name));
    let best=null;
    for(const file of candidates){
      const image=await this.read(file);
      if(image&&(!best||image.area>best.area))best=image;
    }
    return best;
  }

  async download(appid){
    try{
      const response=await this.fetch(cdn+appid+'/library_600x900.jpg',{signal:AbortSignal.timeout(5000),redirect:'error'});
      if(!response.ok||!response.body||Number(response.headers.get('content-length'))>imageLimit){
        await response.body?.cancel();return null;
      }
      let bytes=0;
      const chunks=[];
      for await(const chunk of response.body){
        bytes+=chunk.length;
        if(bytes>imageLimit)return null;
        chunks.push(chunk);
      }
      return this.portrait(Buffer.concat(chunks,bytes));
    }catch{return null;}
  }

  async fallback(appid){
    const file=path.join(this.directory,appid+'.cover');
    const saved=await this.read(file);
    if(saved)return saved;
    if((this.misses.get(appid)||0)>Date.now())return null;
    if(!this.pending.has(appid)){
      const request=this.download(appid).then(async image=>{
        if(!image){
          if(this.misses.size>=256)this.misses.delete(this.misses.keys().next().value);
          this.misses.set(appid,Date.now()+60000);
          return null;
        }
        this.misses.delete(appid);
        try{
          await fs.mkdir(this.directory,{recursive:true});
          const temporary=file+'.'+process.pid+'.tmp';
          try{await fs.writeFile(temporary,image.data);await fs.rename(temporary,file);}
          finally{await fs.rm(temporary,{force:true});}
        }catch{}
        return image;
      }).finally(()=>this.pending.delete(appid));
      this.pending.set(appid,request);
    }
    return this.pending.get(appid);
  }

  async response(source,appid){
    if(!/^[1-9]\d{0,9}$/.test(appid))return new Response(null,{status:404});
    const cover=await this.local(source,appid)||await this.fallback(appid);
    return cover?new Response(cover.data,{headers:{'Content-Type':cover.mime,'Cache-Control':'no-store'}}):new Response(null,{status:404});
  }
}

module.exports={SteamArtwork};
