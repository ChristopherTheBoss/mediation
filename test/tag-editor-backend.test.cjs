const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {spawn,spawnSync}=require('node:child_process');
const {fixture}=require('./helpers/backend.cjs');

test('the real backend writes tags, emits a verified patch, and restores exact bytes while monitoring the folder',async t=>{
  const f=fixture(t),source=path.join(f.media,'song.flac'),original=fs.readFileSync(path.join(__dirname,'fixtures/tagged-track.flac'));fs.writeFileSync(source,original);
  const {backend}=await f.open({watchFolders:process.platform==='win32'});const library=await backend.call('folders.add',{folders:[f.media]}),id=library.items[0].id;
  assert.deepEqual(await backend.call('artwork.inspect',{id}),[]);await assert.rejects(backend.call('artwork.inspect',{id:'missing'}),/Unknown music/);
  const details=await backend.call('metadata.read',{id});const result=await backend.call('metadata.save',{id,expectedSha256:details.sha256,tags:{...details.tags,title:'Manual edit over the process protocol'},saveUndoPatch:true});
  assert.equal(result.items.length,1);assert.equal(result.items[0].title,'Manual edit over the process protocol');assert.ok(result.edit.undoPatch.id);assert.equal(result.artworkChanged,true);
  assert.equal(result.items[0].tagging.status,'current');assert.equal(result.items[0].tagging.stamp.engineVersion,'0.2.0');assert.equal(result.items[0].tagging.stamp.sha256,require('node:crypto').createHash('sha256').update(fs.readFileSync(source)).digest('hex'));
  const edited=await backend.call('metadata.read',{id});assert.equal(edited.undoPatches.length,1);
  await backend.call('metadata.restore',{id,expectedSha256:edited.sha256,patchId:edited.undoPatches[0].id});assert.deepEqual(fs.readFileSync(source),original);
  await assert.rejects(backend.call('metadata.read',{id:'missing'}),/Unknown media/);
  await assert.rejects(backend.call('metadata.save',{id,expectedSha256:details.sha256,tags:details.tags,saveUndoPatch:false,path:'outside'}),/unknown field/);
});

test('MKV editing preserves media packets, chapters, attachments and unrelated tags',async t=>{
  const portable=path.resolve(__dirname,'../native/mkvtoolnix');
  const env={...process.env};
  const pathKey=Object.keys(env).find(key=>key.toLowerCase()==='path')||'PATH';
  env[pathKey]=portable+path.delimiter+(env[pathKey]||'');
  for(const [tool,flag] of [['ffmpeg','-version'],['ffprobe','-version'],['mkvextract','--version'],['mkvpropedit','--version']]){
    if(spawnSync(tool,[flag],{env,windowsHide:true}).status!==0)return t.skip(tool+' is unavailable');
  }
  const f=fixture(t),source=path.join(f.media,'movie.mkv');
  const metadata=path.join(f.root,'chapters.ffmeta'),subtitle=path.join(f.root,'subtitles.srt'),attachment=path.join(f.root,'notes.txt');
  fs.writeFileSync(metadata,';FFMETADATA1\ntitle=Original film\nartist=Original artist\nCUSTOM_METADATA=Retain this value\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=1000\ntitle=Opening\n');
  fs.writeFileSync(subtitle,'1\n00:00:00,000 --> 00:00:01,000\nOriginal subtitle\n');
  fs.writeFileSync(attachment,'Original attachment');
  const run=(tool,args)=>{
    const result=spawnSync(tool,args,{env,windowsHide:true,encoding:'utf8'});
    assert.equal(result.status,0,result.stderr||result.error?.message);
    return result.stdout;
  };
  run('ffmpeg',['-v','error','-i',path.join(__dirname,'fixtures/tagged-video.mp4'),'-f','ffmetadata','-i',metadata,'-i',subtitle,
    '-map','0','-map','2:s','-map_metadata','1','-map_chapters','1','-c','copy','-attach',attachment,'-metadata:s:t:0','mimetype=text/plain',source]);
  const content=()=>JSON.parse(run('ffprobe',['-v','error','-show_packets','-show_streams','-show_chapters','-show_data_hash','sha256',
    '-show_entries','packet=stream_index,pts,dts,duration,data_hash:stream=index,codec_name,codec_type,extradata_hash:stream_tags:chapter','-of','json',source]));
  const original=fs.readFileSync(source),originalContent=content();
  const {backend}=await f.open({spawnProcess:(exe,args,options)=>spawn(exe,args,{...options,env})});
  const library=await backend.call('folders.add',{folders:[f.media]}),id=library.items[0].id;
  assert.equal(library.items[0].title,'Original film');
  assert.ok(library.items[0].duration>1);
  const details=await backend.call('metadata.read',{id});
  assert.equal(details.writable,true,details.writeUnavailable);
  const saved=await backend.call('metadata.save',{id,expectedSha256:details.sha256,saveUndoPatch:true,
    tags:{title:'New film & É',artist:'New artist',genre:'Drama',year:2026,comment:'Some notes',description:'A synopsis'}});
  assert.equal(saved.items[0].title,'New film & É');
  assert.equal(saved.items[0].tags.description,'A synopsis');
  assert.equal(saved.items[0].tags.year,2026);
  assert.deepEqual(content(),originalContent);
  const format=JSON.parse(run('ffprobe',['-v','error','-show_entries','format_tags','-of','json',source]));
  assert.equal(format.format.tags.CUSTOM_METADATA,'Retain this value');
  const edited=await backend.call('metadata.read',{id});
  const cleared=await backend.call('metadata.save',{id,expectedSha256:edited.sha256,saveUndoPatch:true,
    tags:{...edited.tags,title:null,comment:null,year:null}});
  assert.equal(cleared.items[0].title,'movie');
  assert.equal(cleared.items[0].tags.comment,undefined);
  assert.equal(cleared.items[0].tags.year,undefined);
  const withoutTitle=await backend.call('metadata.read',{id});
  await backend.call('metadata.restore',{id,expectedSha256:withoutTitle.sha256,patchId:cleared.edit.undoPatch.id});
  await backend.call('metadata.restore',{id,expectedSha256:edited.sha256,patchId:saved.edit.undoPatch.id});
  assert.deepEqual(fs.readFileSync(source),original);
});
