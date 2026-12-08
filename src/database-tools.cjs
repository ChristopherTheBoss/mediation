const path=require('node:path');
const fs=require('node:fs');
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');
const {probeMusicBrainz,defaultMusicBrainzDirectory}=require('./musicbrainz-postgres.cjs');

const files={
  library:{name:'Media library',file:'library.sqlite',table:'media'},
  catalog:{name:'Last.fm catalog',file:'lastfm-catalog.sqlite',table:'lastfm_matches'},
  spotify:{name:'Spotify match feedback',file:'spotify-matches.sqlite',table:'feedback'},
};
function sqlite(directory,id,check=false){
  const {DatabaseSync}=require('node:sqlite');
  const {file,table}=files[id],location=path.join(directory,file);
  let db;
  try{
    fs.statSync(location);
    db=new DatabaseSync(location,{readOnly:true,timeout:300});
    db.prepare('SELECT 1 FROM '+table+' LIMIT 1').get();
    if(check&&db.prepare('PRAGMA quick_check(1)').get().quick_check!=='ok')throw new Error('Integrity check found a problem.');
    return {state:'online',detail:file};
  }catch(error){
    if(check)throw error;
    return {state:error.code==='ENOENT'?'missing':'error',detail:error.code==='ENOENT'?file+' has not been created.':file+': '+error.message};
  }finally{db?.close();}
}
if(!isMainThread&&workerData?.databaseTools){
  const {directory,check}=workerData;
  parentPort.postMessage(check?sqlite(directory,check,true):Object.fromEntries(Object.keys(files).map(id=>[id,sqlite(directory,id)])));
}
function sqliteWorker(directory,check){
  return new Promise((resolve,reject)=>{
    const worker=new Worker(__filename,{workerData:{databaseTools:true,directory,check}});
    worker.once('message',resolve);worker.once('error',reject);
    worker.once('exit',code=>{if(code)reject(new Error('SQLite check could not finish.'));});
  });
}
const scripts={
  match:{
    label:'Match new scrobbles',file:'match-musicbrainz.cjs',
    args:({server,library,catalog})=>[server,'--lastfm-history',library,'--lastfm-catalog',catalog,'--resume'],
    summary:result=>result.saved+' distinct scrobble entries in the catalog.',
  },
  editions:{
    label:'Update default editions',file:'match-musicbrainz.cjs',
    args:({server,catalog})=>[server,'--default-editions-only','--lastfm-catalog',catalog],
    summary:result=>result.defaultEditions+' default editions updated.',
  },
  links:{
    label:'Refresh Spotify links',file:'match-musicbrainz.cjs',
    args:({server,catalog})=>[server,'--spotify-links-only','--lastfm-catalog',catalog],
    summary:result=>result.spotifyLinks+' Spotify links found.',
  },
  bandcamp:{
    label:'Import Bandcamp links',file:'import-artist-bandcamp.cjs',
    args:({server,catalog})=>[server,catalog],
    summary:result=>result.links+' links across '+result.artistsWithBandcamp+' artists.',
  },
};
// Never accept a command, SQL statement, database path, or arguments from the renderer.
function execute(exe,args,options,progress){
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,args,{windowsHide:true,stdio:['ignore','pipe','pipe'],...options});
    let out='',err='';
    child.stdout.setEncoding('utf8');child.stdout.on('data',s=>out=(out+s).slice(-4096));
    createInterface({input:child.stderr}).on('line',line=>{
      err=line.slice(-600);
      if(/^Catalog progress \d+\/\d+$/.test(line))progress?.(line);
    });
    child.once('error',reject);
    child.once('close',code=>{
      if(code!==0){reject(new Error(/locked|busy/i.test(err)?'Database is busy. Retry after the current operation.':
        'Command failed ('+code+'). Check database status and the PostgreSQL log.'));return;}
      resolve(out);
    });
  });
}
function createDatabaseTools({directory,primary=defaultMusicBrainzDirectory(),
  archive=process.env.MUMEDIA_MUSICBRAINZ_ARCHIVE_DIR||'H:/mediation/music',
  probe=probeMusicBrainz,readSqlite=sqliteWorker,run=execute,changed=()=>{},catalogChanged=()=>{}}){
  const pg=path.resolve(primary),clusters={primary:pg};
  if(archive&&path.relative(pg,path.resolve(archive)))clusters.archive=path.resolve(archive);
  const scriptsDir=path.resolve(__dirname,'../scripts');
  const inputs={server:pg,library:path.join(directory,files.library.file),catalog:path.join(directory,files.catalog.file)};
  let job=null,checking=null,controller;
  function publish(phase,label,message){
    // A probe begun before a job finished may describe the old server or catalog.
    if(phase!=='running')checking=null;
    job={phase,label,message};
    changed(job);
  }
  async function postgres(id,dir){
    const location=dir;
    const status={id,name:id==='primary'?'MusicBrainz · used for matching':'MusicBrainz · archive',kind:'PostgreSQL',location};
    try{
      await fs.promises.access(path.join(dir,'psql-musicbrainz.ps1'));
    }catch(e){return {...status,state:e.code==='ENOENT'?'missing':'error',detail:'Connection script or drive unavailable.'};}
    try{
      const ready=await probe(dir);
      return {...status,state:ready?'online':'error',detail:ready?'Connected to the MusicBrainz schema.':'Connected, but the MusicBrainz schema is missing.'};
    }catch(e){
      if(/authentication|password/i.test(e.message))return {...status,state:'error',detail:'Check the local database credentials.'};
      if(/connection refused|actively refused|server is not running|10061/i.test(e.message)){
        return {...status,state:'offline',detail:'Server is not accepting connections.'};
      }
      return {...status,state:'error',detail:'Database query failed or timed out. Check the connection script and PostgreSQL log.'};
    }
  }
  async function databases(){
    const localRead=readSqlite(directory).catch(()=>Object.fromEntries(Object.keys(files).map(id=>
      [id,{state:'error',detail:'Could not open the SQLite status worker.'}])));
    const [local,...servers]=await Promise.all([localRead,...Object.entries(clusters).map(([id,dir])=>postgres(id,dir))]);
    return [...servers,...Object.entries(files).map(([id,{name,file}])=>({id,name,kind:'SQLite',location:path.join(directory,file),...local[id]}))];
  }
  async function status(){
    const pending=checking??=databases();
    try{return {databases:await pending,job};}
    finally{if(checking===pending)checking=null;}
  }
  async function start(id,action){
    if(typeof id!=='string'||typeof action!=='string')throw new Error('Unknown database action.');
    if(job?.phase==='running')throw new Error('Another database operation is running.');
    const cluster=Object.hasOwn(clusters,id),local=Object.hasOwn(files,id);
    const lifecycle=cluster&&action==='start',check=local&&action==='check';
    const task=id==='catalog'&&Object.hasOwn(scripts,action)?scripts[action]:null;
    if(!lifecycle&&!check&&!task)throw new Error('Unknown database action.');
    const label=task?.label??(check?'Check '+files[id].name:'Start MusicBrainz ('+id+')');
    controller=new AbortController();
    const signal=controller.signal;
    publish('running',label,'Working…');
    let catalogTouched=false;
    try{
      let message;
      if(lifecycle){
        const dir=clusters[id];
        await run('pwsh.exe',['-NoProfile','-NonInteractive','-File',path.join(dir,'start-postgres.ps1')],{cwd:dir,signal,timeout:130000});
        if((await postgres(id,dir)).state!=='online')throw new Error('Start finished, but the MusicBrainz query still fails.');
        message='Database is online.';
      }else if(check){
        await readSqlite(directory,id);message='SQLite integrity check passed.';
      }else{
        const [server,localFiles]=await Promise.all([postgres('primary',pg),readSqlite(directory)]);
        if(server.state!=='online')throw new Error('Check the MusicBrainz server used for matching. '+server.detail);
        if((action==='match'||action==='editions')&&localFiles.library.state!=='online')throw new Error('The media library is unavailable.');
        const creatingCatalog=action==='match'&&localFiles.catalog.state==='missing';
        if(localFiles.catalog.state!=='online'&&!creatingCatalog)throw new Error('A readable Last.fm catalog is required.');
        const args=[path.join(scriptsDir,task.file),...task.args(inputs)];
        catalogTouched=true;
        const out=await run(process.execPath,args,{cwd:path.dirname(scriptsDir),env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},signal},
          progress=>publish('running',label,progress));
        message=task.summary(JSON.parse(out));
      }
      publish('done',label,message);
    }catch(error){publish('error',label,error.message);throw error;}
    finally{
      controller=null;
      // The matcher commits each batch, including batches completed before a later failure.
      if(catalogTouched&&!signal.aborted)catalogChanged();
    }
    return job;
  }
  return {status,start,close(){controller?.abort();}};
}
module.exports={createDatabaseTools};
