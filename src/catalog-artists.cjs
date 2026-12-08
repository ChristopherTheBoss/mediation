const { readFileSync } = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const schema = readFileSync(path.join(__dirname, 'catalog-artists.sql'), 'utf8');

function artistsInstalled(db) {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='view' AND name='artist_albums'").get();
}

function synchronizeCatalogArtists(db, sourceKeys = []) {
  const installed = artistsInstalled(db);
  db.exec(schema);
  const saveArtist = db.prepare(`
    INSERT INTO artists VALUES (?, ?)
    ON CONFLICT (mbid) DO UPDATE SET name=CASE WHEN ? THEN excluded.name ELSE artists.name END
  `);
  const saveAlbum = db.prepare(`
    INSERT INTO release_groups VALUES (?, ?)
    ON CONFLICT (mbid) DO UPDATE SET name=excluded.name
  `);
  const removeCredits = db.prepare('DELETE FROM artist_album_credits WHERE source_key=?');
  const saveCredit = db.prepare('INSERT INTO artist_album_credits VALUES (?, ?, ?, ?, ?, ?, ?)');

  function synchronize(row) {
    const result = JSON.parse(row.match_result);
    const artist = result.artist?.match;
    const album = result.album?.match;
    removeCredits.run(row.source_key);
    saveEntity(artist, row.artist);
    if (!row.release_group_mbid) return;
    saveAlbum.run(row.release_group_mbid, album?.name || row.album);
    addCredits(album?.credit ?? [], 'album');
    if (result.track?.match && !result.conflicts?.length) {
      const credit = result.track?.match?.credit;
      addCredits(credit?.length ? credit : artist ? [artist] : [], 'recording');
    }

    function addCredits(credits, type) {
      for (const [position, credit] of credits.entries()) {
        const id = saveEntity(credit);
        if (!id) continue;
        saveCredit.run(row.source_key, type, position, id, row.release_group_mbid,
          credit.name || credit.canonicalName || artist?.name || row.artist, credit.joinPhrase || '');
      }
    }

    function saveEntity(entity, fallbackName) {
      if (!entity?.mbid) return null;
      const matchedName = entity.mbid === artist?.mbid ? artist.name : null;
      const canonical = entity.canonicalName || matchedName;
      const name = canonical || entity.name || fallbackName;
      if (!name?.trim()) return null;
      saveArtist.run(entity.mbid, name, Number(!!(canonical || (entity === artist && entity.name))));
      return entity.mbid;
    }
  }

  if (installed) {
    const read = db.prepare('SELECT * FROM lastfm_matches WHERE source_key=?');
    for (const key of new Set(sourceKeys)) {
      const row = read.get(key);
      if (row) synchronize(row);
    }
  } else {
    const read = db.prepare('SELECT * FROM lastfm_matches ORDER BY source_key');
    for (const row of read.iterate()) synchronize(row);
  }
}

function ensureCatalogArtists(file) {
  const db = new DatabaseSync(file, { timeout: 5000 });
  try {
    const linksInstalled = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='artist_bandcamp_links'").get();
    if ((artistsInstalled(db) && linksInstalled) ||
        !db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='lastfm_matches'").get()) return;
    db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
    try {
      synchronizeCatalogArtists(db);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  } finally {
    db.close();
  }
}

async function importArtistBandcampLinks(file, catalog) {
  ensureCatalogArtists(file);
  const db = new DatabaseSync(file, { timeout: 5000 });
  try {
    db.exec('PRAGMA foreign_keys=ON');
    const artists = db.prepare('SELECT mbid FROM artists ORDER BY mbid').all().map(row => row.mbid);
    const remove = db.prepare('DELETE FROM artist_bandcamp_links WHERE artist_mbid=?');
    const save = db.prepare('INSERT OR IGNORE INTO artist_bandcamp_links VALUES (?, ?)');
    for (let index = 0; index < artists.length; index += 256) {
      const batch = artists.slice(index, index + 256);
      const rows = await catalog.artistBandcampLinks(batch);
      const returned = new Set(rows.map(row => row.artistMbid));
      if (rows.length !== batch.length || returned.size !== batch.length || batch.some(id => !returned.has(id))) {
        throw new Error('MusicBrainz returned an incomplete artist-link batch.');
      }
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const row of rows) {
          remove.run(row.artistMbid);
          for (const value of row.urls) {
            const url = new URL(value);
            if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port ||
                !/^(?:[a-z0-9-]+\.)?bandcamp\.com$/i.test(url.hostname)) {
              throw new Error('MusicBrainz returned an invalid Bandcamp URL.');
            }
            save.run(row.artistMbid, url.href);
          }
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
    return db.prepare(`SELECT
      (SELECT count(*) FROM artists) AS artists,
      count(DISTINCT artist_mbid) AS artistsWithBandcamp,
      count(*) AS links FROM artist_bandcamp_links`).get();
  } finally {
    db.close();
  }
}

module.exports = { ensureCatalogArtists, synchronizeCatalogArtists, importArtistBandcampLinks };
