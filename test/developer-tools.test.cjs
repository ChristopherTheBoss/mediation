const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {attachDeveloperTools}=require('../src/developer-tools.cjs');
function fixture(){
  let enabled=false,dead=false,opened=false;
  const contents=new EventEmitter(),opens=[];
  contents.isDestroyed=()=>dead;
  contents.isDevToolsOpened=()=>opened;
  contents.devToolsWebContents=null;
  contents.openDevTools=options=>{
    opens.push(options);
    if(opened)return;
    opened=true;
    const tools=new EventEmitter();
    tools.isDestroyed=()=>false;tools.focusCalls=0;tools.focus=()=>tools.focusCalls++;
    contents.devToolsWebContents=tools;contents.emit('devtools-opened');
  };
  const controller=attachDeveloperTools(contents,()=>enabled);
  return {contents,controller,opens,enable:value=>enabled=value,
    key(target=contents,options={}){
      let prevented=false;
      target.emit('before-input-event',{preventDefault(){prevented=true;}},{key:'F12',type:'keyDown',...options});
      return prevented;
    },
    close(){opened=false;contents.emit('devtools-closed');contents.devToolsWebContents=null;},
    destroy(){dead=true;contents.emit('destroyed');}
  };
}
test('F12 follows the current developer-mode setting and ignores repeated keydown',()=>{
  const f=fixture();
  assert.equal(f.key(),false);assert.equal(f.opens.length,0);
  f.enable(true);assert.equal(f.key(),true);
  assert.deepEqual(f.opens,[{mode:'detach',activate:true}]);
  assert.equal(f.contents.devToolsWebContents.focusCalls,1);
  assert.equal(f.key(undefined,{isAutoRepeat:true}),true);
  assert.equal(f.key(undefined,{type:'keyUp'}),true);
  assert.equal(f.opens.length,1);
  f.enable(false);assert.equal(f.key(),false);assert.equal(f.opens.length,1);
});
test('existing DevTools are focused from the app and remain open on F12 in the frontend',()=>{
  const f=fixture();f.enable(true);f.key();
  const frontend=f.contents.devToolsWebContents;
  f.key();assert.equal(f.contents.devToolsWebContents,frontend);
  assert.equal(frontend.focusCalls,2);
  assert.equal(f.key(frontend),true);
  assert.equal(f.contents.devToolsWebContents,frontend);
  assert.equal(frontend.focusCalls,3);
  f.enable(false);
  assert.deepEqual(f.controller.open(),{open:true},'the explicit Settings action still works');
  assert.equal(frontend.focusCalls,4);
});
test('modified F12 and unrelated keys retain their normal behavior',()=>{
  const f=fixture();f.enable(true);
  for(const options of [{control:true},{alt:true},{meta:true},{shift:true},{key:'F11'},{key:'a'}])assert.equal(f.key(undefined,options),false);
  assert.equal(f.opens.length,0);
});
test('frontend hooks are replaced on reopen and removed on destruction',()=>{
  const f=fixture();f.enable(true);f.key();
  const first=f.contents.devToolsWebContents;
  assert.equal(first.listenerCount('before-input-event'),1);
  f.close();assert.equal(first.listenerCount('before-input-event'),0);
  f.key();const second=f.contents.devToolsWebContents;
  assert.notEqual(second,first);assert.equal(second.listenerCount('before-input-event'),1);
  f.destroy();
  assert.equal(second.listenerCount('before-input-event'),0);
  assert.equal(f.contents.listenerCount('before-input-event'),0);
  assert.deepEqual(f.controller.open(),{open:false});
  f.controller.dispose();
});
