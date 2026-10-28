const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {fixture}=require('./helpers/backend.cjs');
test('Rust scans music/video and preserves the JavaScript path-based IDs',async t=>{
  const f=fixture(t);fs.mkdirSync(path.join(f.media,'Album'));
  const song=path.join(f.media,'Album','Été_🎵.FLAC');fs.writeFileSync(song,'audio');
  fs.writeFileSync(path.join(f.media,'Film.mkv'),'video');fs.writeFileSync(path.join(f.media,'notes.txt'),'ignore');
  const {backend}=await f.open();
  const library=await backend.call('folders.add',{folders:[f.media,path.join(f.media,'Album')]});
  assert.equal(library.items.length,2);assert.deepEqual(new Set(library.items.map(item=>item.kind)),new Set(['music','video']));
  const identity=process.platform==='win32'?song.toLowerCase():song;
  assert.equal(library.items.find(item=>item.kind==='music').id,crypto.createHash('sha256').update(identity).digest('hex').slice(0,24));
  assert.equal(library.warnings.length,0);assert.equal(library.hasIndex,true);
  assert.deepEqual((await backend.call('library.scan')).items,library.items);
});
test('Rust reports missing folders while retaining accessible media',async t=>{
  const f=fixture(t);fs.writeFileSync(path.join(f.media,'Song.mp3'),'audio');
  const {backend}=await f.open();
  const library=await backend.call('folders.add',{folders:[f.media,path.join(f.root,'missing')]});
  assert.equal(library.items.length,1);assert.equal(library.warnings.length,1);
});
