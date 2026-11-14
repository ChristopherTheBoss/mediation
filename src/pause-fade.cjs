const PAUSE_FADE_MS=220;
const MIN_SPEED=.25;
// Integral of the linear speed ramp. A practical .25x floor avoids the large
// resampler delays seen near .01x; the zero-gain endpoint masks the final stop.
// At 1x this covers .1375 seconds in .220 seconds of wall time.
function rampDistance(duration=PAUSE_FADE_MS,targetSpeed=1){
  return duration/1000*(MIN_SPEED+targetSpeed)/2;
}
// Fade the output gain while preserving the user's volume and the shared A/V clock.
class PauseFade {
  constructor({get,command,changed=()=>{},failure=()=>{},now=()=>performance.now(),schedule=setTimeout,cancel=clearTimeout}) {
    Object.assign(this,{get,command,changed,failure,now,schedule,cancel});
    this.pending=null;
    this.pausedPosition=null;
    this.audioFilterActive=false;
  }
  restore({pause=false}={}) {
    this.pausedPosition=null;
    const fade=this.pending;
    if(!fade)return;
    this.pending=null;
    this.cancel(fade.timer);
    try {if(pause)this.command('set','pause',fade.direction==='in'?'no':'yes');}
    finally {try{this.clearAudioFade();}finally{this.command('set','speed',fade.nextSpeed??fade.speed);}}
  }
  toggle() {
    let interruptedVolume=null,initialGain=null,interruptedSpeed=null,initialSpeed=null;
    if(this.pending?.direction==='in'){
      interruptedVolume=this.pending.volume;
      interruptedSpeed=this.pending.nextSpeed??this.pending.speed;
      initialSpeed=Number(this.get('speed'))||MIN_SPEED;
      initialGain=this.audioGain(this.pending);
      this.cancel(this.pending.timer);
      this.pending=null;
      if(this.get('pause')==='yes'){
        this.command('set','speed',interruptedSpeed);
        this.clearAudioFade();
        this.pausedPosition=Number(this.get('time-pos'))||0;
        this.changed();return;
      }
    } else if(this.pending){this.restore();this.changed();return;}
    else if(this.get('pause')==='yes'){this.resume();return;}
    if(this.get('idle-active')==='yes')return;
    const timestamp=this.get('time-pos'),position=Number(timestamp);
    if(timestamp===null||!Number.isFinite(position)){this.command('set','pause','yes');this.changed();return;}
    const volume=interruptedVolume??(Number(this.get('volume'))||0);
    const speed=interruptedSpeed??(Number(this.get('speed'))||1);
    const fade={direction:'out',position,volume,speed,initialSpeed:initialSpeed??speed,initialGain:initialGain??1,started:this.now(),timer:null};
    this.pending=fade;
    try{this.startAudioFade('out',rampDistance(PAUSE_FADE_MS,fade.initialSpeed),fade.initialGain);}catch(error){this.abort(error);return;}
    this.changed();
    const step=()=>{
      if(this.pending!==fade)return;
      try {
        const progress=Math.min(1,Math.max(0,(this.now()-fade.started)/PAUSE_FADE_MS));
        this.command('set','speed',fade.initialSpeed+(MIN_SPEED-fade.initialSpeed)*progress);
        if(progress===1){
          // Pause before seeking so no audio escapes while restoring the gain.
          this.command('set','pause','yes');
          this.command('set','speed',fade.nextSpeed??fade.speed);
          let seeked=false;
          try {
            if(this.get('seekable')!=='no'){
              this.command('seek',fade.position,'absolute+exact');
              seeked=true;
            }
          } finally {
            this.restore();
            // Paused audio devices may report their old buffer latency after a seek.
            // Keep the requested timestamp stable in the UI and saved resume state.
            if(seeked)this.pausedPosition=fade.position;
            this.changed();
          }
        } else fade.timer=this.schedule(step,Math.min(10,PAUSE_FADE_MS-(this.now()-fade.started)));
      } catch(error) {
        try{this.restore({pause:true});}catch{}
        this.failure(error.message);
        this.changed();
      }
    };
    fade.timer=this.schedule(step,10);
  }
  resume() {
    const timestamp=this.pausedPosition??this.get('time-pos');
    const position=Number(timestamp);
    const seekable=this.get('seekable')!=='no'&&timestamp!==null&&Number.isFinite(position);
    const speed=Number(this.get('speed'))||1;
    const fullLead=rampDistance(PAUSE_FADE_MS,speed);
    const lead=seekable?Math.min(fullLead,Math.max(0,position)):0;
    const fade={direction:'in',speed,position,start:Math.max(0,position-lead),volume:Number(this.get('volume'))||0,
      duration:lead>0?PAUSE_FADE_MS*lead/fullLead:PAUSE_FADE_MS,started:this.now(),waiting:lead>0,progress:0,timer:null};
    this.pausedPosition=null;
    this.pending=fade;
    try {
      this.startAudioFade('in',lead>0?lead:rampDistance(PAUSE_FADE_MS,speed));
      this.command('set','speed',MIN_SPEED);
      if(fade.waiting)this.command('seek',fade.start,'absolute+exact');
      else {this.command('set','speed',MIN_SPEED);this.command('set','pause','no');}
      this.changed();
      const step=()=>{
        if(this.pending!==fade)return;
        try {
          const current=Number(this.get('time-pos'));
          if(fade.waiting){
            // Wait for the paused seek to land before starting audio or the envelope.
            if(this.get('seeking')!=='yes'&&Number.isFinite(current)&&current<=fade.start+Math.min(.03,lead/2)){
              fade.waiting=false;
              fade.started=this.now();
              this.command('set','speed',MIN_SPEED);
              this.command('set','pause','no');
            } else if(this.now()-fade.started>3000)throw new Error('The resume seek did not finish.');
          } else {
            // The seek completes before this wall clock starts. The rewind is the
            // integral of this same linear curve, not 220 ms of media at 1x.
            fade.progress=Math.min(1,Math.max(0,(this.now()-fade.started)/fade.duration));
            this.command('set','speed',MIN_SPEED+(fade.speed-MIN_SPEED)*fade.progress);
            if(fade.progress===1){this.restore();this.changed();return;}
          }
          fade.timer=this.schedule(step,10);
        }catch(error){this.abort(error);}
      };
      fade.timer=this.schedule(step,10);
    }catch(error){this.abort(error);}
  }
  abort(error) {
    try{this.command('set','pause','yes');}catch{}
    try{this.restore();}catch{}
    this.failure(error.message);
    this.changed();
  }
  startAudioFade(direction,mediaDuration,initialGain=1) {
    // fix-pts=yes gives lavfi a zero-based sample clock and maps its output
    // back onto the original A/V timeline after filtering or a seek.
    // It runs before speed resampling, so the duration is media time (the
    // integral of the speed ramp), rather than 220 ms of output time.
    const gain=Math.min(1,Math.max(0,initialGain));
    const graph=(gain<1?'volume='+gain.toFixed(9)+':precision=float,':'')+
      'afade=t='+direction+':st=0:d='+mediaDuration.toFixed(9)+':curve=cub';
    this.command('af','add','@mumedia-pause-fade:lavfi=['+graph+']:fix-pts=yes');
    this.audioFilterActive=true;
  }
  clearAudioFade() {
    if(!this.audioFilterActive)return;
    this.command('af','remove','@mumedia-pause-fade');
    this.audioFilterActive=false;
  }
  audioGain(fade) {
    if(fade.waiting)return 0;
    const p=Math.min(1,Math.max(0,(this.now()-fade.started)/(fade.duration||PAUSE_FADE_MS)));
    const from=fade.direction==='in'?MIN_SPEED:fade.initialSpeed;
    const to=fade.direction==='in'?fade.speed:MIN_SPEED;
    const fraction=(2*from*p+(to-from)*p*p)/(from+to);
    return fade.direction==='in'?fraction**3:fade.initialGain*(1-fraction)**3;
  }
  setVolume(value) {
    if(this.pending)this.pending.volume=value;
    // Only explicit user volume changes touch mpv's volume property. afade
    // applies its envelope to audio samples independently of the volume slider.
    this.command('set','volume',value);
  }
  setSpeed(value) {
    // Let the current envelope finish with the speed used to calculate its media distance.
    if(this.pending)this.pending.nextSpeed=value;
    else this.command('set','speed',value);
  }
  state(value) {
    if(this.pending?.direction==='in')return {...value,paused:false,volume:this.pending.volume};
    if(this.pending)return {...value,paused:true,position:this.pending.position,volume:this.pending.volume};
    return value.paused&&this.pausedPosition!==null?{...value,position:this.pausedPosition}:value;
  }
}
module.exports={PauseFade,PAUSE_FADE_MS,MIN_SPEED,rampDistance};
