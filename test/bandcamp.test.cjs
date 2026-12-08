const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createBandcampSearch } = require('../src/bandcamp.cjs');

const album = {
  id: '01234567-89ab-cdef-0123-000000000001',
  title: 'Journey To The Planet Of Birds',
  artist: 'DJ Frane',
};

test('Bandcamp opens the release-group album link and shares concurrent lookups', async () => {
  const opened = [];
  let reads = 0, closed = 0;
  const search = createBandcampSearch({
    openExternal: async url => opened.push(url),
    openCatalog: () => ({
      bandcampAlbum: async id => {
        assert.equal(id, album.id);
        reads++;
        return ['https://djfrane.bandcamp.com/album/journey-to-the-planet-of-birds'];
      },
      close: () => closed++,
    }),
  });
  await Promise.all([search.open(album), search.open(album)]);
  assert.equal(reads, 1);
  assert.equal(closed, 1);
  assert.deepEqual(opened, Array(2).fill('https://djfrane.bandcamp.com/album/journey-to-the-planet-of-birds'));
});

test('Bandcamp searches albums with correctly encoded names when no release-group link is available', async () => {
  const opened = [];
  let reads = 0;
  const search = createBandcampSearch({
    openExternal: async url => opened.push(url),
    openCatalog: () => ({
      bandcampAlbum: async () => { reads++; return []; },
      close() {},
    }),
  });
  await search.open(album);
  await search.open({ title: 'Été / Live?', artist: 'A+B & Friends' });
  assert.equal(reads, 1, 'an unmatched album searches without querying MusicBrainz');
  for (const [i, query] of ['DJ Frane Journey To The Planet Of Birds', 'A+B & Friends Été / Live?'].entries()) {
    const url = new URL(opened[i]);
    assert.equal(url.origin + url.pathname, 'https://bandcamp.com/search');
    assert.deepEqual(Object.fromEntries(url.searchParams), { q: query, item_type: 'a' });
  }
});

test('Bandcamp rejects unrelated or unsafe links and retries the catalog after a lookup failure', async () => {
  const opened = [];
  let reads = 0, closed = 0;
  const search = createBandcampSearch({
    openExternal: async url => opened.push(url),
    openCatalog: () => ({
      bandcampAlbum: async () => {
        if (++reads === 1) throw new Error('Database offline');
        return [
          'javascript:alert(1)', 'file:///album/private', 'https://bandcamp.com.attacker.test/album/wrong',
          'https://artist.bandcamp.com/track/wrong', 'https://user:password@artist.bandcamp.com/album/wrong',
        ];
      },
      close: () => closed++,
    }),
  });
  await search.open(album);
  await search.open(album);
  assert.equal(reads, 2);
  assert.equal(closed, 2);
  assert.ok(opened.every(url => new URL(url).pathname === '/search'));
  await assert.rejects(search.open({ title: '', artist: 'Artist' }), /album title/);
  assert.equal(opened.length, 2);
});
