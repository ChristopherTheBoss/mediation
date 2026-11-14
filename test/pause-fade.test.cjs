const {test}=require('node:test');
const assert=require('node:assert/strict');
const {PauseFade,PAUSE_FADE_MS,MIN_SPEED,rampDistance}=require('../src/pause-fade.cjs');
const LABEL='@mumedia-pause-fade';
function fixture(){
  let time=0,id=0;
  const timers=new Map(),commands=[],errors=[],values={'time-pos':'12.345',volume:'75',speed:'1',pause:'no','idle-active':'no',seekable:'yes'};
  const fade=new PauseFade({get:key=>values[key]??null,command:(...args)=>{
    commands.push(args);
    if(args[0]==='set')values[args[1]]=String(args[2]);
    if(args[0]==='seek')values['time-pos']=String(args[1]);
  },now:()=>time,schedule:(fn,delay)=>{timers.set(++id,{fn,at:time+delay});return id;},cancel:id=>timers.delete(id),failure:error=>errors.push(error)});
  function advance(ms){const end=time+ms;for(;;){const next=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];if(!next||next[1].at>end)break;time=next[1].at;timers.delete(next[0]);next[1].fn();}time=end;}
  return {fade,values,commands,errors,timers,advance};
}
const volumeWrites=f=>f.commands.filter(c=>c[0]==='set'&&c[1]==='volume');
const graphs=f=>f.commands.filter(c=>c[0]==='af'&&c[1]==='add').map(c=>c[2]);
test('pause starts a native cubic fade, ramps for 220 ms and pauses before exact rewind and filter removal',()=>{
  const f=fixture();f.fade.toggle();assert.equal(PAUSE_FADE_MS,220);
  assert.equal(graphs(f)[0],LABEL+':lavfi=[afade=t=out:st=0:d=0.137500000:curve=cub]:fix-pts=yes');
  f.advance(110);assert.equal(Number(f.values.speed),.625);assert.equal(f.values.pause,'no');assert.equal(f.values.volume,'75');
  assert.deepEqual(f.fade.state({position:12.4,paused:false,volume:75}),{position:12.345,paused:true,volume:75});
  f.advance(110);assert.equal(f.values.pause,'yes');assert.equal(f.values.speed,'1');assert.equal(f.values['time-pos'],'12.345');
  assert.ok(f.commands.findIndex(c=>c[0]==='seek')>f.commands.findIndex(c=>c[1]==='pause'&&c[2]==='yes'));
  assert.deepEqual(f.commands.filter(c=>c[0]==='af').at(-1),['af','remove',LABEL]);
  assert.deepEqual(volumeWrites(f),[]);assert.equal(f.timers.size,0);assert.equal(f.fade.state({paused:true,position:12.1}).position,12.345);
});
test('native cubic fades hide the slowest section in either direction',()=>{
  const f=fixture();f.fade.toggle();f.advance(110);assert.ok(f.fade.audioGain(f.fade.pending)<.05);
  f.advance(110);f.fade.toggle();f.advance(10);f.advance(110);assert.ok(f.fade.audioGain(f.fade.pending)<.05);
  assert.equal(f.values.volume,'75');assert.deepEqual(volumeWrites(f),[]);
});
test('a quick second press cancels the pause filter and timer without a stale seek or volume change',()=>{
  const f=fixture();f.fade.toggle();f.advance(90);f.fade.toggle();const count=f.commands.length;f.advance(1000);
  assert.equal(f.commands.length,count);assert.equal(f.values.pause,'no');assert.equal(f.values.speed,'1');assert.equal(f.values.volume,'75');
  assert.ok(!f.commands.some(c=>c[0]==='seek'));assert.equal(f.fade.audioFilterActive,false);
});
test('user volume changes are applied directly and survive the native fade',()=>{
  const f=fixture();f.fade.toggle();f.advance(110);f.fade.setVolume(40);assert.equal(f.values.volume,'40');
  assert.equal(f.fade.state({}).volume,40);f.advance(110);assert.equal(f.values.volume,'40');
  assert.deepEqual(volumeWrites(f),[['set','volume',40]]);
});
test('a selected playback rate takes effect after the current ramp and survives the next ramp',()=>{
  const f=fixture();
  f.fade.toggle();f.advance(110);f.fade.setSpeed(.75);
  assert.equal(f.values.speed,'0.625');
  f.advance(110);assert.equal(f.values.speed,'0.75');
  f.fade.toggle();assert.ok(Math.abs(f.fade.pending.start-(12.345-rampDistance(220,.75)))<1e-9);
  f.advance(120);f.fade.setSpeed(1.5);
  f.advance(110);assert.equal(f.values.speed,'1.5');
});
test('seeking cancels deceleration, pauses, removes only our filter and restores speed',()=>{
  const f=fixture();f.fade.toggle();f.advance(50);f.fade.restore({pause:true});f.values['time-pos']='99';f.advance(1000);
  assert.equal(f.values.pause,'yes');assert.equal(f.values['time-pos'],'99');assert.equal(f.values.speed,'1');assert.equal(f.fade.audioFilterActive,false);
  assert.deepEqual(f.commands.filter(c=>c[0]==='af').at(-1),['af','remove',LABEL]);
});
test('stop, replacement and disposal remove the filter and cancel all scheduled work',()=>{
  const f=fixture();f.fade.toggle();f.advance(60);f.fade.restore();const count=f.commands.length;f.advance(1000);
  assert.equal(f.commands.length,count);assert.equal(f.timers.size,0);assert.equal(f.values.speed,'1');assert.equal(f.fade.audioFilterActive,false);
});
test('nonseekable playback fades and pauses without attempting to rewind',()=>{
  const f=fixture();f.values.seekable='no';f.fade.toggle();f.advance(220);
  assert.equal(f.values.pause,'yes');assert.ok(!f.commands.some(c=>c[0]==='seek'));assert.equal(f.fade.audioFilterActive,false);
});
test('idle and missing timelines do not leave a filter installed, and zero user volume stays zero',()=>{
  const f=fixture();delete f.values['time-pos'];f.fade.toggle();assert.equal(f.values.pause,'yes');assert.equal(graphs(f).length,0);
  f.values.pause='no';f.values['idle-active']='yes';f.fade.toggle();assert.equal(f.values.pause,'no');
  f.values['idle-active']='no';f.values['time-pos']='0';f.values.volume='0';f.fade.toggle();f.advance(220);assert.equal(f.values.volume,'0');assert.equal(f.values.pause,'yes');
});
test('failed seeks clean up the native filter, restore speed and leave playback paused',()=>{
  const f=fixture(),command=f.fade.command;f.fade.command=(...args)=>{if(args[0]==='seek')throw Error('seek failed');command(...args);};
  f.fade.toggle();f.advance(220);assert.deepEqual(f.errors,['seek failed']);assert.equal(f.values.pause,'yes');assert.equal(f.values.speed,'1');assert.equal(f.fade.audioFilterActive,false);
});
test('Mpv keeps internal holds immediate and routes user pause, volume and speed through the controller',()=>{
  const {Mpv}=require('../src/mpv.cjs'),calls=[],player=Object.create(Mpv.prototype);
  player.pauseFade={toggle:()=>calls.push('toggle'),setVolume:v=>calls.push(['volume',v]),setSpeed:v=>calls.push(['speed',v]),restore:options=>calls.push(['restore',options])};player.rawCommand=(...a)=>calls.push(a);
  player.command('cycle','pause');player.command('set','volume',20);player.command('set','speed',1.5);player.command('set','pause','yes');player.command('seek',3,'absolute');player.command('stop');
  assert.deepEqual(calls,['toggle',['volume',20],['speed',1.5],['restore',{pause:false}],['set','pause','yes'],['restore',{pause:true}],['seek',3,'absolute'],['restore',{pause:false}],['stop']]);
});
test('resume installs native fade-in before seeking and does not animate the volume property',()=>{
  const f=fixture();f.fade.toggle();f.advance(220);f.fade.toggle();
  assert.equal(graphs(f).at(-1),LABEL+':lavfi=[afade=t=in:st=0:d=0.137500000:curve=cub]:fix-pts=yes');
  assert.ok(Math.abs(Number(f.values['time-pos'])-12.2075)<1e-9);assert.equal(f.values.pause,'yes');assert.equal(f.fade.state({paused:true}).paused,false);
  f.advance(10);assert.equal(f.values.pause,'no');f.advance(110);assert.equal(Number(f.values.speed),.625);
  f.fade.setVolume(40);f.advance(110);assert.equal(f.values.speed,'1');assert.equal(f.values.volume,'40');assert.equal(f.fade.audioFilterActive,false);
  assert.deepEqual(volumeWrites(f),[['set','volume',40]]);
});
test('resume waits for the seek to land before starting its speed clock',()=>{
  const f=fixture();f.values.pause='yes';const original=f.fade.command;
  f.fade.command=(...args)=>{original(...args);if(args[0]==='seek'){f.values['time-pos']='12.345';f.values.seeking='yes';}};
  f.fade.toggle();f.advance(300);assert.equal(f.values.pause,'yes');assert.equal(f.values.speed,'0.25');
  f.values.seeking='no';f.values['time-pos']='12.2075';f.advance(10);assert.equal(f.values.pause,'no');
  f.advance(110);assert.equal(Number(f.values.speed),.625);f.advance(110);assert.equal(f.values.speed,'1');assert.equal(f.timers.size,0);
});
test('resume near file start shortens the native media fade and acceleration together',()=>{
  const f=fixture();f.values.pause='yes';f.fade.pausedPosition=.1;f.fade.toggle();assert.equal(f.values['time-pos'],'0');
  assert.match(graphs(f)[0],/d=0.100000000:curve=cub/);assert.equal(f.fade.pending.duration,160);
  f.advance(170);assert.equal(f.values.speed,'1');assert.equal(f.fade.audioFilterActive,false);
});
test('pause during fade-in replaces the same labeled filter with a fade-out starting at the estimated native gain',()=>{
  const f=fixture();f.values.pause='yes';f.fade.toggle();f.advance(120);const gain=f.fade.audioGain(f.fade.pending);f.fade.toggle();
  assert.ok(gain>0&&gain<.05);assert.ok(graphs(f).at(-1).includes('volume='+gain.toFixed(9)+':precision=float,afade=t=out'));
  f.advance(220);assert.equal(f.values.pause,'yes');assert.equal(f.values.speed,'1');assert.deepEqual(volumeWrites(f),[]);assert.equal(f.fade.audioFilterActive,false);
});
test('seek and replacement during acceleration remove the envelope and cannot fire a stale timer',()=>{
  for(const pause of [false,true]){const f=fixture();f.values.pause='yes';f.fade.toggle();f.advance(10);f.fade.restore({pause});
    const count=f.commands.length;f.advance(1000);assert.equal(f.commands.length,count);assert.equal(f.values.speed,'1');assert.equal(f.fade.audioFilterActive,false);}
});
test('native filter installation failure aborts without leaving a ramp timer or changing volume',()=>{
  const f=fixture(),command=f.fade.command;f.fade.command=(...args)=>{if(args[0]==='af'&&args[1]==='add')throw Error('filter unavailable');command(...args);};
  f.fade.toggle();assert.deepEqual(f.errors,['filter unavailable']);assert.equal(f.values.pause,'yes');assert.equal(f.fade.pending,null);assert.equal(f.timers.size,0);assert.equal(f.values.volume,'75');
});
test('rewind is the integrated speed curve and native fade duration matches media distance',()=>{
  assert.equal(MIN_SPEED,.25);assert.ok(Math.abs(rampDistance()-.1375)<1e-12);assert.ok(Math.abs(rampDistance(220,2)-.2475)<1e-12);
  const f=fixture();f.values.speed='1.5';f.values.pause='yes';f.fade.toggle();assert.ok(Math.abs(f.fade.pending.start-(12.345-rampDistance(220,1.5)))<1e-9);
  assert.match(graphs(f)[0],/d=0.192500000/);f.fade.restore();assert.equal(f.values.speed,'1.5');
});
test('each 220 ms ramp makes more than four native speed updates but no volume updates',()=>{
  const f=fixture();f.fade.toggle();f.advance(220);const speeds=f.commands.filter(c=>c[1]==='speed').map(c=>c[2]);
  assert.ok(speeds.length>20);assert.ok(speeds.every(s=>s>=MIN_SPEED&&s<=1));assert.ok(speeds.slice(0,22).every((s,i,a)=>i===0||s<=a[i-1]));assert.deepEqual(volumeWrites(f),[]);
});
