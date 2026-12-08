const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { existsSync, readFileSync, statSync } = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { ensureCatalogArtists } = require('./catalog-artists.cjs');
const playtimeSchema = readFileSync(path.join(__dirname, 'album-playtime.sql'), 'utf8');
const nameKey = (title, artist) => JSON.stringify([title, artist].map(name =>
  String(name ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()));

function openHistory(history, catalog) {
  const db = new DatabaseSync(history, { timeout: 5000 });
  try {
    if (existsSync(catalog)) {
      ensureCatalogArtists(catalog);
      const uri = pathToFileURL(catalog);
      uri.searchParams.set('mode', 'ro');
      db.prepare('ATTACH DATABASE ? AS catalog').run(uri.href);
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function scrobbleSchema(db) {
  const columns = new Set(db.prepare('PRAGMA table_info(lastfm_listens)').all().map(row => row.name));
  const catalog = db.prepare('PRAGMA database_list').all().find(row => row.name === 'catalog');
  if (!columns.size || !catalog) return { columns };
  const tables = new Set(db.prepare("SELECT name FROM catalog.sqlite_schema WHERE type='table'").all().map(row => row.name));
  if (!tables.has('musicbrainz_default_editions') || !tables.has('lastfm_matches')) return { columns };
  const revision = tables.has('lastfm_match_revision')
    ? db.prepare('SELECT revision FROM catalog.lastfm_match_revision WHERE id=1').get()?.revision
    : null;
  if (revision) return { columns, catalogRevision: `browse:3:${revision}` };
  const { ino, size, mtimeNs } = statSync(catalog.file, { bigint: true });
  return { columns, catalogRevision: `browse:3:legacy:${ino}:${size}:${mtimeNs}` };
}

function synchronizePlaytime(db, account) {
  // Read the catalog revision and update contributions in one transaction so
  // concurrent imports cannot be acknowledged before their totals are saved.
  db.exec('BEGIN IMMEDIATE');
  try {
    const schema = scrobbleSchema(db);
    if (schema.columns.size && schema.catalogRevision) {
      db.exec(playtimeSchema);
      // Install the identity-column trigger only after confirming old libraries have the column.
      if (schema.columns.has('lastfm_album_id')) db.exec(`
        CREATE TRIGGER IF NOT EXISTS lastfm_playtime_after_album_id
        AFTER UPDATE OF lastfm_album_id ON lastfm_listens WHEN OLD.lastfm_album_id IS NOT NEW.lastfm_album_id
        BEGIN
          INSERT OR IGNORE INTO lastfm_playtime_dirty VALUES (NEW.account, NEW.artist, NEW.album, NEW.title);
        END;
      `);
      const accounts = account ? [{ account }] : db.prepare('SELECT DISTINCT account FROM lastfm_listens UNION SELECT account FROM lastfm_playtime_state').all();
      for (const row of accounts) refreshAccountPlaytime(db, row.account, schema);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function refreshAccountPlaytime(db, account, schema) {
  const revision = schema.catalogRevision;
  const previous = db.prepare('SELECT catalog_revision FROM lastfm_playtime_state WHERE account=?').get(account);
  const rebuild = previous?.catalog_revision !== revision;
  if (rebuild) {
    db.prepare('DELETE FROM lastfm_playtime_contributions WHERE account=?').run(account);
    db.prepare('DELETE FROM lastfm_album_playtime WHERE account=?').run(account);
    db.prepare('DELETE FROM lastfm_album_browse WHERE account=?').run(account);
    db.prepare('DELETE FROM lastfm_album_browse_names WHERE account=?').run(account);
  }
  const affected = new Set();
  if (!rebuild) {
    const dirty = db.prepare('SELECT artist, album, title FROM lastfm_playtime_dirty WHERE account=?').all(account);
    if (!dirty.length) return;
    const oldAlbums = db.prepare(`SELECT DISTINCT p.album_id FROM lastfm_playtime_dirty d
      JOIN lastfm_playtime_contributions p USING (account, artist, album, title) WHERE d.account=?`);
    for (const { album_id } of oldAlbums.iterate(account)) affected.add(album_id);
    const remove = db.prepare('DELETE FROM lastfm_playtime_contributions WHERE account=? AND artist=? AND album=? AND title=?');
    for (const { artist, album, title } of dirty) remove.run(account, artist, album, title);
  }
  const add = db.prepare(`INSERT INTO lastfm_playtime_contributions VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT DO UPDATE SET playtime_ms=playtime_ms+excluded.playtime_ms`);
  const summaries = new Map();
  for (const { row, playtimeMs } of resolvedScrobbles(db, account, schema, { dirtyOnly: !rebuild, details: rebuild ? 'summary' : false })) {
    if (!row.albumId) continue;
    add.run(account, row.artist, row.album, row.title, row.albumId, playtimeMs);
    if (rebuild) collectAlbumSummary(summaries, row);
    else affected.add(row.albumId);
  }
  if (rebuild) {
    db.prepare(`INSERT INTO lastfm_album_playtime
      SELECT account, album_id, sum(playtime_ms) FROM lastfm_playtime_contributions
      WHERE account=? GROUP BY album_id`).run(account);
  } else {
    const remove = db.prepare('DELETE FROM lastfm_album_playtime WHERE account=? AND album_id=?');
    const sum = db.prepare(`INSERT INTO lastfm_album_playtime
      SELECT account, album_id, sum(playtime_ms) FROM lastfm_playtime_contributions
      WHERE account=? AND album_id=? GROUP BY album_id`);
    for (const albumId of affected) {
      remove.run(account, albumId);
      sum.run(account, albumId);
      for (const { row } of resolvedScrobbles(db, account, schema, { albumId, details: 'summary' })) {
        collectAlbumSummary(summaries, row);
      }
    }
    const removeSummary = db.prepare('DELETE FROM lastfm_album_browse WHERE account=? AND album_id=?');
    const removeNames = db.prepare('DELETE FROM lastfm_album_browse_names WHERE account=? AND album_id=?');
    for (const albumId of affected) {
      removeSummary.run(account, albumId);
      removeNames.run(account, albumId);
    }
  }
  const saveSummary = db.prepare('INSERT INTO lastfm_album_browse (account,album_id,title,artist,aliases,search_text,track_count,latest) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const saveName = db.prepare('INSERT OR IGNORE INTO lastfm_album_browse_names VALUES (?, ?, ?)');
  for (const [id, summary] of summaries) {
    saveSummary.run(account, id, summary.title, summary.artist,
      JSON.stringify([...summary.aliases]), [...summary.search].join('\n'), summary.tracks.size, summary.latest);
    saveName.run(account, nameKey(summary.title, summary.artist), id);
    for (const alias of summary.aliases) saveName.run(account, nameKey(...JSON.parse(alias)), id);
  }
  db.prepare('INSERT OR REPLACE INTO lastfm_playtime_state VALUES (?, ?)').run(account, revision);
  db.prepare('DELETE FROM lastfm_playtime_dirty WHERE account=?').run(account);
}

function albumCredit(row) {
  return JSON.parse(row.albumCredit ?? '[]').map(artist => artist.name + (artist.joinPhrase ?? '')).join('').trim();
}

function scrobbleTrackId(row) {
  return row.recordingId || row.sourceTrack || JSON.stringify([row.artist, row.title]);
}

function collectAlbumSummary(albums, row) {
  const credit = albumCredit(row), artist = credit || row.artist;
  if (!albums.has(row.albumId)) albums.set(row.albumId, {
    title: row.albumName || row.album, artist, latest: 0, aliases: new Set(), search: new Set(), tracks: new Set(),
  });
  const album = albums.get(row.albumId);
  album.latest = Math.max(album.latest, row.latest * 1000);
  if (row.album) album.aliases.add(JSON.stringify([row.album, artist]));
  for (const name of [row.albumName, row.album, artist]) if (name) album.search.add(name.toLowerCase());
  if (row.cleanTrack) {
    album.tracks.add(scrobbleTrackId(row));
    for (const name of [row.trackName, row.title, row.artist]) if (name) album.search.add(name.toLowerCase());
  }
}

function refreshScrobblePlaytime(history, catalog, account) {
  if (!existsSync(history)) return;
  const db = openHistory(history, catalog);
  try {
    synchronizePlaytime(db, account);
  } finally {
    db.close();
  }
}

function withScrobbleSnapshot(directory, account, read, fallback = null) {
  const history = path.join(directory, 'library.sqlite');
  const catalog = path.join(directory, 'lastfm-catalog.sqlite');
  if (!existsSync(history)) return fallback;
  const db = openHistory(history, catalog);
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='lastfm_listens'").get()) return fallback;
    if (!account) {
      const accounts = db.prepare('SELECT DISTINCT account FROM lastfm_listens LIMIT 2').all();
      if (accounts.length !== 1) return fallback;
      account = accounts[0].account;
    }
    for (;;) {
      db.exec('BEGIN');
      try {
        const current = scrobbleSchema(db);
        if (current.catalogRevision && playtimeNeedsRefresh(db, account, current.catalogRevision)) {
          db.exec('ROLLBACK');
        } else {
          const result = read(db, account, current);
          db.exec('COMMIT');
          return result;
        }
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      synchronizePlaytime(db, account);
    }
  } finally {
    db.close();
  }
}

function playtimeNeedsRefresh(db, account, revision) {
  const installed = db.prepare("SELECT 1 FROM sqlite_schema WHERE name='lastfm_playtime_state'").get();
  if (!installed) return true;
  const state = db.prepare('SELECT catalog_revision FROM lastfm_playtime_state WHERE account=?').get(account);
  return state?.catalog_revision !== revision ||
    !!db.prepare('SELECT 1 FROM lastfm_playtime_dirty WHERE account=? LIMIT 1').get(account);
}

function readScrobbleLibrary(directory, account) {
  return withScrobbleSnapshot(directory, account, assembleScrobbleLibrary, { albums: [], counts: [] });
}

function readScrobbleAlbum(directory, account, albumId) {
  return withScrobbleSnapshot(directory, account, (db, user, schema) =>
    assembleScrobbleLibrary(db, user, schema, albumId).albums[0] ?? null);
}

function assembleScrobbleLibrary(db, account, schema, albumId) {
  const result = { albums: [], counts: [] };
  if (!schema.catalogRevision) {
    if (albumId) return result;
    result.counts = db.prepare(`
      SELECT artist, album, title, count(*) AS plays FROM lastfm_listens
      WHERE account=? GROUP BY artist, album, title
    `).all(account);
    return result;
  }
  const totals = new Map(db.prepare(`SELECT album_id, playtime_ms FROM lastfm_album_playtime
    WHERE account=? ${albumId ? 'AND album_id=?' : ''} ORDER BY playtime_ms DESC, album_id`)
    .all(...(albumId ? [account, albumId] : [account])).map(row => [row.album_id, row.playtime_ms]));
  const albums = new Map();
  for (const { row, timedPlays } of resolvedScrobbles(db, account, schema, { albumId })) {
    result.counts.push({ artist: row.artist, album: row.album, title: row.title, plays: row.plays, timedPlays, albumId: row.albumId });
    if (!row.albumId) continue;
    const credit = albumCredit(row);
    if (!albums.has(row.albumId)) albums.set(row.albumId, {
      id: row.albumId, releaseId: row.releaseId, title: row.albumName || row.album, artist: credit || row.artist,
      date: row.date, spotifyAlbumId: row.spotifyAlbumId, latest: 0, playtimeMs: totals.get(row.albumId) ?? 0, aliases: new Map(), tracks: new Map(),
    });
    const album = albums.get(row.albumId);
    album.latest = Math.max(album.latest, row.latest * 1000);
    if (row.album) album.aliases.set(JSON.stringify([row.album, credit || row.artist]), [row.album, credit || row.artist]);
    if (!row.cleanTrack) continue;
    const trackId = scrobbleTrackId(row);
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
  result.albums = [...totals.keys()].map(id => albums.get(id)).filter(Boolean).map(album => ({
    ...album, aliases: [...album.aliases.values()],
    tracks: [...album.tracks.values()].map(track => ({ ...track, aliases: [...track.aliases.values()] })),
  }));
  return result;
}

function* resolvedScrobbles(db, account, schema, { dirtyOnly = false, albumId, details = 'tracks', localTracks } = {}) {
  const lastFmAlbumId = schema.columns.has('lastfm_album_id') ? 'lastfm_album_id' : 'NULL';

  // The catalog stores one match per source identity, while history stores each play.
  const bySource = 'l.account=d.account AND l.artist=d.artist AND l.album=d.album AND l.title=d.title';
  let source = 'lastfm_listens l WHERE l.account=?';
  const params = [account];
  if (dirtyOnly) source = `lastfm_playtime_dirty d CROSS JOIN lastfm_listens l INDEXED BY lastfm_listens_by_source
    ON ${bySource} WHERE d.account=?`;
  if (albumId) {
    source = `lastfm_playtime_contributions d CROSS JOIN lastfm_listens l INDEXED BY lastfm_listens_by_source ON ${bySource}
      WHERE d.account=? AND d.album_id=?`;
    params.push(albumId);
  }
  if (localTracks) {
    source = `json_each(?) j CROSS JOIN lastfm_listens l INDEXED BY lastfm_listens_by_source ON l.account=?
      AND l.artist=json_extract(j.value,'$[0]')
      AND l.title=json_extract(j.value,'$[1]')
      AND l.album=json_extract(j.value,'$[2]')`;
    params.unshift(JSON.stringify(localTracks));
  }
  const rows = db.prepare(`
    WITH plays AS (
      SELECT l.artist, l.album, l.title,
        json_array(l.artist,l.album,l.title,l.artist_mbid,l.album_mbid,l.track_mbid,NULL,NULL,NULL,NULL,NULL,${lastFmAlbumId}) AS source_key,
        track_mbid, artist_mbid, album_mbid, ${lastFmAlbumId} AS source_album_id,
        count(*) AS plays, max(played_at) AS latest
      FROM ${source}
      GROUP BY l.artist, l.album, l.title, track_mbid, artist_mbid, album_mbid, source_album_id
    )
    SELECT p.artist, p.album, p.title, p.track_mbid AS sourceTrack, p.plays, p.latest,
      e.release_group_mbid AS albumId, m.recording_mbid AS recordingId,
      json_array_length(m.match_result,'$.conflicts')=0 AS cleanTrack,
      json_extract(m.match_result,'$.track.match.length') AS durationMs
      ${details ? `, e.release_mbid AS releaseId,
      json_extract(e.edition,'$.date') AS date,
      json_extract(e.edition,'$.spotifyAlbumId') AS spotifyAlbumId,
      json_extract(m.match_result,'$.album.match.name') AS albumName,
      json_extract(m.match_result,'$.album.match.credit') AS albumCredit,
      json_extract(m.match_result,'$.track.match.name') AS trackName` : ''}
      ${details === 'tracks' ? ", json_extract(m.match_result,'$.track.match.appearances') AS appearances" : ''}
    FROM plays p LEFT JOIN catalog.lastfm_matches m ON m.source_key=p.source_key
    LEFT JOIN catalog.musicbrainz_default_editions e USING (release_group_mbid)
  `).all(...params);

  const sourceKey = row => JSON.stringify([row.artist, row.album, row.title]);
  const knownSources = new Map();
  for (const row of rows) {
    if (!row.album || !row.albumId || !row.cleanTrack || !row.recordingId) continue;
    const key = sourceKey(row), known = knownSources.get(key);
    if (!knownSources.has(key)) knownSources.set(key, row);
    else if (known && (known.albumId !== row.albumId || known.recordingId !== row.recordingId)) knownSources.set(key, null);
    else if (known && !known.durationMs && row.durationMs) knownSources.set(key, row);
  }
  for (const source of rows) {
    // Fresh listens can lack a catalog identity until the next match.
    const known = source.albumId ? null : knownSources.get(sourceKey(source));
    const row = known ? { ...known, plays: source.plays, latest: source.latest } : source;
    if (albumId && row.albumId !== albumId) continue;
    const durationMs = Number.isFinite(row.durationMs) && row.durationMs > 0 ? row.durationMs : 0;
    const timedPlays = row.albumId && row.cleanTrack && durationMs ? row.plays : 0;
    yield { row, timedPlays, playtimeMs: timedPlays * durationMs };
  }
}

const browseSort = {
  playtime: (a, b) => b.playtimeMs - a.playtimeMs,
  recent: (a, b) => b.latest - a.latest,
  title: () => 0,
};
const browseCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const browseName = name => name.trim().replace(/^[\s('"‘’“”]*(?:the\s+[\s('"‘’“”]*)?/iu, '') || name.trim();

function readLocalCounts(db, account, schema, sources) {
  if (!sources.length) return [];
  if (schema.catalogRevision) {
    return Array.from(resolvedScrobbles(db, account, schema, { localTracks: sources, details: false }),
      ({ row, timedPlays }) => ({ artist: row.artist, title: row.title, album: row.album,
        albumId: row.albumId, plays: row.plays, timedPlays }));
  }
  return db.prepare(`SELECT l.artist,l.title,l.album,count(*) AS plays
    FROM json_each(?) j CROSS JOIN lastfm_listens l ON l.account=?
    AND l.artist=json_extract(j.value,'$[0]') AND l.title=json_extract(j.value,'$[1]') AND l.album=json_extract(j.value,'$[2]')
    GROUP BY l.artist,l.title,l.album`).all(JSON.stringify(sources), account);
}

function readBrowseOrder(db, account, schema, { local, query, sort }) {
  const owned = new Set(), localRows = [];
  const mapped = new Map();
  if (schema.catalogRevision && local.length) {
    const matches = db.prepare(`SELECT names.name_key AS name, min(names.album_id) AS id,
      p.playtime_ms AS playtimeMs, e.release_mbid AS releaseId, instr(b.search_text, ?) > 0 AS historyMatch
      FROM json_each(?) j CROSS JOIN lastfm_album_browse_names names ON names.account=? AND names.name_key=j.value
      JOIN lastfm_album_browse b USING (account, album_id) JOIN lastfm_album_playtime p USING (account, album_id)
      JOIN catalog.musicbrainz_default_editions e ON e.release_group_mbid=names.album_id
      GROUP BY names.name_key HAVING count(*)=1`).all(query, JSON.stringify([...new Set(local.map(album => nameKey(album.title, album.artist)))]), account);
    for (const match of matches) mapped.set(match.name, match);
  }
  const counts = new Map(), sourceKeys = new Map();
  for (const album of local) for (const [artist, title, name] of album.sources) {
    const key = JSON.stringify([artist, title, name]);
    sourceKeys.set(key, [artist, title, name]);
  }
  for (const row of readLocalCounts(db, account, schema, [...sourceKeys.values()])) {
    const key = JSON.stringify([row.artist, row.title, row.album]);
    if (!counts.has(key)) counts.set(key, []);
    counts.get(key).push(row);
  }
  for (const album of local) {
    const match = mapped.get(nameKey(album.title, album.artist));
    if (match) owned.add(match.id);
    if (!album.visible && !match?.historyMatch) continue;
    let playtimeMs = match?.playtimeMs ?? 0;
    const seen = new Set();
    for (const [artist, title, name, duration] of album.sources) {
      const key = JSON.stringify([artist, title, name]);
      if (!duration || seen.has(key)) continue;
      seen.add(key);
      for (const row of counts.get(key) ?? []) {
        if (match && row.albumId && row.albumId !== match.id) continue;
        playtimeMs += (row.plays - (match && row.albumId === match.id ? row.timedPlays : 0)) * duration;
      }
    }
    localRows.push({ key: album.key, id: match?.id, title: album.title, artist: album.artist,
      latest: album.latest, playtimeMs, trackCount: album.trackCount, releaseId: match?.releaseId });
  }
  const ghosts = schema.catalogRevision ? db.prepare(`SELECT p.album_id AS id, b.title, b.artist,
    b.track_count AS trackCount, b.latest, p.playtime_ms AS playtimeMs, e.release_mbid AS releaseId
    FROM lastfm_album_playtime p JOIN lastfm_album_browse b USING (account, album_id)
    JOIN catalog.musicbrainz_default_editions e ON e.release_group_mbid=p.album_id
    WHERE p.account=? AND (?='' OR instr(b.search_text, ?) > 0)
    ORDER BY p.playtime_ms DESC, p.album_id`).all(account, query, query) : [];
  // Keep only the ordering and the small local merge in this worker. Artwork and
  // Spotify links come from the edition table when a range is requested.
  const rows = [...localRows, ...ghosts.filter(album => !owned.has(album.id))];
  sortBrowseRows(rows, sort);
  return { rows, counts: [...counts.values()].flat() };
}

function sortBrowseRows(rows, sort) {
  const bySort = browseSort[sort] ?? browseSort.playtime;
  for (const row of rows) {
    row.sortTitle = browseName(row.title);
    row.sortArtist = browseName(row.artist);
  }
  rows.sort((a, b) => bySort(a, b) || browseCollator.compare(a.sortTitle, b.sortTitle) ||
    browseCollator.compare(a.sortArtist, b.sortArtist) || (a.key ?? a.id).localeCompare(b.key ?? b.id));
  return rows;
}

function openScrobbleBrowse(directory, account, options, port) {
  const { rows, counts } = withScrobbleSnapshot(directory, account, (db, user, schema) =>
    readBrowseOrder(db, user, schema, options)) ?? {
    rows: sortBrowseRows(options.local.filter(row => row.visible).map(({ sources, ...row }) => ({ ...row, playtimeMs: 0 })), options.sort),
    counts: [],
  };
  const db = rows.some(row => row.releaseId) ? new DatabaseSync(path.join(directory, 'lastfm-catalog.sqlite'),
    { readOnly: true, timeout: 5000 }) : null;
  const edition = db?.prepare(`SELECT json_extract(edition,'$.date') AS date,
    json_extract(edition,'$.spotifyAlbumId') AS spotifyAlbumId
    FROM musicbrainz_default_editions WHERE release_group_mbid=? AND release_mbid=?`);
  port.on('close', () => db?.close());
  port.on('message', ({ request, start, end }) => {
    try {
      const albums = rows.slice(start, end).map(({ key, id, title, artist, latest, playtimeMs, releaseId }) => ({
        key, id, title, artist, latest, playtimeMs, releaseId, ...(releaseId && edition ? edition.get(id, releaseId) : null),
      }));
      port.postMessage({ request, albums });
    } catch (error) { port.postMessage({ request, error: error.message }); }
  });
  port.postMessage({ count: rows.length, tracks: rows.reduce((sum, row) => sum + row.trackCount, 0), counts });
}

function runWorker(data) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: data });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', code => {
      if (code) reject(new Error('Could not read imported music history.'));
    });
  });
}

function startScrobbleBrowse(directory, account, options) {
  const worker = new Worker(__filename, { workerData: { directory, account, browse: options } });
  const pending = new Map();
  let serial = 0, failed;
  const close = error => {
    failed = error;
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  };
  const ready = new Promise((resolve, reject) => {
    worker.once('message', resolve);
    worker.once('error', error => { close(error); reject(error); });
    worker.once('exit', () => {
      const error = new Error('The album browser is closed.');
      close(error);
      reject(error);
    });
  });
  worker.on('message', ({ request, albums, error }) => {
    const operation = pending.get(request);
    if (!operation) return;
    pending.delete(request);
    if (error) operation.reject(new Error(error));
    else operation.resolve(albums);
  });
  return {
    ready,
    range(start, end) {
      if (failed) return Promise.reject(failed);
      return new Promise((resolve, reject) => {
        const request = ++serial;
        pending.set(request, { resolve, reject });
        worker.postMessage({ request, start, end });
      });
    },
    close: () => worker.terminate(),
  };
}

function loadScrobbleLibrary(directory, account) {
  return runWorker({ directory, account });
}

function updateScrobblePlaytime(directory, account) {
  return runWorker({ directory, account, totalsOnly: true });
}

function loadScrobbleCounts(directory, account, sources) {
  return runWorker({ directory, account, sources });
}

function loadScrobbleAlbum(directory, account, albumId) {
  return runWorker({ directory, account, albumId });
}

if (!isMainThread) {
  const { directory, account, totalsOnly, browse, albumId, sources } = workerData;
  if (browse) openScrobbleBrowse(directory, account, browse, parentPort);
  else if (sources) parentPort.postMessage(withScrobbleSnapshot(directory, account,
    (db, user, schema) => readLocalCounts(db, user, schema, sources), []));
  else if (albumId) parentPort.postMessage(readScrobbleAlbum(directory, account, albumId));
  else if (totalsOnly) {
    refreshScrobblePlaytime(path.join(directory, 'library.sqlite'), path.join(directory, 'lastfm-catalog.sqlite'), account);
    parentPort.postMessage(null);
  } else parentPort.postMessage(readScrobbleLibrary(directory, account));
}

module.exports = { readScrobbleLibrary, loadScrobbleLibrary, loadScrobbleAlbum, loadScrobbleCounts, startScrobbleBrowse,
  refreshScrobblePlaytime, updateScrobblePlaytime };
