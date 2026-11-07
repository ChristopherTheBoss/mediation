const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path');
const {AlbumArtwork}=require('../src/artwork.cjs');
async function fixture(t){
  const root=await fs.mkdtemp(path.join(__dirname,'artwork-test-')),media=path.join(root,'album'),data=path.join(root,'data');
  await fs.mkdir(media);await fs.mkdir(data);
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const tracks=['a','b'].map(id=>({id,path:path.join(media,id+'.flac'),kind:'music',bytes:100,modified:1,tags:{album:'Album',albumArtist:'Artist'}}));
  for(const track of tracks)await fs.writeFile(track.path,'music');
  const image=async(name,width,height)=>{const bytes=Buffer.alloc(32);Buffer.from([137,80,78,71,13,10,26,10]).copy(bytes);bytes.writeUInt32BE(width,16);bytes.writeUInt32BE(height,20);const file=path.join(media,name);await fs.writeFile(file,bytes);return {file,bytes};};
  const inspect=buffer=>({width:buffer.readUInt32BE(16),height:buffer.readUInt32BE(20)});
  return {root,media,data,tracks,image,inspect};
}
test('highest-resolution folder cover wins, preserves original bytes and is resolved once across album tracks',async t=>{
  const f=await fixture(t);await f.image('cover.png',300,300);const best=await f.image('folder.png',1600,1600);
  let inspected=0;const cache=new AlbumArtwork(f.data,{inspect:buffer=>{inspected++;return f.inspect(buffer);},embedded:()=>{throw Error('folder art should win');}});
  const [a,b]=await Promise.all(f.tracks.map(track=>cache.resolve(track,f.tracks)));
  assert.deepEqual(a,b);assert.equal(a.width,1600);assert.equal(inspected,2);
  const response=await cache.response(a.url);assert.equal(response.headers.get('Content-Type'),'image/png');assert.deepEqual(Buffer.from(await response.arrayBuffer()),best.bytes);
  await cache.resolve(f.tracks[0],f.tracks);assert.equal(inspected,2);
});
test('persistent cache survives restart without decoding the cover or extracting tags again',async t=>{
  const f=await fixture(t);await f.image('front.png',1200,1200);
  const first=new AlbumArtwork(f.data,{inspect:f.inspect,embedded:async()=>[]});const result=await first.resolve(f.tracks[0],f.tracks);
  const second=new AlbumArtwork(f.data,{inspect:()=>{throw Error('must reuse cached cover');},embedded:()=>{throw Error('must not extract again');}});
  assert.deepEqual(await second.resolve(f.tracks[1],f.tracks),result);
});
test('invalid folder images fall back to embedded front covers and rescan can pick up a better folder image',async t=>{
  const f=await fixture(t);await fs.writeFile(path.join(f.media,'cover.jpg'),'invalid');const embedded=await f.image('embedded-source.png',800,800);
  await fs.rename(embedded.file,path.join(f.root,'embedded.png'));let reads=0;
  const cache=new AlbumArtwork(f.data,{inspect:f.inspect,embedded:async()=>{reads++;return [{file:path.join(f.root,'embedded.png'),front:true}];}});
  const first=await cache.resolve(f.tracks[0],f.tracks);assert.equal(first.width,800);await cache.resolve(f.tracks[1],f.tracks);assert.equal(reads,1);
  await f.image('folder.png',2000,2000);cache.clear();const next=await cache.resolve(f.tracks[0],f.tracks);assert.equal(next.width,2000);assert.notEqual(first.url,next.url);assert.equal(reads,1);
});
test('artwork URLs only expose hashed cache assets, and games have no artwork lookup',async t=>{
  const f=await fixture(t),cache=new AlbumArtwork(f.data,{inspect:f.inspect,embedded:async()=>[]});
  assert.equal((await cache.response('mumedia-art://cover/../../secret')).status,404);
  assert.equal((await cache.response('mumedia-art://elsewhere/'+('a'.repeat(64)))).status,404);
  assert.equal((await cache.response('mumedia-art://cover/'+('a'.repeat(64)))).status,404);
  assert.equal(await cache.resolve({...f.tracks[0],kind:'game'},f.tracks),null);
});
