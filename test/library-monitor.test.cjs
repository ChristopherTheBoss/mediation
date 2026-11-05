const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createLibraryMonitor}=require('../src/library-monitor.cjs');
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('native bursts coalesce, overflow forces a full reconciliation, and in-flight changes are retained',async t=>{
  const requests=[],published=[];
  const monitor=createLibraryMonitor({delayMs:10000,maxDelayMs:20000,reconcile:batch=>new Promise(resolve=>requests.push({batch,resolve})),publish:value=>published.push(value)});t.after(()=>monitor.stop());
  monitor.changed({paths:['a','a','b']});const first=monitor.flush();await tick();
  assert.deepEqual(requests[0].batch,{paths:['a','b'],full:false,force:false});
  monitor.changed({paths:['c']});const overlapping=monitor.flush(); // Running request has not completed.
  requests[0].resolve({changed:true,items:['a','b']});await first;await overlapping;
  const second=monitor.flush();await tick();assert.deepEqual(requests[1].batch.paths,['c']);
  requests[1].resolve({changed:false});await second;assert.equal(published.length,1);
  monitor.changed({paths:[],overflow:true});const recovery=monitor.flush();await tick();
  assert.equal(requests[2].batch.full,true);assert.equal(requests[2].batch.force,true);
  requests[2].resolve({changed:true});await recovery;
});

test('large imports bound the pending path list and shutdown discards late results',async t=>{
  let resolve;const batches=[],published=[],notices=[];
  const monitor=createLibraryMonitor({delayMs:10000,maxDelayMs:20000,reconcile:batch=>{batches.push(batch);return new Promise(done=>resolve=done);},publish:value=>published.push(value),notice:value=>notices.push(value)});t.after(()=>monitor.stop());
  monitor.changed({paths:Array.from({length:3000},(_,i)=>'file-'+i),warning:'Watch warning'});
  const pending=monitor.flush();await tick();assert.equal(batches[0].full,true);assert.equal(batches[0].paths.length,0);
  monitor.changed({paths:['late']});monitor.stop();resolve({changed:true,retryPaths:['locked']});await pending;
  await monitor.flush();assert.equal(batches.length,1);assert.equal(published.length,0);assert.deepEqual(notices,['Watch warning']);
});

test('locked files retry a bounded number of times and failures do not block the next update',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let calls=0;const notices=[];
  const monitor=createLibraryMonitor({delayMs:10,maxDelayMs:20,retryMs:30,reconcile:async()=>{calls++;return {changed:false,retryPaths:['locked']};},publish:()=>assert.fail('unchanged snapshots must not rebuild the grid'),notice:message=>notices.push(message)});t.after(()=>monitor.stop());
  monitor.changed({paths:['locked']});await monitor.flush();
  for(let i=0;i<4;i++){t.mock.timers.tick(30);await monitor.flush();}
  assert.equal(calls,4,'one original attempt and three retries');
  monitor.stop();
  const recovering=createLibraryMonitor({reconcile:async()=>{if(calls++===4)throw new Error('busy');return {changed:false};},publish:()=>{},notice:message=>notices.push(message)});t.after(()=>recovering.stop());
  recovering.changed({paths:['a']});await recovering.flush();recovering.changed({paths:['b']});await recovering.flush();assert.equal(notices.length,1);assert.match(notices[0],/busy/);
});
