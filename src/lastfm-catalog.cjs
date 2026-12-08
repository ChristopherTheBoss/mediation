const { DatabaseSync } = require('node:sqlite');
const { randomUUID } = require('node:crypto');
const { lastFmIdentity, lastFmTrackUrl } = require('./lastfm-identity.cjs');
const { synchronizeCatalogArtists } = require('./catalog-artists.cjs');

function readLastFmInputs(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const columns = new Set(db.prepare('PRAGMA table_info(lastfm_listens)').all().map(row => row.name));
    const albumId = columns.has('lastfm_album_id') ? 'lastfm_album_id' : 'NULL';
    const trackUrl = columns.has('lastfm_track_url') ? 'lastfm_track_url' : 'NULL';
    return db.prepare(`
      SELECT artist, album, title, artist_mbid AS artistMbid, album_mbid AS albumMbid,
        track_mbid AS trackMbid, ${albumId} AS lastfmAlbumId,
        max(${trackUrl}) AS lastfmTrackUrl
      FROM lastfm_listens
      GROUP BY artist, album, title, artist_mbid, album_mbid, track_mbid, lastfmAlbumId
    `).all();
  } finally {
    db.close();
  }
}

function lastFmSourceKey(input, albumId = lastFmIdentity(input).albumId) {
  const names = [input.artist, input.album, input.title]
    .map(value => typeof value === 'string' ? value : '');
  return JSON.stringify([...names, input.artistMbid, input.albumMbid,
    input.trackMbid, input.albumArtist, input.releaseYear, input.discNumber,
    input.trackNumber, input.durationMs, albumId]);
}

function readLastFmCatalogKeys(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return new Set(db.prepare('SELECT source_key FROM lastfm_matches').all().map(row => row.source_key));
  } finally {
    db.close();
  }
}

function changePlaytimeRevision(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS lastfm_match_revision (
    id INTEGER PRIMARY KEY CHECK (id=1), revision TEXT NOT NULL
  )`);
  db.prepare('INSERT OR REPLACE INTO lastfm_match_revision VALUES (1, ?)').run(randomUUID());
}

function saveLastFmCatalog(file, inputs, matches) {
  const db = new DatabaseSync(file);
  try {
    db.exec(`
      PRAGMA busy_timeout=5000;
      PRAGMA foreign_keys=ON;
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS lastfm_matches (
        source_key TEXT PRIMARY KEY,
        artist TEXT NOT NULL,
        album TEXT NOT NULL,
        title TEXT NOT NULL,
        lastfm_album_id TEXT,
        lastfm_track_url TEXT,
        artist_mbid TEXT,
        release_group_mbid TEXT,
        recording_mbid TEXT,
        release_track_mbid TEXT,
        match_result TEXT NOT NULL
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS lastfm_matches_album
        ON lastfm_matches (release_group_mbid, lastfm_album_id)
        WHERE lastfm_album_id IS NOT NULL AND release_group_mbid IS NOT NULL;
      CREATE VIEW IF NOT EXISTS lastfm_album_ids AS
        SELECT DISTINCT release_group_mbid, lastfm_album_id FROM lastfm_matches
        WHERE lastfm_album_id IS NOT NULL AND release_group_mbid IS NOT NULL
          AND json_array_length(match_result, '$.conflicts') = 0;
    `);
    const save = db.prepare(`
      INSERT INTO lastfm_matches VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (source_key) DO UPDATE SET
        lastfm_track_url=coalesce(excluded.lastfm_track_url, lastfm_matches.lastfm_track_url),
        artist_mbid=excluded.artist_mbid,
        release_group_mbid=excluded.release_group_mbid,
        recording_mbid=excluded.recording_mbid,
        release_track_mbid=excluded.release_track_mbid,
        match_result=excluded.match_result
    `);
    const sourceKeys = [];
    for (const [index, input] of inputs.entries()) {
      const result = matches[index];
      const identity = lastFmIdentity(input);
      const [artist, album, title] = [input.artist, input.album, input.title]
        .map(value => typeof value === 'string' ? value : '');
      const sourceKey = lastFmSourceKey(input, identity.albumId);
      sourceKeys.push(sourceKey);
      const releaseGroup = result.album.match?.mbid ?? null;
      save.run(sourceKey, artist, album, title, identity.albumId, lastFmTrackUrl(input.lastfmTrackUrl),
        result.artist.match?.mbid ?? null, releaseGroup, result.track.match?.mbid ?? null,
        result.track.match?.trackMbid ?? null, JSON.stringify(result));
    }
    synchronizeCatalogArtists(db, sourceKeys);
    if (inputs.length) changePlaytimeRevision(db);
    db.exec('COMMIT;');
  } finally {
    db.close();
  }
}

function readAlbumObservations(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare(`
      SELECT DISTINCT release_group_mbid AS albumMbid,
        CASE WHEN json_array_length(match_result,'$.conflicts') = 0 THEN recording_mbid END AS recordingMbid
      FROM lastfm_matches WHERE release_group_mbid IS NOT NULL
      ORDER BY albumMbid, recordingMbid
    `).all();
  } finally {
    db.close();
  }
}

function saveDefaultEditions(file, editions) {
  const db = new DatabaseSync(file);
  try {
    db.exec(`
      PRAGMA busy_timeout=5000;
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS musicbrainz_default_editions (
        release_group_mbid TEXT PRIMARY KEY,
        release_mbid TEXT NOT NULL,
        edition TEXT NOT NULL
      ) WITHOUT ROWID;
      DELETE FROM musicbrainz_default_editions;
      CREATE VIEW IF NOT EXISTS lastfm_default_edition_tracks AS
        SELECT m.source_key, e.release_mbid,
          json_extract(t.value, '$[0]') AS release_track_mbid
        FROM lastfm_matches m JOIN musicbrainz_default_editions e USING (release_group_mbid)
        JOIN json_each(e.edition, '$.tracks') t ON t.key=m.recording_mbid
        WHERE json_array_length(t.value)=1
          AND json_array_length(m.match_result,'$.conflicts')=0;
    `);
    const insert = db.prepare('INSERT INTO musicbrainz_default_editions VALUES (?, ?, ?)');
    for (const [albumMbid, edition] of editions) {
      insert.run(albumMbid, edition.mbid, JSON.stringify(edition));
    }
    changePlaytimeRevision(db);
    db.exec('COMMIT;');
  } finally {
    db.close();
  }
}

function readDefaultEditionIds(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare(`
      SELECT release_group_mbid AS albumMbid, release_mbid AS releaseMbid
      FROM musicbrainz_default_editions
    `).all();
  } finally {
    db.close();
  }
}

function saveSpotifyAlbumIds(file, editions, links) {
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE;');
    const save = db.prepare(`
      UPDATE musicbrainz_default_editions SET edition=json_patch(edition, json_object('spotifyAlbumId', ?))
      WHERE release_group_mbid=? AND release_mbid=?
    `);
    for (const { albumMbid, releaseMbid } of editions) save.run(links.get(albumMbid) ?? null, albumMbid, releaseMbid);
    db.exec('COMMIT;');
  } finally {
    db.close();
  }
}

module.exports = {
  lastFmSourceKey, readLastFmInputs, readLastFmCatalogKeys, saveLastFmCatalog,
  readAlbumObservations, saveDefaultEditions, readDefaultEditionIds, saveSpotifyAlbumIds,
};
