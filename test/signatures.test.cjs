const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const directory=path.join(__dirname,'../src/assets/signatures');

async function fixture(t,{previous,source,roll=0,color,animate=false,reduced=false,reactions={}}={}){
  const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),{runScripts:'outside-only',pretendToBeVisual:true,url:'https://mumedia.local/'});
  t.after(()=>dom.window.close());
  const {window}=dom,requests=[],animations=[];let frame;
  window.matchMedia=()=>({matches:reduced,addEventListener(){},removeEventListener(){}});
  if(animate){
    window.getComputedStyle=target=>({height:target.animatedHeight||(window.document.documentElement.dataset.signatureColor==='rainbow'?'56px':'2px'),opacity:target.animatedOpacity??(window.document.documentElement.dataset.signatureColor==='rainbow'?'1':'0')});
    window.HTMLElement.prototype.animate=function(frames,options){
      const target=this,motion={frames,options,cancelled:false,cancel(){this.cancelled=true;target.animatedHeight=null;target.animatedOpacity=null;}};
      animations.push(motion);return motion;
    };
  }
  if(color)window.localStorage.setItem('mumedia.signatureColor',color);
  for(const [key,value] of Object.entries(reactions))window.localStorage.setItem(key,value);
  if(previous)window.sessionStorage.setItem('mumedia.previousSignature',previous);
  window.Math.random=()=>roll;
  window.requestAnimationFrame=fn=>{frame=fn;};
  window.SVGElement.prototype.getBBox=()=>({x:10,y:30,width:200,height:40});
  window.fetch=async url=>{requests.push(url);return {ok:true,text:async()=>source??fs.readFileSync(path.join(directory,decodeURIComponent(url.split('/').at(-1))),'utf8')};};
  window.eval(fs.readFileSync(path.join(__dirname,'../src/signatures.js'),'utf8')+'\nwindow.testSignatureFiles=BRAND_SIGNATURE_FILES;');
  await new Promise(resolve=>setImmediate(resolve));frame?.();
  return {window,document:window.document,requests,animations};
}

test('Theme previews the selected signature and remembers each asset’s reaction across launches',async t=>{
  const f=await fixture(t);
  const signature=f.window.sessionStorage.getItem('mumedia.previousSignature');
  const key='mumedia.signatureReaction.'+signature;
  const controls=document=>{
    const up=document.querySelector('#theme-signature-reactions [data-reaction="up"]');
    const down=document.querySelector('#theme-signature-reactions [data-reaction="down"]');
    return {up,down,pressed:()=>[up,down].map(button=>button.getAttribute('aria-pressed')==='true')};
  };
  const preview=f.document.getElementById('theme-signature-preview');
  assert.equal(preview.hidden,false);
  assert.equal(preview.style.maskImage,f.document.querySelector('[data-signature-brand]').style.maskImage);
  assert.equal(f.document.getElementById('theme-signature-name').textContent,'Agustina');
  const first=controls(f.document);
  assert.equal(first.up.disabled,false);
  assert.deepEqual(first.pressed(),[false,false]);
  first.up.click();
  assert.deepEqual(first.pressed(),[true,false]);
  first.down.click();
  assert.equal(f.window.localStorage.getItem(key),'down');
  assert.deepEqual(first.pressed(),[false,true]);

  const reactions={[key]:f.window.localStorage.getItem(key)};
  const another=await fixture(t,{reactions,roll:.99});
  assert.notEqual(another.window.sessionStorage.getItem('mumedia.previousSignature'),signature);
  const other=controls(another.document);
  assert.deepEqual(other.pressed(),[false,false]);
  other.up.click();
  assert.equal(another.window.localStorage.getItem(key),'down');

  const restored=await fixture(t,{reactions});
  const again=controls(restored.document);
  assert.deepEqual(again.pressed(),[false,true]);
  again.down.click();
  assert.equal(restored.window.localStorage.getItem(key),null);
  assert.deepEqual(again.pressed(),[false,false]);
});

test('refresh rolls the sidebar signature, omits the backdrop and crops to lettering',async t=>{
  const f=await fixture(t);assert.equal(f.requests.length,1);
  const buttons=[...f.document.querySelectorAll('.signature-mask')];assert.equal(buttons.length,1);
  assert.ok(buttons[0].closest('.sidebar'));
  assert.equal(f.document.querySelector('#searchbar').children.length,1);
  assert.equal(f.document.querySelector('#searchbar').firstElementChild.id,'search');
  assert.ok(buttons.every(button=>button.tagName==='BUTTON'&&button.children.length===1&&button.firstElementChild.className==='signature-ink'),'buttons hold one separate rainbow layer and no permanent SVG');
  const mask=maskDocument(f,buttons[0]);
  assert.equal(mask.documentElement.getAttribute('viewBox'),'5 25 210 50');
  assert.equal(mask.querySelector('rect'),null);
  assert.ok([...mask.querySelectorAll('path')].every(node=>node.getAttribute('fill')==='white'&&node.getAttribute('fill-opacity')==='.5'&&node.getAttribute('stroke')==='white'));
  const previous=f.window.sessionStorage.getItem('mumedia.previousSignature');
  const next=await fixture(t,{previous});assert.notEqual(next.window.sessionStorage.getItem('mumedia.previousSignature'),previous);
});

test('only lettering attributes are imported and all listed assets exist',async t=>{
  const f=await fixture(t,{source:'<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="300" height="100"/><script>alert(1)</script><path d="M0 0L10 10" onclick="alert(1)" style="fill:red"/></svg>'});
  const mask=maskDocument(f,f.document.querySelector('.signature-mask'));
  assert.equal(mask.querySelector('script, rect, [onclick], [onload]'),null);
  assert.equal(mask.querySelector('path').getAttribute('style'),null);
  const listed=Array.from(f.window.testSignatureFiles);
  assert.deepEqual(listed,fs.readdirSync(directory).filter(name=>name.endsWith('.svg')).sort());
});


test('the illegible Solami signature is excluded without deleting its original asset',async t=>{
  const files=fs.readdirSync(directory).filter(name=>name.endsWith('.svg')).sort();
  const rejected='makecalligraphy-com__solami-signature.svg';
  const f=await fixture(t,{roll:(files.indexOf(rejected)+.1)/files.length});
  assert.notEqual(f.window.sessionStorage.getItem('mumedia.previousSignature'),rejected);
  assert.ok(fs.existsSync(path.join(directory,rejected)));
});


test('clicking the sidebar signature toggles its color preference and restores it on a new page',async t=>{
  const f=await fixture(t),buttons=[...f.document.querySelectorAll('[data-signature-brand]')];
  assert.equal(f.document.documentElement.dataset.signatureColor,'normal');
  assert.ok(buttons.every(button=>button.getAttribute('aria-pressed')==='false'));
  const ink=f.document.querySelector('.signature-mask'),maskBefore=ink.style.maskImage;
  buttons[0].click();assert.equal(f.document.documentElement.dataset.signatureColor,'rainbow');
  assert.equal(f.document.querySelector('.signature-mask'),ink);assert.equal(ink.style.maskImage,maskBefore,'toggling preserves exactly the same mask and element');
  assert.ok(buttons.every(button=>button.getAttribute('aria-pressed')==='true'));
  assert.equal(f.window.localStorage.getItem('mumedia.signatureColor'),'rainbow');
  const restored=await fixture(t,{color:f.window.localStorage.getItem('mumedia.signatureColor')});
  assert.equal(restored.document.documentElement.dataset.signatureColor,'rainbow');
  buttons[0].click();assert.equal(f.document.documentElement.dataset.signatureColor,'normal');
  assert.equal(f.window.localStorage.getItem('mumedia.signatureColor'),'normal');assert.equal(f.requests.length,1,'color toggling does not reroll or refetch the signature');
});

test('rainbow masks contain cropped lettering without the hidden preview style or backdrop',async t=>{
  const f=await fixture(t,{color:'rainbow'});
  const masks=[...f.document.querySelectorAll('.signature-mask')];assert.equal(masks.length,1);
  const uri=masks[0].style.maskImage;assert.ok(uri.startsWith('url("data:image/svg+xml,'));
  const xml=decodeURIComponent(uri.slice('url("data:image/svg+xml,'.length,-2));
  const mask=new f.window.DOMParser().parseFromString(xml,'image/svg+xml');
  assert.equal(mask.documentElement.getAttribute('viewBox'),'5 25 210 50');
  assert.equal(mask.querySelector('rect'),null);assert.equal(mask.documentElement.getAttribute('style'),null);
  assert.equal(mask.documentElement.getAttribute('width'),'210');assert.equal(mask.documentElement.getAttribute('height'),'50');
  assert.ok(mask.querySelector('path'));
});


function maskDocument(f,ink){
  const uri=ink.style.maskImage;
  return new f.window.DOMParser().parseFromString(decodeURIComponent(uri.slice('url("data:image/svg+xml,'.length,-2)),'image/svg+xml');
}

test('entrance blur and ink expansion share timing; color clicks animate only opacity',async t=>{
  const f=await fixture(t,{animate:true}),buttons=[...f.document.querySelectorAll('.signature-mask')];
  const masks=buttons.map(button=>button.style.maskImage),spectra=buttons.map(button=>button.querySelector('.signature-spectrum'));
  const entrance=[...f.animations];assert.equal(entrance.length,2);
  for(let i=0;i<entrance.length;i+=2){
    const height=entrance[i],focus=entrance[i+1];
    assert.equal(height.frames[0].height,'2px');assert.equal(height.frames[1].height,'100%');
    assert.equal(focus.frames[0].filter,'blur(5px)');assert.equal(focus.frames[1].filter,'blur(0px)');
    assert.equal(height.options.duration,400);assert.equal(focus.options.duration,height.options.duration);
    assert.equal(focus.options.easing,height.options.easing);
  }
  buttons[0].click();assert.equal(f.animations.length,3);
  assert.equal(f.animations[2].frames[0].opacity,0);assert.equal(f.animations[2].frames[1].opacity,1);
  spectra.forEach(spectrum=>spectrum.animatedOpacity='.6');buttons[0].click();
  assert.ok(f.animations[2].cancelled);
  assert.ok(entrance.every(motion=>!motion.cancelled),'color toggles do not interrupt focus or expansion');
  const out=f.animations[3];assert.equal(out.frames[0].opacity,.6);assert.equal(out.frames[1].opacity,0);
  assert.ok(f.animations.slice(2).every(motion=>motion.frames.every(frame=>frame.height===undefined&&frame.filter===undefined)));
  assert.deepEqual(buttons.map(button=>button.style.maskImage),masks);
  f.window.dispatchEvent(new f.window.Event('pagehide'));assert.ok(f.animations.every(motion=>motion.cancelled));
  const calm=await fixture(t,{animate:true,reduced:true});calm.document.querySelector('.signature-mask').click();assert.equal(calm.animations.length,0);
});

test('unload/load replays both focus and expansion without rerolling, refetching or changing color',async t=>{
  const f=await fixture(t,{animate:true,color:'rainbow'}),buttons=[...f.document.querySelectorAll('.signature-mask')];
  const mask=buttons[0].style.maskImage,selected=f.window.sessionStorage.getItem('mumedia.previousSignature');
  assert.equal(f.animations.length,2);assert.equal(f.window.signatureBranding.toggleLoaded(),false);
  assert.ok(buttons.every(button=>!button.hasAttribute('data-signature-ready')&&!button.style.maskImage));
  assert.ok(f.animations.every(motion=>motion.cancelled));
  assert.equal(f.window.signatureBranding.toggleLoaded(),true);assert.equal(f.animations.length,4);
  assert.ok(buttons.every(button=>button.hasAttribute('data-signature-ready')&&button.style.maskImage===mask));
  assert.equal(f.animations.slice(2).filter(motion=>motion.frames[0].height==='2px').length,1);
  assert.equal(f.animations.slice(2).filter(motion=>motion.frames[0].filter==='blur(5px)').length,1);
  assert.equal(f.requests.length,1);assert.equal(f.window.sessionStorage.getItem('mumedia.previousSignature'),selected);
  assert.equal(f.document.documentElement.dataset.signatureColor,'rainbow');
});
