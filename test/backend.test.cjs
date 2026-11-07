const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {LibraryBackend}=require('../src/backend.cjs');
const {fixture}=require('./helpers/backend.cjs');

test('cover palettes run on a background Rust thread, persist across restarts, and isolate invalid requests',async t=>{
  const f=fixture(t),{createHash}=require('node:crypto');
  fs.mkdirSync(path.join(f.data,'artwork'));
  const image=fs.readFileSync(path.join(__dirname,'../src/assets/mumedia.png'));
  const asset=createHash('sha256').update(image).digest('hex');
  fs.writeFileSync(path.join(f.data,'artwork',asset+'.art'),image);
  let {backend}=await f.open();const order=[];
  const palette=backend.call('palette.generate',{asset}).then(value=>{order.push('palette');return value;});
  const library=backend.call('library.get').then(value=>{order.push('library');return value;});
  assert.equal((await library).protocolVersion,1);const result=await palette;
  assert.equal(order[0],'library','ordinary requests complete while the fresh cover is being analyzed');
  assert.equal(result.asset,asset);assert.equal(result.cached,false);assert.match(result.version,/auto-palette-0\.9\.2/);
  assert.ok(result.default.length>0&&result.default.length<=8&&result.light.length<=8&&result.dark.length<=8);
  assert.ok(result.default.every(color=>color.oklch.length===3&&color.oklch.every(Number.isFinite)));
  await assert.rejects(backend.call('palette.generate',{asset:'../secret'}),/Invalid cover asset/);
  assert.equal((await backend.call('library.get')).protocolVersion,1);
  await backend.close();({backend}=await f.open());
  assert.equal((await backend.call('palette.generate',{asset})).cached,true);
});

test('Rust errors are isolated to a request and concurrent commands keep their identities',async t=>{
  const f=fixture(t);fs.writeFileSync(path.join(f.media,'Song.mp3'),'audio');
  const {backend}=await f.open();const library=await backend.call('folders.add',{folders:[f.media]}),id=library.items[0].id;
  await assert.rejects(backend.call('unknown.command'),/Unknown backend method/);
  await assert.rejects(backend.call('favorites.toggle',{id:'missing'}),/Unknown media/);
  const replies=await Promise.all(Array.from({length:10},()=>backend.call('favorites.toggle',{id})));
  assert.deepEqual(replies.map(value=>value.state.favorites.length),[1,0,1,0,1,0,1,0,1,0]);
  const sequence=replies.map(value=>backend.sequenceOf(value));
  assert.ok(sequence.every((value,index)=>value>0&&(!index||value>sequence[index-1])),'snapshots carry private transport ordering for asynchronous publishers');
  assert.equal(Object.keys(replies[0]).includes('sequence'),false,'transport metadata stays out of persisted and public snapshots');
  assert.deepEqual((await backend.call('library.get')).state.favorites,[]);
});
test('malformed transport requests return a structured error without killing the service',async t=>{
  const f=fixture(t),{backend}=await f.open();
  // Exercise the process protocol separately so the client can keep strict response-ID validation.
  const {spawn}=require('node:child_process'),{backendExecutable}=require('../src/backend.cjs');
  const child=spawn(backendExecutable(),['--data-dir',path.join(f.root,'other-data')],{windowsHide:true,stdio:['pipe','pipe','pipe']});
  t.after(()=>child.kill());let text='';child.stdout.setEncoding('utf8');child.stdout.on('data',value=>text+=value);
  child.stdin.end('not json\n{"id":1,"method":"library.get"}\n{"id":2,"method":"shutdown"}\n');
  await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve);});
  const replies=text.trim().split('\n').map(JSON.parse);
  assert.equal(replies[0].ok,false);assert.equal(replies[0].id,null);assert.equal(replies[1].value.protocolVersion,1);assert.equal(replies[2].value.closed,true);
  assert.equal((await backend.call('library.get')).protocolVersion,1);
});
test('unexpected backend death rejects pending requests and clean shutdown is idempotent',async t=>{
  const f=fixture(t),{backend}=await f.open();
  backend.child.kill();
  await assert.rejects(backend.call('library.get'),/backend|connection/i);
  await backend.close();await backend.close();
  const second=await f.open();await second.backend.close();await second.backend.close();
  await assert.rejects(second.backend.call('library.get'),/closed|shutting down/);
});
test('a missing backend executable reports an actionable process failure',async t=>{
  const f=fixture(t),backend=new LibraryBackend(f.data,{executable:path.join(f.root,'missing.exe')});
  await assert.rejects(backend.initialize(),/Could not start/);await backend.close();
});

test('automatic recovery reopens the real library and saves playback with increasing snapshot sequences',async t=>{
  const f=fixture(t),{backend,library}=await f.open({autoRestart:true});
  await backend.call('settings.set',{key:'music_pad_track_numbers',value:false});
  const original=backend.child,recovered=[];backend.on('recovered',value=>recovered.push(value));
  original.kill();await backend.closed;
  const [saved,current]=await Promise.all([
    backend.call('playback.save',{positions:{song:42},dll:''}),backend.call('library.get')
  ]);
  assert.equal(saved.saved,true);assert.notEqual(backend.child,original);
  assert.equal(current.state.positions.song,42);assert.equal(current.settings.music_pad_track_numbers,'0');
  assert.equal(recovered.length,1);assert.ok(backend.sequenceOf(current)>backend.sequenceOf(recovered[0]));
  assert.ok(backend.sequenceOf(recovered[0])>backend.sequenceOf(library));
});

test('music padding preferences persist across restarts and reject unsupported settings',async t=>{
  const f=fixture(t);let {backend,library}=await f.open();
  assert.equal(library.settings.music_pad_track_numbers,undefined);
  library=await backend.call('settings.set',{key:'music_pad_track_numbers',value:false});
  assert.equal(library.settings.music_pad_track_numbers,'0');
  await backend.call('playback.save',{positions:{},dll:''});
  await backend.close();({backend,library}=await f.open());
  assert.equal(library.settings.music_pad_track_numbers,'0');
  library=await backend.call('settings.set',{key:'music_pad_track_numbers',value:true});
  assert.equal(library.settings.music_pad_track_numbers,'1');
  await assert.rejects(backend.call('settings.set',{key:'unsupported_setting',value:true}),/Unknown library setting/);
  await assert.rejects(backend.call('settings.set',{key:'music_pad_track_numbers',value:'no'}),/bool/);
  await backend.close();({backend,library}=await f.open());
  assert.equal(library.settings.music_pad_track_numbers,'1');
});
