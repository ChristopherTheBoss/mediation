const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {fixture}=require('./helpers/backend.cjs');

test('Rust imports JSON once and persists state across process restarts without changing its backup',async t=>{
  const f=fixture(t),file=path.join(f.data,'library.json');
  const original=JSON.stringify({folders:[f.media],favorites:['a'],positions:{a:45},dll:'custom.dll'});
  fs.writeFileSync(file,original);
  let {backend,library}=await f.open();assert.equal(library.state.positions.a,45);assert.equal(library.state.dll,'custom.dll');
  await backend.call('settings.set',{key:'developer_refresh_button',value:true});
  await backend.call('settings.set',{key:'music_show_scrobbles',value:true});
  await backend.call('settings.set',{key:'developer_desktop_blur',value:true});await backend.close();
  fs.writeFileSync(file,original);({backend,library}=await f.open());
  assert.deepEqual(library.state.favorites,['a']);assert.equal(library.settings.developer_refresh_button,'1');
  assert.equal(library.settings.developer_desktop_blur,'1');
  assert.equal(library.settings.music_show_scrobbles,'1');
  assert.equal(fs.readFileSync(file,'utf8'),original);
  await backend.call('settings.set',{key:'developer_desktop_blur',value:false});
  await backend.call('settings.set',{key:'music_show_scrobbles',value:false});
  await backend.close();fs.writeFileSync(file,'invalid');
  const third=await f.open();assert.deepEqual(third.library.state.positions,{a:45});
  assert.equal(third.library.settings.developer_desktop_blur,'0');
  assert.equal(third.library.settings.music_show_scrobbles,'0');
});
test('Rust reads the existing Electron SQLite schema with index, favorites and resume intact',async t=>{
  const f=fixture(t),file=path.join(f.data,'library.sqlite'),db=new DatabaseSync(file);
  db.exec(fs.readFileSync(path.join(__dirname,'fixtures/library-v2.sql'),'utf8'));
  db.prepare('INSERT INTO settings VALUES (?,?)').run('legacy_imported','1');
  db.prepare('INSERT INTO settings VALUES (?,?)').run('index_initialized','1');
  db.prepare('INSERT INTO settings VALUES (?,?)').run('dll','existing.dll');
  db.prepare('INSERT INTO folders VALUES (?,?)').run(f.media,0);
  const item={id:'old-id',path:path.join(f.media,'Movie.mp4'),title:'Existing film',folder:'Media',kind:'video',format:'MP4',bytes:100,modified:1000};
  db.prepare('INSERT INTO media VALUES (?,?,?,?,?,?,?,?,1)').run(...Object.values(item));
  db.prepare('INSERT INTO favorites VALUES (?)').run(item.id);db.prepare('INSERT INTO positions VALUES (?,?)').run(item.id,72);db.close();
  const {backend,library}=await f.open();
  assert.equal(library.hasIndex,false);assert.deepEqual(library.items,[{...item,tags:{},duration:null}]);assert.deepEqual(library.state.favorites,[item.id]);assert.equal(library.state.positions[item.id],72);
  await backend.close();const verify=new DatabaseSync(file);assert.deepEqual(verify.prepare('PRAGMA foreign_key_check').all(),[]);verify.close();
});
test('invalid legacy JSON is preserved and can be corrected for a later startup',async t=>{
  const f=fixture(t),file=path.join(f.data,'library.json');fs.writeFileSync(file,'invalid');
  await assert.rejects(f.open(),/preserved/);assert.equal(fs.readFileSync(file,'utf8'),'invalid');
  fs.writeFileSync(file,'{"folders":[]}');const {library}=await f.open();assert.deepEqual(library.state.folders,[]);
});
test('backend rejects newer schemas without changing their version',async t=>{
  const f=fixture(t),file=path.join(f.data,'library.sqlite'),db=new DatabaseSync(file);db.exec('PRAGMA user_version=99');db.close();
  await assert.rejects(f.open(),/newer version/);
  const verify=new DatabaseSync(file);assert.equal(verify.prepare('PRAGMA user_version').get().user_version,99);verify.close();
});

test('version 4 scrobbles keep their metadata and accept optional Last.fm fields on reimport',async t=>{
  const f=fixture(t),file=path.join(f.data,'library.sqlite'),db=new DatabaseSync(file);
  db.exec(`
    PRAGMA user_version=4;
    CREATE TABLE lastfm_listens (
      account TEXT NOT NULL COLLATE NOCASE, played_at INTEGER NOT NULL,
      title TEXT NOT NULL, artist TEXT NOT NULL, album TEXT NOT NULL,
      track_mbid TEXT NOT NULL, artist_mbid TEXT NOT NULL, album_mbid TEXT NOT NULL,
      PRIMARY KEY (account,played_at,artist,title)
    ) WITHOUT ROWID;
    INSERT INTO lastfm_listens VALUES ('listener',123,'Track','Artist','Album','track','artist','album');
  `);
  db.close();
  const {backend}=await f.open();
  const account='listener';
  const history=()=>backend.call('lastfm.history',{account});
  const [old]=(await history()).recent;
  assert.equal(old.lastfmAlbumId,undefined);
  const url='https://www.last.fm/music/Artist/_/Track';
  await backend.call('lastfm.append',{account,listens:[{...old,album:'Different',lastfmAlbumId:'9',lastfmTrackUrl:url}]});
  const [stillOld]=(await history()).recent;
  assert.equal(stillOld.album,'Album');
  assert.equal(stillOld.lastfmAlbumId,undefined);
  assert.equal(stillOld.lastfmTrackUrl,url);
  await backend.call('lastfm.append',{account,listens:[{...old,lastfmAlbumId:'42'}]});
  const updated=await history();
  assert.equal(updated.count,1);
  assert.equal(updated.recent[0].lastfmAlbumId,'42');
  assert.equal(updated.recent[0].trackMbid,'track');
  assert.equal(updated.recent[0].lastfmTrackUrl,url);
});
test('playback persistence cannot undo library edits or developer settings',async t=>{
  const f=fixture(t);fs.writeFileSync(path.join(f.media,'Song.flac'),'audio');
  const {backend}=await f.open();let library=await backend.call('folders.add',{folders:[f.media]});const id=library.items[0].id;
  await backend.call('favorites.toggle',{id});await backend.call('settings.set',{key:'developer_refresh_button',value:true});
  await backend.call('playback.save',{positions:{[id]:15},dll:'chosen.dll'});
  library=await backend.call('library.get');
  assert.deepEqual(library.state.folders,[f.media]);assert.deepEqual(library.state.favorites,[id]);assert.equal(library.state.positions[id],15);
  assert.equal(library.settings.developer_refresh_button,'1');
  await backend.call('folders.remove',{folder:f.media});library=await backend.call('library.get');
  assert.deepEqual(library.items,[]);assert.deepEqual(library.state.favorites,[id]);
});

test('transcribed lyrics persist per song across backend restarts',async t=>{
  const f=fixture(t);
  fs.writeFileSync(path.join(f.media,'Song.flac'),'audio');
  fs.writeFileSync(path.join(f.media,'Film.mp4'),'video');
  let {backend}=await f.open();
  const library=await backend.call('folders.add',{folders:[f.media]});
  const song=library.items.find(item=>item.kind==='music');
  const film=library.items.find(item=>item.kind==='video');
  const text='[00:12.34] First line\n[00:17.25] Second line';
  assert.equal(await backend.call('lyrics.get',{id:song.id}),'');
  await backend.call('lyrics.save',{id:song.id,text});
  await assert.rejects(backend.call('lyrics.save',{id:film.id,text}),/Unknown music item/);
  await backend.close();
  ({backend}=await f.open());
  assert.equal(await backend.call('lyrics.get',{id:song.id}),text);
  await backend.call('lyrics.save',{id:song.id,text:''});
  assert.equal(await backend.call('lyrics.get',{id:song.id}),'');
});


test('resume bookmark save times persist across restarts without refreshing unrelated songs',async t=>{
  const f=fixture(t);let {backend}=await f.open();
  await backend.call('playback.save',{positions:{song:37,film:200},positionSavedAt:{song:1000,film:2000,missing:3000},dll:''});
  await backend.close();({backend}=await f.open());
  let library=await backend.call('library.get');
  assert.deepEqual(library.state.positionSavedAt,{song:1000,film:2000});
  await backend.call('playback.save',{positions:{song:37,film:220},positionSavedAt:{song:1000,film:9000},dll:''});
  library=await backend.call('library.get');assert.equal(library.state.positionSavedAt.song,1000);
  await backend.call('playback.save',{positions:{song:0},positionSavedAt:{song:1000},dll:''});
  library=await backend.call('library.get');assert.deepEqual(library.state.positionSavedAt,{});
});
