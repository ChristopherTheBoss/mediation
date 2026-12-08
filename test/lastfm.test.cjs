const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {EventEmitter,once}=require('node:events');
const fs=require('node:fs');
const http=require('node:http');
const path=require('node:path');
const {fixture}=require('./helpers/backend.cjs');

const safeStorage={
  isEncryptionAvailable:()=>true,
  getSelectedStorageBackend:()=>'test',
  encryptString:value=>Buffer.from(Buffer.from(value).toString('base64')),
  decryptString:value=>Buffer.from(value.toString(),'base64').toString(),
};

function deliverCallback(server,url){
  const response=new EventEmitter();
  response.writeHead=status=>{response.status=status;};
  response.end=body=>{response.body=body;response.emit('close');};
  server.emit('request',{method:'GET',headers:{host:url.host},url:url.pathname+url.search},response);
  return response;
}

test('Last.fm approval imports history across pages and retries without duplicating saved listens',{timeout:10000},async t=>{
  const createServer=http.createServer,servers=[];
  t.mock.method(http,'createServer',(...args)=>{
    const server=createServer(...args);
    servers.push(server);
    return server;
  });
  const {createLastFmAccount}=require('../src/lastfm.cjs');
  const f=fixture(t);
  let {backend}=await f.open();
  const apiKey='a'.repeat(32),secret='b'.repeat(32),token='opaque-Approval_Token+/',sessionKey='d'.repeat(32);
  const events=new EventEmitter(),opened=[],historyQueries=[];
  let approved=false,failSecondPage=true;
  const createAccount=(backend,options={})=>createLastFmAccount({
    directory:f.data,safeStorage,backend,
    changed:state=>{if(!state.importing)events.emit('done',state);},
    openExternal:async url=>opened.push(new URL(url)),
    fetch:async url=>{
      const query=url.searchParams,method=query.get('method');
      assert.equal(url.origin,'https://ws.audioscrobbler.com');
      assert.equal(query.get('api_key'),apiKey);
      assert.ok(!url.href.includes(secret));
      if(method==='auth.getToken'||method==='auth.getSession'){
        if(method==='auth.getSession')assert.equal(query.get('token'),token);
        const tokenPart=method==='auth.getSession'?'token'+token:'';
        const signature=createHash('md5').update('api_key'+apiKey+'method'+method+tokenPart+secret).digest('hex');
        assert.equal(query.get('api_sig'),signature);
        const body=method==='auth.getToken'?{token}:approved
          ? {session:{name:'listener',key:sessionKey}}
          : {error:14};
        return Response.json(body);
      }
      assert.equal(method,'user.getRecentTracks');
      assert.equal(query.get('user'),'listener');
      const page=Number(query.get('page'));
      historyQueries.push({page,from:Number(query.get('from')),to:Number(query.get('to'))});
      if(page===2&&failSecondPage)return Response.json({error:16},{status:503});
      const listen={
        name:'A song',mbid:'track-id',date:{uts:String(1002-page)},
        artist:{'#text':'An artist',mbid:'artist-id'},album:{'#text':'An album',mbid:'album-id',id:'2026126'},
        url:'http://www.last.fm/music/An+artist/_/A+song',
      };
      return Response.json({recenttracks:{track:[{'@attr':{nowplaying:'true'},name:'Still playing'},listen],'@attr':{totalPages:'2'}}});
    },
    ...options,
  });
  const lastFm=createAccount(backend);
  assert.equal((await lastFm.status()).configured,false);
  await lastFm.configure(apiKey,secret);
  assert.equal((await lastFm.connect(true)).awaitingApproval,true);
  assert.equal(opened[0].origin,'https://www.last.fm');
  assert.equal(opened[0].searchParams.get('token'),token);
  await assert.rejects(lastFm.finish(),/Approve access/);
  approved=true;
  let completed=once(events,'done',{signal:AbortSignal.timeout(6000)});
  assert.equal((await lastFm.finish()).importing,true);
  const [partial]=await completed;
  assert.equal(partial.history.count,1);
  assert.equal(partial.history.importedThrough,null);
  assert.equal(partial.history.checkpoint.page,1);
  assert.match(partial.message,/returned an error/);

  failSecondPage=false;
  completed=once(events,'done',{signal:AbortSignal.timeout(6000)});
  await lastFm.sync();
  const [success]=await completed;
  assert.deepEqual(historyQueries.map(query=>query.page),[1,2,1,2]);
  assert.ok(historyQueries.every(query=>query.from===0));
  assert.equal(historyQueries[2].to,historyQueries[3].to);
  assert.equal(success.history.count,2);
  assert.equal(success.history.checkpoint,null);
  assert.equal(success.history.importedThrough,historyQueries[2].to);
  assert.equal(success.history.recent[0].trackMbid,'track-id');
  assert.equal(success.history.recent[0].artistMbid,'artist-id');
  assert.equal(success.history.recent[0].albumMbid,'album-id');
  assert.equal(success.history.recent[0].lastfmAlbumId,'2026126');
  assert.equal(success.history.recent[0].lastfmTrackUrl,'https://www.last.fm/music/An+artist/_/A+song');
  assert.ok(!JSON.stringify(success).includes(secret));
  assert.ok(!JSON.stringify(success).includes(sessionKey));
  assert.equal((await backend.call('library.get')).items.length,0);

  await backend.close();
  ({backend}=await f.open());
  const reopened=createAccount(backend);
  assert.equal((await reopened.status()).account,'listener');
  assert.equal((await reopened.status()).history.count,2);
  assert.equal((await reopened.disconnect()).account,null);
  assert.equal((await backend.call('lastfm.history',{account:'LISTENER'})).count,2);

  const windowEvents=[];
  let failToOpen=false;
  const browserAccount=createAccount(backend,{
    prepareApprovalWindow:()=>{
      windowEvents.push('prepare');
      return restore=>windowEvents.push(restore?'restore':'release');
    },
    openExternal:async url=>{
      windowEvents.push('open');
      if(failToOpen)throw new Error('Browser unavailable');
      opened.push(new URL(url));
    },
  });
  t.after(()=>browserAccount.close());
  assert.equal((await browserAccount.connect()).awaitingCallback,true);
  assert.deepEqual(windowEvents,['prepare','open']);
  const authorization=opened.at(-1);
  assert.equal(authorization.searchParams.has('token'),false);
  const callbackUrl=new URL(authorization.searchParams.get('cb'));
  assert.equal(callbackUrl.protocol,'http:');
  assert.equal(callbackUrl.hostname,'127.0.0.1');
  assert.equal(callbackUrl.pathname,'/lastfm/callback');
  const listener=servers.at(-1);
  assert.equal(listener.address().address,'127.0.0.1');
  assert.equal(listener.address().port,Number(callbackUrl.port));
  callbackUrl.searchParams.set('token',token);
  const wrongState=new URL(callbackUrl);
  wrongState.searchParams.set('state','0'.repeat(32));
  assert.equal(deliverCallback(listener,wrongState).status,404);
  assert.equal(deliverCallback(listener,new URL(callbackUrl.href+'&token=duplicate')).status,404);
  assert.deepEqual(windowEvents,['prepare','open']);
  assert.equal((await browserAccount.status()).account,null);

  completed=once(events,'done',{signal:AbortSignal.timeout(6000)});
  const page=deliverCallback(listener,callbackUrl);
  assert.equal(page.status,200);
  assert.match(page.body,/approval received/);
  const [browserSuccess]=await completed;
  assert.deepEqual(windowEvents,['prepare','open','restore']);
  assert.equal(browserSuccess.account,'listener');
  assert.equal(browserSuccess.history.count,2);
  assert.equal(listener.listening,false);
  assert.equal(deliverCallback(listener,callbackUrl).status,404);
  await browserAccount.disconnect();

  await browserAccount.connect();
  const canceledListener=servers.at(-1);
  await browserAccount.cancelApproval();
  assert.equal(canceledListener.listening,false);
  assert.deepEqual(windowEvents.slice(-3),['prepare','open','release']);

  failToOpen=true;
  await assert.rejects(browserAccount.connect(),/Could not open Last.fm/);
  assert.equal(servers.at(-1).listening,false);
  assert.deepEqual(windowEvents.slice(-3),['prepare','open','restore']);

  failToOpen=false;
  windowEvents.length=0;
  assert.equal((await browserAccount.connect(true)).awaitingCallback,false);
  assert.equal(opened.at(-1).searchParams.get('token'),token);
  assert.deepEqual(windowEvents,['open']);
});

for(const misaligned of [false,true]){
  test(misaligned?'Last.fm rescans when the predicted checkpoint offset is wrong':'Last.fm resumes after catching up on new scrobbles',{timeout:12000},async t=>{
    const {createLastFmAccount}=require('../src/lastfm.cjs');
    const f=fixture(t);
    let {backend}=await f.open();
    const events=new EventEmitter(),pages=[];
    const listen=(name,time)=>({name,date:{uts:String(time)},artist:{'#text':'Artist'}});
    const original=Array.from({length:1050},(_,index)=>listen('Original '+index,10000-index*2));
    let tracks=original,stop=true,account;
    fs.writeFileSync(path.join(f.data,'lastfm-account.bin'),safeStorage.encryptString(JSON.stringify({
      apiKey:'a'.repeat(32),secret:'b'.repeat(32),session:{name:'listener',key:'test-session'},
    })));
    const connect=()=>createLastFmAccount({
      directory:f.data,safeStorage,backend,
      changed:state=>{if(!state.importing)events.emit('done',state);},
      fetch:async url=>{
        const page=Number(url.searchParams.get('page')),limit=Number(url.searchParams.get('limit'));
        pages.push(page);
        if(stop&&page===5)account.stop();
        return Response.json({recenttracks:{
          track:tracks.slice((page-1)*limit,page*limit),
          '@attr':{totalPages:String(Math.ceil(tracks.length/limit)),total:String(tracks.length)},
        }});
      },
    });
    account=connect();
    let done=once(events,'done',{signal:AbortSignal.timeout(6000)});
    await account.sync();
    const [partial]=await done;
    assert.match(partial.message,/Import stopped/);
    assert.equal(partial.history.count,800);
    assert.equal(partial.history.checkpoint.page,4);
    assert.equal(partial.history.checkpoint.first.title,'Original 0');
    assert.equal(partial.history.checkpoint.last.title,'Original 799');
    assert.deepEqual(pages,[1,2,3,4,5]);

    account.close();
    await backend.close();
    ({backend}=await f.open());
    account=connect();
    assert.equal((await account.status()).history.checkpoint.page,4);
    const added=Array.from({length:215},(_,index)=>listen('New '+index,10215-index));
    tracks=[...added,...original];
    if(misaligned){
      tracks.splice(215+900,1);
      tracks.splice(215+500,0,listen('Backdated',9001));
    }
    pages.length=0;
    stop=false;
    done=once(events,'done',{signal:AbortSignal.timeout(6000)});
    await account.sync();
    const [complete]=await done;
    assert.deepEqual(pages,misaligned?[1,2,6,3,4,5,6,7]:[1,2,6,7]);
    assert.equal(complete.history.count,tracks.length);
    assert.equal(complete.history.recent[0].title,'New 0');
    assert.equal(complete.history.checkpoint,null);
  });
}

test('love and unlove send signed track updates in order independently of scrobbling',async t=>{
  const {createLastFmAccount}=require('../src/lastfm.cjs');
  const {data:directory}=fixture(t);
  const credentials={apiKey:'a'.repeat(32),secret:'b'.repeat(32),session:{name:'listener',key:'session-key'},scrobbling:false};
  fs.writeFileSync(path.join(directory,'lastfm-account.bin'),safeStorage.encryptString(JSON.stringify(credentials)));
  const methods=[];
  const account=createLastFmAccount({directory,safeStorage,backend:{call:async()=>({})},changed:()=>{},
    fetch:async(url,options)=>{
      assert.equal(options.method,'POST');
      assert.equal(url.search,'');
      const {api_sig,format,...params}=Object.fromEntries(options.body);
      assert.equal(params.artist,'A+B');
      assert.equal(params.track,'Stars & Sky');
      assert.equal(params.sk,credentials.session.key);
      const payload=Object.keys(params).sort().map(k=>k+params[k]).join('')+credentials.secret;
      assert.equal(api_sig,createHash('md5').update(payload).digest('hex'));
      methods.push(params.method);
      return Response.json({});
    }});
  t.after(()=>account.close());
  const item={kind:'music',tags:{title:'Stars & Sky',artist:'A+B'}};
  await Promise.all([account.setLoved(item,true),account.setLoved(item,false)]);
  assert.deepEqual(methods,['track.love','track.unlove']);
});

test('scrobbling counts playback, signs writes and retries saved listens after restart',async t=>{
  const {createLastFmAccount}=require('../src/lastfm.cjs');
  const {data:directory}=fixture(t);
  const credentials={apiKey:'a'.repeat(32),secret:'b'.repeat(32),session:{name:'listener',key:'session-key'}};
  fs.writeFileSync(path.join(directory,'lastfm-account.bin'),safeStorage.encryptString(JSON.stringify(credentials)));
  const requests=[],updates=[],localWrites=[],playtimeUpdates=[];
  let offline=true;
  const open=()=>createLastFmAccount({
    directory,safeStorage,backend:{call:async(...args)=>{localWrites.push(args);return {};}},changed:state=>updates.push(state),
    updatePlaytime:async account=>{
      assert.equal(localWrites.at(-1)[0],'lastfm.append');
      playtimeUpdates.push(account);
    },
    fetch:async(url,options)=>{
      assert.equal(url.search,'');
      assert.equal(options.method,'POST');
      const {api_sig:signature,format,...params}=Object.fromEntries(options.body);
      assert.equal(format,'json');
      const payload=Object.keys(params).sort().map(key=>key+params[key]).join('')+credentials.secret;
      assert.equal(signature,createHash('md5').update(payload).digest('hex'));
      requests.push(params);
      if(params.method==='track.updateNowPlaying')return Response.json({nowplaying:{}});
      return offline?Response.json({error:16},{status:503}):Response.json({scrobbles:{'@attr':{accepted:1,ignored:0}}});
    },
  });
  const account=open();
  t.after(()=>account.close());
  assert.equal((await account.status()).scrobbling,true);
  account.startPlayback({kind:'music',tags:{title:'Stars & Sky',artist:'A+B',album:'Live / 2026'}});
  const sample=(second,position,flags)=>account.observePlayback({duration:40,position,...flags},1,second*1000);
  sample(0,0);sample(1,1);sample(2,2);sample(3,22);
  sample(4,22,{paused:true});sample(5,22,{seeking:true});sample(6,22);
  for(let second=7;second<24;second++)sample(second,second+16);
  assert.deepEqual(requests.map(request=>request.method),['track.updateNowPlaying']);
  sample(24,40);sample(25,40);
  assert.deepEqual(requests.map(request=>request.method),['track.updateNowPlaying','track.scrobble']);
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(updates.at(-1).scrobbleMessage,/saved for retry/);
  assert.match(requests[1].timestamp,/^\d+$/);
  assert.equal(requests[1].track,'Stars & Sky');
  assert.equal(requests[1].artist,'A+B');
  assert.equal(requests[1].sk,credentials.session.key);
  account.close();

  offline=false;
  const reopened=open();
  t.after(()=>reopened.close());
  assert.deepEqual(requests[2],requests[1]);
  await new Promise(resolve=>setImmediate(resolve));
  const saved=JSON.parse(safeStorage.decryptString(fs.readFileSync(path.join(directory,'lastfm-account.bin'))));
  assert.deepEqual(saved.scrobbleQueue,[]);
  assert.deepEqual(playtimeUpdates,['listener']);
  assert.deepEqual(localWrites.filter(([method])=>method==='lastfm.append'),[['lastfm.append',{account:'listener',listens:[{
    playedAt:Number(requests[1].timestamp),title:'Stars & Sky',artist:'A+B',album:requests[1].album??'',
    trackMbid:'',artistMbid:'',albumMbid:'',
  }]}]]);
  assert.equal(reopened.setScrobbling(false).scrobbling,false);
  reopened.startPlayback({kind:'music',tags:{title:'Disabled',artist:'A+B'}});
  reopened.observePlayback({duration:60,position:0},1,0);
  assert.equal(requests.length,3);
});

test('Last.fm loved tracks import persists a deduplicated snapshot and keeps it when a page fails',async t=>{
  const {createLastFmAccount}=require('../src/lastfm.cjs');
  const f=fixture(t);
  const {backend}=await f.open();
  const account='listener';
  fs.writeFileSync(path.join(f.data,'lastfm-account.bin'),safeStorage.encryptString(JSON.stringify({
    apiKey:'a'.repeat(32),secret:'b'.repeat(32),session:{name:account,key:'c'.repeat(32)},
  })));
  const song=(name,artist,uts,url)=>({name,artist:{name:artist},date:{uts},url});
  const pages=[
    [song('One','Band','120','http://www.last.fm/music/Band/_/One')],
    [song('ONE','Band','119'),song('Two','Another Band','118','https://outside.invalid/track')],
  ];
  let failed=false,refreshes=0;
  const events=new EventEmitter(),requests=[];
  const lastFm=createLastFmAccount({directory:f.data,safeStorage,backend,openExternal:()=>{},
    changed:status=>{if(!status.importing)events.emit('completed',status);},
    lovedChanged:()=>{refreshes++;},
    fetch:async url=>{
      const query=url.searchParams;
      const page=Number(query.get('page'));
      assert.equal(query.get('method'),'user.getLovedTracks');
      assert.equal(query.get('user'),account);
      assert.equal(query.has('sk'),false);
      requests.push(page);
      if(failed&&page===2)return Response.json({error:16},{status:503});
      return Response.json({lovedtracks:{track:pages[page-1],
        '@attr':{totalPages:String(pages.length),total:String(pages.flat().length)}}});
    },
  });
  t.after(()=>lastFm.close());
  async function importLoved(){
    const completed=once(events,'completed',{signal:AbortSignal.timeout(3000)});
    assert.equal((await lastFm.syncLoved()).importKind,'loved');
    return (await completed)[0];
  }
  assert.deepEqual(await lastFm.lovedTracks(),[]);
  assert.match((await importLoved()).message,/2 loved tracks imported into Favorites/);
  assert.equal(refreshes,1);
  const tracks=await lastFm.lovedTracks();
  assert.deepEqual(tracks.map(({title,url,lovedAt})=>[title,url,lovedAt]),[
    ['One','https://www.last.fm/music/Band/_/One',120],
    ['Two','https://www.last.fm/music/Another+Band/_/Two',118],
  ]);
  assert.deepEqual(await backend.call('lastfm.loved',{account:'LISTENER'}),tracks);
  assert.deepEqual(await backend.call('lastfm.loved',{account:'another-listener'}),[]);
  assert.equal((await backend.call('lastfm.history',{account})).count,0);

  failed=true;
  pages[0]=[song('Changed','Band','130')];
  assert.match((await importLoved()).message,/Last.fm returned an error/);
  assert.deepEqual(await lastFm.lovedTracks(),tracks);
  assert.equal(refreshes,1);
  assert.deepEqual(requests,[1,2,1,2]);

  failed=false;
  pages.splice(1);
  assert.match((await importLoved()).message,/1 loved track imported/);
  assert.deepEqual((await lastFm.lovedTracks()).map(track=>track.title),['Changed']);
});
