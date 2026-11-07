const {test}=require('node:test');
const assert=require('node:assert/strict');
const {WaveformWorker}=require('../src/waveform-worker.cjs');
const flush=()=>new Promise(resolve=>setImmediate(resolve));

test('waveform decoding is lazy, deduplicated, serialized, and keeps only the latest waiting song',async()=>{
  const calls=[];let starts=0,closes=0;
  const backend={call:(method,params)=>new Promise((resolve,reject)=>calls.push({method,params,resolve,reject})),close:async()=>{closes++;}};
  const worker=new WaveformWorker('unused',{createBackend:()=>{starts++;return backend;}});
  assert.equal(starts,0);
  const a=worker.get('a');assert.equal(worker.get('a'),a);assert.equal(starts,1);
  const b=worker.get('b'),c=worker.get('c');assert.equal(await b,null);assert.equal(worker.get('c'),c);
  assert.equal(calls.length,1);assert.equal(calls[0].method,'waveform.generate');
  calls[0].resolve({svg:'a'});assert.deepEqual(await a,{svg:'a'});await flush();
  assert.equal(calls.length,2);assert.equal(calls[1].params.id,'c');calls[1].resolve({svg:'c'});await c;
  await worker.close();await worker.close();assert.equal(closes,1);assert.equal(await worker.get('d'),null);
});

test('bad files do not stop subsequent waveforms, and shutdown abandons queued work',async()=>{
  const calls=[];const worker=new WaveformWorker('unused',{createBackend:()=>({call:()=>new Promise((resolve,reject)=>calls.push({resolve,reject})),close:async()=>{}})});
  const first=worker.get('bad'),second=worker.get('good');calls[0].reject(new Error('Unsupported codec'));
  await assert.rejects(first,/Unsupported codec/);await flush();calls[1].resolve({svg:'good'});await second;
  const third=worker.get('third'),last=worker.get('last');await worker.close();assert.equal(await last,null);
  calls[2].resolve({svg:'third'});await third;assert.equal(calls.length,3);
});
