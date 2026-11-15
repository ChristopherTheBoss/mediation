CREATE TABLE IF NOT EXISTS lastfm_playtime_state (
  account TEXT PRIMARY KEY COLLATE NOCASE,
  catalog_revision TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS lastfm_album_playtime (
  account TEXT NOT NULL COLLATE NOCASE,
  album_id TEXT NOT NULL,
  playtime_ms INTEGER NOT NULL,
  PRIMARY KEY (account, album_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS lastfm_album_playtime_rank
  ON lastfm_album_playtime (account, playtime_ms DESC, album_id);

CREATE TABLE IF NOT EXISTS lastfm_album_browse (
  account TEXT NOT NULL COLLATE NOCASE,
  album_id TEXT NOT NULL,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  aliases TEXT NOT NULL DEFAULT '[]',
  search_text TEXT NOT NULL,
  track_count INTEGER NOT NULL,
  latest INTEGER NOT NULL,
  PRIMARY KEY (account, album_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS lastfm_album_browse_names (
  account TEXT NOT NULL COLLATE NOCASE,
  name_key TEXT NOT NULL,
  album_id TEXT NOT NULL,
  PRIMARY KEY (account, name_key, album_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS lastfm_album_browse_names_by_album
  ON lastfm_album_browse_names (account, album_id);

CREATE TABLE IF NOT EXISTS lastfm_playtime_contributions (
  account TEXT NOT NULL COLLATE NOCASE,
  artist TEXT NOT NULL,
  album TEXT NOT NULL,
  title TEXT NOT NULL,
  album_id TEXT NOT NULL,
  playtime_ms INTEGER NOT NULL,
  PRIMARY KEY (account, artist, album, title, album_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS lastfm_playtime_contributions_by_album
  ON lastfm_playtime_contributions (account, album_id);

CREATE TABLE IF NOT EXISTS lastfm_playtime_dirty (
  account TEXT NOT NULL COLLATE NOCASE,
  artist TEXT NOT NULL,
  album TEXT NOT NULL,
  title TEXT NOT NULL,
  PRIMARY KEY (account, artist, album, title)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS lastfm_listens_by_source
  ON lastfm_listens (account, artist, album, title);

CREATE TRIGGER IF NOT EXISTS lastfm_playtime_after_insert
AFTER INSERT ON lastfm_listens BEGIN
  INSERT OR IGNORE INTO lastfm_playtime_dirty VALUES (NEW.account, NEW.artist, NEW.album, NEW.title);
END;
CREATE TRIGGER IF NOT EXISTS lastfm_playtime_after_update
AFTER UPDATE OF account, artist, album, title, artist_mbid, album_mbid, track_mbid ON lastfm_listens
WHEN OLD.account IS NOT NEW.account OR OLD.artist IS NOT NEW.artist OR OLD.album IS NOT NEW.album
  OR OLD.title IS NOT NEW.title OR OLD.artist_mbid IS NOT NEW.artist_mbid
  OR OLD.album_mbid IS NOT NEW.album_mbid OR OLD.track_mbid IS NOT NEW.track_mbid
BEGIN
  INSERT OR IGNORE INTO lastfm_playtime_dirty VALUES (OLD.account, OLD.artist, OLD.album, OLD.title);
  INSERT OR IGNORE INTO lastfm_playtime_dirty VALUES (NEW.account, NEW.artist, NEW.album, NEW.title);
END;
CREATE TRIGGER IF NOT EXISTS lastfm_playtime_after_delete
AFTER DELETE ON lastfm_listens BEGIN
  INSERT OR IGNORE INTO lastfm_playtime_dirty VALUES (OLD.account, OLD.artist, OLD.album, OLD.title);
END;
