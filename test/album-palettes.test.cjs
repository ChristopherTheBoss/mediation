const {test}=require('node:test');
const assert=require('node:assert/strict');
const {AlbumPalettes}=require('../src/album-palettes.cjs');
const cover=letter=>({url:'mumedia-art://cover/'+letter.repeat(64)});
const flush=()=>new Promise(resolve=>setImmediate(resolve));

test('album palette requests share cover fingerprints, retain only the latest waiting cover and reuse results',async()=>{
  const calls=[],palettes=new AlbumPalettes(asset=>new Promise((resolve,reject)=>calls.push({asset,resolve,reject})));
  const a=palettes.get(cover('a'));assert.equal(palettes.get(cover('a')),a);
  const b=palettes.get(cover('b')),c=palettes.get(cover('c'));
  assert.equal(await b,null);assert.equal(palettes.get(cover('c')),c);assert.equal(calls.length,1);
  calls[0].resolve({light:[],dark:[],cached:false});const first=await a;await flush();
  assert.equal(first.cover,cover('a').url);assert.equal(calls.length,2);assert.equal(calls[1].asset,'c'.repeat(64));
  calls[1].resolve({light:[],dark:[]});await c;
  const cached=await palettes.get(cover('a'));assert.equal(cached.cached,true);assert.equal(calls.length,2);
  await palettes.close();assert.equal(await palettes.get(cover('a')),null);
});

test('missing covers, unsafe assets, extraction errors and shutdown do not poison subsequent palettes',async()=>{
  const calls=[],palettes=new AlbumPalettes(asset=>new Promise((resolve,reject)=>calls.push({asset,resolve,reject})));
  assert.equal(await palettes.get(null),null);
  await assert.rejects(palettes.get({url:'file:///secret.png'}),/Invalid album/);
  const a=palettes.get(cover('a'));calls[0].reject(Error('Bad cover'));await assert.rejects(a,/Bad cover/);
  const b=palettes.get(cover('b')),c=palettes.get(cover('c')),closing=palettes.close();
  assert.equal(await c,null);calls[1].resolve({light:[],dark:[]});await b;await closing;
  assert.equal(calls.length,2);
});
