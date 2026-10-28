const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {fixture}=require('./helpers/backend.cjs');

test('embedded tags cross the Rust bridge, persist on restart and survive unavailable folders',async t=>{
  const f=fixture(t),originals=new Map();
  for(const extension of ['mp3','flac','m4a','opus']){
    const file=path.join(f.media,'filename.'+extension);
    fs.copyFileSync(path.join(__dirname,'fixtures/tagged-track.'+extension),file);originals.set(file,fs.readFileSync(file));
  }
  let {backend}=await f.open();let library=await backend.call('folders.add',{folders:[f.media]});
  assert.equal(library.items.length,4);
  for(const item of library.items){
    assert.equal(item.title,'Été & <night>');assert.equal(item.tags.artist,'Track Artist');
    assert.equal(item.tags.album,'Shared Album');assert.equal(item.tags.albumArtist,'Album Artist');
    assert.equal(item.tags.trackNumber,2);assert.equal(item.tags.discNumber,1);assert.equal(item.tags.year,2004);
    assert.ok(item.duration>1&&item.duration<2);assert.equal('album_artist' in item.tags,false);
  }
  const id=library.items[0].id;
  await backend.call('favorites.toggle',{id});await backend.call('playback.save',{positions:{[id]:12},dll:''});
  await backend.close();({backend,library}=await f.open());
  assert.equal(library.hasIndex,true);assert.equal(library.items[0].tags.album,'Shared Album');
  assert.deepEqual(library.state.favorites,[id]);assert.equal(library.state.positions[id],12);
  fs.renameSync(f.media,f.media+'-offline');library=await backend.call('library.scan');
  assert.equal(library.items.length,4);assert.ok(library.items.every(item=>item.tags.album==='Shared Album'));
  fs.renameSync(f.media+'-offline',f.media);
  for(const [file,original] of originals)assert.deepEqual(fs.readFileSync(file),original);
});
