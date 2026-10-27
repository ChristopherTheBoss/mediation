const fs = require('node:fs');
const path = require('node:path');
const {DatabaseSync} = require('node:sqlite');

function contains(folder, file) {
  const normalize = value => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);
  const relative = path.relative(normalize(folder), normalize(file));
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

class LibraryDatabase {
  constructor(file, legacyFile) {
    fs.mkdirSync(path.dirname(file), {recursive:true});
    this.db = new DatabaseSync(file);
    try {
      this.db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
      const version = this.db.prepare('PRAGMA user_version').get().user_version;
      if (version > 2) throw new Error('This library was created by a newer version of µmedia.');
      this.db.exec('PRAGMA journal_mode=WAL;');
      this.transaction(() => {
        this.db.exec(
          "CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);" +
          "CREATE TABLE IF NOT EXISTS folders (path TEXT PRIMARY KEY, ordinal INTEGER NOT NULL);" +
          "CREATE TABLE IF NOT EXISTS media (id TEXT PRIMARY KEY, path TEXT UNIQUE, title TEXT NOT NULL DEFAULT '', folder TEXT NOT NULL DEFAULT '', kind TEXT CHECK(kind IN ('music','video')), format TEXT NOT NULL DEFAULT '', bytes REAL NOT NULL DEFAULT 0, modified REAL NOT NULL DEFAULT 0, present INTEGER NOT NULL DEFAULT 0 CHECK(present IN (0,1)));" +
          "CREATE TABLE IF NOT EXISTS favorites (media_id TEXT PRIMARY KEY REFERENCES media(id));" +
          "CREATE TABLE IF NOT EXISTS positions (media_id TEXT PRIMARY KEY REFERENCES media(id), seconds REAL NOT NULL CHECK(seconds >= 0));" +
          "CREATE INDEX IF NOT EXISTS media_browse ON media(present,kind,title);" +
          "CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, appid TEXT NOT NULL UNIQUE, title TEXT NOT NULL, path TEXT NOT NULL, library TEXT NOT NULL, manifest TEXT NOT NULL, bytes REAL NOT NULL, modified REAL NOT NULL, buildid TEXT NOT NULL, state_flags INTEGER NOT NULL, installed INTEGER NOT NULL CHECK(installed IN (0,1)), active INTEGER NOT NULL CHECK(active IN (0,1)));" +
          "PRAGMA user_version=2;"
        );
      });
      if (!this.setting('legacy_imported')) {
        let state = {folders:[], favorites:[], positions:{}, dll:''};
        if (legacyFile && fs.existsSync(legacyFile)) {
          try {
            const value = JSON.parse(fs.readFileSync(legacyFile, 'utf8'));
            if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid library object');
            state = {
              folders:Array.isArray(value.folders) ? value.folders.filter(x=>typeof x==='string') : [],
              favorites:Array.isArray(value.favorites) ? value.favorites.filter(x=>typeof x==='string') : [],
              positions:value.positions && typeof value.positions==='object' && !Array.isArray(value.positions) ? value.positions : {},
              dll:typeof value.dll==='string' ? value.dll : ''
            };
          } catch(e) { throw new Error('Could not import saved library: '+e.message+'. The saved file has been preserved.'); }
        }
        this.transaction(() => {
          this.writeState(state);
          this.setSetting('legacy_imported','1');
        });
      }
    } catch(e) { this.db.close(); throw e; }
  }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result=fn(); this.db.exec('COMMIT'); return result; }
    catch(e) { this.db.exec('ROLLBACK'); throw e; }
  }
  setting(key) { return this.db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value; }
  setSetting(key,value) { this.db.prepare('INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,value); }
  readState() {
    return {
      folders:this.db.prepare('SELECT path FROM folders ORDER BY ordinal').all().map(x=>x.path),
      favorites:this.db.prepare('SELECT media_id FROM favorites ORDER BY rowid').all().map(x=>x.media_id),
      positions:Object.fromEntries(this.db.prepare('SELECT media_id,seconds FROM positions').all().map(x=>[x.media_id,x.seconds])),
      dll:this.setting('dll') || ''
    };
  }
  writeState(state) {
    this.db.exec('DELETE FROM folders; DELETE FROM favorites; DELETE FROM positions;');
    const folder=this.db.prepare('INSERT OR IGNORE INTO folders VALUES (?,?)');
    [...new Set(state.folders)].forEach((value,index)=>folder.run(value,index));
    const placeholder=this.db.prepare('INSERT OR IGNORE INTO media(id) VALUES (?)');
    const favorite=this.db.prepare('INSERT OR IGNORE INTO favorites VALUES (?)');
    for (const id of state.favorites) {
      if(typeof id!=='string') continue;
      placeholder.run(id); favorite.run(id);
    }
    const position=this.db.prepare('INSERT INTO positions VALUES (?,?)');
    for (const [id,seconds] of Object.entries(state.positions)) {
      if(!Number.isFinite(seconds) || seconds<0) continue;
      placeholder.run(id); position.run(id,seconds);
    }
    this.setSetting('dll',state.dll);
  }
  saveState(state) { this.transaction(()=>this.writeState(state)); }
  hasIndex() { return this.setting('index_initialized')==='1'; }
  getMedia() {
    return this.db.prepare('SELECT id,path,title,folder,kind,format,bytes,modified FROM media WHERE present=1').all()
      .map(row=>({...row})).sort((a,b)=>a.title.localeCompare(b.title));
  }
  updateIndex(items, folders, unreadable=[]) {
    this.transaction(()=>{
      // Keep cached entries only when still in scope and their path could not be read.
      const mark=this.db.prepare('UPDATE media SET present=? WHERE id=?');
      for(const row of this.db.prepare('SELECT id,path FROM media WHERE present=1').all()) {
        const keep=folders.some(folder=>contains(folder,row.path)) && unreadable.some(folder=>contains(folder,row.path));
        mark.run(keep?1:0,row.id);
      }
      const upsert=this.db.prepare(
        'INSERT INTO media(id,path,title,folder,kind,format,bytes,modified,present) VALUES (?,?,?,?,?,?,?,?,1) '+
        'ON CONFLICT(id) DO UPDATE SET path=excluded.path,title=excluded.title,folder=excluded.folder,kind=excluded.kind,format=excluded.format,bytes=excluded.bytes,modified=excluded.modified,present=1'
      );
      for(const item of items) upsert.run(item.id,item.path,item.title,item.folder,item.kind,item.format,item.bytes,item.modified);
      this.setSetting('index_initialized','1');
    });
  }
  getGames() {
    return this.db.prepare('SELECT * FROM games WHERE active=1').all().map(row=>({
      id:row.id,appid:row.appid,title:row.title,path:row.path,library:row.library,manifest:row.manifest,
      kind:'game',folder:'Steam',format:'STEAM',bytes:row.bytes,modified:row.modified,
      buildid:row.buildid,stateFlags:row.state_flags,installed:!!row.installed
    })).sort((a,b)=>a.title.localeCompare(b.title));
  }
  updateGames(result, source) {
    this.transaction(()=>{
      const key=value=>path.resolve(value).toLowerCase();
      const libraries=new Set(result.libraries.map(key));
      const mark=this.db.prepare('UPDATE games SET active=?, installed=CASE WHEN ?=1 THEN 0 ELSE installed END WHERE id=?');
      for(const game of this.db.prepare('SELECT id,library,manifest FROM games WHERE active=1').all()){
        const keep=libraries.has(key(game.library)) && result.unreadable.some(root=>contains(root,game.manifest));
        mark.run(keep?1:0,keep?1:0,game.id);
      }
      const upsert=this.db.prepare(
        'INSERT INTO games(id,appid,title,path,library,manifest,bytes,modified,buildid,state_flags,installed,active) VALUES (?,?,?,?,?,?,?,?,?,?,?,1) '+
        'ON CONFLICT(id) DO UPDATE SET title=excluded.title,path=excluded.path,library=excluded.library,manifest=excluded.manifest,bytes=excluded.bytes,modified=excluded.modified,buildid=excluded.buildid,state_flags=excluded.state_flags,installed=excluded.installed,active=1'
      );
      for(const game of result.games)upsert.run(game.id,game.appid,game.title,game.path,game.library,game.manifest,game.bytes,game.modified,game.buildid,game.stateFlags,Number(game.installed));
      this.setSetting('steam_source',source);
    });
  }
  close() { this.db.close(); }
}
module.exports={LibraryDatabase};
