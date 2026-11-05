const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {analyzeEmbeddedArtwork}=require('../src/embedded-artwork.cjs');
function fixture(t){const root=fs.mkdtempSync(path.join(__dirname,'rust-test-art-'));t.after(()=>{if(path.dirname(root)!==__dirname||!path.basename(root).startsWith('rust-test-art-'))throw Error('Invalid cleanup path');fs.rmSync(root,{recursive:true,force:true});});const data=fs.readFileSync(path.join(__dirname,'../src/assets/mumedia.png')),a=path.join(root,'a.art'),b=path.join(root,'b.art');fs.writeFileSync(a,data);fs.writeFileSync(b,Buffer.concat([data,Buffer.from('different encoded bytes')]));return {a,b,data};}
test('identical embedded copies report one image size and the sum of every occurrence',async t=>{
  const f=fixture(t);const result=await analyzeEmbeddedArtwork(['one','two','empty'],{extract:async id=>id==='empty'?[]:id==='one'?[{file:f.a},{file:f.a}]:[{file:f.a}],inspect:()=>({width:512,height:512})});
  assert.equal(result.status,'identical');assert.equal(result.imageCount,3);assert.equal(result.tracksWithArt,2);assert.equal(result.trackCount,3);assert.equal(result.totalBytes,f.data.length*3);assert.equal(result.images.length,1);assert.equal(result.images[0].bytes,f.data.length);assert.equal(result.images[0].width,512);
});
test('different original image bytes are not called duplicates even at identical dimensions',async t=>{
  const f=fixture(t),result=await analyzeEmbeddedArtwork(['one','two'],{extract:async id=>[{file:id==='one'?f.a:f.b}],inspect:()=>({width:512,height:512})});assert.equal(result.status,'different');assert.deepEqual(result.images,[]);
});
test('single tracks show their embedded pictures, and empty/error/canceled analyses remain distinct',async t=>{
  const f=fixture(t),inspect=()=>({width:10,height:20});const single=await analyzeEmbeddedArtwork(['one'],{extract:async()=>[{file:f.a},{file:f.b}],inspect});assert.equal(single.status,'single');assert.equal(single.images.length,2);
  const empty=await analyzeEmbeddedArtwork(['one','two'],{extract:async()=>[],inspect});assert.equal(empty.status,'empty');
  await assert.rejects(analyzeEmbeddedArtwork(['one'],{extract:async()=>{throw Error('Unreadable tags');},inspect}),/Unreadable/);
  let active=true,calls=0;await assert.rejects(analyzeEmbeddedArtwork(['one','two'],{extract:async()=>{calls++;active=false;return [];},inspect,active:()=>active}),/canceled/);assert.equal(calls,1);
});
