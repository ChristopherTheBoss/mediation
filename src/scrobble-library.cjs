const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { existsSync } = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

function readScrobbleLibrary(directory, account) {
  const history = path.join(directory, 'library.sqlite');
  const catalog = path.join(directory, 'lastfm-catalog.sqlite');
  const result = { albums: [], counts: [] };
  if (!existsSync(history)) return result;
  const db = new DatabaseSync(history, { readOnly: true, timeout: 3000 });
  try {
    const columns = new Set(db.prepare('PRAGMA table_info(lastfm_listens)').all().map(row => row.name));
    if (!columns.size) return result;
    if (!account) {
      const accounts = db.prepare('SELECT DISTINCT account FROM lastfm_listens LIMIT 2').all();
      if (accounts.length !== 1) return result;
      account = accounts[0].account;
    }
    let hasEditions = false;
    if (existsSync(catalog)) {
      const uri = pathToFileURL(catalog);
      uri.searchParams.set('mode', 'ro');
      db.prepare('ATTACH DATABASE ? AS catalog').run(uri.href);
      hasEditions = !!db.prepare("SELECT 1 FROM catalog.sqlite_schema WHERE name='musicbrainz_default_editions'").get();
    }
    if (!hasEditions) {
      result.counts = db.prepare(`
        SELECT artist, album, title, count(*) AS plays FROM lastfm_listens
        WHERE account=? GROUP BY artist, album, title
      `).all(account);
      return result;
    }
    const lastFmAlbumId = columns.has('lastfm_album_id') ? 'lastfm_album_id' : 'NULL';

    // The catalog stores one match per source identity, while history stores each play.
    const rows = db.prepare(`
      WITH plays AS (
        SELECT artist, album, title, track_mbid, artist_mbid, album_mbid, ${lastFmAlbumId} AS source_album_id,
          count(*) AS plays, max(played_at) AS latest
        FROM lastfm_listens WHERE account=?
        GROUP BY artist, album, title, track_mbid, artist_mbid, album_mbid, source_album_id
      )
      SELECT p.artist, p.album, p.title, p.track_mbid AS sourceTrack, p.plays, p.latest,
        e.release_group_mbid AS albumId, e.release_mbid AS releaseId,
        json_extract(e.edition,'$.date') AS date,
        json_extract(e.edition,'$.spotifyAlbumId') AS spotifyAlbumId,
        m.recording_mbid AS recordingId,
        json_array_length(m.match_result,'$.conflicts')=0 AS cleanTrack,
        json_extract(m.match_result,'$.album.match.name') AS albumName,
        json_extract(m.match_result,'$.album.match.credit') AS albumCredit,
        json_extract(m.match_result,'$.track.match.name') AS trackName,
        json_extract(m.match_result,'$.track.match.length') AS durationMs,
        json_extract(m.match_result,'$.track.match.appearances') AS appearances
      FROM plays p LEFT JOIN catalog.lastfm_matches m
        ON m.source_key=json_array(p.artist,p.album,p.title,p.artist_mbid,p.album_mbid,p.track_mbid,
          NULL,NULL,NULL,NULL,NULL,p.source_album_id)
      LEFT JOIN catalog.musicbrainz_default_editions e USING (release_group_mbid)
    `).all(account);

    const sourceKey = row => JSON.stringify([row.artist, row.album, row.title]);
    const knownSources = new Map();
    for (const row of rows) {
      if (!row.album || !row.albumId || !row.cleanTrack || !row.recordingId) continue;
      const key = sourceKey(row), known = knownSources.get(key);
      if (!knownSources.has(key)) knownSources.set(key, row);
      else if (known && (known.albumId !== row.albumId || known.recordingId !== row.recordingId)) knownSources.set(key, null);
      else if (known && !known.durationMs && row.durationMs) knownSources.set(key, row);
    }
    const albums = new Map();
    for (const source of rows) {
      // Fresh scrobbles may lack a catalog identity until the next metadata match.
      const known = source.albumId ? null : knownSources.get(sourceKey(source));
      const row = known ? { ...known, plays: source.plays, latest: source.latest } : source;
      const durationMs = Number.isFinite(row.durationMs) && row.durationMs > 0 ? row.durationMs : 0;
      const timedPlays = row.albumId && row.cleanTrack && durationMs ? row.plays : 0;
      result.counts.push({ artist: row.artist, album: row.album, title: row.title, plays: row.plays, timedPlays, albumId: row.albumId });
      if (!row.albumId) continue;
      const credit = JSON.parse(row.albumCredit ?? '[]').map(artist => artist.name + (artist.joinPhrase ?? '')).join('').trim();
      if (!albums.has(row.albumId)) albums.set(row.albumId, {
        id: row.albumId, releaseId: row.releaseId, title: row.albumName || row.album, artist: credit || row.artist,
        date: row.date, spotifyAlbumId: row.spotifyAlbumId, latest: 0, playtimeMs: 0, aliases: new Map(), tracks: new Map(),
      });
      const album = albums.get(row.albumId);
      album.latest = Math.max(album.latest, row.latest * 1000);
      album.playtimeMs += timedPlays * durationMs;
      if (row.album) album.aliases.set(JSON.stringify([row.album, credit || row.artist]), [row.album, credit || row.artist]);
      if (!row.cleanTrack) continue;
      const trackId = row.recordingId || row.sourceTrack || JSON.stringify([row.artist, row.title]);
      if (!album.tracks.has(trackId)) album.tracks.set(trackId, {
        id: trackId, recordingMbid: row.recordingId, title: row.trackName || row.title, artist: row.artist, plays: 0, aliases: new Map(),
      });
      const track = album.tracks.get(trackId);
      track.plays += row.plays;
      track.aliases.set(JSON.stringify([row.title, row.artist]), [row.title, row.artist]);
      const position = JSON.parse(row.appearances ?? '[]').find(appearance => appearance.releaseMbid === row.releaseId);
      if (position) {
        track.disc = position.discPosition;
        track.number = position.trackPosition;
      }
    }
    result.albums = [...albums.values()].map(album => ({
      ...album, aliases: [...album.aliases.values()],
      tracks: [...album.tracks.values()].map(track => ({ ...track, aliases: [...track.aliases.values()] })),
    }));
    return result;
  } finally {
    db.close();
  }
}

function loadScrobbleLibrary(directory, account) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: { directory, account } });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', code => {
      if (code) reject(new Error('Could not read imported music history.'));
    });
  });
}

if (!isMainThread) parentPort.postMessage(readScrobbleLibrary(workerData.directory, workerData.account));

module.exports = { readScrobbleLibrary, loadScrobbleLibrary };
