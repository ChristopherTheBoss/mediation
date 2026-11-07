const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {fixture}=require('./helpers/backend.cjs');

test('the real backend writes tags, emits a verified patch, and restores exact bytes while monitoring the folder',async t=>{
  const f=fixture(t),source=path.join(f.media,'song.flac'),original=fs.readFileSync(path.join(__dirname,'fixtures/tagged-track.flac'));fs.writeFileSync(source,original);
  const {backend}=await f.open({watchFolders:process.platform==='win32'});const library=await backend.call('folders.add',{folders:[f.media]}),id=library.items[0].id;
  assert.deepEqual(await backend.call('artwork.inspect',{id}),[]);await assert.rejects(backend.call('artwork.inspect',{id:'missing'}),/Unknown music/);
  const details=await backend.call('metadata.read',{id});const result=await backend.call('metadata.save',{id,expectedSha256:details.sha256,tags:{...details.tags,title:'Manual edit over the process protocol'},saveUndoPatch:true});
  assert.equal(result.items.length,1);assert.equal(result.items[0].title,'Manual edit over the process protocol');assert.ok(result.edit.undoPatch.id);assert.equal(result.artworkChanged,true);
  assert.equal(result.items[0].tagging.status,'current');assert.equal(result.items[0].tagging.stamp.engineVersion,'0.2.0');assert.equal(result.items[0].tagging.stamp.sha256,require('node:crypto').createHash('sha256').update(fs.readFileSync(source)).digest('hex'));
  const edited=await backend.call('metadata.read',{id});assert.equal(edited.undoPatches.length,1);
  await backend.call('metadata.restore',{id,expectedSha256:edited.sha256,patchId:edited.undoPatches[0].id});assert.deepEqual(fs.readFileSync(source),original);
  await assert.rejects(backend.call('metadata.read',{id:'missing'}),/Unknown music/);
  await assert.rejects(backend.call('metadata.save',{id,expectedSha256:details.sha256,tags:details.tags,saveUndoPatch:false,path:'outside'}),/unknown field/);
});
