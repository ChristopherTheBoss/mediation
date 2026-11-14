const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {JSDOM}=require('jsdom');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const details={tags:{title:'Original',artist:'Artist',trackNumber:2,year:2004},sha256:'a'.repeat(64),writable:true,saveUndoPatch:false,undoPatches:[]};
function fixture(t,api){
  const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),{runScripts:'outside-only',url:'https://mumedia.local/'});t.after(()=>dom.window.close());
  const w=dom.window,dialog=w.document.querySelector('#tag-editor');dialog.showModal=()=>dialog.setAttribute('open','');dialog.close=()=>dialog.removeAttribute('open');
  w.eval(fs.readFileSync(path.join(__dirname,'../src/tag-artwork.js'),'utf8'));
  w.eval(fs.readFileSync(path.join(__dirname,'../src/tag-editor.js'),'utf8'));const saved=[],notices=[];
  const controller=w.createTagEditor({dialog,api,onSaved:(...args)=>saved.push(args),notice:message=>notices.push(message)});t.after(()=>controller.destroy());
  return {w,dialog,controller,saved,notices,find:id=>w.document.getElementById('tag-editor-'+id),input:field=>dialog.querySelector('[data-tag="'+field+'"]'),item:{id:'song',kind:'music',path:'C:\\Music\\song.flac'}};
}

test('the tag form reads existing values and submits an explicit undo choice without toggling playback',async t=>{
  const calls=[];const f=fixture(t,{readTags:async()=>structuredClone(details),saveTags:async value=>{calls.push(value);return {items:[],edit:{changed:true,undoPatch:{id:'patch'}}};}});
  await f.controller.open(f.item);assert.equal(f.dialog.open,true);assert.equal(f.input('title').value,'Original');assert.equal(f.find('restore').disabled,true);assert.equal(f.find('undo').checked,false);
  f.input('title').value='Edited';f.find('undo').checked=true;f.find('form').dispatchEvent(new f.w.Event('submit',{bubbles:true,cancelable:true}));
  assert.equal(f.find('save').disabled,true);assert.equal(f.find('close').disabled,true);await flush();
  assert.equal(calls.length,1);assert.equal(calls[0].id,'song');assert.equal(calls[0].expectedSha256,details.sha256);assert.equal(calls[0].saveUndoPatch,true);assert.equal(calls[0].tags.title,'Edited');assert.equal(calls[0].tags.trackNumber,2);assert.equal(calls[0].tags.genre,null);
  assert.equal(f.dialog.open,false);assert.equal(f.saved.length,1);assert.match(f.notices[0],/verified undo patch/);
});

test('errors leave entered values intact and loading a closed editor cannot resurrect it',async t=>{
  const f=fixture(t,{readTags:async()=>structuredClone(details),saveTags:async()=>{throw new Error('The file changed externally');}});
  await f.controller.open(f.item);f.input('title').value='Keep my edit';f.find('form').dispatchEvent(new f.w.Event('submit',{cancelable:true}));await flush();
  assert.equal(f.dialog.open,true);assert.equal(f.input('title').value,'Keep my edit');assert.match(f.find('error').textContent,/changed externally/);assert.equal(f.find('save').disabled,false);
  f.find('close').click();let resolve;const delayed=fixture(t,{readTags:()=>new Promise(done=>resolve=done)});const opening=delayed.controller.open(delayed.item);delayed.find('close').click();resolve(structuredClone(details));await opening;assert.equal(delayed.dialog.open,false);
});

test('restore selects a matching binary patch, verifies through the API, and reloads the restored tags',async t=>{
  let reads=0;const calls=[];const f=fixture(t,{readTags:async()=>({...structuredClone(details),tags:{title:++reads===1?'Edited':'Original'},saveUndoPatch:true,undoPatches:reads===1?[{id:'patch',createdAt:1,originalName:'song.flac',originalSha256:'b'.repeat(64)}]:[]}),restoreTags:async value=>{calls.push(value);return {items:[]};}});
  await f.controller.open(f.item);assert.equal(f.find('undo').checked,true);assert.equal(f.find('restore').disabled,false);f.find('restore').click();await flush();await flush();
  assert.equal(calls[0].patchId,'patch');assert.equal(calls[0].expectedSha256,details.sha256);assert.equal(f.input('title').value,'Original');assert.equal(f.find('restore').disabled,true);assert.equal(f.saved.length,1);
});

test('read-only or unsupported files cannot be saved',async t=>{
  const f=fixture(t,{readTags:async()=>({...structuredClone(details),writable:false}),saveTags:async()=>assert.fail('must not write')});await f.controller.open(f.item);
  assert.equal(f.find('fields').disabled,true);assert.equal(f.find('save').disabled,true);f.find('form').dispatchEvent(new f.w.Event('submit',{cancelable:true}));await flush();assert.equal(f.saved.length,0);
});

test('video tags use container fields and leave music-only tags and artwork out of the edit',async t=>{
  const calls=[];
  const f=fixture(t,{
    readTags:async()=>({...structuredClone(details),tags:{title:'Film',description:'Synopsis',album:'Keep this'}}),
    saveTags:async edit=>{calls.push(edit);return {items:[]};},
    analyzeEmbeddedArtwork:async()=>assert.fail('music artwork should not run for videos'),
  });
  await f.controller.open({id:'movie',kind:'video',path:'C:\\Videos\\movie.mp4'});
  assert.equal(f.input('description').value,'Synopsis');
  assert.equal(f.input('album').closest('label').hidden,true);
  assert.equal(f.find('artwork').hidden,true);
  f.input('description').value='Updated synopsis';
  f.find('form').dispatchEvent(new f.w.Event('submit',{cancelable:true}));
  await flush();
  assert.equal(calls[0].tags.description,'Updated synopsis');
  assert.equal('album' in calls[0].tags,false);
  assert.equal('trackNumber' in calls[0].tags,false);
});
