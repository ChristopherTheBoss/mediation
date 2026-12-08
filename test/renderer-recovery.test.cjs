const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {attachRendererRecovery}=require('../src/renderer-recovery.cjs');

function fixture() {
  const contents=new EventEmitter(), entries=[];
  const state={loads:0,prompts:0,closing:false,retry:false,fail:false};
  attachRendererRecovery({webContents:contents,isDestroyed:()=>false},{
    isQuitting:()=>state.closing,
    record:entry=>entries.push(entry),
    reload:async()=>{state.loads++;if(state.fail)throw Error('failed load');},
    onUnavailable:async()=>{state.prompts++;state.fail=false;return state.retry;},
  });
  return {state,entries,crash:async()=>{
    contents.emit('render-process-gone',{}, {reason:'oom',exitCode:8});
    await new Promise(resolve=>setImmediate(resolve));
  }};
}

test('reloads the lost renderer and limits consecutive automatic attempts',async()=>{
  const {state,entries,crash}=fixture();
  await crash();await crash();await crash();
  assert.equal(state.loads,2);
  assert.equal(state.prompts,1);
  assert.deepEqual(entries.map(entry=>[entry.reason,entry.exitCode]),Array(3).fill(['oom',8]));
});

test('a failed recovery offers a manual retry and records the load error',async()=>{
  const {state,entries,crash}=fixture();
  state.fail=true;state.retry=true;
  await crash();
  assert.equal(state.loads,2);
  assert.equal(state.prompts,1);
  assert.equal(entries[1].reloadError,'failed load');
});

test('closing during teardown suppresses a scheduled recovery',async()=>{
  const {state,crash}=fixture();
  const pending=crash();
  state.closing=true;
  await pending;
  assert.equal(state.loads,0);
});
