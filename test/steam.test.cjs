const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {parseKeyValues,scanSteam,appId}=require('../src/steam.cjs');
const quote=value=>'"'+value.replaceAll('\\','\\\\').replaceAll('"','\\"')+'"';
async function fixture(t){
 const root=await fs.mkdtemp(path.join(__dirname,'steam-test-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const steam=path.join(root,'Steam'),other=path.join(root,'Other library');
 await fs.mkdir(path.join(steam,'steamapps'),{recursive:true});
 await fs.mkdir(path.join(other,'steamapps'),{recursive:true});
 const file=path.join(steam,'steamapps','libraryfolders.vdf');
 await fs.writeFile(file,'"libraryfolders" { "0" { "path" '+quote(steam)+' } "1" { "path" '+quote(other)+' } }');
 return {root,steam,other,file};
}
async function manifest(root,id,{title='Test Game',directory='Test Game',flags='4',updated='100',filename=id}={}){
 await fs.mkdir(path.join(root,'steamapps'),{recursive:true});
 const file=path.join(root,'steamapps','appmanifest_'+filename+'.acf');
 await fs.writeFile(file,'"AppState" { "appid" '+quote(id)+' "name" '+quote(title)+' "installdir" '+quote(directory)+' "StateFlags" '+quote(flags)+' "SizeOnDisk" "12345" "LastUpdated" '+quote(updated)+' "buildid" "77" }');
 return file;
}
test('KeyValues handles BOM, comments, escaped paths, nested values, and literal brace strings',()=>{
 const data=parseKeyValues('\uFEFF // comment\n"root" { path "C:\\\\Steam" name "A \\"quoted\\" game" brace "}" nested { key value } }');
 assert.equal(data.root.path,'C:\\Steam');assert.equal(data.root.name,'A "quoted" game');assert.equal(data.root.brace,'}');
 assert.equal(data.root.nested.key,'value');
 assert.throws(()=>parseKeyValues('"root" { key "unfinished'),/Unterminated/);
 assert.throws(()=>parseKeyValues('"root" { key value'),/Missing closing/);
 assert.throws(()=>parseKeyValues('}'),/Unexpected/);
 assert.equal(appId('not-a-number'),null);assert.equal(appId('4294967296'),null);
});
test('Steam import reads all libraries, deduplicates AppIDs, and distinguishes incomplete installs',async t=>{
 const f=await fixture(t);
 await manifest(f.steam,'100',{title:'Older copy',updated:'200'});
 await manifest(f.other,'100',{title:'Game "One"',directory:'One'});
 await fs.mkdir(path.join(f.other,'steamapps','common','One'),{recursive:true});
 await manifest(f.other,'200',{title:'Partial',directory:'Partial',flags:'2'});
 await fs.writeFile(path.join(f.other,'steamapps','notes.txt'),'ignore me');
 const result=await scanSteam(f.file);
 assert.equal(result.games.length,2);assert.equal(result.warnings.length,0);
 const game=result.games.find(x=>x.appid==='100');assert.equal(game.id,'steam:100');assert.equal(game.title,'Game "One"');assert.equal(game.installed,true);assert.equal(game.buildid,'77');
 assert.equal(result.games.find(x=>x.appid==='200').installed,false);
});
test('old libraryfolders syntax and missing drives are supported',async t=>{
 const f=await fixture(t),missing=path.join(f.root,'Offline');
 await fs.writeFile(f.file,'"LibraryFolders" { "TimeNextStatsReport" "0" "1" '+quote(f.other)+' "2" '+quote(missing)+' }');
 await manifest(f.other,'100');
 const result=await scanSteam(f.file);
 assert.equal(result.games.length,1);assert.ok(result.libraries.includes(f.steam));assert.ok(result.libraries.includes(f.other));
 assert.deepEqual(result.unreadable,[path.join(missing,'steamapps')]);
});
test('broken, mismatched and escaping manifests produce warnings without hiding good apps',async t=>{
 const f=await fixture(t);await manifest(f.steam,'100');
 const bad=await manifest(f.steam,'200',{directory:'..\\..\\escape'});
 const mismatch=await manifest(f.steam,'300',{filename:'400'});
 await fs.writeFile(path.join(f.steam,'steamapps','appmanifest_500.acf'),'"AppState" {');
 const result=await scanSteam(f.file);
 assert.deepEqual(result.games.map(x=>x.appid),['100']);assert.equal(result.warnings.length,3);
 assert.ok(result.unreadable.includes(bad));assert.ok(result.unreadable.includes(mismatch));
 await fs.writeFile(f.file,'"other" {}');await assert.rejects(scanSteam(f.file),/not a Steam/);
});
