const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {fixture}=require('./helpers/backend.cjs');
const {createLibraryMonitor}=require('../src/library-monitor.cjs');
const audio=fs.readFileSync(path.join(__dirname,'fixtures/tagged-track.mp3'));
const same=(a,b)=>path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase();
async function until(predicate,label){
  const end=Date.now()+8000;
  while(!predicate()){if(Date.now()>end)assert.fail('Timed out: '+label);await new Promise(resolve=>setTimeout(resolve,20));}
}
async function watched(t,{root}={}){
  const f=fixture(t),{backend}=await f.open({watchFolders:true}),events=[],updates=[],notices=[];
  const monitor=createLibraryMonitor({delayMs:50,maxDelayMs:200,retryMs:100,reconcile:batch=>backend.call('library.reconcile',batch),publish:value=>updates.push(value),notice:message=>notices.push(message)});
  t.after(()=>monitor.stop());backend.on('library-change',event=>{events.push(event);monitor.changed(event);});
  await backend.call('folders.add',{folders:[root?root(f):f.media]});await monitor.flush();
  return {...f,backend,events,updates,monitor,notices,latest:()=>updates.at(-1)};
}

test('Win32 notifications update nested Unicode media, renames, artwork, and deletions without losing saved state',{skip:process.platform!=='win32'},async t=>{
  const f=await watched(t),stable=path.join(f.media,'stable.mp3');fs.writeFileSync(stable,audio);
  await until(()=>f.latest()?.items.some(item=>same(item.path,stable)),'initial file');
  const id=f.latest().items.find(item=>same(item.path,stable)).id;
  await f.backend.call('favorites.toggle',{id});await f.backend.call('playback.save',{positions:{[id]:12.5},dll:'unchanged.dll'});
  const album=path.join(f.media,'音楽 µ');fs.mkdirSync(album);const file=path.join(album,'song.mp3');fs.writeFileSync(file,audio);
  await until(()=>f.latest()?.items.some(item=>same(item.path,file)),'nested file');
  const before=f.updates.length;fs.writeFileSync(path.join(album,'cover.png'),Buffer.from('image change'));
  await until(()=>f.updates.length>before&&f.latest().artworkChanged,'artwork-only change');
  const renamed=path.join(f.media,'Renamed album');fs.renameSync(album,renamed);const moved=path.join(renamed,'song.mp3');
  await until(()=>f.latest()?.items.some(item=>same(item.path,moved))&&!f.latest().items.some(item=>same(item.path,file)),'directory rename');
  fs.unlinkSync(moved);await until(()=>f.latest()?.items.length===1&&same(f.latest().items[0].path,stable),'file deletion');
  const snapshot=await f.backend.call('library.get');assert.deepEqual(snapshot.state.favorites,[id]);assert.equal(snapshot.state.positions[id],12.5);assert.equal(snapshot.state.dll,'unchanged.dll');
  assert.equal(f.backend.failure,null);assert.deepEqual(f.notices,[]);
});

test('Win32 root guards preserve offline records and reattach when the library folder returns',{skip:process.platform!=='win32'},async t=>{
  const f=await watched(t),file=path.join(f.media,'before.mp3');fs.writeFileSync(file,audio);
  await until(()=>f.latest()?.items.length===1,'file before disconnect');
  const eventCount=f.events.length,away=path.join(f.root,'offline');fs.renameSync(f.media,away);
  await until(()=>f.events.slice(eventCount).some(event=>event.paths.some(value=>same(value,f.media))),'root removal notification');
  await f.monitor.flush();assert.equal((await f.backend.call('library.get')).items.length,1,'offline metadata remains available');
  fs.mkdirSync(f.media);await until(()=>f.latest()?.items.length===0,'empty replacement root reconciled');
  const restored=path.join(f.media,'returned.mp3');fs.writeFileSync(restored,audio);
  await until(()=>f.latest()?.items.some(item=>same(item.path,restored)),'watch reattached');
  await f.backend.call('folders.remove',{folder:f.media});await f.monitor.flush();const after=f.events.length;
  fs.writeFileSync(path.join(f.media,'unwatched.mp3'),audio);await new Promise(resolve=>setTimeout(resolve,250));
  assert.equal(f.events.length,after,'removed folders stop producing notifications');
  const start=Date.now();f.monitor.stop();await f.backend.close();assert.ok(Date.now()-start<3000,'native shutdown must not wait for a file change');
});

test('watching a parent of the data directory ignores SQLite and app cache writes',{skip:process.platform!=='win32'},async t=>{
  const f=await watched(t,{root:f=>f.root});await new Promise(resolve=>setTimeout(resolve,150));await f.monitor.flush();
  const count=f.events.length;await f.backend.call('playback.save',{positions:{},dll:'saved.dll'});
  fs.mkdirSync(path.join(f.data,'waveforms'));fs.writeFileSync(path.join(f.data,'waveforms','cache.svg'),'<svg/>');
  await new Promise(resolve=>setTimeout(resolve,250));assert.equal(f.events.length,count,'app writes must not create a scan loop');
});
