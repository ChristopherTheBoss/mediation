const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {JSDOM}=require('jsdom');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const songs=[{id:'a',kind:'music',title:'First',path:'C:\\Music\\first.flac',tags:{title:'First',artist:'One',trackNumber:1},tagging:{status:'untracked',engineVersion:'0.2.0'}},{id:'b',kind:'music',title:'Second',path:'C:\\Music\\second.flac',tags:{title:'Second',artist:'Two',trackNumber:2},tagging:{status:'outdated',engineVersion:'0.2.0'}}];
function fixture(t,api){
  const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),{runScripts:'outside-only',url:'https://mumedia.local/'});t.after(()=>dom.window.close());
  const w=dom.window,dialog=w.document.querySelector('#batch-tags');dialog.showModal=()=>dialog.setAttribute('open','');dialog.close=()=>{dialog.removeAttribute('open');dialog.dispatchEvent(new w.Event('close'));};
  w.eval(fs.readFileSync(path.join(__dirname,'../src/tag-artwork.js'),'utf8'));
  w.eval(fs.readFileSync(path.join(__dirname,'../src/batch-tag-editor.js'),'utf8'));const saved=[];const controller=w.createBatchTagEditor({dialog,api,onSaved:(...args)=>saved.push(args)});t.after(()=>controller.destroy());
  return {w,dialog,controller,saved,find:id=>w.document.getElementById('batch-tags-'+id),folder:folderPath=>[...dialog.querySelectorAll('.batch-folder-row')].find(row=>row.dataset.folderPath.toLowerCase()===folderPath.toLowerCase()),field:name=>[...dialog.querySelectorAll('label')].find(label=>label.querySelector('input[aria-label="'+name+'"]')),set(name,mode,value){const label=this.field(name),select=label.querySelector('select'),input=label.querySelector('input');select.value=mode;select.dispatchEvent(new w.Event('change'));if(value!==undefined)input.value=value;},submit(){this.find('form').dispatchEvent(new w.Event('submit',{cancelable:true}));}};
}

test('batch edits preserve per-file values and only set or clear explicitly selected fields',async t=>{
  const calls=[];const f=fixture(t,{readTags:async id=>({tags:songs.find(item=>item.id===id).tags,sha256:id,writable:true}),saveTags:async edit=>{calls.push(edit);return {items:[]};}});
  f.controller.open(songs,{saveUndoPatch:true});assert.equal(f.field('Title').querySelector('input').placeholder,'Mixed values');
  f.set('Album','set','Shared album');f.set('Artist','clear');f.submit();await flush();await flush();
  assert.equal(calls.length,2);assert.equal(calls[0].tags.title,'First');assert.equal(calls[1].tags.title,'Second');assert.equal(calls[1].tags.trackNumber,2);
  assert.ok(calls.every(edit=>edit.tags.album==='Shared album'&&edit.tags.artist===null&&edit.saveUndoPatch));assert.equal(f.saved.length,2);assert.equal(f.find('save').disabled,true);
});

test('approving unchanged selections sends current tags and continues after individual failures',async t=>{
  const calls=[];const f=fixture(t,{readTags:async id=>({tags:songs.find(item=>item.id===id).tags,sha256:id,writable:true}),saveTags:async edit=>{calls.push(edit);if(edit.id==='a')throw new Error('Sharing violation');return {items:[]};}});
  f.controller.open(songs);f.submit();await flush();await flush();assert.equal(calls.length,2);assert.equal(calls[0].tags.title,'First');
  assert.match(f.find('status').textContent,/1 processed, 1 failed/);assert.match(f.find('files').textContent,/Sharing violation/);assert.equal(f.find('count').textContent,'1 of 2 files selected');
  assert.equal(f.find('save').disabled,false);
});

test('setting a whitespace-only value cannot silently clear tags across a batch',async t=>{
  const f=fixture(t,{readTags:async()=>assert.fail('invalid form must not read or write')});f.controller.open(songs);f.set('Title','set','   ');f.submit();await flush();
  assert.match(f.field('Title').querySelector('input').validationMessage,/choose Clear/);assert.equal(f.find('save').disabled,false);
});

test('stop waits for the current save and does not write the next file',async t=>{
  let finish;const calls=[];const f=fixture(t,{readTags:async id=>({tags:{title:id},sha256:id,writable:true}),saveTags:edit=>{calls.push(edit);return new Promise(resolve=>finish=resolve);}});
  f.controller.open(songs);f.submit();await flush();assert.equal(calls.length,1);assert.equal(f.find('close').disabled,true);
  assert.equal(f.find('folders').querySelector('input').disabled,true);
  f.find('stop').click();finish({items:[]});await flush();await flush();assert.equal(calls.length,1);assert.match(f.find('status').textContent,/stopped/);assert.equal(f.find('close').disabled,false);
  assert.equal(f.find('folders').querySelector('input').disabled,false);assert.equal(f.find('folders').querySelector('input').indeterminate,true);
});

test('automatic review waits for another dialog and does not repeatedly reopen dismissed candidates',async t=>{
  const f=fixture(t,{}),other=f.w.document.querySelector('#tag-editor');other.setAttribute('open','');
  f.controller.consider([...songs,{id:'current',kind:'music',tagging:{status:'current'}}]);await delay(350);assert.equal(f.dialog.open,false);
  other.removeAttribute('open');other.dispatchEvent(new f.w.Event('close'));await delay(350);assert.equal(f.dialog.open,true);assert.equal(f.find('files').children.length,2);
  f.find('close').click();f.controller.consider(songs);await delay(350);assert.equal(f.dialog.open,false);
  f.controller.consider([...songs,{...songs[0],id:'new'}]);await delay(350);assert.equal(f.dialog.open,true);assert.equal(f.find('files').children.length,1);
});

test('large batches paginate the list and selections apply only to checked files',async t=>{
  const calls=[];const f=fixture(t,{readTags:async id=>({tags:{title:id},sha256:id,writable:true}),saveTags:async edit=>{calls.push(edit);return {};}});
  const many=Array.from({length:105},(_,i)=>({...songs[0],id:String(i)}));f.controller.open(many);assert.equal(f.find('files').children.length,100);
  f.find('all').click();assert.equal(f.find('save').disabled,true);f.find('next').click();assert.equal(f.find('files').children.length,5);
  f.find('files').querySelector('input').click();f.submit();await flush();await flush();assert.equal(calls.length,1);assert.equal(calls[0].id,'100');
});

test('folder selection includes nested discs, updates partial parents, and can isolate a subtree for saving',async t=>{
  const paths=['C:\\Music\\Artist\\Album\\Disc 1\\1.flac','C:\\Music\\Artist\\Album\\Disc 1\\2.flac','C:\\Music\\Artist\\Album\\Disc 2\\1.flac','C:\\Music\\Other\\Album\\1.flac'];
  const tracks=paths.map((path,i)=>({...songs[0],id:String(i),path})),calls=[];
  const f=fixture(t,{readTags:async id=>({tags:{title:id,trackNumber:Number(id)+1},sha256:id,writable:true}),saveTags:async edit=>{calls.push(edit);return {};}});
  f.controller.open(tracks);f.find('all').click();f.folder('C:\\Music\\Artist').querySelector('input').click();
  assert.equal(f.find('count').textContent,'3 of 4 files selected');assert.equal(f.folder('C:\\Music').querySelector('input').indeterminate,true);assert.equal(f.folder('C:\\Music\\Artist').querySelector('input').checked,true);
  f.folder('C:\\Music\\Artist').querySelector('.batch-folder-name').click();f.folder('C:\\Music\\Artist\\Album').querySelector('.batch-folder-name').click();
  const disc='C:\\Music\\Artist\\Album\\Disc 1';f.folder(disc).querySelector('.batch-folder-name').click();assert.equal(f.find('files').children.length,2);assert.equal(f.find('folder-path').textContent,disc);
  f.find('only-folder').click();assert.equal(f.find('count').textContent,'2 of 4 files selected');assert.equal(f.folder('C:\\Music\\Artist').querySelector('input').indeterminate,true);
  f.submit();await flush();await flush();assert.deepEqual(calls.map(edit=>edit.id),['0','1']);assert.equal(f.folder(disc).querySelector('input').checked,false);
});

test('loading another folder resets tag edits while preserving selections and keyboard focus',t=>{
  const tracks=['C:\\Music\\Artist A\\Album\\1.flac','C:\\Music\\Artist B\\Album\\1.flac'].map((path,i)=>({...songs[0],id:String(i),path}));
  const f=fixture(t,{});f.controller.open(tracks);f.set('Album','set','New album');
  f.folder('C:\\Music\\Artist A').querySelector('.batch-folder-expand').click();assert.ok(f.w.document.activeElement.classList.contains('batch-folder-expand'));
  f.folder('C:\\Music\\Artist A\\Album').querySelector('.batch-folder-name').click();assert.equal(f.find('files').children.length,1);assert.equal(f.find('count').textContent,'2 of 2 files selected');
  f.find('files').querySelector('input').click();assert.equal(f.folder('C:\\Music').querySelector('input').indeterminate,true);assert.equal(f.folder('C:\\Music\\Artist A').querySelector('input').checked,false);
  f.find('all-folders').click();assert.equal(f.find('files').children.length,2);assert.equal(f.find('count').textContent,'1 of 2 files selected');assert.equal(f.field('Album').querySelector('input').value,'');
  assert.equal(f.field('Album').querySelector('select').value,'keep');assert.equal(f.w.document.activeElement,f.find('all-folders'));
});

test('directory groups normalize Windows separators and case without merging similarly named folders, drives, or UNC shares',t=>{
  const f=fixture(t,{}),tracks=['C:\\Music\\Album\\a.flac','c:/music/album/b.flac','C:\\Music\\Album Deluxe\\c.flac','D:\\Music\\Album\\d.flac','\\\\nas\\Music\\Album\\e.flac','\\\\nas\\Archive\\Album\\f.flac','/home/music/Album/g.flac'].map((path,i)=>({...songs[0],id:String(i),path}));
  const tree=f.w.createBatchFolderTree(tracks);
  assert.deepEqual(Array.from(tree.nodes.get('windows:c:/music/album').files,item=>item.id).sort(),['0','1']);
  assert.deepEqual(Array.from(tree.nodes.get('windows:c:/music/album deluxe').files,item=>item.id),['2']);
  assert.deepEqual(Array.from(tree.nodes.get('windows:d:/music/album').files,item=>item.id),['3']);
  assert.deepEqual(Array.from(tree.nodes.get('windows://nas/music/album').files,item=>item.id),['4']);
  assert.deepEqual(Array.from(tree.nodes.get('windows://nas/archive/album').files,item=>item.id),['5']);
  assert.deepEqual(Array.from(tree.nodes.get('local:/home/music/Album').files,item=>item.id),['6']);
  assert.equal(tree.roots.length,5);
});

test('changing folders resets pagination while directory checkboxes cover the whole folder',async t=>{
  const tracks=Array.from({length:105},(_,i)=>({...songs[0],id:String(i),path:'C:\\Music\\Large\\'+i+'.flac'}));tracks.push({...songs[0],id:'small',path:'C:\\Music\\Small\\1.flac'});
  const calls=[],f=fixture(t,{readTags:async id=>({tags:{title:id},sha256:id,writable:true}),saveTags:async edit=>{calls.push(edit);return {};}});
  f.controller.open(tracks);f.find('next').click();f.folder('C:\\Music\\Small').querySelector('.batch-folder-name').click();
  assert.equal(f.find('files').children.length,1);assert.equal(f.find('page').textContent,'1–1 of 1');assert.equal(f.find('next').disabled,true);
  f.find('all').click();f.folder('C:\\Music\\Large').querySelector('input').click();assert.equal(f.find('count').textContent,'105 of 106 files selected');
  f.folder('C:\\Music\\Large').querySelector('.batch-folder-name').click();assert.equal(f.find('files').children.length,100);assert.equal(f.find('next').disabled,false);
  f.find('next').click();assert.equal(f.find('files').children.length,5);assert.ok([...f.find('files').querySelectorAll('input')].every(input=>input.checked));
  f.folder('C:\\Music\\Small').querySelector('.batch-folder-name').click();f.find('only-folder').click();f.submit();await flush();await flush();assert.deepEqual(calls.map(edit=>edit.id),['small']);
});

test('album artist overrides from a saved folder never carry into the next folder',async t=>{
  const tracks=[{...songs[0],path:'C:\\Music\\Compilation\\1.flac',tags:{title:'First',albumArtist:'Original artist'}},{...songs[1],path:'C:\\Music\\Band\\1.flac',tags:{title:'Second',albumArtist:'Cached band'}}];
  const actual={a:{title:'First',albumArtist:'Original artist'},b:{title:'Second',albumArtist:'Actual band',genre:'Rock'}},calls=[];
  const f=fixture(t,{readTags:async id=>({tags:{...actual[id]},sha256:id,writable:true}),saveTags:async edit=>{calls.push(edit);actual[edit.id]={...edit.tags};return {items:tracks.map(item=>({...item,tags:{...actual[item.id]}}))};}});
  f.controller.open(tracks);f.folder('C:\\Music\\Compilation').querySelector('.batch-folder-name').click();f.find('only-folder').click();f.set('Album artist','set','Various');f.submit();await flush();await flush();
  assert.equal(calls[0].tags.albumArtist,'Various');
  f.folder('C:\\Music\\Band').querySelector('.batch-folder-name').click();f.find('only-folder').click();
  assert.equal(f.field('Album artist').querySelector('select').value,'keep');assert.equal(f.field('Album artist').querySelector('input').disabled,true);assert.equal(f.field('Album artist').querySelector('input').value,'Actual band');
  f.submit();await flush();await flush();assert.equal(calls[1].id,'b');assert.equal(calls[1].tags.albumArtist,'Actual band');assert.equal(calls[1].tags.genre,'Rock');
});

test('adding new targets resets Set, Clear, and validation state to the new files existing tags',t=>{
  const tracks=songs.map((item,i)=>({...item,tags:{...item.tags,albumArtist:i?'Second band':'First band',genre:i?'Rock':'Jazz'}}));
  const f=fixture(t,{});f.controller.open(tracks);f.find('all').click();
  const checks=[...f.find('files').querySelectorAll('input')];checks[0].click();f.set('Album artist','set','Various');f.set('Genre','clear');
  const artist=f.field('Album artist').querySelector('input');artist.setCustomValidity('Old validation error');
  checks[1].click();
  assert.equal(f.field('Album artist').querySelector('select').value,'keep');assert.equal(artist.disabled,true);assert.equal(artist.required,false);assert.equal(artist.validationMessage,'');assert.equal(artist.value,'');assert.equal(artist.placeholder,'Mixed values');
  assert.equal(f.field('Genre').querySelector('select').value,'keep');assert.equal(f.field('Genre').querySelector('input').placeholder,'Mixed values');
});

test('reopening the editor for different files clears previous overrides and validation errors',t=>{
  const f=fixture(t,{});f.controller.open([songs[0]]);f.set('Album artist','set','Various');f.set('Genre','clear');f.field('Album artist').querySelector('input').setCustomValidity('Old error');f.find('close').click();
  f.controller.open([{...songs[1],tags:{title:'Different song',albumArtist:'New artist',genre:'Soul'}}]);
  for(const select of f.find('fields').querySelectorAll('select'))assert.equal(select.value,'keep');
  assert.equal(f.field('Album artist').querySelector('input').value,'New artist');assert.equal(f.field('Genre').querySelector('input').value,'Soul');assert.equal(f.field('Album artist').querySelector('input').validationMessage,'');
});

test('library updates refresh Keep previews without replacing an intentional edit for the same files',t=>{
  const f=fixture(t,{});f.controller.open([{...songs[0],tags:{title:'Original title',albumArtist:'Old artist'}}]);f.set('Title','set','My title edit');
  f.controller.consider([{...songs[0],tags:{title:'On disk title',albumArtist:'Current artist',genre:'Folk'}}]);
  assert.equal(f.field('Album artist').querySelector('input').value,'Current artist');assert.equal(f.field('Genre').querySelector('input').value,'Folk');
  assert.equal(f.field('Title').querySelector('select').value,'set');assert.equal(f.field('Title').querySelector('input').value,'My title edit');
});

test('watched folder arrivals share one review and preserve edits',async t=>{
  const f=fixture(t,{});
  f.controller.consider(songs.slice(0,1),{watched:true});
  await delay(400);
  assert.equal(f.dialog.open,false);
  f.controller.consider(songs,{watched:true});
  await delay(1300);
  assert.equal(f.find('count').textContent,'2 of 2 files selected');
  const third={...songs[0],id:'c',path:'C:/Music/third.flac'};
  f.controller.consider([...songs,third],{watched:true});
  assert.equal(f.find('count').textContent,'3 of 3 files selected');
  f.set('Album','set','Draft');
  f.controller.consider([...songs,third,{...third,id:'d',path:'C:/Music/fourth.flac'}],{watched:true});
  assert.equal(f.find('count').textContent,'3 of 4 files selected');
  assert.equal(f.field('Album').querySelector('input').value,'Draft');
  f.find('close').click();
  await delay(1300);
  assert.equal(f.dialog.open,false);
});

test('drop review keeps draft edits and waits for the indexed copies before saving',async t=>{
  const writes=[];
  const f=fixture(t,{readTags:async()=>({writable:true,tags:{},sha256:'copy'}),saveTags:async edit=>{writes.push(edit);return {};}});
  const preview=songs.map(({tagging,...item})=>item);
  f.controller.importProgress({review:preview,message:'Copying'},[]);
  f.set('Album','set','Draft');
  assert.equal(f.find('save').disabled,true);
  f.submit();await flush();assert.equal(writes.length,0);
  f.controller.consider(songs,{watched:true});
  f.controller.importProgress({finished:true,message:'Copied'},songs);
  assert.equal(f.find('save').disabled,false);
  f.submit();await flush();await flush();
  assert.deepEqual(writes.map(edit=>edit.tags.album),['Draft','Draft']);
  f.find('close').click();
  await delay(1250);
  assert.equal(f.dialog.open,false);
});

test('closing a drop preview dismisses the batch through indexing',async t=>{
  const f=fixture(t,{});
  f.controller.importProgress({review:songs.map(({tagging,...item})=>item),message:'Copying'},[]);
  f.find('close').click();
  f.controller.consider(songs);
  f.controller.importProgress({finished:true,message:'Copied'},songs);
  await delay(350);
  assert.equal(f.dialog.open,false);
});
