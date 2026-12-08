const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {createDatabaseTools}=require('../src/database-tools.cjs');

function fixture(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'mediation database '));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const primary=path.join(directory,'ssd');
  fs.mkdirSync(primary);
  fs.writeFileSync(path.join(primary,'psql-musicbrainz.ps1'),'');
  const db=new DatabaseSync(path.join(directory,'library.sqlite'));
  try{db.exec(fs.readFileSync(path.join(__dirname,'../backend/src/schema.sql'),'utf8'));}
  finally{db.close();}
  return {directory,primary,archive:null,probe:async()=>true};
}
const states=snapshot=>Object.fromEntries(snapshot.databases.map(db=>[db.id,db.state]));

test('database checks distinguish online, missing, invalid and refused connections without creating files',async t=>{
  const options=fixture(t);
  const archive=path.join(options.directory,'hdd');fs.mkdirSync(archive);
  fs.writeFileSync(path.join(archive,'psql-musicbrainz.ps1'),'');
  fs.writeFileSync(path.join(options.directory,'spotify-matches.sqlite'),'invalid');
  const tools=createDatabaseTools({...options,archive,probe:async dir=>{
    if(dir===archive)throw new Error('Connection refused');
    return true;
  }});
  assert.deepEqual(states(await tools.status()),{primary:'online',archive:'offline',library:'online',catalog:'missing',spotify:'error'});
  assert.equal(fs.existsSync(path.join(options.directory,'lastfm-catalog.sqlite')),false);
  assert.equal((await tools.start('library','check')).phase,'done');
});

test('matching creates a missing catalog, resumes, and runs real edition and link updates on a disposable library',async t=>{
  const events=[];
  let changes=0;
  const tools=createDatabaseTools({...fixture(t),changed:job=>events.push(job),catalogChanged:()=>changes++});
  for(const action of ['match','match','editions','links']){
    assert.equal((await tools.start('catalog',action)).phase,'done');
  }
  assert.equal(states(await tools.status()).catalog,'online');
  assert.equal(changes,4);
  assert.ok(events.some(job=>job.message==='Catalog progress 0/0'));
});

test('only predefined jobs run, one at a time, and the server is queried after startup',async t=>{
  const options=fixture(t);
  let finish,launched,online=false;
  const invoked=new Promise(resolve=>launched=resolve);
  const calls=[];
  const tools=createDatabaseTools({...options,probe:async()=>online,run:async(exe,args,settings)=>{
    calls.push({exe,args,settings});launched();
    await new Promise(resolve=>finish=resolve);online=true;
  }});
  await assert.rejects(tools.start('catalog','constructor'),/Unknown/);
  await assert.rejects(tools.start('catalog',['match']),/Unknown/);
  await assert.rejects(tools.start('catalog','match'),/MusicBrainz/);
  assert.deepEqual(calls,[]);
  const starting=tools.start('primary','start');
  await invoked;
  await assert.rejects(tools.start('catalog','match'),/running/);
  assert.equal((await tools.status()).job.phase,'running');
  assert.equal(calls[0].exe,'pwsh.exe');
  assert.equal(calls[0].args.at(-1),path.join(options.primary,'start-postgres.ps1'));
  finish();assert.equal((await starting).phase,'done');
  assert.equal(states(await tools.status()).primary,'online');
});

test('Windows startup and health checks invoke the chosen installation scripts', {skip:process.platform!=='win32'},async t=>{
  const options=fixture(t);
  const marker="(Join-Path $PSScriptRoot 'ready')";
  fs.writeFileSync(path.join(options.primary,'start-postgres.ps1'),"Set-Content -LiteralPath "+marker+" -Value ready");
  fs.writeFileSync(path.join(options.primary,'psql-musicbrainz.ps1'),[
    "$sql = [Console]::In.ReadToEnd()",
    "if (!(Test-Path -LiteralPath "+marker+")) { [Console]::Error.WriteLine('Connection refused'); exit 2 }",
    "if ($sql -like '*musicbrainz.artist*' -and $sql -like '*musicbrainz.recording*') { '[true]' }",
  ].join('\n'));
  const tools=createDatabaseTools({...options,probe:undefined});
  assert.equal(states(await tools.status()).primary,'offline');
  assert.equal((await tools.start('primary','start')).phase,'done');
  assert.equal(states(await tools.status()).primary,'online');
  await tools.start('catalog','match');
  assert.equal((await tools.start('catalog','bandcamp')).message,'0 links across 0 artists.');
});
