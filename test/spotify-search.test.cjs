const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSpotifySearch } = require('../src/spotify-search.cjs');

test('Spotify fallback uses the MusicBrainz matcher and remembers confirmation decisions', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mediation-spotify-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const gid = id => '01234567-89ab-cdef-0123-' + String(id).padStart(12, '0');
  const artist = { id: 1, mbid: gid(1), name: 'The Signals', aliases: [] };
  const album = { id: gid(2), title: 'Reception', artist: artist.name };
  const track = { recordingMbid: gid(3), title: 'Interference', artist: artist.name };
  const credit = [{ name: artist.name }];
  const result = { id: 'a'.repeat(22), name: 'Reception (Deluxe Edition)', artists: credit };
  const alternative = { ...result, id: 'b'.repeat(22) };
  const unrelated = { ...result, id: 'c'.repeat(22), name: 'Another Album' };
  const trackResult = { id: 'd'.repeat(22), name: 'Interference - 2011 Remaster', artists: credit, album: result };
  const opened = [], requests = [];
  const options = {
    directory,
    safeStorage: {
      isEncryptionAvailable: () => true,
      getSelectedStorageBackend: () => 'encrypted',
      encryptString: value => Buffer.from(value),
      decryptString: value => value.toString(),
    },
    openExternal: async uri => opened.push(uri),
    openCatalog: () => ({
      artists: async () => [artist],
      albums: async () => [{ id: 2, mbid: album.id, name: album.title, credit: [artist], editions: [] }],
      tracks: async () => [{ id: 3, mbid: track.recordingMbid, name: track.title, credit: [artist], releaseGroupId: 2 }],
      close() {},
    }),
    fetch: async (url, request) => {
      requests.push([String(url), request]);
      if (typeof url === 'string') return Response.json({ access_token: 'token', expires_in: 3600 });
      assert.equal(request.headers.Authorization, 'Bearer token');
      const query = url.searchParams.get('q');
      assert.match(query, /artist:"The Signals" album:"Reception"/);
      if (url.searchParams.get('type') === 'track') {
        assert.match(query, /track:"Interference"/);
        return Response.json({ tracks: { items: [trackResult] } });
      }
      return Response.json({ albums: { items: [unrelated, result, alternative] } });
    },
  };
  const search = createSpotifySearch(options);
  search.configure('a'.repeat(32), 'b'.repeat(32));
  const first = await search.open(album);
  assert.equal(first.status, 'confirm');
  assert.equal(opened.at(-1), 'spotify:album:' + result.id);
  search.confirm(first.token, false);
  const second = await search.open(album);
  assert.equal(second.status, 'confirm');
  assert.equal(opened.at(-1), 'spotify:album:' + alternative.id);
  search.confirm(second.token, true);
  const song = await search.open(album, track);
  assert.equal(song.status, 'confirm');
  assert.equal(opened.at(-1), 'spotify:track:' + trackResult.id);
  search.confirm(song.token, null);
  const before = requests.length;
  assert.equal((await createSpotifySearch(options).open(album)).status, 'opened');
  assert.equal(opened.at(-1), 'spotify:album:' + alternative.id);
  assert.equal(requests.length, before);
});
