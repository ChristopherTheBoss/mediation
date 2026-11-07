const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {PassThrough,Writable}=require('node:stream');
const {LibraryBackend}=require('../src/backend.cjs');

function fixture(t,options={}){
  const powerMonitor=new EventEmitter(),children=[];
  const spawnProcess=(executable,args)=>{
    const child=new EventEmitter();child.requests=[];child.args=args;child.stdout=new PassThrough();child.stderr=new PassThrough();
    child.reply=(request,value)=>child.stdout.write(JSON.stringify({id:request.id,ok:true,value})+'\n');
    let exited=false;
    child.kill=()=>{if(exited)return false;exited=true;queueMicrotask(()=>child.emit('close',0));return true;};
    child.stdin=new Writable({write(chunk,encoding,callback){
      const request=JSON.parse(chunk.toString());child.requests.push(request);callback();
      if(request.method==='shutdown')queueMicrotask(()=>child.reply(request,{closed:true}));
      else if(children.length>1&&request.method==='library.get')queueMicrotask(()=>child.reply(request,{protocolVersion:1,state:{positions:{}}}));
    }});
    child.stdin.on('finish',()=>child.kill());children.push(child);return child;
  };
  const backend=new LibraryBackend('unused',{executable:'fake-backend',timeoutMs:100,powerMonitor,spawnProcess,...options});
  t.after(()=>backend.close());return {backend,children,powerMonitor};
}

test('sleep pauses pending and newly submitted deadlines and wake gives pipe responses time to arrive',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date']});
  const {backend,children,powerMonitor}=fixture(t),child=children[0];
  const first=backend.call('playback.save');t.mock.timers.tick(40);
  powerMonitor.emit('suspend');powerMonitor.emit('suspend');
  const second=backend.call('library.get');
  t.mock.timers.tick(24*60*60*1000);
  assert.equal(backend.failure,null);assert.equal(backend.pending.size,2);
  powerMonitor.emit('resume');powerMonitor.emit('resume');t.mock.timers.tick(4999);
  assert.equal(backend.failure,null);
  child.reply(child.requests[0],{saved:true});child.reply(child.requests[1],{protocolVersion:1});
  await Promise.all([first,second]);t.mock.timers.tick(10000);
  assert.equal(backend.failure,null);assert.equal(backend.pending.size,0);
  await backend.close();assert.equal(powerMonitor.listenerCount('suspend'),0);assert.equal(powerMonitor.listenerCount('resume'),0);
});

test('a genuinely unresponsive backend still times out after the wake grace period',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date']});
  const {backend,powerMonitor}=fixture(t);
  const rejected=assert.rejects(backend.call('playback.save'),/timed out: playback.save/);
  t.mock.timers.tick(90);powerMonitor.emit('suspend');t.mock.timers.tick(1000000);
  powerMonitor.emit('resume');t.mock.timers.tick(5000);await rejected;
  assert.equal(backend.pending.size,0);assert.ok(backend.failure);
});

test('subsequent requests share one replacement process without replaying the failed mutation',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date']});
  const {backend,children}=fixture(t,{autoRestart:true,watchFolders:true});
  const old=children[0];let oldWriteDone;
  old.stdin.write=(line,callback)=>{old.requests.push(JSON.parse(line));oldWriteDone=callback;return true;};
  const rejected=assert.rejects(backend.call('favorites.toggle',{id:'uncertain-write'}),/timed out/);
  t.mock.timers.tick(100);await rejected;
  const recovered=[];backend.on('recovered',value=>recovered.push(value));
  const save=backend.call('playback.save',{positions:{song:42}}),next=backend.call('favorites.toggle',{id:'new-write'});
  await new Promise(setImmediate);
  assert.equal(children.length,2);const child=children[1];
  assert.ok(child.args.includes('--watch-folders'));
  assert.deepEqual(child.requests.map(request=>request.method),['library.get','playback.save','favorites.toggle']);
  assert.equal(child.requests.some(request=>request.params.id==='uncertain-write'),false);
  assert.ok(child.requests.every(request=>request.id>old.requests[0].id));
  assert.equal(recovered.length,1);assert.ok(backend.sequenceOf(recovered[0])>old.requests[0].id);
  // A late error from the old stdin must not poison the replacement connection.
  old.stdin.emit('error',new Error('old broken pipe'));assert.equal(backend.failure,null);
  oldWriteDone(new Error('old write callback'));assert.equal(backend.failure,null);
  child.reply(child.requests[1],{saved:true});child.reply(child.requests[2],{toggled:true});
  assert.deepEqual(await save,{saved:true});assert.deepEqual(await next,{toggled:true});
});

test('closing during recovery never launches another backend or leaves power listeners attached',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date']});
  const {backend,children,powerMonitor}=fixture(t,{autoRestart:true});
  const failed=assert.rejects(backend.call('library.get'),/timed out/);t.mock.timers.tick(100);await failed;
  const waiting=assert.rejects(backend.call('playback.save'),/shutting down/);
  await backend.close();await waiting;
  assert.equal(children.length,1);assert.equal(powerMonitor.listenerCount('suspend'),0);assert.equal(powerMonitor.listenerCount('resume'),0);
});
