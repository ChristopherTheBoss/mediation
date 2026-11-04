const {test}=require('node:test');
const assert=require('node:assert/strict');
const {SONG_RESUME_TTL_MS,rememberPosition,resumePosition,playbackStartPosition}=require('../src/resume-position.cjs');
const song={id:'song',kind:'music'},video={id:'film',kind:'video'};
test('song bookmarks resume within a day and expire at the 24-hour boundary',()=>{
  const state={positions:{}};
  rememberPosition(state,song,{position:37,duration:180,idle:false},1000);
  assert.equal(resumePosition(state,song,1000+SONG_RESUME_TTL_MS-1),37);
  assert.equal(resumePosition(state,song,1000+SONG_RESUME_TTL_MS),0);
  assert.equal(state.positions.song,0);assert.equal(state.positionSavedAt.song,undefined);
});
test('unchanged paused bookmarks and unrelated saves do not refresh their age',()=>{
  const state={positions:{}};
  rememberPosition(state,song,{position:37,duration:180,paused:true},1000);
  rememberPosition(state,song,{position:37,duration:180,paused:true},5000);
  rememberPosition(state,video,{position:22,duration:300},6000);
  assert.equal(state.positionSavedAt.song,1000);
  rememberPosition(state,song,{position:38,duration:180},7000);
  assert.equal(state.positionSavedAt.song,7000);
});
test('legacy and future-dated song bookmarks restart; videos retain indefinite resume',()=>{
  const state={positions:{song:37,film:200},positionSavedAt:{}};
  assert.equal(resumePosition(state,song,1000),0);
  state.positions.song=37;state.positionSavedAt.song=2000;
  assert.equal(resumePosition(state,song,1000),0);
  assert.equal(resumePosition(state,video,SONG_RESUME_TTL_MS*100),200);
});
test('near-complete songs clear bookmarks and idle events cannot overwrite another bookmark',()=>{
  const state={positions:{}};
  rememberPosition(state,song,{position:30,duration:180},1000);
  rememberPosition(state,song,{position:0,duration:180,idle:true},2000);
  assert.equal(state.positions.song,30);
  rememberPosition(state,song,{position:175,duration:180},3000);
  assert.equal(state.positions.song,0);assert.equal(state.positionSavedAt.song,undefined);
});


test('automatic song progression starts fresh, explicit selection resumes, and explicit cues take priority',()=>{
  const state={positions:{song:37,film:200},positionSavedAt:{song:1000}};
  assert.equal(playbackStartPosition(state,song,{reason:'queue-ended',now:2000}),0);
  assert.equal(playbackStartPosition(state,song,{now:2000}),37);
  assert.equal(playbackStartPosition(state,song,{reason:'queue-ended',startAt:12,now:2000}),12);
  assert.equal(playbackStartPosition(state,song,{startAt:0,now:2000}),0);
  assert.equal(playbackStartPosition(state,video,{reason:'queue-ended',now:2000}),200);
  for(const startAt of [-1,NaN,Infinity,'12'])assert.throws(()=>playbackStartPosition(state,song,{startAt}),/Invalid playback start/);
});
