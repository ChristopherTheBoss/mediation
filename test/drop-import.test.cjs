const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {inferDestination,planImport,copyImportFile}=require('../src/drop-import.cjs');

test('infer a single watched destination from nested media, ignoring artwork and ambiguous drops',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mediation-route-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const roots=['music','video','other'].map(name=>path.join(dir,name));
  const items=[{path:path.join(roots[0],'a.flac')},{path:path.join(roots[1],'b.mkv')}];
  const disc=path.join(dir,'Disc');
  await fs.mkdir(disc);
  await fs.writeFile(path.join(dir,'cover.jpg'),'');
  await fs.writeFile(path.join(disc,'song.MP3'),'');
  const choose=()=>inferDestination([dir],roots,items);
  assert.equal(await choose(),roots[0]);
  items.push({path:path.join(roots[2],'c.mp3')});
  assert.equal(await choose(),roots[2]);
  await fs.writeFile(path.join(disc,'bonus.mkv'),'');
  assert.equal(await choose(),undefined);
  items.push({path:path.join(roots[0],'d.mp3')});
  assert.equal(await inferDestination([path.join(disc,'song.MP3')],roots,items),undefined);
});

test('folder drops preserve artwork and originals, skip existing files and refuse late collisions',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'mediation-drop-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const album=path.join(root,'Album'),library=path.join(root,'Music');
  await fs.mkdir(path.join(album,'Disc 1'),{recursive:true});
  await fs.mkdir(library);
  await fs.writeFile(path.join(album,'cover.jpg'),'art');
  await fs.writeFile(path.join(album,'Disc 1','track.flac'),'audio');
  await assert.rejects(planImport([root],library),/outside/);
  const {files}=await planImport([album],library);
  assert.equal(files.length,2);
  for(const file of files){
    await copyImportFile(file);
    assert.deepEqual(await fs.readFile(file.destination),await fs.readFile(file.source));
  }
  assert.equal((await planImport([album],library)).skipped,2);
  await fs.writeFile(files[0].destination,'existing');
  await assert.rejects(copyImportFile(files[0]));
  assert.equal(await fs.readFile(files[0].destination,'utf8'),'existing');
  assert.equal((await fs.readdir(library,{recursive:true})).some(name=>name.endsWith('.part')),false);
});
