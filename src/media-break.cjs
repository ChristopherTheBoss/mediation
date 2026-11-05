const path=require('node:path');
const DEFAULT_MEDIA_BREAK_MS=3000;
const MAX_MEDIA_BREAK_MS=60000;
function mediaBreakDuration(settings){
  const value=settings.music_media_break_ms;
  if(value===undefined)return DEFAULT_MEDIA_BREAK_MS;
  const number=Number(value);
  return Number.isInteger(number)&&number>=0?Math.min(number,MAX_MEDIA_BREAK_MS):DEFAULT_MEDIA_BREAK_MS;
}
function releaseKey(item){
  const text=value=>String(value||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
  const tags=item.tags||{};
  let folder=path.posix.dirname(String(item.path||'').replaceAll('\\','/'));
  if(/^(?:cd|disc|disk)[ _-]*\d+$|^side[ _-]*[a-z]$/i.test(path.posix.basename(folder)))folder=path.posix.dirname(folder);
  const folderKey=folder&&folder!=='.'?(/^[a-z]:\//i.test(folder)?folder.toLowerCase():folder):null;
  if(text(tags.album))return JSON.stringify([text(tags.album),text(tags.albumArtist||tags.artist)||folderKey]);
  return folderKey;
}
function mediaBoundary(from,to){
  if(from?.kind!=='music'||to?.kind!=='music')return null;
  const key=releaseKey(from);
  if(!key||key!==releaseKey(to))return null;
  const disc=item=>Number.isInteger(item.tags?.discNumber)&&item.tags.discNumber>0?item.tags.discNumber:1;
  if(disc(from)!==disc(to))return {kind:'disc',label:'Disc '+disc(to)};
  const side=item=>/^[A-Z]$/.test(String(item.tags?.vinylSide||'').toUpperCase())?String(item.tags.vinylSide).toUpperCase():null;
  const before=side(from),after=side(to);
  return before&&after&&before!==after?{kind:'side',label:'Side '+after}:null;
}
function createMediaBreak({advance,changed=()=>{},failure=()=>{},now=Date.now,setTimer=setTimeout,clearTimer=clearTimeout}){
  let pending=null,timer=null;
  function cancel(){
    if(!pending)return false;
    clearTimer(timer);timer=null;pending=null;changed();return true;
  }
  function finish(){
    if(!pending)return;
    const next=pending.next;cancel();return advance(next);
  }
  return {
    get pending(){return pending?{...pending}:null;},
    cancel,finish,
    start(boundary,next,duration){
      if(!boundary||!Number.isInteger(duration)||duration<=0||duration>MAX_MEDIA_BREAK_MS)return false;
      cancel();
      const current={...boundary,next,until:now()+duration};pending=current;
      timer=setTimer(()=>{
        if(pending!==current)return;
        try{Promise.resolve(finish()).catch(error=>failure(error.message));}catch(error){failure(error.message);}
      },duration);
      changed();return true;
    }
  };
}
module.exports={DEFAULT_MEDIA_BREAK_MS,MAX_MEDIA_BREAK_MS,mediaBreakDuration,mediaBoundary,createMediaBreak};
