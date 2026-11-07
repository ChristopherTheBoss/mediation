const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {fixture}=require('./helpers/backend.cjs');
function libraries(f){
  const steam=path.join(f.root,'Steam'),other=path.join(f.root,'Other library');
  for(const root of [steam,other])fs.mkdirSync(path.join(root,'steamapps'),{recursive:true});
  const file=path.join(steam,'steamapps','libraryfolders.vdf');
  fs.writeFileSync(file,'"libraryfolders" { "0" { "path" '+JSON.stringify(steam)+' } "1" { "path" '+JSON.stringify(other)+' } }');
  return {steam,other,file};
}
function manifest(root,id,title,installed=true){
  fs.writeFileSync(path.join(root,'steamapps','appmanifest_'+id+'.acf'),'"AppState" { "appid" "'+id+'" "name" '+JSON.stringify(title)+' "installdir" "Game'+id+'" "StateFlags" "4" "SizeOnDisk" "1073741824" }');
  if(installed)fs.mkdirSync(path.join(root,'steamapps','common','Game'+id),{recursive:true});
}
test('Rust imports all Steam libraries and deduplicates AppIDs, preferring installed copies',async t=>{
  const f=fixture(t),s=libraries(f);manifest(s.steam,'100','Old copy',false);manifest(s.other,'100','ゲーム "One"');manifest(s.other,'200','Another');
  const {backend}=await f.open(),library=await backend.call('steam.import',{file:s.file});
  assert.equal(library.items.length,2);assert.equal(library.items.find(item=>item.appid==='100').title,'ゲーム "One"');
  assert.ok(library.items.every(item=>item.installed));assert.equal(library.settings.steam_source,s.file);
});
test('offline Steam libraries keep cached entries and favorites but mark them unavailable',async t=>{
  const f=fixture(t),s=libraries(f);manifest(s.other,'100','Game');
  const {backend}=await f.open();await backend.call('steam.import',{file:s.file});await backend.call('favorites.toggle',{id:'steam:100'});
  fs.renameSync(path.join(s.other,'steamapps'),path.join(s.other,'offline'));
  const library=await backend.call('steam.import',{file:s.file});
  assert.equal(library.items.length,1);assert.equal(library.items[0].installed,false);assert.deepEqual(library.state.favorites,['steam:100']);
});
test('malformed Steam source cannot overwrite the cached source or index',async t=>{
  const f=fixture(t),s=libraries(f);manifest(s.steam,'100','Good');
  const {backend}=await f.open();await backend.call('steam.import',{file:s.file});
  fs.writeFileSync(s.file,'"wrong" {}');
  await assert.rejects(backend.call('steam.import',{file:s.file}),/Steam/);
  const library=await backend.call('library.get');assert.equal(library.items.length,1);assert.equal(library.settings.steam_source,s.file);
});
