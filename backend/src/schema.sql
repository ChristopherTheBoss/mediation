CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS folders (path TEXT PRIMARY KEY, ordinal INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS media (
 id TEXT PRIMARY KEY, path TEXT UNIQUE, title TEXT NOT NULL DEFAULT '', folder TEXT NOT NULL DEFAULT '',
 kind TEXT CHECK(kind IN ('music','video')), format TEXT NOT NULL DEFAULT '', bytes REAL NOT NULL DEFAULT 0,
 modified REAL NOT NULL DEFAULT 0, present INTEGER NOT NULL DEFAULT 0 CHECK(present IN (0,1)),
 tags TEXT NOT NULL DEFAULT '{}', duration REAL
);
CREATE TABLE IF NOT EXISTS favorites (media_id TEXT PRIMARY KEY REFERENCES media(id));
CREATE TABLE IF NOT EXISTS positions (media_id TEXT PRIMARY KEY REFERENCES media(id), seconds REAL NOT NULL CHECK(seconds >= 0));
CREATE TABLE IF NOT EXISTS lyrics (
 media_id TEXT PRIMARY KEY REFERENCES media(id), text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS media_browse ON media(present,kind,title);
CREATE TABLE IF NOT EXISTS tag_processing (
 media_id TEXT PRIMARY KEY REFERENCES media(id), stamp TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS games (
 id TEXT PRIMARY KEY, appid TEXT NOT NULL UNIQUE, title TEXT NOT NULL, path TEXT NOT NULL, library TEXT NOT NULL,
 manifest TEXT NOT NULL, bytes REAL NOT NULL, modified REAL NOT NULL, buildid TEXT NOT NULL, state_flags INTEGER NOT NULL,
 installed INTEGER NOT NULL CHECK(installed IN (0,1)), active INTEGER NOT NULL CHECK(active IN (0,1))
);
CREATE TABLE IF NOT EXISTS steam_playtime (game_id TEXT PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE, minutes INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS lastfm_listens (
 account TEXT NOT NULL COLLATE NOCASE, played_at INTEGER NOT NULL CHECK(played_at > 0),
 title TEXT NOT NULL, artist TEXT NOT NULL, album TEXT NOT NULL,
 track_mbid TEXT NOT NULL, artist_mbid TEXT NOT NULL, album_mbid TEXT NOT NULL,
 lastfm_album_id TEXT, lastfm_track_url TEXT,
 PRIMARY KEY (account, played_at, artist, title)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS lastfm_sync (
 account TEXT PRIMARY KEY COLLATE NOCASE, imported_through INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lastfm_import_checkpoint (
 account TEXT PRIMARY KEY COLLATE NOCASE, checkpoint TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lastfm_loved_tracks (
 account TEXT NOT NULL COLLATE NOCASE, artist TEXT NOT NULL, title TEXT NOT NULL,
 loved_at INTEGER CHECK(loved_at > 0), track_mbid TEXT NOT NULL, artist_mbid TEXT NOT NULL, url TEXT,
 PRIMARY KEY (account, artist, title)
) WITHOUT ROWID;
