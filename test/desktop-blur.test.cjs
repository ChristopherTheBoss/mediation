const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {createDesktopBlur}=require('../src/desktop-blur.cjs');

function setup(){
  const owner=new EventEmitter(),children=[],messages=[],failures=[];
  const handle=Buffer.alloc(8);handle.writeBigUInt64LE(42n);
  Object.assign(owner,{
    webContents:new EventEmitter(),getNativeWindowHandle:()=>handle,isDestroyed:()=>false,
  });
  const blur=createDesktopBlur(owner,{
    onFailure:error=>failures.push(error),executable:__filename,
    postMessage:(child,message)=>{messages.push([child,message]);return true;},
    spawnHelper:(_file,args)=>{
      assert.deepEqual(args,['--behind','42']);
      const child=new EventEmitter();
      child.kill=()=>child.emit('exit',null);
      children.push(child);
      return child;
    },
  });
  return {owner,blur,children,messages,failures};
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));

test('the native helper stays available across hover changes and retires on disable',async()=>{
  const {owner,blur,children,messages,failures}=setup();
  blur.setEnabled(true);
  assert.equal(children.length,1);
  owner.emit('blur');
  await flush();
  owner.emit('focus');
  await flush();
  assert.deepEqual(messages,[[children[0],0x8001],[children[0],0x8001]]);
  assert.equal(children.length,1);
  blur.setEnabled(false);
  assert.deepEqual(messages.at(-1),[children[0],0x0010]);
  children[0].emit('exit',0);
  await flush();
  assert.equal(children.length,1);
  assert.deepEqual(failures,[]);
});

test('a lost renderer keeps the blur suspended until its replacement loads',async()=>{
  const {owner,blur,children,failures}=setup();
  blur.setEnabled(true);
  let retired=false;
  children[0].once('exit',()=>{retired=true;});
  owner.emit('resize'); // Pending work must also observe the loss.
  owner.webContents.emit('render-process-gone');
  assert.equal(retired,true);
  await flush();
  owner.emit('focus');
  await flush();
  assert.equal(children.length,1);
  assert.equal(blur.enabled,true);
  owner.webContents.emit('did-finish-load');
  await flush();
  assert.equal(children.length,2);
  owner.webContents.emit('render-process-gone');
  blur.setEnabled(false);
  owner.webContents.emit('did-finish-load');
  await flush();
  assert.equal(children.length,2);
  assert.deepEqual(failures,[]);
});
