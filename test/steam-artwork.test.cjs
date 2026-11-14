const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {fixture}=require('./helpers/backend.cjs');
const {SteamArtwork}=require('../src/steam-artwork.cjs');

test('Steam covers prefer the local portrait, cache public downloads and tolerate missing art',async t=>{
  const {root,data}=fixture(t);
  const steam=path.join(root,'Steam'),source=path.join(steam,'steamapps','libraryfolders.vdf');
  const cache=path.join(steam,'appcache','librarycache');
  const hashed=path.join(cache,'620','a'.repeat(40));
  await fs.mkdir(hashed,{recursive:true});
  const jpeg=marker=>Buffer.from([0xff,0xd8,marker]);
  await fs.writeFile(path.join(cache,'620_library_600x900.jpg'),jpeg(1));
  await fs.writeFile(path.join(hashed,'library_capsule.jpg'),jpeg(2));
  await fs.writeFile(path.join(hashed,'library_600x900_2x.jpg'),jpeg(3));
  const requests=[];
  const options={
    inspect:bytes=>({width:bytes[2]*100,height:bytes[2]===3?100:bytes[2]*150}),
    fetch:async url=>{
      requests.push(url);
      return url.includes('/440/')?new Response(jpeg(4)):new Response(null,{status:404});
    },
  };
  const body=async response=>Buffer.from(await response.arrayBuffer());
  const covers=new SteamArtwork(data,options);
  assert.deepEqual(await body(await covers.response(source,'620')),jpeg(2));
  assert.equal(requests.length,0);
  const [first,second]=await Promise.all([covers.response(source,'440'),covers.response(source,'440')]);
  assert.equal(first.headers.get('content-type'),'image/jpeg');
  assert.deepEqual(await body(first),jpeg(4));
  assert.deepEqual(await body(second),jpeg(4));
  assert.deepEqual(requests,['https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/440/library_600x900.jpg']);
  const restarted=new SteamArtwork(data,options);
  assert.deepEqual(await body(await restarted.response(source,'440')),jpeg(4));
  await fs.writeFile(path.join(cache,'440_library_600x900.jpg'),jpeg(1));
  assert.deepEqual(await body(await restarted.response(source,'440')),jpeg(1));
  assert.equal(requests.length,1);
  assert.equal((await restarted.response(source,'70')).status,404);
  assert.equal((await restarted.response(source,'70')).status,404);
  assert.equal((await restarted.response(source,'../70')).status,404);
  assert.equal(requests.length,2);
});
