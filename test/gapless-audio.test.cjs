const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {Mpv,findMpvLibrary}=require('../src/mpv.cjs');

// Split partway through a cycle, so a missing or repeated sample is detectable.
const rate=48000,split=25003,total=48000;
function wav(samples){
  const h=Buffer.alloc(44);
  h.write('RIFF');h.writeUInt32LE(samples.length+36,4);h.write('WAVEfmt ',8);
  h.writeUInt32LE(16,16);h.writeUInt16LE(1,20);h.writeUInt16LE(2,22);
  h.writeUInt32LE(rate,24);h.writeUInt32LE(rate*4,28);h.writeUInt16LE(4,32);
  h.writeUInt16LE(16,34);h.write('data',36);h.writeUInt32LE(samples.length,40);
  return Buffer.concat([h,samples]);
}
test('native playlist renders a split lossless tone without dropping or repeating samples',{
  skip:process.platform!=='win32'||!findMpvLibrary(),
},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mediation-gapless-'));
  t.after(()=>{
    for(const name of ['a.wav','b.wav','joined.pcm'])fs.rmSync(path.join(dir,name),{force:true});
    fs.rmdirSync(dir);
  });
  const samples=Buffer.alloc(total*4);
  for(let i=0;i<total;i++){
    const value=Math.round(9000*Math.sin(2*Math.PI*437*i/rate));
    samples.writeInt16LE(value,i*4);samples.writeInt16LE(-value,i*4+2);
  }
  const a=path.join(dir,'a.wav'),b=path.join(dir,'b.wav'),out=path.join(dir,'joined.pcm');
  fs.writeFileSync(a,wav(samples.subarray(0,split*4)));
  fs.writeFileSync(b,wav(samples.subarray(split*4)));
  const player=new Mpv(null,Buffer.alloc(8),{ao:'pcm','ao-pcm-file':out,'ao-pcm-waveheader':'no',
    'audio-format':'s16','audio-channels':'stereo',vo:'null',hwdec:'no',pause:'yes'});
  const started=[],ended=[],errors=[];
  player.on('file-started',id=>started.push(id));player.on('ended',id=>ended.push(id));
  player.on('failure',e=>errors.push(e));
  try{
    player.command('loadfile',a,'replace',-1,'start=0,vid=no');
    player.command('loadfile',b,'append',-1,'start=0,vid=no');
    const ids=[player.get('playlist/0/id'),player.get('playlist/1/id')];
    assert.ok(ids[0]&&ids[1]&&ids[0]!==ids[1]);
    player.command('set','pause','no');
    const deadline=Date.now()+10000;
    while(ended.length<2&&!errors.length&&Date.now()<deadline)await new Promise(r=>setTimeout(r,20));
    assert.deepEqual(errors,[]);assert.deepEqual(started,ids);assert.deepEqual(ended,ids);
  }finally{player.close();}
  const rendered=fs.readFileSync(out);
  assert.equal(rendered.length,samples.length);
  assert.ok(rendered.equals(samples),'joined PCM must match the uninterrupted tone byte for byte');
});
