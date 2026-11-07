const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const hash=value=>createHash('sha256').update(value).digest('hex');
const normalized=value=>String(value||'').trim().toLocaleLowerCase();
function albumIdentity(item){
  const tags=item.tags||{},folder=path.dirname(item.path);
  return JSON.stringify(tags.album?['album',normalized(tags.album),normalized(tags.albumArtist||tags.artist)||normalized(folder)]:['folder',normalized(folder)]);
}
function imageType(data){
  if(data[0]===0xff&&data[1]===0xd8)return 'image/jpeg';
  if(data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
  if(data.toString('ascii',0,4)==='RIFF'&&data.toString('ascii',8,12)==='WEBP')return 'image/webp';
  if(data.toString('ascii',0,2)==='BM')return 'image/bmp';
  return null;
}
class AlbumArtwork {
  constructor(directory,{inspect,embedded}={}){
    this.directory=path.join(directory,'artwork');this.inspect=inspect;this.embedded=embedded;
    this.pending=new Map();this.records={};this.writes=Promise.resolve();this.generation=0;
    this.ready=fs.readFile(path.join(this.directory,'index.json'),'utf8').then(text=>{const records=JSON.parse(text);if(this.generation===0&&records&&typeof records==='object'&&!Array.isArray(records))this.records=records;}).catch(()=>{});
  }
  clear(){this.generation++;this.pending.clear();this.records={};
    this.writes=this.writes.catch(()=>{}).then(()=>fs.rm(path.join(this.directory,'index.json'),{force:true})).catch(()=>{});
  }
  async resolve(item,all){
    if(!item||item.kind!=='music')return null;
    const identity=albumIdentity(item),tracks=all.filter(track=>track.kind==='music'&&albumIdentity(track)===identity);
    const key=hash(JSON.stringify([identity,tracks.map(track=>[track.path,track.modified,track.bytes]).sort()]));
    if(!this.pending.has(key))this.pending.set(key,this.load(key,tracks).catch(error=>{this.pending.delete(key);throw error;}));
    return this.pending.get(key);
  }
  async stamp(file){try{const stat=await fs.stat(file);return [file,stat.mtimeMs,stat.size];}catch{return [file,null,null];}}
  async load(key,tracks){
    await this.ready;
    const folders=[...new Set(tracks.map(track=>path.dirname(track.path)))];
    // Disc folders commonly share a cover in the immediate album directory.
    for(const folder of [...folders])if(/^(cd|disc|disk)[\s._-]*\d+$/i.test(path.basename(folder)))folders.push(path.dirname(folder));
    const stamps=await Promise.all(folders.map(folder=>this.stamp(folder)));
    const cached=this.records[key];
    if(cached&&JSON.stringify(cached.folders)===JSON.stringify(stamps)&&
      JSON.stringify(cached.sourceStamp)===JSON.stringify(await this.stamp(cached.source))){
      try{await fs.access(path.join(this.directory,cached.asset+'.art'));return this.public(cached);}catch{}
    }
    let candidates=[];
    for(const folder of folders){
      let names;try{names=await fs.readdir(folder,{withFileTypes:true});}catch{continue;}
      const images=names.filter(entry=>entry.isFile()&&/\.(jpe?g|png|webp|bmp)$/i.test(entry.name)&&!/\b(back|booklet|artist|disc|tray)\b/i.test(entry.name));
      const covers=images.filter(entry=>/^(cover|folder|front|album|artwork)([\s._-].*)?\.[^.]+$/i.test(entry.name));
      for(const entry of (covers.length?covers:images).slice(0,64))candidates.push({file:path.join(folder,entry.name),front:true});
    }
    let best=await this.best(candidates);
    if(!best){
      for(const track of tracks){
        candidates=await this.embedded(track.id);
        const fronts=candidates.filter(candidate=>candidate.front);
        best=await this.best(fronts.length?fronts:candidates);
        if(best){best.source=track.path;break;}
      }
    }
    if(!best)return null;
    await fs.mkdir(this.directory,{recursive:true});
    const asset=hash(best.data),target=path.join(this.directory,asset+'.art');
    try{await fs.access(target);}catch{await fs.writeFile(target,best.data);}
    const record={asset,mime:best.mime,width:best.width,height:best.height,source:best.source||best.file,
      sourceStamp:await this.stamp(best.source||best.file),folders:stamps};
    this.records[key]=record;
    this.writes=this.writes.catch(()=>{}).then(async()=>{
      const temporary=path.join(this.directory,'index.json.tmp');
      await fs.writeFile(temporary,JSON.stringify(this.records));await fs.rename(temporary,path.join(this.directory,'index.json'));
    });
    await this.writes;
    return this.public(record);
  }
  async best(candidates){
    let best=null;
    for(const candidate of candidates){
      try{
        const stat=await fs.stat(candidate.file);if(stat.size>32*1024*1024||!stat.isFile())continue;
        const data=await fs.readFile(candidate.file),mime=imageType(data);if(!mime)continue;
        const {width,height}=this.inspect(data);if(!(width>0&&height>0))continue;
        if(!best||width*height>best.width*best.height)best={...candidate,data,mime,width,height};
      }catch{}
    }
    return best;
  }
  public(record){return {url:'mumedia-art://cover/'+record.asset,mime:record.mime,width:record.width,height:record.height};}
  async response(url){
    const parsed=new URL(url),match=parsed.pathname.match(/^\/([a-f0-9]{64})$/);
    if(parsed.hostname!=='cover'||!match)return new Response(null,{status:404});
    try{const data=await fs.readFile(path.join(this.directory,match[1]+'.art')),mime=imageType(data);if(!mime)return new Response(null,{status:404});
      return new Response(data,{headers:{'Content-Type':mime,'Cache-Control':'public, max-age=31536000, immutable'}});
    }catch{return new Response(null,{status:404});}
  }
}
module.exports={AlbumArtwork,albumIdentity,imageType};
