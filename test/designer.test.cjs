const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');

function fixture(t){
  const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../src/designer.html'),'utf8'),{runScripts:'outside-only'});
  t.after(()=>dom.window.close());
  const {window}=dom,timers=new Map();let next=0;
  window.setTimeout=(fn,delay)=>{const id=++next;timers.set(id,{fn,delay});return id;};
  window.clearTimeout=id=>timers.delete(id);
  window.eval(fs.readFileSync(path.join(__dirname,'../src/playback-shortcuts.js'),'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname,'../src/designer.js'),'utf8'));
  return {window,preview:window.document.getElementById('preview'),timers,
    edit(id,text){const editor=window.document.getElementById(id);editor.textContent=text;editor.dispatchEvent(new window.Event('input'));},
    flush(){for(const [id,{fn}] of timers){timers.delete(id);fn();}}};
}

test('the preview combines HTML, CSS and JavaScript after a short editing debounce',t=>{
  const f=fixture(t),initial=f.preview.srcdoc;
  f.edit('html','<button id="demo">Before</button>');
  f.edit('css','#demo { color: rgb(12, 34, 56); }');
  f.edit('js','document.getElementById("demo").textContent="After";');
  assert.equal(f.preview.srcdoc,initial,'typing does not reload the iframe for each keystroke');
  assert.equal(f.timers.size,1);assert.equal([...f.timers.values()][0].delay,150);
  f.flush();
  const rendered=new JSDOM(f.preview.srcdoc,{runScripts:'dangerously'});t.after(()=>rendered.window.close());
  const button=rendered.window.document.getElementById('demo');
  assert.equal(button.textContent,'After','the JS runs after the HTML has been created');
  assert.equal(rendered.window.getComputedStyle(button).color,'rgb(12, 34, 56)');
  assert.ok(f.preview.srcdoc.startsWith('<!doctype html>'));
  assert.equal(f.preview.getAttribute('sandbox'),'allow-scripts','preview code does not share the designer origin');
});

test('full HTML documents and closing-tag literals survive preview generation',t=>{
  const f=fixture(t);
  f.edit('html','<!doctype html><html lang="fr"><head><title>Test document</title></head><body><output id="result"></output></body></html>');
  f.edit('css','#result::before { content: "</style><div id=escaped-style>"; }');
  f.edit('js','document.getElementById("result").textContent="</script><p id=escaped-script>";');
  f.flush();
  const rendered=new JSDOM(f.preview.srcdoc,{runScripts:'dangerously'});t.after(()=>rendered.window.close());
  const doc=rendered.window.document;
  assert.equal(doc.title,'Test document');assert.equal(doc.documentElement.lang,'fr');
  assert.equal(doc.getElementById('result').textContent,'</script><p id=escaped-script>');
  assert.equal(doc.querySelector('#escaped-style, #escaped-script'),null);
  assert.equal(doc.querySelectorAll('script').length,1);assert.equal(doc.querySelectorAll('style').length,1);
});

test('visible editor line breaks are retained and closing the page clears a pending update',t=>{
  const f=fixture(t),editor=f.window.document.getElementById('html');
  editor.innerText='<p>First</p>\n<p>Second</p>';
  editor.dispatchEvent(new f.window.Event('input'));f.flush();
  const doc=new f.window.DOMParser().parseFromString(f.preview.srcdoc,'text/html');
  assert.deepEqual([...doc.querySelectorAll('p')].map(p=>p.textContent),['First','Second']);
  f.edit('css','p { color: red; }');assert.equal(f.timers.size,1);
  f.window.dispatchEvent(new f.window.Event('pagehide'));assert.equal(f.timers.size,0);
});

test('designer and preview Space shortcuts protect editors and only accept messages from the preview',async t=>{
  const f=fixture(t);let toggles=0;f.window.designerPlayback={toggle:async()=>toggles++};
  const key=(win,target)=>target.dispatchEvent(new win.KeyboardEvent('keydown',{key:' ',code:'Space',bubbles:true,cancelable:true}));
  key(f.window,f.window.document.getElementById('editor'));await Promise.resolve();assert.equal(toggles,1);
  key(f.window,f.window.document.getElementById('html'));assert.equal(toggles,1);
  f.window.dispatchEvent(new f.window.MessageEvent('message',{source:f.window,data:{type:'designer:playback-space'}}));
  assert.equal(toggles,1,'other windows cannot request a toggle');
  f.window.dispatchEvent(new f.window.MessageEvent('message',{source:f.preview.contentWindow,data:{type:'designer:playback-space'}}));
  await Promise.resolve();assert.equal(toggles,2);
  f.edit('html','<input><button>Preview button</button>');f.flush();
  const rendered=new JSDOM(f.preview.srcdoc,{runScripts:'dangerously'});t.after(()=>rendered.window.close());
  const messages=[];rendered.window.postMessage=message=>messages.push(message);
  key(rendered.window,rendered.window.document.querySelector('button'));assert.equal(messages.length,1);
  key(rendered.window,rendered.window.document.querySelector('input'));assert.equal(messages.length,1);
});
