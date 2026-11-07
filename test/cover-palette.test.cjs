const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const item=(id,album='Album')=>({id,kind:'music',folder:'Music',tags:{album,albumArtist:'Artist'}});
const palette={cover:'mumedia-art://cover/'+'a'.repeat(64),default:[{hex:'#7A886D',oklch:[0.6123456789,0.0456789,130.123456789],rgb:[122,136,109],lab:[54,0,5],ratio:.5}],light:[{hex:'#DFE3D1',oklch:[0.91,0.03,120.0123456789],rgb:[223,227,209],lab:[89,0,5],ratio:.4}],dark:[{hex:'#17221A',oklch:[0.23,0.02,145.123456789],rgb:[23,34,26],lab:[12,0,1],ratio:.3}],width:1200,height:1200,sampleWidth:256,sampleHeight:256,algorithm:'K-means',elapsedMs:24,colorProfile:'ICC converted to sRGB',cached:false};
function fixture(t,load){
  const dom=new JSDOM('<section id="palette"><img data-palette-cover hidden><strong data-palette-source></strong><p data-palette-status></p><ul data-palette-default></ul><ul data-palette-light></ul><ul data-palette-dark></ul><p data-palette-details></p></section>',{runScripts:'outside-only'});
  t.after(()=>dom.window.close());const w=dom.window,panel=w.document.querySelector('section');
  w.eval(fs.readFileSync(path.join(__dirname,'../src/cover-palette.js'),'utf8'));
  const controller=w.createCoverPalettePreview({panel,load,key:item=>item.tags.album});t.after(()=>controller.destroy());
  return {w,panel,controller};
}

test('default, light and dark swatches are visible, selectable, and shared across tracks of the current album',async t=>{
  let calls=0;const {panel,controller}=fixture(t,async()=>{calls++;return palette;});
  let changed=0;panel.addEventListener('cover-palette-change',()=>changed++);
  await controller.update(item('one'));assert.equal(panel.dataset.paletteState,'ready');
  assert.equal(panel.querySelector('[data-palette-default] code').textContent,'oklch(0.6123 0.0457 130.12deg)');
  assert.equal(panel.querySelector('[data-palette-light] code').textContent,'oklch(0.9100 0.0300 120.01deg)');
  assert.equal(panel.querySelector('[data-palette-dark] code').textContent,'oklch(0.2300 0.0200 145.12deg)');
  assert.match(panel.querySelector('[data-palette-light] li').title,/Hex #DFE3D1/);
  assert.match(panel.querySelector('[data-palette-details]').textContent,/256 × 256 sample/);
  assert.match(panel.querySelector('[data-palette-details]').textContent,/Whole cover, resized · K-means/);
  assert.equal(panel.querySelector('img').getAttribute('src'),palette.cover);
  await controller.update(item('two'));assert.equal(calls,1);assert.equal(changed,1);
  controller.invalidate();await controller.update(item('two'));assert.equal(calls,2);
  assert.equal(panel.ownerDocument.documentElement.style.length,0,'the preview does not change the application theme');
});

test('a late previous album result cannot replace the current cover or restore colors after idle',async t=>{
  const pending=[];const {panel,controller}=fixture(t,id=>new Promise(resolve=>pending.push({id,resolve})));
  const first=controller.update(item('one'));await Promise.resolve();
  const second=controller.update(item('two','Other'));await Promise.resolve();
  pending[1].resolve(palette);await second;const ready=panel.innerHTML;
  const currentRows=controller.tweaks.default;
  pending[0].resolve({...palette,cover:'old-cover'});await first;assert.equal(panel.innerHTML,ready);
  assert.equal(controller.tweaks.default,currentRows);
  const third=controller.update(item('three','Third'));await Promise.resolve();
  await controller.update(null);pending[2].resolve(palette);await third;
  assert.equal(panel.dataset.paletteState,'idle');assert.equal(panel.querySelectorAll('code').length,0);
  assert.equal(controller.tweaks.default.length,0);
  assert.throws(()=>controller.tweaks.apply(),/No current cover/);
});

test('console OKLCH and population edits preview without changing cached swatches and can be reset',async t=>{
  const value=palette;
  const untouched=JSON.stringify(value),{panel,controller}=fixture(t,async()=>value);
  const tweaks=controller.tweaks;
  await controller.update(item('one'));
  assert.deepEqual([...tweaks.columns],['lightness','chroma','hue','populationFraction']);
  const originalRow=[0.6123,0.0457,130.12,.5];
  assert.deepEqual([...tweaks.default[0]],originalRow,'round original OKLCH values without an RGB/HSL round trip');
  const originalCode=panel.querySelector('[data-palette-default] code').textContent;
  tweaks.default[0]=[.4000123,.6000123,45.6789,.1250123];tweaks.light[0][3]=.75;
  tweaks.apply();
  assert.equal(panel.querySelector('[data-palette-default] code').textContent,'oklch(0.4000 0.6000 45.68deg)');
  assert.deepEqual([...tweaks.default[0]],[.4,.6,45.68,.125],'apply limits precision for every component');
  assert.match(panel.querySelector('[data-palette-default] li').title,/12.5% of sampled pixels/);
  assert.doesNotMatch(panel.querySelector('[data-palette-default] li').title,/Hex|RGB|L\*/,'changed OKLCH colors must not display stale color coordinates');
  assert.equal(panel.querySelector('[data-palette-light] code').textContent,'oklch(0.9100 0.0300 120.01deg)');
  assert.match(panel.querySelector('[data-palette-light] li').title,/75.0%/);
  assert.equal(JSON.stringify(value),untouched);
  const preview=panel.innerHTML;
  tweaks.default[0]=[1,.2,30,.1];tweaks.dark[0][3]=1.1;
  assert.throws(()=>tweaks.apply(),/chroma nonnegative/);
  assert.equal(panel.innerHTML,preview,'a bad later row must not partially apply earlier rows');
  tweaks.reset();
  assert.equal(panel.querySelector('[data-palette-default] code').textContent,originalCode);
  assert.deepEqual([...tweaks.default[0]],originalRow);
  tweaks.default[0][1]=1.2;
  tweaks.apply();
  assert.equal(panel.querySelector('[data-palette-default] code').textContent,'oklch(0.6123 1.2000 130.12deg)','chroma is not a normalized percentage');
  tweaks.default[0][2]=359.999;
  tweaks.apply();
  assert.equal(tweaks.default[0][2],0,'hues rounded to a full turn wrap to zero');
  assert.equal(panel.querySelector('[data-palette-default] code').textContent,'oklch(0.6123 1.2000 0.00deg)');
  assert.equal(controller.tweaks,tweaks,'the console handle survives resets and album changes');
  await controller.update(item('two','Different album'));
  assert.deepEqual([...tweaks.default[0]],originalRow);
});

test('missing art, empty presets, source text, failures and disposal have useful stable states',async t=>{
  const f=fixture(t,async()=>null);await f.controller.update(item('one'));assert.equal(f.panel.dataset.paletteState,'missing');
  const empty=fixture(t,async()=>({...palette,default:[],light:[],dark:[],darkNote:'empty weights'}));
  const song=item('x','<img src=x onerror=evil()>');await empty.controller.update(song);
  assert.equal(empty.panel.querySelectorAll('.palette-empty').length,3);
  assert.equal(empty.panel.querySelector('[data-palette-source]').children.length,0);
  assert.match(empty.panel.querySelector('[data-palette-details]').textContent,/Dark selection: empty weights/);
  const older=fixture(t,async()=>({...palette,default:undefined}));await older.controller.update(item('older'));
  assert.match(older.panel.querySelector('[data-palette-default]').textContent,/Restart the application/);
  assert.equal(older.panel.querySelector('[data-palette-light] code').textContent,'oklch(0.9100 0.0300 120.01deg)');
  const legacy={...palette};for(const theme of ['default','light','dark'])legacy[theme]=palette[theme].map(({oklch,...rest})=>rest);
  const prior=fixture(t,async()=>legacy);await prior.controller.update(item('prior'));
  assert.equal(prior.panel.querySelector('[data-palette-light] code').textContent,'#DFE3D1');
  assert.deepEqual([...prior.controller.tweaks.light[0]],[null,null,null,.4]);
  assert.throws(()=>prior.controller.tweaks.apply(),/Restart the application for OKLCH/);
  assert.match(prior.panel.querySelector('[data-palette-status]').textContent,/Restart the application for OKLCH/);
  const failed=fixture(t,async()=>{throw Error('Decode failed');});await failed.controller.update(item('bad'));
  assert.equal(failed.panel.dataset.paletteState,'error');assert.match(failed.panel.textContent,/Decode failed/);
  let resolve;const closed=fixture(t,()=>new Promise(done=>resolve=done));const job=closed.controller.update(item('last'));await Promise.resolve();closed.controller.destroy();resolve(palette);await job;
  assert.equal(closed.panel.querySelectorAll('code').length,0);
});
