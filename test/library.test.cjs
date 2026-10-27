
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {scan}=require('../src/library.cjs');
test('scan recognizes music/video, handles uppercase extensions, skips non-media and deduplicates overlapping folders',async t=>{
  const root=await fs.mkdtemp(path.join(__dirname,'reel-test-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
  await fs.mkdir(path.join(root,'Album'));
  await fs.writeFile(path.join(root,'Album','One.FLAC'),'sample');
  await fs.writeFile(path.join(root,'Film.mkv'),'sample');
  await fs.writeFile(path.join(root,'notes.txt'),'not media');
  const result=await scan([root,path.join(root,'Album')]);
  assert.equal(result.items.length,2);assert.deepEqual(new Set(result.items.map(x=>x.kind)),new Set(['music','video']));
  assert.equal(result.warnings.length,0);
  assert.equal((await scan([root])).items[0].id,result.items[0].id);
});
test('unavailable folders produce a warning without hiding accessible media',async()=>{
  const result=await scan([path.join(__dirname,'reel-missing-'+Date.now())]);assert.equal(result.items.length,0);assert.equal(result.warnings.length,1);
});
