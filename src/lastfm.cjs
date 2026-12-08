const {createHash,randomBytes}=require('node:crypto');
const {once}=require('node:events');
const fs=require('node:fs');
const {createServer}=require('node:http');
const path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const {lastFmAlbumId,lastFmTrackUrl,lastFmIdentity}=require('./lastfm-identity.cjs');

const apiEndpoint='https://ws.audioscrobbler.com/2.0/';
const approvalEndpoint='https://www.last.fm/api/auth/';
const loopbackHost='127.0.0.1';
const hexKey=/^[0-9a-f]{32}$/i;
const approvalLifetime=60*60*1000;
const approvalExpired='The Last.fm approval expired. Start connecting again.';
const historyOverlap=14*24*60*60;
const historyPageSize=200;

function callbackToken(request,callback,state){
  if(request.method!=='GET'||request.headers.host!==callback.host)return null;
  let url;
  try{url=new URL(request.url,callback);}catch{return null;}
  if(url.origin!==callback.origin||url.pathname!==callback.pathname)return null;
  const states=url.searchParams.getAll('state'),tokens=url.searchParams.getAll('token');
  if(states.length!==1||states[0]!==state||tokens.length!==1||!tokens[0].trim())return null;
  return tokens[0];
}

function parseListens(recent){
  const tracks=recent?.track;
  const attributes=recent?.['@attr'];
  const totalPages=Number(attributes?.totalPages);
  if(!Array.isArray(tracks)||!Number.isSafeInteger(totalPages)||totalPages<0){
    throw new Error('Last.fm returned an unexpected history page.');
  }
  const listens=[];
  for(const track of tracks){
    if(String(track?.['@attr']?.nowplaying)==='true')continue;
    const playedAt=Number(track?.date?.uts);
    if(!Number.isSafeInteger(playedAt)||playedAt<1||typeof track?.name!=='string'){
      throw new Error('Last.fm returned an invalid listen.');
    }
    listens.push({
      playedAt,title:track.name,artist:track.artist?.['#text']??'',album:track.album?.['#text']??'',
      trackMbid:track.mbid??'',artistMbid:track.artist?.mbid??'',albumMbid:track.album?.mbid??'',
      lastfmAlbumId:lastFmAlbumId(track.album?.id),lastfmTrackUrl:lastFmTrackUrl(track.url),
    });
  }
  const total=Number(attributes?.total??NaN);
  return {listens,totalPages,total:Number.isSafeInteger(total)&&total>=0?total:null};
}

function sameListen(listen,anchor){
  return listen?.playedAt===anchor.playedAt&&listen.artist===anchor.artist&&listen.title===anchor.title;
}

function parseLovedTracks(loved){
  const attrs=loved?.['@attr'];
  const totalPages=Number(attrs?.totalPages??NaN),total=Number(attrs?.total??NaN);
  const tracks=loved?.track??(total===0?[]:null);
  if(!Array.isArray(tracks)||!Number.isSafeInteger(totalPages)||totalPages<0||
      !Number.isSafeInteger(total)||total<0||(!totalPages&&total)){
    throw new Error('Last.fm returned an unexpected loved tracks page.');
  }
  return {totalPages,total,tracks:tracks.map(track=>{
    const title=typeof track?.name==='string'?track.name.trim():'';
    const artist=typeof track?.artist?.name==='string'?track.artist.name.trim():'';
    if(!title||!artist)throw new Error('Last.fm returned an invalid loved track.');
    const lovedAt=Number(track.date?.uts);
    return {title,artist,lovedAt:Number.isSafeInteger(lovedAt)&&lovedAt>0?lovedAt:null,
      trackMbid:typeof track.mbid==='string'?track.mbid:'',
      artistMbid:typeof track.artist.mbid==='string'?track.artist.mbid:'',
      url:lastFmIdentity({artist,title,lastfmTrackUrl:track.url}).trackUrl};
  })};
}

function createLastFmAccount({directory,safeStorage,openExternal,backend,changed,prepareApprovalWindow,historyChanged,lovedChanged,updatePlaytime,fetch=globalThis.fetch}){
  const file=path.join(directory,'lastfm-account.bin');
  let credentials=null,approval=null,history=null,progress=null,importController=null,importKind=null,operation=null,message='';
  let closing=false;
  let listen=null,nowPlaying=null,submission=null,retry=null,scrobbleMessage='',sessionRejected=false;
  let loveWrites=Promise.resolve();

  function storageAvailable(){
    return safeStorage.isEncryptionAvailable()
      && !(process.platform==='linux'&&safeStorage.getSelectedStorageBackend()==='basic_text');
  }

  try{
    const encrypted=fs.readFileSync(file);
    if(!storageAvailable())throw new Error('Encryption unavailable');
    credentials=JSON.parse(safeStorage.decryptString(encrypted));
  }catch(error){
    if(error.code!=='ENOENT')message='Could not open the saved Last.fm credentials on this computer.';
  }

  function save(next){
    if(!storageAvailable())throw new Error('Secure credential storage is unavailable on this computer.');
    const temporary=file+'.'+process.pid+'.tmp';
    try{
      fs.writeFileSync(temporary,safeStorage.encryptString(JSON.stringify(next)),{mode:0o600});
      fs.renameSync(temporary,file);
    }finally{fs.rmSync(temporary,{force:true});}
    credentials=next;
  }

  function state(){
    return {
      configured:!!credentials,account:credentials?.session?.name??null,awaitingApproval:!!approval,
      awaitingCallback:!!approval&&!approval.token,
      scrobbling:scrobblingEnabled(),scrobbleMessage,
      importing:!!importController,importKind,progress,history,message,
    };
  }

  async function request(method,params={},signed=false,signal,write=false){
    const query={api_key:credentials.apiKey,method,...params};
    if(signed){
      const signature=Object.keys(query).sort().map(key=>key+query[key]).join('')+credentials.secret;
      query.api_sig=createHash('md5').update(signature,'utf8').digest('hex');
    }
    const url=new URL(apiEndpoint);
    const form=new URLSearchParams({...query,format:'json'});
    if(!write)url.search=form.toString();
    const timeout=AbortSignal.timeout(15000);
    let response,data;
    try{
      response=await fetch(url,{
        signal:signal?AbortSignal.any([signal,timeout]):timeout,redirect:'error',
        ...(write?{method:'POST',body:form}:{}),
      });
      data=await response.json();
    }catch{
      signal?.throwIfAborted();
      const error=new Error('Could not reach Last.fm. Try again.');
      error.retryable=!response||response.status===429||response.status>=500;
      throw error;
    }
    if((data?.error && data.error!=='0')||!response.ok){
      const code=Number(data?.error);
      const messages={
        10:'Last.fm rejected the API key. Check the saved credentials.',
        13:'Last.fm rejected the API signature. Check the shared secret.',
        14:'Approve access in your browser, then try Finish connecting again.',
        15:'The Last.fm approval expired. Start connecting again.',
        26:'Last.fm has suspended this API key.',
        29:'Last.fm rate limit reached. Try importing again in a moment.',
      };
      const error=new Error(messages[code]||'Last.fm returned an error. Try again.');
      if(method==='track.love'||method==='track.unlove'){
        let detail=String(data?.message||'').trim();
        for(const secret of [query.sk,query.api_key,query.api_sig,credentials?.secret]){
          if(secret)detail=detail.replaceAll(secret,'[redacted]');
        }
        const hint=code===9?'Reconnect Last.fm in Accounts.':messages[code];
        error.message=[`Last.fm ${method} failed (HTTP ${response.status}${code?', code '+code:''}).`,
          detail.slice(0,240),hint].filter(Boolean).join(' ');
      }
      error.lastFmCode=code;
      error.retryable=[11,16,29].includes(code)||(!code&&(response.status===429||response.status>=500));
      throw error;
    }
    return data;
  }

  function scrobblingEnabled(){return !!credentials?.session&&credentials.scrobbling!==false;}

  function resetScrobbling(){
    nowPlaying?.abort();
    nowPlaying=null;
    clearTimeout(retry);
    retry=null;
    submission?.abort();
    submission=null;
    sessionRejected=false;
    scrobbleMessage='';
  }

  function reportScrobble(text){
    if(scrobbleMessage===text)return;
    scrobbleMessage=text;
    changed(state());
  }

  async function flushScrobbles(){
    if(closing||!scrobblingEnabled()||submission||retry||sessionRejected||!credentials.scrobbleQueue?.length)return;
    const controller=new AbortController();
    submission=controller;
    try{
      while(credentials.scrobbleQueue?.length){
        const [entry]=credentials.scrobbleQueue;
        const account=credentials.session.name;
        let result='';
        let acceptedListen=false;
        try{
          const response=await request('track.scrobble',{...entry,sk:credentials.session.key},true,controller.signal,true);
          const {accepted,ignored}=response?.scrobbles?.['@attr']??{};
          if(Number(ignored)===1)result='Last.fm ignored a scrobble.';
          else if(Number(accepted)!==1)result='Last.fm did not confirm a scrobble.';
          else acceptedListen=true;
        }catch(error){
          if(controller.signal.aborted)return;
          if(error.lastFmCode===9){
            sessionRejected=true;
            reportScrobble('Last.fm scrobbling needs a new connection.');
            return;
          }
          if(error.retryable){
            reportScrobble('Scrobble saved for retry when Last.fm is reachable.');
            retry=setTimeout(()=>{retry=null;void flushScrobbles();},60000).unref();
            return;
          }
          result='Scrobble rejected. '+error.message;
        }
        if(controller.signal.aborted)return;
        if(acceptedListen){
          try{
            await backend.call('lastfm.append',{account,listens:[{
              playedAt:entry.timestamp,title:entry.track,artist:entry.artist,album:entry.album??'',
              trackMbid:'',artistMbid:'',albumMbid:'',
            }]});
          }catch{
            result='Scrobbled to Last.fm. Sync history to update the local library.';
          }
          if(!result&&!controller.signal.aborted){
            try{await updatePlaytime?.(account);}
            catch{result='Scrobbled to Last.fm. Album playtime will be refreshed when the music library loads.';}
            if(!controller.signal.aborted)historyChanged?.();
          }
        }
        if(controller.signal.aborted)return;
        save({...credentials,scrobbleQueue:credentials.scrobbleQueue.slice(1)});
        reportScrobble(result);
      }
    }catch{
      reportScrobble('Could not update the saved scrobble queue.');
    }finally{
      if(submission===controller)submission=null;
    }
  }

  function startPlayback(item){
    nowPlaying?.abort();
    nowPlaying=null;
    listen=null;
    const tags=item?.tags;
    const track=tags?.title?.trim(),artist=tags?.artist?.trim();
    if(item?.kind!=='music'||!track||!artist)return;
    const params={track,artist};
    if(tags.album?.trim())params.album=tags.album.trim();
    if(tags.albumArtist?.trim())params.albumArtist=tags.albumArtist.trim();
    if(tags.trackNumber>0)params.trackNumber=tags.trackNumber;
    listen={params,seconds:0};
  }

  function observePlayback({position,duration,paused,idle,seeking},rate,now=performance.now()){
    if(idle){if(listen)startPlayback(null);return;}
    if(!listen||closing||!scrobblingEnabled()||listen.qualified)return;
    const previous=listen.sample;
    listen.sample=paused||seeking||!Number.isFinite(position)?null:{position,now};
    if(!listen.sample)return;
    if(!listen.timestamp){
      listen.timestamp=Math.floor(Date.now()/1000);
      const length=duration>0?{duration:Math.round(duration)}:{};
      const controller=new AbortController();
      nowPlaying=controller;
      void request('track.updateNowPlaying',{...listen.params,...length,sk:credentials.session.key},true,controller.signal,true)
        .catch(()=>{}).finally(()=>{if(nowPlaying===controller)nowPlaying=null;});
    }
    if(!previous)return;
    const elapsed=(now-previous.now)/1000,advance=position-previous.position;
    if(elapsed>0&&elapsed<=1&&advance>0&&advance<=elapsed*rate+0.15){
      listen.seconds+=Math.min(elapsed,advance/rate);
    }
    if(!(duration>30)||listen.seconds<Math.min(duration/2,240))return;
    listen.qualified=true;
    try{
      const entry={...listen.params,timestamp:listen.timestamp,duration:Math.round(duration)};
      save({...credentials,scrobbleQueue:[...(credentials.scrobbleQueue??[]),entry]});
      void flushScrobbles();
    }catch{
      reportScrobble('Could not save a scrobble locally.');
    }
  }

  async function status(){
    const account=credentials?.session?.name;
    if(account&&!history&&!importController){
      const summary=await backend.call('lastfm.history',{account});
      if(credentials?.session?.name===account&&!importController)history=summary;
    }
    return state();
  }

  async function lovedTracks(){
    const account=credentials?.session?.name;
    if(!account)return [];
    const tracks=await backend.call('lastfm.loved',{account});
    return credentials?.session?.name===account?tracks:[];
  }

  async function importLovedTracks(account,signal){
    const tracks=new Map();
    let totalPages=1,total,seen=0;
    for(let page=1;page<=totalPages;page++){
      if(page>1)await delay(300,undefined,{signal});
      signal.throwIfAborted();
      const result=parseLovedTracks((await request('user.getLovedTracks',{user:account,limit:50,page},false,signal))?.lovedtracks);
      if(page===1){totalPages=result.totalPages;total=result.total;}
      else if(result.total!==total||result.totalPages!==totalPages){
        throw new Error('Your Last.fm loved tracks changed during the import. Try again.');
      }
      seen+=result.tracks.length;
      for(const track of result.tracks){
        const key=JSON.stringify([track.artist,track.title].map(name=>
          name.normalize('NFKC').replace(/\s+/g,' ').toLowerCase()));
        if(!tracks.has(key))tracks.set(key,track);
      }
      progress={page,totalPages:Math.max(1,totalPages)};
      changed(state());
    }
    if(seen!==total)throw new Error('Last.fm returned an incomplete loved tracks list. Try again.');
    signal.throwIfAborted();
    await backend.call('lastfm.saveLoved',{account,tracks:[...tracks.values()]});
    return tracks.size;
  }

  function startLovedImport(){
    const account=credentials?.session?.name;
    if(!account)throw new Error('Connect a Last.fm account first.');
    const controller=new AbortController();
    importController=controller;
    importKind='loved';
    void importLovedTracks(account,controller.signal).then(count=>{
      message=count.toLocaleString()+(count===1?' loved track':' loved tracks')+' imported into Favorites.';
      lovedChanged?.();
    }).catch(error=>{
      message=controller.signal.aborted?'Import stopped. Your previous loved tracks were kept.':error.message;
    }).finally(()=>{
      importController=null;
      importKind=null;
      progress=null;
      changed(state());
    });
  }

  async function importHistory(account,signal){
    history=await backend.call('lastfm.history',{account});
    // Freeze the upper bound so new listens don't shift earlier pages during the import.
    const to=Math.floor(Date.now()/1000);
    // Include a window for scrobbles submitted after their playback date.
    const from=Math.max(0,Math.min(to,history.importedThrough??0)-historyOverlap);
    let resume=history.checkpoint?.from===from?history.checkpoint:null;
    let first=null,requested=false;
    async function fetchPage(page){
      if(requested)await delay(300,undefined,{signal});
      requested=true;
      signal.throwIfAborted();
      const data=await request('user.getRecentTracks',{user:account,limit:historyPageSize,page,from,to},false,signal);
      signal.throwIfAborted();
      return parseListens(data?.recenttracks);
    }
    let totalPages=1;
    for(let page=1;page<=totalPages;page++){
      let result=await fetchPage(page);
      first??=result.listens[0];
      if(resume){
        const startIndex=result.listens.findIndex(listen=>sameListen(listen,resume.first));
        if(startIndex>=0){
          const added=(page-1)*historyPageSize+startIndex;
          const offset=(resume.page-1)*historyPageSize+resume.length-1+added;
          const target=Math.floor(offset/historyPageSize)+1;
          const countMatches=resume.total===null||result.total===null||result.total-resume.total===added;
          if(countMatches&&target>page+1&&target<=result.totalPages){
            // Save the new listens before probing the jump, keeping the old checkpoint until verified.
            await backend.call('lastfm.append',{account,listens:result.listens});
            const candidate=await fetchPage(target);
            if(candidate.total===result.total&&candidate.totalPages===result.totalPages&&
              sameListen(candidate.listens[offset%historyPageSize],resume.last)){
              page=target;
              result=candidate;
            }
          }
          resume=null;
        }else if(result.listens.length!==historyPageSize||result.listens.at(-1).playedAt<resume.first.playedAt){
          // The old start anchor is gone or the page size changed. Read the remaining pages in order.
          resume=null;
        }
      }
      totalPages=result.totalPages;
      signal.throwIfAborted();
      if(result.listens.length){
        const checkpoint=resume?null:{
          from,page,first,last:result.listens.at(-1),length:result.listens.length,total:result.total,
        };
        await backend.call('lastfm.append',{account,listens:result.listens,checkpoint});
      }
      progress={page,totalPages:Math.max(page,totalPages)};
      changed(state());
    }
    signal.throwIfAborted();
    history=await backend.call('lastfm.finish',{account,through:to});
    message='Listening history import complete.';
  }

  function startImport(){
    const account=credentials?.session?.name;
    if(!account)throw new Error('Connect a Last.fm account first.');
    const controller=new AbortController();
    importController=controller;
    importKind='history';
    void importHistory(account,controller.signal).catch(async error=>{
      message=controller.signal.aborted?'Import stopped. Saved listens are kept.':error.message;
      try{history=await backend.call('lastfm.history',{account});}catch{}
    }).finally(async()=>{
      try{await updatePlaytime?.(account);}
      catch{message+=' Album playtime will be refreshed when the music library loads.';}
      finally{
        importController=null;
        importKind=null;
        progress=null;
        historyChanged?.();
        changed(state());
      }
    });
  }

  function action(task){
    return async (...args)=>{
      if(operation||importController)throw new Error('Another Last.fm operation is in progress.');
      message='';
      operation=Promise.resolve().then(()=>task(...args));
      try{await operation;return state();}
      finally{operation=null;}
    };
  }

  function closeListener(attempt){
    if(!attempt?.server)return;
    clearTimeout(attempt.timer);
    attempt.server.close();
    attempt.server=null;
  }

  function releaseApprovalWindow(attempt,restore){
    const release=attempt?.releaseWindow;
    if(!release)return;
    attempt.releaseWindow=null;
    release(restore);
  }

  function clearApproval(restore=false){
    const attempt=approval;
    approval=null;
    closeListener(attempt);
    releaseApprovalWindow(attempt,restore);
  }

  async function openApproval(params,attempt){
    if(closing){closeListener(attempt);return;}
    const url=new URL(approvalEndpoint);
    url.search=new URLSearchParams({api_key:credentials.apiKey,...params}).toString();
    approval=attempt;
    attempt.expiresAt=Date.now()+approvalLifetime;
    if(attempt.server)attempt.timer=setTimeout(()=>{
      clearApproval();
      message=approvalExpired;
      changed(state());
    },approvalLifetime).unref();
    try{
      if(attempt.server)attempt.releaseWindow=prepareApprovalWindow?.();
      await openExternal(url.href);
    }
    catch{
      clearApproval(true);
      throw new Error('Could not open Last.fm in your browser.');
    }
  }

  const finish=action(async ()=>{
    const attempt=approval;
    if(!attempt||attempt.expiresAt<=Date.now()){
      clearApproval(!!attempt?.token);
      throw new Error(approvalExpired);
    }
    if(!attempt.token)throw new Error('Approve access in your browser first.');
    let data;
    try{data=await request('auth.getSession',{token:attempt.token},true);}
    catch(error){
      if([4,15].includes(error.lastFmCode))clearApproval(true);
      throw error;
    }
    if(approval!==attempt)return;
    const session=data?.session;
    if(typeof session?.name!=='string'||!session.name||typeof session.key!=='string'||!session.key){
      throw new Error('Last.fm returned an invalid session.');
    }
    clearApproval(true);
    save({...credentials,session:{name:session.name,key:session.key}});
    historyChanged?.('account');
    void flushScrobbles();
    startImport();
  });

  async function completeCallback(attempt){
    // The browser can return before the external launch promise has resolved.
    await operation?.catch(()=>{});
    if(approval!==attempt)return;
    try{await finish();}
    catch(error){
      releaseApprovalWindow(attempt,true);
      message=error.message;
    }
    changed(state());
  }

  async function openLoopbackApproval(){
    const attempt={state:randomBytes(16).toString('hex')};
    let callback;
    const server=createServer({headersTimeout:5000,requestTimeout:10000},(req,res)=>{
      const token=callback&&approval===attempt&&!attempt.token&&attempt.expiresAt>Date.now()
        ? callbackToken(req,callback,attempt.state) : null;
      res.writeHead(token?200:404,{
        'Content-Type':'text/plain; charset=utf-8',
        'Cache-Control':'no-store',
        'Referrer-Policy':'no-referrer',
        Connection:'close',
      });
      if(!token){res.end('No pending Last.fm approval for this URL.');return;}
      attempt.token=token;
      res.once('close',()=>{
        closeListener(attempt);
        void completeCallback(attempt);
      });
      res.end('Last.fm approval received. You can return to mediation.');
    });
    try{await once(server.listen(0,loopbackHost),'listening');}
    catch{throw new Error('Could not start the local Last.fm callback.');}
    attempt.server=server.unref();
    callback=new URL('http://'+loopbackHost+':'+server.address().port+'/lastfm/callback');
    callback.searchParams.set('state',attempt.state);
    await openApproval({cb:callback.href},attempt);
  }

  void flushScrobbles();
  return {
    status,
    lovedTracks,
    setLoved(item,loved){
      const session=credentials?.session;
      if(!session?.key)return Promise.resolve(false);
      const track=item?.tags?.title?.trim(),artist=item?.tags?.artist?.trim();
      if(item?.kind!=='music'||!track||!artist||typeof loved!=='boolean')
        return Promise.reject(new Error('Last.fm needs a music track with title and artist tags.'));
      // Preserve click order even when a love request is still in flight.
      const write=loveWrites.then(async()=>{
        if(closing||credentials?.session?.key!==session.key)throw new Error('Last.fm session changed.');
        await request(loved?'track.love':'track.unlove',{track,artist,sk:session.key},true,undefined,true);
        return true;
      });
      loveWrites=write.catch(()=>{});
      return write;
    },
    syncLoved:action(startLovedImport),
    account:()=>credentials?.session?.name??null,
    configure:action((apiKey,secret)=>{
      if(credentials?.session)throw new Error('Disconnect Last.fm before changing credentials.');
      if(typeof apiKey!=='string'||typeof secret!=='string'||!hexKey.test(apiKey.trim())||!hexKey.test(secret.trim())){
        throw new Error('Enter the 32-character Last.fm API key and shared secret.');
      }
      save({apiKey:apiKey.trim(),secret:secret.trim()});
      clearApproval();
    }),
    connect:action(async manual=>{
      if(!credentials||credentials.session)throw new Error('Set up your Last.fm API credentials first.');
      clearApproval();
      if(manual!==true)return openLoopbackApproval();
      const data=await request('auth.getToken',{},true);
      const token=data?.token;
      if(typeof token!=='string'||!token.trim())throw new Error('Last.fm returned an invalid approval token.');
      await openApproval({token},{token});
    }),
    finish,
    cancelApproval:action(()=>clearApproval()),
    disconnect:action(()=>{
      if(credentials?.session)save({apiKey:credentials.apiKey,secret:credentials.secret,scrobbling:credentials.scrobbling});
      resetScrobbling();
      listen=null;
      history=null;
      clearApproval();
      historyChanged?.('account');
    }),
    sync:action(startImport),
    startPlayback,observePlayback,
    setScrobbling(enabled){
      if(typeof enabled!=='boolean'||!credentials?.session)throw new Error('Connect a Last.fm account first.');
      if(enabled!==scrobblingEnabled()){
        save({...credentials,scrobbling:enabled,scrobbleQueue:[]});
        resetScrobbling();
        if(listen)listen={params:listen.params,qualified:listen.qualified,seconds:0};
      }
      return state();
    },
    stop(){importController?.abort();return state();},
    close(){closing=true;resetScrobbling();clearApproval();importController?.abort();},
  };
}

module.exports={createLastFmAccount};
