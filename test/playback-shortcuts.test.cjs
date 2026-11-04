const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const {attachPlaybackShortcut}=require('../src/playback-shortcuts.cjs');

function fixture(t){
  const dom=new JSDOM('<button>Button</button><input><textarea></textarea><select><option>Option</option></select><code tabindex="0">Code</code><div contenteditable="true" tabindex="0"><span>Text</span></div>',{runScripts:'outside-only'});
  const {window}=dom;let toggles=0;
  window.eval(fs.readFileSync(path.join(__dirname,'../src/playback-shortcuts.js'),'utf8'));
  const release=window.bindPlaybackSpace(window.document,()=>toggles++);
  t.after(()=>{release();window.close();});
  return {window,document:window.document,release,get toggles(){return toggles;},
    key(target,type='keydown',options={}){
      const event=new window.KeyboardEvent(type,{key:' ',code:'Space',bubbles:true,cancelable:true,composed:true,...options});
      target.dispatchEvent(event);return event;
    }};
}

test('Space owns both key edges over buttons and toggles once per press',t=>{
  const f=fixture(t),button=f.document.querySelector('button');button.focus();
  assert.equal(f.key(button).defaultPrevented,true);assert.equal(f.toggles,1);
  assert.equal(f.key(button,'keydown',{repeat:true}).defaultPrevented,true);assert.equal(f.toggles,1);
  assert.equal(f.key(button,'keyup').defaultPrevented,true);assert.equal(f.toggles,1);
  button.blur();f.key(f.document.body);assert.equal(f.toggles,2);
});

test('inputs, textareas, selects, code and nested editable content retain their keyboard events',t=>{
  const f=fixture(t);
  for(const target of f.document.querySelectorAll('input, textarea, select, code, [contenteditable]')){
    target.focus();assert.equal(f.key(target).defaultPrevented,false);
  }
  const nested=f.document.querySelector('[contenteditable] span');
  assert.equal(f.key(nested).defaultPrevented,false);assert.equal(f.toggles,0);
  const host=f.document.createElement('div');f.document.body.append(host);
  const shadow=host.attachShadow({mode:'open'}),input=f.document.createElement('input');shadow.append(input);input.focus();
  assert.equal(f.key(input).defaultPrevented,false);assert.equal(f.toggles,0,'shadow-root fields are also protected');
});

test('composition, modifiers, consumed events and destroyed listeners never trigger playback',t=>{
  const f=fixture(t),body=f.document.body;
  for(const option of ['isComposing','ctrlKey','altKey','metaKey','shiftKey']){
    assert.equal(f.key(body,'keydown',{[option]:true}).defaultPrevented,false);
  }
  body.addEventListener('keydown',event=>event.preventDefault(),{once:true});f.key(body);assert.equal(f.toggles,0);
  f.release();f.key(body);assert.equal(f.toggles,0);
});

test('tool-window playback requests reject iframe senders',()=>{
  let handler,toggles=0;
  const contents={mainFrame:{},ipc:{handle(channel,fn){assert.equal(channel,'player:shortcut');handler=fn;}}};
  attachPlaybackShortcut(contents,()=>toggles++);
  assert.throws(()=>handler({senderFrame:{}}),/Untrusted playback shortcut/);assert.equal(toggles,0);
  assert.deepEqual(handler({senderFrame:contents.mainFrame}),{handled:true});assert.equal(toggles,1);
});

test('button focus indicators follow Tab navigation without treating playback Space as navigation',t=>{
  const f=fixture(t),root=f.document.documentElement,button=f.document.querySelector('button');
  const release=f.window.bindButtonFocusNavigation(f.document);t.after(release);
  button.focus();f.key(button);assert.equal(root.dataset.focusNavigation,'pointer');
  f.key(button,'keydown',{key:'Tab',code:'Tab',shiftKey:true});assert.equal(root.dataset.focusNavigation,'keyboard');
  f.key(button);assert.equal(root.dataset.focusNavigation,'keyboard','Space retains focus indication after keyboard navigation');
  button.dispatchEvent(new f.window.Event('pointerdown',{bubbles:true}));assert.equal(root.dataset.focusNavigation,'pointer');
  f.key(button,'keydown',{key:'Tab',code:'Tab',ctrlKey:true});assert.equal(root.dataset.focusNavigation,'pointer');
  release();assert.equal(root.hasAttribute('data-focus-navigation'),false);
});
