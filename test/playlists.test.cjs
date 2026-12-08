const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {fixture}=require('./helpers/backend.cjs');
const {createPlaylists}=require('../src/playlists.cjs');

test('legacy order migrates, album insertion and moves keep occurrence IDs across restarts',async t=>{
  const {data}=fixture(t);
  const legacy=new DatabaseSync(path.join(data,'playlists.sqlite'));
  legacy.exec(`
    CREATE TABLE playlists (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
    CREATE TABLE playlist_entries (id INTEGER PRIMARY KEY AUTOINCREMENT, playlist_id INTEGER NOT NULL, track TEXT NOT NULL);
    CREATE INDEX playlist_entry_order ON playlist_entries(playlist_id,id);
    INSERT INTO playlists VALUES(1,'Mix'),(2,'Other');
  `);
  const add=legacy.prepare('INSERT INTO playlist_entries VALUES(?,?,?)');
  for(const [entry,id,song] of [[2,1,'a'],[4,2,'z'],[8,1,'a']]) {
    add.run(entry,id,JSON.stringify({id:song,source:'local',title:song}));
  }
  legacy.close();
  const sources={readAlbum:async()=>({id:'album',title:'Album',artist:'Artist',
    tracks:[{id:'y',number:2},{id:'x',number:1}]})};
  const store=createPlaylists(data,sources);
  let expected;
  try {
    const [original]=await store.list();
    assert.deepEqual(original.tracks.map(t=>t.entryId),[2,8]);
    const inserted=await store.append(1,{kind:'ghost-album',albumId:'album'},8);
    assert.deepEqual(inserted.tracks.map(t=>t.id),['a','x','y','a']);
    const x=inserted.tracks[1].entryId,y=inserted.tracks[2].entryId;
    await store.move(1,8,2);
    await store.move(1,2,null);
    await store.move(1,y,x);
    await store.move(1,8,8);
    await assert.rejects(store.move(1,x,4),/no longer/);
    await assert.rejects(store.append(1,{kind:'ghost-album',albumId:'album'},4),/no longer/);
    expected=[8,y,x,2];
  } finally { await store.close(); }
  const reopened=createPlaylists(data,sources);
  try {
    const [mix,other]=await reopened.list();
    assert.deepEqual(mix.tracks.map(t=>t.entryId),expected);
    assert.deepEqual(other.tracks.map(t=>t.entryId),[4]);
  } finally { await reopened.close(); }
});

test('ordered album drops, repeated songs, ghost and loved identities survive reopening',async t=>{
  const {data}=fixture(t);
  let release;
  const albumReady=new Promise(resolve=>{release=resolve;});
  const sources={
    musicItems:()=>['a','b'].map(id=>({id,kind:'music',title:id,tags:{album:'Album'}})),
    readAlbum:async id=>{
      await albumReady;
      return {id,title:'Imported album',artist:'Band',tracks:[
        {id:'g3',title:'Last',disc:2,number:1},{id:'g2',title:'Second',disc:1,number:2},
        {id:'g1',recordingMbid:'rec1',title:'First',disc:1,number:1},
      ]};
    },
    readLoved:async()=>[{title:'Single',artist:'Artist',url:'https://www.last.fm/music/Artist/_/Single'}],
  };
  const store=createPlaylists(data,sources);
  const playlist=await store.create('  My music ',{kind:'local-album',ids:['b','a']});
  assert.equal(playlist.name,'My music');
  const remote=store.append(playlist.id,{kind:'ghost-album',albumId:'g'});
  const repeat=store.append(playlist.id,{kind:'local-track',id:'b'});
  release();
  await remote;
  const expanded=await repeat;
  assert.deepEqual(expanded.tracks.map(t=>t.id),['b','a','g1','g2','g3','b']);
  assert.equal(expanded.tracks[2].albumArtist,'Band');
  assert.notEqual(expanded.tracks[0].entryId,expanded.tracks.at(-1).entryId);
  await store.append(playlist.id,{kind:'ghost-track',trackId:'g1',albumId:'g'});
  await store.append(playlist.id,{kind:'loved-track',title:'Single',artist:'Artist'});
  const renamed=await store.rename(playlist.id,'Second draft');
  assert.equal(renamed.name,'Second draft');
  const ready=await store.remove(playlist.id,expanded.tracks[0].entryId);
  await store.close();
  const next=createPlaylists(data,sources);
  try{
    assert.deepEqual(await next.list(),[ready]);
    const ghost=await next.entry(ready.id,ready.tracks.at(-2).entryId);
    assert.equal(ghost.recordingMbid,'rec1');
    assert.equal(ghost.albumId,'g');
    assert.equal(ready.tracks.at(-1).url,'https://www.last.fm/music/Artist/_/Single');
  }finally{await next.close();}
});

test('an invalid drop writes neither a partial album nor a new playlist',async t=>{
  const {data}=fixture(t);
  const store=createPlaylists(data,{
    musicItems:()=>[{id:'a',kind:'music',title:'Song'}],
    readAlbum:async()=>null,
  });
  try{
    await assert.rejects(store.create('Missing track',{kind:'local-album',ids:['a','missing']}),/no longer/);
    await assert.rejects(store.create('Missing album',{kind:'ghost-album',albumId:'absent'}),/no longer/);
    await assert.rejects(store.create('  '),/playlist name/);
    const empty=await store.create('Empty');
    const other=await store.create('Other',{kind:'local-track',id:'a'});
    await assert.rejects(store.remove(empty.id,other.tracks[0].entryId),/no longer/);
    assert.deepEqual(await store.list(),[empty,other]);
  }finally{await store.close();}
});

test('a ghost album without matched songs remains available as an album',async t=>{
  const {data}=fixture(t);
  const store=createPlaylists(data,{readAlbum:async id=>({id,title:'Untitled',artist:'Band',tracks:[]})});
  try {
    const playlist=await store.create('History',{kind:'ghost-album',albumId:'album-id'});
    assert.equal(playlist.tracks.length,1);
    assert.equal(playlist.tracks[0].source,'ghost-album');
    assert.equal(playlist.tracks[0].id,'album-id');
  } finally { await store.close(); }
});
