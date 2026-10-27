const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {LibraryDatabase}=require('../src/database.cjs');
function fixture(t) {
 const root=fs.mkdtempSync(path.join(__dirname,'reel-db-'));
 const file=path.join(root,'library.sqlite'),legacy=path.join(root,'library.json');
 let db;
 t.after(()=>{db?.close();fs.rmSync(root,{recursive:true,force:true});});
 return {root,file,legacy,open(){return db=new LibraryDatabase(file,legacy);},close(){db.close();db=null;}};
}
function item(root,name='Film.mp4') {
 return {id:name,path:path.join(root,name),title:name,folder:path.basename(root),kind:'video',format:'MP4',bytes:10,modified:1};
}
test('imports JSON once, preserves backup and reopens favorites, positions and index',t=>{
 const f=fixture(t),media=item(f.root);
 const state={folders:[f.root],favorites:[media.id],positions:{[media.id]:45},dll:'C:\\libmpv.dll'};
 const original=JSON.stringify(state);fs.writeFileSync(f.legacy,original);
 let db=f.open();assert.deepEqual(db.readState(),state);assert.equal(db.hasIndex(),false);
 db.updateIndex([media],[f.root]);assert.equal(db.hasIndex(),true);
 assert.equal(fs.readFileSync(f.legacy,'utf8'),original);
 db.saveState({...state,dll:'new.dll'});f.close();fs.writeFileSync(f.legacy,'invalid');
 db=f.open();assert.deepEqual(db.getMedia(),[media]);assert.equal(db.readState().dll,'new.dll');
 assert.deepEqual(db.readState().positions,state.positions);
 assert.deepEqual(db.db.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('malformed legacy data stays intact and migration can be retried',t=>{
 const f=fixture(t);fs.writeFileSync(f.legacy,'invalid');
 assert.throws(()=>new LibraryDatabase(f.file,f.legacy),/preserved/);
 assert.equal(fs.readFileSync(f.legacy,'utf8'),'invalid');
 fs.writeFileSync(f.legacy,'{"folders":["music"]}');
 assert.deepEqual(f.open().readState().folders,['music']);
});
test('rescans update metadata while retaining favorites and resume for returning files',t=>{
 const f=fixture(t),db=f.open(),media=item(f.root);
 db.updateIndex([media],[f.root]);
 const state={folders:[f.root],favorites:[media.id],positions:{[media.id]:12},dll:''};db.saveState(state);
 db.updateIndex([{...media,title:'Updated'}],[f.root]);
 assert.equal(db.getMedia()[0].title,'Updated');assert.deepEqual(db.readState(),state);
 db.updateIndex([],[f.root]);assert.deepEqual(db.getMedia(),[]);
 db.updateIndex([media],[f.root]);assert.deepEqual(db.readState(),state);
});
test('unreadable paths retain cached media but explicit folder removal and boundary matches do not',t=>{
 const f=fixture(t),db=f.open(),folder=path.join(f.root,'music'),sibling=path.join(f.root,'music-extra');
 const a=item(folder,'a.mp4'),b=item(sibling,'b.mp4');
 db.updateIndex([a,b],[f.root]);
 db.updateIndex([],[f.root],[folder]);assert.deepEqual(db.getMedia(),[a]);
 db.updateIndex([],[sibling],[f.root]);assert.deepEqual(db.getMedia(),[]);
 db.updateIndex([a],[folder]);db.updateIndex([],[],[folder]);assert.deepEqual(db.getMedia(),[]);
});
test('failed index transaction rolls back all changes',t=>{
 const f=fixture(t),db=f.open(),media=item(f.root);db.updateIndex([media],[f.root]);
 assert.throws(()=>db.updateIndex([{...media,title:'Changed'},{...item(f.root,'bad'),kind:'invalid'}],[f.root]));
 assert.deepEqual(db.getMedia(),[media]);
});
test('rejects newer schema without overwriting it',t=>{
 const f=fixture(t),raw=new DatabaseSync(f.file);raw.exec('PRAGMA user_version=99');raw.close();
 assert.throws(()=>new LibraryDatabase(f.file,f.legacy),/newer version/);
 const verify=new DatabaseSync(f.file);assert.equal(verify.prepare('PRAGMA user_version').get().user_version,99);verify.close();
});

test('v1 schema upgrades preserve existing media, favorites and positions',t=>{
 const f=fixture(t),db=f.open(),media=item(f.root);
 db.updateIndex([media],[f.root]);
 const state={folders:[f.root],favorites:[media.id],positions:{[media.id]:12},dll:'custom.dll'};
 db.saveState(state);db.db.exec('DROP TABLE games; PRAGMA user_version=1;');f.close();
 const reopened=f.open();assert.deepEqual(reopened.readState(),state);assert.deepEqual(reopened.getMedia(),[media]);
 assert.equal(reopened.db.prepare('PRAGMA user_version').get().user_version,2);assert.deepEqual(reopened.getGames(),[]);
});
test('Steam records persist separately and rescans preserve offline games and favorites',t=>{
 const f=fixture(t),db=f.open(),library=path.join(f.root,'Steam');
 const game={...item(library,'Game'),id:'steam:100',appid:'100',kind:'game',folder:'Steam',format:'STEAM',library,manifest:path.join(library,'steamapps','appmanifest_100.acf'),buildid:'10',stateFlags:4,installed:true};
 const source=path.join(library,'steamapps','libraryfolders.vdf');
 const result={games:[game],libraries:[library],unreadable:[]};
 db.updateGames(result,source);db.saveState({folders:[],favorites:[game.id],positions:{},dll:''});
 assert.deepEqual(db.getGames(),[game]);assert.deepEqual(db.getMedia(),[]);f.close();
 const reopened=f.open();assert.deepEqual(reopened.getGames(),[game]);assert.equal(reopened.setting('steam_source'),source);
 reopened.updateIndex([],[]);assert.deepEqual(reopened.getGames(),[game]);
 reopened.updateGames({...result,games:[],unreadable:[path.join(library,'steamapps')]},source);
 assert.deepEqual(reopened.getGames(),[{...game,installed:false}]);
 reopened.updateGames({...result,games:[],unreadable:[game.manifest]},source);assert.deepEqual(reopened.getGames(),[{...game,installed:false}]);
 reopened.updateGames({...result,games:[]},source);assert.deepEqual(reopened.getGames(),[]);
 reopened.updateGames(result,source);assert.deepEqual(reopened.readState().favorites,[game.id]);
 reopened.updateGames({games:[],libraries:[],unreadable:[library]},source);assert.deepEqual(reopened.getGames(),[]);
});
