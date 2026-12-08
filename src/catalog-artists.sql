CREATE TABLE IF NOT EXISTS artists (
  mbid TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS release_groups (
  mbid TEXT PRIMARY KEY,
  name TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS artist_bandcamp_links (
  artist_mbid TEXT NOT NULL REFERENCES artists(mbid) ON DELETE CASCADE,
  url TEXT NOT NULL,
  PRIMARY KEY (artist_mbid, url)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS artist_album_credits (
  source_key TEXT NOT NULL REFERENCES lastfm_matches(source_key) ON DELETE CASCADE,
  credit_type TEXT NOT NULL CHECK (credit_type IN ('album', 'recording')),
  position INTEGER NOT NULL CHECK (position >= 0),
  artist_mbid TEXT NOT NULL REFERENCES artists(mbid),
  release_group_mbid TEXT NOT NULL REFERENCES release_groups(mbid),
  credited_name TEXT NOT NULL,
  join_phrase TEXT NOT NULL,
  PRIMARY KEY (source_key, credit_type, position)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS artist_album_credits_by_artist
  ON artist_album_credits (artist_mbid, release_group_mbid);
CREATE INDEX IF NOT EXISTS artist_album_credits_by_album
  ON artist_album_credits (release_group_mbid, artist_mbid);

CREATE VIEW IF NOT EXISTS artist_albums AS
  SELECT DISTINCT artist_mbid, release_group_mbid
  FROM artist_album_credits;
