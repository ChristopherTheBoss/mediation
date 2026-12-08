const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { createMusicBrainzCatalog, defaultMusicBrainzDirectory } = require('./musicbrainz-postgres.cjs');
const { matchMusicBrainzBatch } = require('./musicbrainz-match.cjs');
const { splitArtistMetadata, splitAlbumMetadata, splitTitleMetadata } = require('./title-metadata.cjs');

const isSpotifyId = id => typeof id === 'string' && /^[A-Za-z0-9]{22}$/.test(id);

function searchQuery(album, track) {
  const artist = splitArtistMetadata(track?.artist || album.artist).baseArtist;
  const title = splitAlbumMetadata(album.title).baseAlbum;
  const quoted = value => '"' + value.replaceAll('"', ' ').trim() + '"';
  const fields = ['artist:' + quoted(artist), 'album:' + quoted(title)];
  if (track) fields.push('track:' + quoted(splitTitleMetadata(track.title).baseTitle));
  return fields.join(' ');
}

function scrobbleInput(result, isTrack) {
  const album = isTrack ? result.album : result;
  const artist = result.artists?.[0]?.name;
  const albumArtist = album?.artists?.[0]?.name;
  if (!artist || !albumArtist || !album.name || (isTrack && !result.name)) return null;
  return {
    artist, albumArtist, album: album.name, title: isTrack ? result.name : '',
    releaseYear: Number(album.release_date?.slice(0, 4)),
    trackNumber: result.track_number, discNumber: result.disc_number, durationMs: result.duration_ms,
  };
}

function createSpotifySearch({
  directory, safeStorage, openExternal, fetch = globalThis.fetch,
  musicBrainzDirectory = defaultMusicBrainzDirectory(),
  market = process.env.MUMEDIA_SPOTIFY_MARKET || 'US',
  openCatalog = createMusicBrainzCatalog,
}) {
  const credentialsFile = path.join(directory, 'spotify-search.bin');
  const feedbackFile = path.join(directory, 'spotify-matches.sqlite');
  let credentials, token, pending, generation = 0;

  function getCredentials() {
    if (credentials) return credentials;
    if (process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET) {
      return credentials = { id: process.env.SPOTIFY_CLIENT_ID, secret: process.env.SPOTIFY_CLIENT_SECRET };
    }
    if (fs.existsSync(credentialsFile)) {
      credentials = JSON.parse(safeStorage.decryptString(fs.readFileSync(credentialsFile)));
    }
    return credentials;
  }

  function status() {
    return { configured: Boolean(getCredentials()) };
  }

  function configure(id, secret) {
    if (![id, secret].every(value => typeof value === 'string' && /^[A-Za-z0-9]{32}$/.test(value.trim()))) {
      throw new Error('Enter a valid Spotify client ID and client secret.');
    }
    if (!safeStorage.isEncryptionAvailable() ||
        (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
      throw new Error('Encrypted storage is unavailable. Set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET before launching Mediation.');
    }
    const next = { id: id.trim(), secret: secret.trim() };
    const temporary = credentialsFile + '.' + randomUUID() + '.tmp';
    try {
      fs.writeFileSync(temporary, safeStorage.encryptString(JSON.stringify(next)), { mode: 0o600 });
      fs.renameSync(temporary, credentialsFile);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
    credentials = next;
    token = null;
    return status();
  }

  async function accessToken() {
    const current = getCredentials();
    if (!current) return null;
    if (token?.credentials === current && token.expiresAt > Date.now()) return token.value;
    const response = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(current.id + ':' + current.secret).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error('Spotify rejected the catalog credentials (' + response.status + ').');
    const { access_token: value, expires_in: lifetime } = await response.json();
    if (typeof value !== 'string' || !value || !Number.isFinite(lifetime)) throw new Error('Spotify returned an invalid token.');
    token = { value, credentials: current, expiresAt: Date.now() + Math.max(0, lifetime - 30) * 1000 };
    return value;
  }

  async function search(album, track) {
    const url = new URL('https://api.spotify.com/v1/search');
    const type = track ? 'track' : 'album';
    url.search = new URLSearchParams({ q: searchQuery(album, track), type, market, limit: '5' });
    for (let attempt = 0; attempt < 2; attempt++) {
      const access = await accessToken();
      if (!access) return null;
      const response = await fetch(url, {
        headers: { Authorization: 'Bearer ' + access }, signal: AbortSignal.timeout(8000),
      });
      if (response.ok) return (await response.json())[type + 's']?.items ?? [];
      if (response.status === 401 && attempt === 0) { token = null; continue; }
      if (response.status === 429) throw new Error('Spotify search is rate limited. Try again later.');
      throw new Error('Spotify search failed (' + response.status + ').');
    }
  }

  function feedback(write, fn) {
    if (!write && !fs.existsSync(feedbackFile)) return [];
    const db = new DatabaseSync(feedbackFile, { readOnly: !write, timeout: 3000 });
    try {
      if (write) db.exec(`CREATE TABLE IF NOT EXISTS feedback (
        target TEXT, spotify_id TEXT, accepted INTEGER NOT NULL,
        PRIMARY KEY (target, spotify_id)
      ) WITHOUT ROWID`);
      return fn(db);
    } finally { db.close(); }
  }

  async function open(album, track) {
    if (pending) return { status: 'pending' };
    if (track && !track.recordingMbid) return { status: 'no-match' };
    const started = generation;
    const type = track ? 'track' : 'album';
    const knownId = track ? null : album.spotifyAlbumId;
    const target = JSON.stringify([album.id, track?.recordingMbid ?? null]);
    const prior = feedback(false, db => db.prepare('SELECT spotify_id AS id, accepted FROM feedback WHERE target=?').all(target));
    const trustedId = isSpotifyId(knownId) ? knownId : prior.find(row => row.accepted)?.id;
    if (isSpotifyId(trustedId)) {
      await openExternal('spotify:' + type + ':' + trustedId);
      return { status: 'opened' };
    }
    const results = await search(album, track);
    if (!results) return { status: 'unconfigured' };
    const rejected = new Set(prior.map(row => row.id));
    const candidates = results.filter(row => isSpotifyId(row?.id) && !rejected.has(row.id))
      .map(row => ({ row, input: scrobbleInput(row, !!track) })).filter(candidate => candidate.input);
    if (!candidates.length) return { status: 'no-match' };
    const catalog = openCatalog(musicBrainzDirectory, { persistent: true });
    let matches;
    try {
      matches = await matchMusicBrainzBatch(candidates.map(candidate => candidate.input), catalog);
    } catch (cause) {
      throw new Error('Spotify results could not be verified. Check MusicBrainz in Settings → Developer → Databases.', { cause });
    } finally { catalog.close(); }
    if (started !== generation || pending) return { status: 'pending' };
    const index = matches.findIndex(match => !match.conflicts.length &&
      match.album.match?.mbid === album.id &&
      match.album.match.signals.some(signal => signal.code === 'album-artist-tag') &&
      (!track || match.track.match?.mbid === track.recordingMbid));
    if (index === -1) return { status: 'no-match' };
    const { row, input } = candidates[index];
    const confirmation = { token: randomUUID(), target, id: row.id };
    pending = confirmation;
    try {
      await openExternal('spotify:' + type + ':' + row.id);
    } catch (error) {
      if (pending === confirmation) pending = null;
      throw error;
    }
    if (pending !== confirmation) return { status: 'pending' };
    return {
      status: 'confirm', token: confirmation.token,
      expected: (track ? track.title : album.title) + ' · ' + (track ? track.artist : album.artist),
      found: (track ? input.title : input.album) + ' · ' + input.artist,
    };
  }

  function confirm(token, accepted) {
    if (!pending || pending.token !== token || ![true, false, null].includes(accepted)) {
      throw new Error('This Spotify match is no longer pending.');
    }
    if (accepted !== null) {
      feedback(true, db => db.prepare('INSERT OR REPLACE INTO feedback VALUES (?, ?, ?)')
        .run(pending.target, pending.id, Number(accepted)));
    }
    pending = null;
  }

  return { status, configure, open, confirm, dismiss() { generation++; pending = null; } };
}

module.exports = { createSpotifySearch };
