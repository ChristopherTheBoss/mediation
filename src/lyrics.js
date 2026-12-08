const lyricTimePattern='(\\d+):([0-5]\\d)(?:\\.(\\d{1,3}))?';
const lyricTimestamp=new RegExp('^\\['+lyricTimePattern+'\\][ \\t]*');
const lyricTimeInput=new RegExp('^'+lyricTimePattern+'$');

function lyricTimeMilliseconds(match){
  if(!match)return null;
  const milliseconds=Number(match[1])*60000+Number(match[2])*1000+Number((match[3]||'').padEnd(3,'0'));
  return Number.isSafeInteger(milliseconds)?milliseconds:null;
}

function formatLyricTime(milliseconds){
  const minutes=String(Math.floor(milliseconds/60000)).padStart(2,'0');
  const wholeSeconds=String(Math.floor(milliseconds/1000)%60).padStart(2,'0');
  const fraction=String(milliseconds%1000).padStart(3,'0');
  return minutes+':'+wholeSeconds+'.'+fraction;
}

const maxLyricsLength=65536;
const loopEditGraceMs=100;
const lyricsHistoryLimit=50;
const lyricsHistoryStorageLimit=256000;
const lyricsTypingGroupMs=600;
const lyricsHistoryKey=id=>'mumedia.lyricsHistory.'+id;

function lyricLine(text=''){
  const stamp=lyricTimestamp.exec(text);
  const start=lyricTimeMilliseconds(stamp);
  return {start,text:start===null?text:text.slice(stamp[0].length),end:null};
}

function readLyricLines(source){
  let document;
  try{document=JSON.parse(source);}catch{}
  const isTime=value=>value===null||(Number.isSafeInteger(value)&&value>=0);
  if(document?.version===1&&Array.isArray(document.lines)&&document.lines.every(line=>
    line&&typeof line.text==='string'&&isTime(line.start)&&isTime(line.end)&&
    (line.start===null||line.end===null||line.end>=line.start))){
    return document.lines.length?document.lines:[lyricLine()];
  }
  return source.split(/\r\n?|\n/).map(lyricLine);
}

function writeLyricLines(lines){
  return JSON.stringify({version:1,lines});
}

function readLyricsHistory(id){
  try{
    const history=JSON.parse(localStorage.getItem(lyricsHistoryKey(id)));
    if(history?.version!==1||typeof history.text!=='string'||typeof history.saved!=='string')return null;
    const snapshots=stack=>Array.isArray(stack)?stack.filter(snapshot=>typeof snapshot?.text==='string'&&
      Number.isSafeInteger(snapshot.line)&&snapshot.line>=0).slice(-lyricsHistoryLimit):[];
    return {...history,undo:snapshots(history.undo),redo:snapshots(history.redo)};
  }catch{return null;}
}

function persistLyricsHistory(id,entry){
  const {saved,text}=entry;
  const undo=entry.undo.slice(),redo=entry.redo.slice();
  let length=saved.length+text.length;
  for(const snapshot of [...undo,...redo])length+=snapshot.text.length;
  // Keep the current draft and trim the furthest history first for large lyrics.
  while(length>lyricsHistoryStorageLimit&&(undo.length||redo.length)){
    length-=(undo.length>=redo.length?undo:redo).shift().text.length;
  }
  try{
    localStorage.setItem(lyricsHistoryKey(id),JSON.stringify({version:1,saved,text,undo,redo}));
    entry.historyError='';
  }catch{entry.historyError='Lyrics history could not be saved on this device.';}
}

function createLyricsPanel({read,fetchLyrics,save,seek,scrub,setLoop,setRate,togglePlayback,loadWaveform,contextChanged,requestCenter}){
  const get=id=>document.getElementById('lyrics-'+id);
  const lyriclessKey=id=>'mumedia.lyricless.'+id;
  get('lyricless').onchange=()=>{
    if(!track)return;
    const key=lyriclessKey(track.id);
    if(get('lyricless').checked)localStorage.setItem(key,'1');
    else localStorage.removeItem(key);
    showDocument();
  };
  get('globe').textContent=['🌍','🌎','🌏'][Math.floor(Math.random()*3)];
  const panel=get('panel'),editor=get('rows'),list=get('lines'),timestamp=get('time');
  let inline=false;
  const play=get('play'),loop=get('loop'),rate=get('rate');
  const tabs=['manual','automatic'];
  const waveform=createLyricsWaveform({
    panel:get('waveform'),zoom:get('waveform-zoom'),load:loadWaveform,formatTime:formatLyricTime,seek:seekTimestamp,
    scrub:requestScrub,preview:seconds=>{if(seconds>=0&&!panel.hidden)timestamp.value=formatLyricTime(Math.round(seconds*1000));},
  });
  const drafts=new Map();
  let playing=null,playback={},selected=null,fallback=null;
  let track=null,sample=null,draft=null,editing=false,tab='manual',rows=[],editorRows=[],active=null;
  let timestampDirty=false,requestedTime=null,loopRequest=null,loopEdit=null;

  const hasPosition=()=>!!sample&&!sample.idle&&Number.isFinite(sample.position);
  const sampledTime=()=>Math.round(Math.max(0,sample.position)*1000);
  const playheadTime=()=>requestedTime?.milliseconds??sampledTime();
  const canLoop=line=>hasPosition()&&line?.start!=null&&line.end!=null&&line.end>line.start&&line.end/1000<=sample.duration;
  const isLooping=(line,range)=>!!line&&!!range&&range.id===track.id&&
    range.start===line.start&&range.end===line.end;
  const playerLoop=()=>loopRequest??sample?.lyricLoop;
  const currentLoop=()=>loopEdit?.range??playerLoop();

  function cancelLoopEdit(){
    if(!loopEdit)return;
    clearTimeout(loopEdit.timer);
    loopEdit=null;
  }

  async function requestLoop(range){
    cancelLoopEdit();
    loopRequest=range;
    if(!panel.hidden)showPosition();
    try{await setLoop(range);}
    finally{
      if(loopRequest===range){
        loopRequest=null;
        if(!panel.hidden)showPosition();
      }
    }
  }

  function stopLoop(){
    cancelLoopEdit();
    const range=playerLoop();
    if(range?.start!=null&&range.id===track?.id)void requestLoop({id:range.id});
  }

  function queueLoopEdit(line){
    cancelLoopEdit();
    const range={id:track.id,start:line.start,end:line.end};
    const timer=setTimeout(()=>{
      void requestLoop(canLoop(range)?range:{id:range.id});
    },loopEditGraceMs);
    loopEdit={range,timer};
  }

  const lyricScrollDuration=500;
  let scrollFrame=null,expectedScroll=0;
  function cancelLyricScroll(){
    if(scrollFrame!==null)cancelAnimationFrame(scrollFrame);
    scrollFrame=null;
  }
  for(const event of ['wheel','pointerdown','keydown'])list.addEventListener(event,cancelLyricScroll);
  function centerLyric(node){
    cancelLyricScroll();
    if(list.scrollHeight<=list.clientHeight)return;
    const start=list.scrollTop;
    const line=node.getBoundingClientRect();
    const center=line.top+line.height/2-list.getBoundingClientRect().top;
    const target=Math.max(0,Math.min(list.scrollHeight-list.clientHeight,start+center-list.clientHeight/2));
    if(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches){list.scrollTop=target;return;}
    const began=performance.now();
    expectedScroll=start;
    function step(now){
      scrollFrame=null;
      if(list.scrollTop!==expectedScroll||panel.hidden||list.hidden||!node.isConnected)return;
      const t=Math.max(0,Math.min(1,(now-began)/lyricScrollDuration));
      list.scrollTop=start+(target-start)*t*t*(3-2*t);
      expectedScroll=list.scrollTop;
      if(t<1)scrollFrame=requestAnimationFrame(step);
    }
    scrollFrame=requestAnimationFrame(step);
  }

  function showPosition(){
    const available=hasPosition();
    const milliseconds=available?playheadTime():-1;
    const position=milliseconds/1000;
    timestamp.disabled=!available;
    if(!timestampDirty&&document.activeElement!==timestamp){
      const preview=waveform.scrubPosition();
      timestamp.value=available?formatLyricTime(preview===null?milliseconds:Math.round(preview*1000)):'';
    }
    play.title=available&&!sample.paused?'Pause':'Play';
    play.setAttribute('aria-label',play.title);
    play.disabled=!sample;
    const manual=editing&&draft?.loaded&&tab==='manual';
    const line=manual?draft.lines[draft.selected]:null;
    get('stamp').disabled=get('stamp-end').disabled=!available||!line;
    get('go').disabled=!available||line?.start==null;
    loop.disabled=!canLoop(line);
    loop.hidden=!manual;
    loop.setAttribute('aria-pressed',String(isLooping(line,currentLoop())));
    void waveform.update(manual&&available?track:null,position,line);
    let current=null;
    for(const row of rows){
      if(row.start===null)continue;
      row.node.disabled=!available;
      if(row.start<=milliseconds&&(!current||row.start>=current.start))current=row;
    }
    if(current?.end!=null&&milliseconds>=current.end)current=null;
    if(current===active)return;
    active?.node.removeAttribute('aria-current');
    active=current;
    if(active){
      active.node.setAttribute('aria-current','true');
      requestCenter(()=>{
        if(active&&!panel.hidden&&!list.hidden)centerLyric(active.node);
      });
    }
  }

  function showStatus(){
    const hasLyrics=!!draft?.lines?.some(line=>line.text.trim());
    get('lyricless').disabled=!draft?.loaded||hasLyrics;
    if(hasLyrics&&get('lyricless').checked){
      get('lyricless').checked=false;
      localStorage.removeItem(lyriclessKey(track.id));
    }
    const tooLong=draft?.text.length>maxLyricsLength;
    get('fetch').disabled=!draft?.loaded||draft.fetching||draft.saving;
    get('save').disabled=!draft?.loaded||draft.saving||draft.text===draft.saved||tooLong;
    get('undo').disabled=!draft?.undo?.length;
    get('import-actions').hidden=editing||get('lyricless').checked||!draft?.loaded||draft.importText!==draft.text||draft.text===draft.saved;
    get('import-save').disabled=get('save').disabled;
    get('import-undo').disabled=get('undo').disabled||!!draft?.saving;
    get('redo').disabled=!draft?.redo?.length;
    const message=draft?.error||(draft?.fetching?'Fetching lyrics from LRCLIB…':draft?.saving?'Saving lyrics…':
      tooLong?'These lyrics exceed the storage limit.':draft?.message||(editing&&draft?.loaded&&draft.text!==draft.saved?'Unsaved changes':''));
    get('status').textContent=[message,draft?.historyError].filter(Boolean).join(' ');
  }

  function publishContext(){
    // Following playback in Now Playing must not replace a saved editor deep link.
    if(inline)return;
    contextChanged(panel.hidden?null:{
      trackId:track?.id??null,pinned:!!selected,transcribe:editing,line:draft?.selected??0,tab,
    },!panel.hidden&&editing&&draft?.loaded?track.id:null);
  }

  function showDocument(){
    const transcribing=editing&&draft?.loaded;
    const manual=transcribing&&tab==='manual';
    get('track').textContent=track?.title||'Play a song to view or transcribe its lyrics.';
    get('playback').hidden=inline||!track;
    get('close').hidden=inline;
    get('editor').hidden=!transcribing;
    const lyricless=!!track&&!draft?.lines?.some(line=>line.text.trim())&&localStorage.getItem(lyriclessKey(track.id))==='1';
    get('lyricless').checked=lyricless;
    get('prompt').textContent=lyricless?'Lyricless':'Lyrics?';
    get('fetch').hidden=lyricless;
    const absent=draft?.loaded&&(lyricless||!draft.lines.some(line=>line.text.trim()||line.start!==null||line.end!==null));
    get('preview-actions').hidden=!absent||transcribing;
    list.hidden=!!transcribing;
    for(const name of tabs){
      const selectedTab=name===tab;
      const button=get(name+'-tab');
      button.setAttribute('aria-selected',String(selectedTab));
      button.tabIndex=selectedTab?0:-1;
      get(name).hidden=!selectedTab;
    }
    get('add').hidden=get('remove').hidden=!manual;
    if(manual)renderEditor();
    else{
      editorRows=[];
      editor.replaceChildren();
    }
    rows=[];
    active=null;
    list.replaceChildren();
    if(!transcribing&&track&&!absent){
      if(!draft?.loaded){
        const empty=document.createElement('p');
        empty.className='lyrics-empty';
        empty.textContent=draft?.error?'Reopen Lyrics to retry.':'Loading lyrics…';
        list.append(empty);
      }else{
        rows=draft.lines.map(({start,text,end})=>{
          const node=document.createElement(start===null?'div':'button');
          node.className='lyrics-line';
          node.textContent=text;
          if(start!==null){
            node.title='Seek to '+formatLyricTime(start);
            node.onclick=()=>{if(hasPosition())seek(start/1000);};
          }
          return {start,end,node};
        });
        list.append(...rows.map(row=>row.node));
      }
    }
    showStatus();
    showPosition();
    publishContext();
  }

  async function loadDraft(entry,id){
    if(entry.loaded||entry.loading)return;
    entry.loading=true;
    entry.error='';
    try{
      entry.lines=readLyricLines(await read(id));
      entry.text=entry.saved=writeLyricLines(entry.lines);
      entry.undo=[];
      entry.redo=[];
      const history=readLyricsHistory(id);
      if(history&&(history.saved===entry.saved||history.text===entry.saved)){
        entry.undo=history.undo;
        entry.redo=history.redo;
        entry.lines=readLyricLines(history.text);
        entry.text=writeLyricLines(entry.lines);
      }else if(history&&history.text!==history.saved){
        entry.undo.push({text:entry.saved,line:entry.selected??0});
        entry.lines=readLyricLines(history.text);
        entry.text=writeLyricLines(entry.lines);
        entry.error='Recovered your draft. Undo restores the newer saved lyrics.';
      }
      entry.selected=Math.min(entry.selected??0,entry.lines.length-1);
      entry.loaded=true;
    }catch(error){entry.error=error.message;}
    finally{
      entry.loading=false;
      if(draft===entry&&!panel.hidden)showDocument();
    }
  }

  function showTrack(){
    if(draft)void loadDraft(draft,track.id);
    showDocument();
  }

  function refreshTrack(render=true){
    if(playing?.kind==='music')fallback=null;
    const next=selected??(playing?.kind==='music'?playing:fallback);
    const changed=next?.id!==track?.id;
    if(changed)stopLoop();
    if(changed&&track){editing=false;tab='manual';}
    track=next;
    const previousSample=sample;
    sample=track&&playback.current===track.id?playback:null;
    if(!hasPosition()||playerLoop()?.start==null)cancelLoopEdit();
    if(changed||!hasPosition()){
      requestedTime=null;
      timestampDirty=false;
      timestamp.setCustomValidity('');
      if(document.activeElement===timestamp)timestamp.blur();
    }else if(requestedTime&&sample!==previousSample){
      // Keep the requested time through stale playback samples so rapid wheel steps accumulate.
      if(sampledTime()===requestedTime.milliseconds||--requestedTime.samples===0)requestedTime=null;
    }
    if(changed){
      if(track&&!drafts.has(track.id))drafts.set(track.id,{text:'',saved:'',loaded:false});
      draft=track?drafts.get(track.id):null;
      if(render&&!panel.hidden)showTrack();
    }else if(render&&!panel.hidden)showPosition();
  }

  function setOpen(open,follow=false){
    inline=open&&follow;
    panel.hidden=!open;
    get('toggle').setAttribute('aria-expanded',String(open&&!inline));
    if(open)showTrack();
    else{
      stopLoop();
      void waveform.update(null);
      editing=false;
      selected=fallback=null;
      refreshTrack();
      publishContext();
    }
  }

  function updateEditedDraft(){
    draft.error=draft.message='';
    persistLyricsHistory(track.id,draft);
    showStatus();
  }

  function recordInput(previousLine=draft.selected,typingLine=null){
    const text=writeLyricLines(draft.lines);
    if(text===draft.text){draft.error=draft.message='';showStatus();return;}
    const now=performance.now();
    if(!typingLine||draft.typing?.line!==typingLine||now-draft.typing.at>lyricsTypingGroupMs){
      draft.undo.push({text:draft.text,line:previousLine});
      if(draft.undo.length>lyricsHistoryLimit)draft.undo.shift();
    }
    draft.typing=typingLine?{line:typingLine,at:now}:null;
    draft.redo=[];
    draft.text=text;
    updateEditedDraft();
  }

  function stepHistory(redo=false){
    if(!draft?.loaded||(!editing&&get('import-actions').hidden))return;
    const from=redo?draft.redo:draft.undo,to=redo?draft.undo:draft.redo;
    const snapshot=from.pop();
    if(!snapshot)return;
    to.push({text:draft.text,line:draft.selected});
    draft.typing=null;

    const previous=draft.lines[draft.selected];
    const looping=isLooping(previous,currentLoop());
    const lines=readLyricLines(snapshot.text);
    const selected=Math.min(snapshot.line,lines.length-1);
    const sameRow=selected===draft.selected&&lines.length===draft.lines.length;
    if(looping&&!sameRow)stopLoop();
    const focused=document.activeElement;
    const focusTarget=editor.contains(focused)?focused.dataset.boundary||'text':null;
    draft.lines=lines;
    draft.selected=selected;
    draft.text=writeLyricLines(lines);
    const line=lines[selected];
    if(looping&&sameRow&&(previous.start!==line.start||previous.end!==line.end))queueLoopEdit(line);
    renderEditor();
    if(focusTarget){
      const field=editorRows[selected][focusTarget];
      field.focus();
      if(focusTarget==='text')document.getSelection()?.collapse(field,field.childNodes.length);
    }
    updateEditedDraft();
    showPosition();
    publishContext();
  }

  function requestScrub(value){
    if(value.phase==='finish'&&hasPosition()&&track.id===value.id){
      requestedTime={milliseconds:Math.round(value.position*1000),samples:2};
    }
    return scrub(value);
  }

  function seekTimestamp(milliseconds){
    if(!hasPosition())return;
    const end=Number.isFinite(sample.duration)&&sample.duration>0?Math.floor(sample.duration*1000):Infinity;
    const target=Math.max(0,Math.min(end,milliseconds));
    const current=playheadTime();
    timestampDirty=false;
    timestamp.setCustomValidity('');
    timestamp.value=formatLyricTime(target);
    if(target===current)return;
    requestedTime={milliseconds:target,samples:2};
    showPosition();
    seek(target/1000);
  }

  function commitTimestamp(){
    if(!timestampDirty||!hasPosition())return true;
    const value=lyricTimeMilliseconds(lyricTimeInput.exec(timestamp.value.trim()));
    if(value===null)return false;
    seekTimestamp(value);
    return true;
  }

  function nudgeTimestamp(step){
    const editedTime=timestampDirty?lyricTimeMilliseconds(lyricTimeInput.exec(timestamp.value.trim())):null;
    seekTimestamp((editedTime??playheadTime())+step);
  }

  timestamp.oninput=()=>{timestampDirty=true;timestamp.setCustomValidity('');};
  timestamp.onblur=()=>{
    commitTimestamp();
    timestampDirty=false;
    timestamp.setCustomValidity('');
    showPosition();
  };
  timestamp.onkeydown=event=>{
    if(event.isComposing)return;
    const step=seekArrowMilliseconds(event);
    if(step&&hasPosition()){
      event.preventDefault();
      nudgeTimestamp(step);
    }else if(event.key==='Enter'){
      event.preventDefault();
      if(!commitTimestamp()){
        timestamp.setCustomValidity('Enter a time like 01:23.456.');
        timestamp.reportValidity();
      }
    }else if(event.key==='Escape'){
      event.preventDefault();
      timestampDirty=false;
      timestamp.blur();
    }
  };
  timestamp.addEventListener('wheel',event=>{
    if(!hasPosition()||!event.deltaY||event.ctrlKey)return;
    event.preventDefault();
    nudgeTimestamp(-Math.sign(event.deltaY));
  },{passive:false});

  function selectLine(index){
    if(index===draft.selected)return;
    stopLoop();
    editorRows[draft.selected].node.classList.remove('selected');
    draft.selected=index;
    editorRows[index].node.classList.add('selected');
    showPosition();
    publishContext();
  }

  function editLines(index,deleteCount,lines,selected){
    stopLoop();
    const previousLine=draft.selected;
    draft.lines.splice(index,deleteCount,...lines);
    if(!draft.lines.length)draft.lines.push(lyricLine());
    draft.selected=Math.min(selected,draft.lines.length-1);
    renderEditor();
    editorRows[draft.selected].text.focus();
    recordInput(previousLine);
    showPosition();
    publishContext();
  }

  function setBoundary(line,edge,value,input){
    const opposite=line[edge==='start'?'end':'start'];
    if(value!==null&&opposite!==null&&(edge==='start'?value>opposite:value<opposite)){
      draft.error='The start time must be at or before the end time.';
      showStatus();
      return false;
    }
    const retarget=value!==line[edge]&&draft.lines[draft.selected]===line&&isLooping(line,currentLoop());
    input.value=value===null?'':formatLyricTime(value);
    line[edge]=value;
    recordInput();
    if(retarget)queueLoopEdit(line);
    showPosition();
    return true;
  }

  function boundaryInput(line,edge,index){
    const input=document.createElement('input');
    input.className='lyrics-boundary';
    input.dataset.boundary=edge;
    input.type='text';
    input.value=line[edge]===null?'':formatLyricTime(line[edge]);
    input.placeholder='–';
    input.autocomplete='off';
    input.spellcheck=false;
    input.setAttribute('aria-label',`${edge==='start'?'Start':'End'} of line ${index+1}`);
    input.title='Enter a time like 01:23.456. Scroll to nudge by 1 ms.';

    function commit(){
      if(!editing||editorRows[index]?.[edge]!==input)return;
      const raw=input.value.trim();
      const value=lyricTimeMilliseconds(lyricTimeInput.exec(raw));
      if(raw&&value===null){
        draft.error='Enter a time like 01:23.456 or leave the field empty.';
        showStatus();
      }else if(value!==line[edge])setBoundary(line,edge,value,input);
      input.value=line[edge]===null?'':formatLyricTime(line[edge]);
    }

    function nudge(step){
      const base=lyricTimeMilliseconds(lyricTimeInput.exec(input.value.trim()))??line[edge]??(hasPosition()?playheadTime():0);
      setBoundary(line,edge,Math.max(0,base+step),input);
    }

    input.onblur=commit;
    input.onkeydown=event=>{
      if(event.isComposing)return;
      const step=seekArrowMilliseconds(event);
      if(step){
        event.preventDefault();
        nudge(step);
      }else if(event.key==='Enter'){
        event.preventDefault();
        commit();
      }else if(event.key==='Escape'){
        event.preventDefault();
        input.value=line[edge]===null?'':formatLyricTime(line[edge]);
      }
    };
    input.addEventListener('wheel',event=>{
      if(!event.deltaY||event.ctrlKey)return;
      event.preventDefault();
      nudge(-Math.sign(event.deltaY));
    },{passive:false});
    return input;
  }

  function insertLineBreaks(index,field,parts){
    const line=draft.lines[index];
    const selection=document.getSelection();
    let before=field.textContent,after='';
    if(selection?.rangeCount){
      const range=selection.getRangeAt(0);
      if(field.contains(range.startContainer)&&field.contains(range.endContainer)){
        const prefix=document.createRange(),suffix=document.createRange();
        prefix.selectNodeContents(field);
        suffix.selectNodeContents(field);
        prefix.setEnd(range.startContainer,range.startOffset);
        suffix.setStart(range.endContainer,range.endOffset);
        before=prefix.toString();
        after=suffix.toString();
      }
    }
    const [first,...rest]=parts;
    const lines=[{...line,text:before+first},...rest.map(lyricLine)];
    if(!before&&!after&&!line.text&&line.start===null&&line.end===null)lines[0]=lyricLine(first);
    lines[lines.length-1].text+=after;
    editLines(index,1,lines,index+lines.length-1);
  }

  function renderEditor(){
    editorRows=draft.lines.map((line,index)=>{
      const node=document.createElement('div');
      node.className='lyrics-edit-row';
      node.classList.toggle('selected',index===draft.selected);
      node.addEventListener('pointerdown',()=>selectLine(index));
      node.addEventListener('focusin',()=>selectLine(index));
      const text=document.createElement('span');
      text.className='lyrics-text';
      text.setAttribute('contenteditable','plaintext-only');
      text.setAttribute('role','textbox');
      text.setAttribute('aria-label',`Lyric line ${index+1}`);
      text.textContent=line.text;
      text.oninput=()=>{line.text=text.textContent;recordInput(draft.selected,line);};
      text.onblur=()=>{if(draft?.typing?.line===line)draft.typing=null;};
      text.onkeydown=event=>{
        if(event.key!=='Enter'||event.altKey||event.metaKey||event.isComposing)return;
        event.preventDefault();
        if(event.repeat)return;
        if(event.ctrlKey)stampLine(event.shiftKey?'end':'start',!event.shiftKey);
        else insertLineBreaks(index,text,['','']);
      };
      text.onpaste=event=>{
        const parts=event.clipboardData.getData('text/plain').split(/\r\n?|\n/);
        if(parts.length<2)return;
        event.preventDefault();
        insertLineBreaks(index,text,parts);
      };
      const start=boundaryInput(line,'start',index),end=boundaryInput(line,'end',index);
      node.append(start,text,end);
      return {node,start,text,end};
    });
    editor.replaceChildren(...editorRows.map(row=>row.node));
  }

  function stampLine(edge,advance=false){
    if(!editing||!hasPosition())return;
    const index=draft.selected;
    const line=draft.lines[index];
    if(setBoundary(line,edge,playheadTime(),editorRows[index][edge])&&advance&&line.text.trim()){
      editorRows[index+1]?.text.focus();
    }
  }

  function followPlayback(){
    setOpen(false);
    setOpen(true,true);
  }
  get('close').onclick=()=>{followPlayback();get('toggle').focus();};
  play.onclick=togglePlayback;
  rate.onchange=async()=>{
    const value=Number(rate.value);
    rate.disabled=true;
    try{
      const applied=await setRate(value);
      if(applied!==value)rate.value=String(playback.playbackRate??1);
    }finally{rate.disabled=false;}
  };
  function selectTab(name){
    if(tab!==name){
      stopLoop();
      tab=name;
      showDocument();
    }
    get(name+'-tab').focus();
  }
  for(const name of tabs){
    const button=get(name+'-tab');
    button.onclick=()=>selectTab(name);
    button.onkeydown=event=>{
      if(event.defaultPrevented||event.isComposing||event.ctrlKey||event.altKey||event.metaKey||event.shiftKey)return;
      if(event.key==='ArrowLeft'||event.key==='ArrowRight'){
        event.preventDefault();
        selectTab(name==='manual'?'automatic':'manual');
      }else if(event.key==='Home'||event.key==='End'){
        event.preventDefault();
        selectTab(event.key==='Home'?'manual':'automatic');
      }
    };
  }
  get('edit').onclick=()=>{
    inline=false;
    get('toggle').setAttribute('aria-expanded','true');
    editing=true;showDocument();
    if(tab==='manual')editorRows[draft.selected].text.focus();
    else get('automatic-tab').focus();
  };
  get('fetch').onclick=async()=>{
    const entry=draft,id=track?.id;
    if(!entry?.loaded||entry.fetching||entry.saving)return;
    const previous=entry.text;
    entry.fetching=true;
    entry.error=entry.message='';
    showStatus();
    try{
      const source=await fetchLyrics(id);
      if(draft!==entry||panel.hidden)return;
      if(entry.text!==previous)throw new Error('Lyrics changed during the lookup. Fetch again to import the result.');
      if(!source)throw new Error('No lyrics found on LRCLIB for this track.');
      const lines=readLyricLines(source);
      const text=writeLyricLines(lines);
      if(text.length>maxLyricsLength)throw new Error('These LRCLIB lyrics exceed the storage limit.');
      if(text===previous){
        entry.message='These lyrics already match LRCLIB.';
        return;
      }
      stopLoop();
      const previousLine=entry.selected;
      entry.lines=lines;
      entry.selected=0;
      recordInput(previousLine);
      entry.importText=text;
      entry.message=text===entry.saved?'Fetched from LRCLIB.':'';
      showDocument();
    }catch(error){entry.error=error.message;}
    finally{
      entry.fetching=false;
      if(draft===entry&&!panel.hidden)showStatus();
    }
  };
  get('done').onclick=()=>{stopLoop();editing=false;showDocument();get('edit').focus();};
  get('stamp').onclick=()=>stampLine('start');
  get('stamp-end').onclick=()=>stampLine('end');
  get('go').onclick=()=>{
    const start=draft.lines[draft.selected].start;
    if(start!==null)seekTimestamp(start);
  };
  loop.onclick=()=>{
    const line=editing&&draft?.loaded?draft.lines[draft.selected]:null;
    if(!canLoop(line))return;
    const id=track.id;
    void requestLoop(isLooping(line,currentLoop())?{id}:{id,start:line.start,end:line.end});
  };
  get('add').onclick=()=>editLines(draft.selected+1,0,[lyricLine()],draft.selected+1);
  get('remove').onclick=()=>editLines(draft.selected,1,[],draft.selected);
  get('undo').onclick=()=>stepHistory();
  get('import-save').onclick=()=>get('save').click();
  get('import-undo').onclick=()=>{
    stepHistory();
    showDocument();
  };
  get('redo').onclick=()=>stepHistory(true);
  get('editor').addEventListener('keydown',event=>{
    if(tab!=='manual'||event.defaultPrevented||event.isComposing||event.altKey||!(event.ctrlKey||event.metaKey))return;
    const key=event.key.toLowerCase();
    if(key!=='z'&&key!=='y')return;
    const boundary=event.target.dataset?.boundary;
    if(boundary){
      const value=draft.lines[draft.selected][boundary];
      if(event.target.value!==(value===null?'':formatLyricTime(value)))return;
    }
    event.preventDefault();
    stepHistory(key==='y'||event.shiftKey);
  });
  get('save').onclick=async()=>{
    const entry=draft,id=track?.id;
    if(!entry?.loaded||entry.saving||entry.text===entry.saved||entry.text.length>maxLyricsLength)return;
    const value=entry.text;
    entry.saving=true;
    entry.error='';
    showStatus();
    try{
      await save(id,value);
      entry.saved=value;
      entry.message='Lyrics saved.';
      persistLyricsHistory(id,entry);
    }catch(error){entry.error=error.message;}
    finally{
      entry.saving=false;
      if(draft===entry)showStatus();
    }
  };

  return {
    setOpen,
    cancelLyricScroll,
    followPlayback,
    get expanded(){return !panel.hidden&&!inline;},
    get canPreview(){return !!draft?.loaded&&!editing;},
    cancelLoopEdit,
    cancelScrub:waveform.cancelScrub,
    openSong(item){
      selected=item;
      refreshTrack(false);
      setOpen(true);
    },
    restoreContext({item,pinned,transcribe,line,tab:editorTab}){
      stopLoop();
      selected=pinned?item:null;
      fallback=pinned?null:item;
      refreshTrack(false);
      editing=transcribe;
      tab=editorTab==='automatic'?'automatic':'manual';
      if(draft&&track.id===item?.id)draft.selected=draft.loaded?Math.min(line,draft.lines.length-1):line;
      setOpen(true);
    },
    update(item,state){
      playing=item;
      playback=state;
      if(!rate.disabled&&Number.isFinite(state.playbackRate))rate.value=String(state.playbackRate);
      refreshTrack();
    },
  };
}
