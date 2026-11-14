
const fs = require('node:fs');
const path = require('node:path');
const {EventEmitter} = require('node:events');
const {PauseFade}=require('./pause-fade.cjs');
function findMpvLibrary(dll){
  const candidates=[dll,process.env.LIBMPV_PATH,...['libmpv-2.dll','mpv-2.dll','libmpv.dll'].map(n=>path.join(__dirname,'..','native',n))].filter(Boolean);
    return candidates.find(f=>fs.existsSync(f));
}
class Mpv extends EventEmitter {
  constructor(dll,windowHandle,options={}) {
    super();
    const koffi = require('koffi');
    const selected=findMpvLibrary(dll);
    if(!selected) throw new Error('Choose a Windows x64 libmpv DLL to enable playback.');
    this.lib=koffi.load(selected);
    this.api={};
    for(const [name,signature] of Object.entries({create:'void *mpv_create()',initialize:'int mpv_initialize(void *ctx)',option:'int mpv_set_option_string(void *ctx, const char *name, const char *value)',command:'int mpv_command(void *ctx, const char **args)',property:'void *mpv_get_property_string(void *ctx, const char *name)',free:'void mpv_free(void *data)',destroy:'void mpv_terminate_destroy(void *ctx)',error:'const char *mpv_error_string(int error)',wait:'void *mpv_wait_event(void *ctx, double timeout)'})) this.api[name]=this.lib.func(signature);
    this.eventType=koffi.struct({event_id:'int',error:'int',reply_userdata:'uint64_t',data:'void *'});
    this.endType=koffi.struct({reason:'int',error:'int'});
    this.koffi=koffi;
    this.ctx=this.api.create();
    if(!this.ctx) throw new Error('libmpv could not create a playback session.');
    try {
      for(const [name,value] of Object.entries({wid:String(windowHandle.readUInt32LE(0)),config:'no','load-scripts':'no','input-default-bindings':'no','input-vo-keyboard':'no',terminal:'no','audio-pitch-correction':'no','audio-buffer':'0.02','audio-resample-max-output-size':'5','cursor-autohide':'no',idle:'yes','keep-open':'no',hwdec:'auto-safe','force-window':'no',...options})) this.check(this.api.option(this.ctx,name,value));
      this.check(this.api.initialize(this.ctx));
      this.pauseFade=new PauseFade({get:name=>this.get(name),command:(...args)=>this.rawCommand(...args),changed:()=>this.tick(),failure:message=>this.emit('failure',message)});
      this.timer=setInterval(()=>this.tick(),200);
    } catch(e) {this.close();throw e;}
  }
  check(code) {if(code<0) throw new Error(this.api.error(code));}
  rawCommand(...args) {this.check(this.api.command(this.ctx,[...args.map(String),null]));}
  togglePause(){this.pauseFade.toggle();}
  command(...args) {
    // Internal fullscreen holds remain immediate; explicit user pause uses togglePause.
    const [operation,name,value]=args;
    if(operation==='cycle'&&name==='pause')return this.togglePause();
    if(operation==='set'&&name==='volume')return this.pauseFade.setVolume(Number(value));
    if(operation==='set'&&name==='speed')return this.pauseFade.setSpeed(Number(value));
    if(['loadfile','stop','seek'].includes(operation)||(operation==='set'&&name==='pause'))
      this.pauseFade?.restore({pause:operation==='seek'});
    return this.rawCommand(...args);
  }
  get(name) {
    const ptr=this.api.property(this.ctx,name);
    if(!ptr) return null;
    try{return this.koffi.decode(ptr,'char',-1);}finally{this.api.free(ptr);}
  }
  tick() {
    try {
      for(let i=0;i<100;i++) {
        const ev=this.koffi.decode(this.api.wait(this.ctx,0),this.eventType);
        if(ev.event_id===0) break;
        if(ev.event_id===8)this.emit('file-loaded',this.get('path'));
        if(ev.event_id===7 && ev.data) {
          const end=this.koffi.decode(ev.data,this.endType);
          if(end.reason===0){this.pauseFade?.restore();this.emit('ended');}
          if(end.reason===4) this.emit('failure',this.api.error(end.error));
        }
      }
      this.emit('state',this.pauseFade.state({position:Number(this.get('time-pos'))||0,duration:Number(this.get('duration'))||0,paused:this.get('pause')==='yes',volume:Number(this.get('volume'))||0,idle:this.get('idle-active')==='yes'}));
    }catch(e){this.emit('failure',e.message);}
  }
  close(){clearInterval(this.timer);try{this.pauseFade?.restore();}catch{}if(this.ctx){this.api.destroy(this.ctx);this.ctx=null;}}
}
module.exports={Mpv,findMpvLibrary};
