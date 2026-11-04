const SONG_RESUME_TTL_MS=24*60*60*1000;

function rememberPosition(state,item,playback,now=Date.now()){
  if(!item||!(playback.duration>0)||playback.idle)return;
  state.positionSavedAt??={};
  const seconds=playback.duration-playback.position<8?0:Math.max(0,Number(playback.position)||0);
  if(seconds===0)delete state.positionSavedAt[item.id];
  else if(state.positions[item.id]!==seconds||!state.positionSavedAt[item.id])state.positionSavedAt[item.id]=now;
  state.positions[item.id]=seconds;
}

function resumePosition(state,item,now=Date.now()){
  const seconds=Math.max(0,Number(state.positions[item.id])||0);
  if(item.kind!=='music'||seconds===0)return seconds;
  const savedAt=state.positionSavedAt?.[item.id];
  // Older bookmarks have no trustworthy age, so songs start fresh.
  if(!Number.isFinite(savedAt)||savedAt>now||now-savedAt>=SONG_RESUME_TTL_MS){
    state.positions[item.id]=0;
    if(state.positionSavedAt)delete state.positionSavedAt[item.id];
    return 0;
  }
  return seconds;
}

function playbackStartPosition(state,item,{reason='selected',startAt,now=Date.now()}={}){
  // An explicit position (for example, a future sequencer cue) takes priority.
  if(startAt!==undefined){
    if(!Number.isFinite(startAt)||startAt<0)throw new Error('Invalid playback start position');
    return startAt;
  }
  if(reason==='queue-ended'&&item.kind==='music')return 0;
  return resumePosition(state,item,now);
}

module.exports={SONG_RESUME_TTL_MS,rememberPosition,resumePosition,playbackStartPosition};
