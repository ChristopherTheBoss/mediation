const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {JSDOM}=require('jsdom');
const {Mpv,findMpvLibrary}=require('../src/mpv.cjs');

test('the fills attack independently, decay with the chosen fall time, and leave the paths alone',t=>{
  const src=path.join(__dirname,'../src');
  const dom=new JSDOM(fs.readFileSync(path.join(src,'index.html'),'utf8'),{runScripts:'outside-only',pretendToBeVisual:true});
  const w=dom.window,button=w.document.querySelector('#play');
  let frame,time=0;
  w.requestAnimationFrame=fn=>(frame=fn,1);w.cancelAnimationFrame=()=>frame=null;
  w.performance.now=()=>time;
  w.eval(fs.readFileSync(path.join(src,'stereo-peak-meter.js'),'utf8'));
  const meter=w.createStereoPeakMeter(button);t.after(()=>{meter.destroy();w.close();});
  const paths=()=>[...button.querySelectorAll('.play-icon path')].map(p=>p.outerHTML);
  const initial=paths(),level=side=>1-Number(button.querySelector('#peak-'+side+' rect').getAttribute('y'));
  function advance(ms){const fn=frame;frame=null;time+=ms;fn(time);}
  meter.setPlaying(true);meter.setFallMs(1000);meter.sample([0,-30]);advance(0);
  assert.deepEqual([level('left'),level('right')],[1,.25]);
  meter.sample([-Infinity,0]);advance(500);
  assert.deepEqual([level('left'),level('right')],[.25,1]);
  meter.setFallMs(100);advance(50);
  assert.equal(level('left'),0);
  meter.sample([0,-Infinity]);meter.sample([-Infinity,-Infinity]);advance(5);
  assert.equal(level('left'),1,'a peak between repaints survives');
  assert.deepEqual(paths(),initial);
  meter.setPlaying(false);assert.equal(frame,null);assert.equal(button.hasAttribute('data-meter-active'),false);
  meter.sample([0,0]);assert.equal(frame,null);
});

test('bundled libmpv measures distinct stereo sample peaks, including a silent channel',{
  skip:process.platform!=='win32'||!findMpvLibrary(),
},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mediation-peaks-')),file=path.join(dir,'peaks.wav');
  t.after(()=>{fs.rmSync(file,{force:true});fs.rmdirSync(dir);});
  const rate=48000,frames=rate*2,buf=Buffer.alloc(44+frames*4);
  buf.write('RIFF');buf.writeUInt32LE(buf.length-8,4);buf.write('WAVEfmt ',8);buf.writeUInt32LE(16,16);
  buf.writeUInt16LE(1,20);buf.writeUInt16LE(2,22);buf.writeUInt32LE(rate,24);buf.writeUInt32LE(rate*4,28);
  buf.writeUInt16LE(4,32);buf.writeUInt16LE(16,34);buf.write('data',36);buf.writeUInt32LE(frames*4,40);
  for(let i=0;i<frames;i++){
    const sign=i%100<50?1:-1;
    buf.writeInt16LE(i<rate?16384*sign:0,44+4*i);
    buf.writeInt16LE((i<rate?2048:8192)*sign,46+4*i);
  }
  fs.writeFileSync(file,buf);
  const player=new Mpv(null,Buffer.alloc(8),{ao:'null',vo:'null',hwdec:'no'});
  try{
    const readings=[],errors=[];
    player.on('audio-peaks',pair=>{if(pair)readings.push(pair);});player.on('failure',message=>errors.push(message));
    player.command('loadfile',file);player.setPeakMeterActive(true);
    const deadline=Date.now()+6000;
    while(!readings.some(([l,r])=>l===-Infinity&&Math.abs(r+12.04)<.02)&&!errors.length&&Date.now()<deadline)
      await new Promise(resolve=>setTimeout(resolve,30));
    assert.deepEqual(errors,[]);
    assert.ok(readings.some(([l,r])=>Math.abs(l+6.02)<.02&&Math.abs(r+24.08)<.02),'L -6 dBFS, R -24 dBFS');
    assert.ok(readings.some(([l,r])=>l===-Infinity&&Math.abs(r+12.04)<.02),'silent L, R -12 dBFS');
    player.setPeakMeterActive(false);
    const count=readings.length;await new Promise(resolve=>setTimeout(resolve,80));assert.equal(readings.length,count);
  }finally{player.close();}
});
