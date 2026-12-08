const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { lastFmIdentity } = require('./lastfm-identity.cjs');

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function playlistName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 120) throw new Error('Use 1 to 120 characters for the playlist name.');
  return name;
}

async function resolveDrop(drop, { musicItems, readAlbum, readLoved }) {
  if (drop?.kind === 'local-track' || drop?.kind === 'local-album') {
    const ids = drop.kind === 'local-album' ? drop.ids : [drop.id];
    if (!Array.isArray(ids) || !ids.length) throw new Error('This album has no tracks.');
    const requested = new Set(ids);
    const items = new Map();
    for (const item of musicItems()) {
      if (item.kind === 'music' && requested.has(item.id)) items.set(item.id, item);
    }
    return ids.map(id => {
      const item = items.get(id);
      if (!item) throw new Error('A song is no longer in the local library.');
      const tags = item.tags ?? {};
      return { source: 'local', id, title: tags.title || item.title, artist: tags.artist || tags.albumArtist || '', album: tags.album || '' };
    });
  }
  if (drop?.kind === 'loved-track') {
    const track = (await readLoved()).find(t => t.artist === drop.artist && t.title === drop.title);
    if (!track) throw new Error('This song is no longer in your Last.fm loved tracks.');
    return [{ source: 'lastfm', id: JSON.stringify([track.artist, track.title]), title: track.title,
      artist: track.artist, album: '', url: lastFmIdentity({ ...track, lastfmTrackUrl: track.url }).trackUrl }];
  }
  if (!['ghost-album', 'ghost-track'].includes(drop?.kind) || typeof drop.albumId !== 'string' || !drop.albumId)
    throw new Error('Drag a song or album from the library.');
  const album = await readAlbum(drop.albumId);
  if (!album || album.id !== drop.albumId) throw new Error('This album is no longer in the imported library.');
  if (drop.kind === 'ghost-album' && !album.tracks.length) {
    return [{ source: 'ghost-album', id: album.id, title: album.title, artist: album.artist,
      album: album.title, spotifyAlbumId: album.spotifyAlbumId ?? null }];
  }
  const tracks = drop.kind === 'ghost-track' ? album.tracks.filter(t => t.id === drop.trackId)
    : [...album.tracks].sort((a, b) => (a.disc || 1) - (b.disc || 1) ||
      (a.number || Infinity) - (b.number || Infinity) || collator.compare(a.title, b.title));
  if (!tracks.length) throw new Error('No imported tracks are available for this selection.');
  return tracks.map(t => ({ source: 'ghost', id: t.id, albumId: album.id, title: t.title, artist: t.artist || album.artist,
    album: album.title, albumArtist: album.artist, recordingMbid: t.recordingMbid ?? null }));
}

function createPlaylists(directory, sources) {
  let db;
  let pending = Promise.resolve();
  function database() {
    if (db) return db;
    const connection = new DatabaseSync(path.join(directory, 'playlists.sqlite'), { timeout: 3000 });
    try {
      connection.exec(`
        PRAGMA foreign_keys = ON;
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS playlists (
          id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS playlist_entries (
          id INTEGER PRIMARY KEY AUTOINCREMENT, playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
          track TEXT NOT NULL, position INTEGER NOT NULL);
      `);
      if (!connection.prepare('PRAGMA table_info(playlist_entries)').all().some(column => column.name === 'position')) {
        connection.exec('ALTER TABLE playlist_entries ADD COLUMN position INTEGER NOT NULL DEFAULT 0; UPDATE playlist_entries SET position=id');
      }
      connection.exec('DROP INDEX IF EXISTS playlist_entry_order; CREATE INDEX IF NOT EXISTS playlist_positions ON playlist_entries(playlist_id, position); COMMIT');
      db = connection;
      return db;
    } catch (error) { connection.close(); throw error; }
  }

  // Resolve remote albums in drop order, before taking the SQLite write lock.
  function serialize(operation) {
    const result = pending.then(operation);
    pending = result.catch(() => {});
    return result;
  }
  function transaction(run) {
    const connection = database();
    connection.exec('BEGIN IMMEDIATE');
    try {
      const result = run(connection);
      connection.exec('COMMIT');
      return result;
    } catch (error) { connection.exec('ROLLBACK'); throw error; }
  }
  function read(id) {
    const sql = `SELECT p.id, p.name, e.id AS entryId, e.track FROM playlists p
      LEFT JOIN playlist_entries e ON p.id=e.playlist_id`;
    const rows = id === undefined ? database().prepare(sql + ' ORDER BY p.id, e.position').all()
      : database().prepare(sql + ' WHERE p.id=? ORDER BY e.position').all(id);
    const playlists = new Map();
    for (const row of rows) {
      if (!playlists.has(row.id)) playlists.set(row.id, { id: row.id, name: row.name, tracks: [] });
      if (row.entryId !== null) playlists.get(row.id).tracks.push({ entryId: row.entryId, ...JSON.parse(row.track) });
    }
    return [...playlists.values()];
  }
  function entryPosition(connection, id, entryId) {
    const entry = connection.prepare('SELECT position FROM playlist_entries WHERE playlist_id=? AND id=?').get(id, entryId);
    if (!entry) throw new Error('This song is no longer in the playlist.');
    return entry.position;
  }
  function insertionPosition(connection, id, before) {
    if (before != null) return entryPosition(connection, id, before);
    return connection.prepare('SELECT COALESCE(MAX(position)+1, 0) AS end FROM playlist_entries WHERE playlist_id=?').get(id).end;
  }
  function writeTracks(connection, id, tracks, before) {
    let position = insertionPosition(connection, id, before);
    if (before != null) connection.prepare('UPDATE playlist_entries SET position=position+? WHERE playlist_id=? AND position>=?').run(tracks.length, id, position);
    const statement = connection.prepare('INSERT INTO playlist_entries(playlist_id,track,position) VALUES (?,?,?)');
    for (const track of tracks) statement.run(id, JSON.stringify(track), position++);
  }
  function requirePlaylist(id) {
    if (!Number.isSafeInteger(id) || !database().prepare('SELECT 1 FROM playlists WHERE id=?').get(id))
      throw new Error('Playlist no longer exists.');
  }
  return {
    list: () => serialize(() => read()),
    create: (name, drop) => serialize(async () => {
      const value = playlistName(name);
      const tracks = drop == null ? [] : await resolveDrop(drop, sources);
      return transaction(connection => {
        const id = connection.prepare('INSERT INTO playlists(name) VALUES (?)').run(value).lastInsertRowid;
        writeTracks(connection, id, tracks);
        return read(id)[0];
      });
    }),
    append: (id, drop, before = null) => serialize(async () => {
      const tracks = await resolveDrop(drop, sources);
      return transaction(connection => {
        requirePlaylist(id);
        writeTracks(connection, id, tracks, before);
        return read(id)[0];
      });
    }),
    move: (id, entryId, before = null) => serialize(() => transaction(connection => {
      const from = entryPosition(connection, id, entryId);
      const target = insertionPosition(connection, id, before);
      const to = target > from ? target - 1 : target;
      if (from !== to) {
        const shift = from < to ? -1 : 1;
        connection.prepare('UPDATE playlist_entries SET position=position+? WHERE playlist_id=? AND position BETWEEN ? AND ?')
          .run(shift, id, Math.min(from, to), Math.max(from, to));
        connection.prepare('UPDATE playlist_entries SET position=? WHERE playlist_id=? AND id=?').run(to, id, entryId);
      }
      return read(id)[0];
    })),
    rename: (id, name) => serialize(() => transaction(connection => {
      requirePlaylist(id);
      connection.prepare('UPDATE playlists SET name=? WHERE id=?').run(playlistName(name), id);
      return read(id)[0];
    })),
    remove: (id, entryId) => serialize(() => transaction(connection => {
      requirePlaylist(id);
      if (!connection.prepare('DELETE FROM playlist_entries WHERE playlist_id=? AND id=?').run(id, entryId).changes)
        throw new Error('This song is no longer in the playlist.');
      return read(id)[0];
    })),
    entry: (id, entryId) => serialize(() => {
      const row = database().prepare('SELECT track FROM playlist_entries WHERE playlist_id=? AND id=?').get(id, entryId);
      if (!row) throw new Error('This song is no longer in the playlist.');
      return JSON.parse(row.track);
    }),
    close: () => serialize(() => { db?.close(); db = null; }),
  };
}

module.exports = { createPlaylists };
