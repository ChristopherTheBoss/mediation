const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { lastFmIdentity } = require('../src/lastfm-identity.cjs');
const { readAlbumObservations, saveDefaultEditions, saveLastFmCatalog } = require('../src/lastfm-catalog.cjs');
const { ensureCatalogArtists, importArtistBandcampLinks } = require('../src/catalog-artists.cjs');
const { chooseDefaultEditions, defaultEditionFor, resolveDefaultEditions } = require('../src/musicbrainz-editions.cjs');

test('builds Last.fm links from original names and prefers a valid supplied track URL', () => {
  const input = { artist: 'AC/DC', title: 'You & Me + #1', lastfmAlbumId: '2026126' };
  assert.deepEqual(lastFmIdentity(input), {
    albumId: '2026126',
    artistUrl: 'https://www.last.fm/music/AC%2FDC',
    trackUrl: 'https://www.last.fm/music/AC%2FDC/_/You+%26+Me+%2B+%231',
  });
  const supplied = 'www.last.fm/music/Corrected/_/Title';
  assert.equal(lastFmIdentity({ ...input, lastfmTrackUrl: supplied }).trackUrl, 'https://' + supplied);
  assert.equal(lastFmIdentity({ ...input, lastfmTrackUrl: 'https://example.com/music/A/_/B' }).trackUrl,
    lastFmIdentity(input).trackUrl);
  assert.equal(lastFmIdentity({ lastfmAlbumId: 'invalid' }).albumId, null);
});

test('stores album IDs alongside matches and drops associations when a rerun is ambiguous', t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'mediation-lastfm-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'catalog.sqlite');
  const first = { artist: 'Artist', album: 'Album', title: 'Track', lastfmAlbumId: '101',
    lastfmTrackUrl: 'https://www.last.fm/music/Artist/_/Track' };
  const second = { ...first, title: 'Other track', lastfmAlbumId: '102', lastfmTrackUrl: null };
  const matched = { artist: { match: { mbid: 'artist' } }, album: { match: { mbid: 'album' } },
    track: { match: { mbid: 'recording', trackMbid: 'release-track' } }, conflicts: [] };

  saveLastFmCatalog(file, [first, second], [matched, matched]);
  saveLastFmCatalog(file, [{ ...first, lastfmTrackUrl: null }], [matched]);
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    assert.deepEqual(db.prepare('SELECT lastfm_album_id FROM lastfm_album_ids ORDER BY 1').all()
      .map(row => row.lastfm_album_id), ['101', '102']);
    assert.equal(db.prepare("SELECT lastfm_track_url FROM lastfm_matches WHERE title='Track'").get()
      .lastfm_track_url, first.lastfmTrackUrl);
  } finally {
    db.close();
  }

  saveLastFmCatalog(file, [first], [{ ...matched, album: { match: null } }]);
  const reopened = new DatabaseSync(file, { readOnly: true });
  try {
    assert.equal(reopened.prepare('SELECT count(*) AS total FROM lastfm_matches').get().total, 2);
    assert.equal(reopened.prepare('SELECT lastfm_album_id FROM lastfm_album_ids').get().lastfm_album_id, '102');
  } finally {
    reopened.close();
  }
});

test('backfills artist entities and all credited albums from a legacy catalog without merging names', t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'mediation-artists-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'catalog.sqlite');
  const a = { mbid: 'artist-a', name: 'A pseudonym', canonicalName: 'Same name', joinPhrase: ' & ' };
  const b = { mbid: 'artist-b', name: 'Same name', canonicalName: 'Same name', joinPhrase: '' };
  const singer = { mbid: 'singer', name: 'Guest singer' };
  const inputs = ['Track', 'Track (alias)', 'Another album'].map(title => ({
    artist: singer.name, album: title === 'Another album' ? 'Second album' : 'First album', title,
  }));
  const result = (mbid, name, credit) => ({
    artist: { match: singer }, album: { match: { mbid, name, credit } },
    track: { match: { mbid: 'recording', credit: [singer] } }, conflicts: [],
  });
  saveLastFmCatalog(file, inputs, [
    result('first', 'First album', [a, b]), result('first', 'First album', [a, b]),
    result('second', 'Second album', [a]),
  ]);
  const legacy = new DatabaseSync(file);
  const original = legacy.prepare('SELECT * FROM lastfm_matches ORDER BY source_key').all();
  legacy.exec('DROP VIEW artist_albums; DROP TABLE artist_album_credits; DROP TABLE artists; DROP TABLE release_groups;');
  legacy.close();

  ensureCatalogArtists(file);
  ensureCatalogArtists(file);
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    assert.deepEqual(db.prepare('SELECT * FROM lastfm_matches ORDER BY source_key').all(), original);
    assert.deepEqual(db.prepare('SELECT mbid,name FROM artists ORDER BY mbid').all().map(row => Object.values(row)), [
      ['artist-a', 'Same name'], ['artist-b', 'Same name'], ['singer', 'Guest singer'],
    ]);
    assert.deepEqual(db.prepare('SELECT * FROM artist_albums ORDER BY artist_mbid,release_group_mbid').all()
      .map(row => Object.values(row)), [
      ['artist-a', 'first'], ['artist-a', 'second'], ['artist-b', 'first'], ['singer', 'first'], ['singer', 'second'],
    ]);
    assert.deepEqual(db.prepare(`
      SELECT DISTINCT r.name FROM artists a JOIN artist_albums x ON x.artist_mbid=a.mbid
      JOIN release_groups r ON r.mbid=x.release_group_mbid WHERE a.mbid='artist-a' ORDER BY r.name
    `).all().map(row => row.name), ['First album', 'Second album']);
    assert.deepEqual(Object.values(db.prepare(`
      SELECT credited_name, join_phrase FROM artist_album_credits
      WHERE artist_mbid='artist-a' AND credit_type='album' LIMIT 1
    `).get()), ['A pseudonym', ' & ']);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { db.close(); }
});

test('artist album links follow rematches, retain other sources, and exclude conflicting performers', t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'mediation-artists-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'catalog.sqlite');
  const a = { mbid: 'a', name: 'Artist A' }, b = { mbid: 'b', name: 'Artist B' };
  const inputs = ['One', 'Two'].map(title => ({ title, artist: a.name, album: 'Album A' }));
  const result = (artist, album) => ({
    artist: { match: artist }, album: { match: { mbid: album, name: album, credit: [artist] } },
    track: { match: { mbid: 'recording', credit: [artist] } }, conflicts: [],
  });
  const links = () => {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
      return db.prepare('SELECT * FROM artist_albums ORDER BY artist_mbid,release_group_mbid').all()
        .map(row => Object.values(row));
    } finally { db.close(); }
  };
  saveLastFmCatalog(file, inputs, [result(a, 'album-a'), result(a, 'album-a')]);
  saveLastFmCatalog(file, [inputs[0]], [result(b, 'album-b')]);
  assert.deepEqual(links(), [['a', 'album-a'], ['b', 'album-b']]);
  saveLastFmCatalog(file, [inputs[1]], [{ ...result(a, 'album-a'), album: { match: null } }]);
  assert.deepEqual(links(), [['b', 'album-b']]);
  const conflict = { ...result(a, 'album-c'), track: { match: { credit: [b] } }, conflicts: [{ type: 'album' }] };
  saveLastFmCatalog(file, [inputs[1]], [conflict]);
  assert.deepEqual(links(), [['a', 'album-c'], ['b', 'album-b']]);

  assert.throws(() => saveLastFmCatalog(file, [inputs[0]], [{
    ...result(a, 'partial-album'), album: { match: { mbid: 'partial-album', credit: {} } },
  }]));
  assert.deepEqual(links(), [['a', 'album-c'], ['b', 'album-b']], 'a failed update rolls back matches and relationships together');
});

test('artist Bandcamp imports keep multiple links, refresh missing links, and roll back failed batches', async t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'mediation-artist-links-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'catalog.sqlite');
  const inputs = ['a', 'b'].map(id => ({ artist: id, album: id, title: id }));
  saveLastFmCatalog(file, inputs, inputs.map(input => {
    const artist = { mbid: input.artist, name: input.artist };
    return { artist: { match: artist }, album: { match: { mbid: input.album, credit: [artist] } },
      track: { match: null }, conflicts: [] };
  }));
  const readLinks = () => {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
      return db.prepare('SELECT * FROM artist_bandcamp_links ORDER BY artist_mbid,url').all()
        .map(row => Object.values(row));
    } finally { db.close(); }
  };
  let response = [{ artistMbid: 'a', urls: ['https://first.bandcamp.com', 'https://second.bandcamp.com/', 'https://first.bandcamp.com/'] },
    { artistMbid: 'b', urls: [] }];
  const catalog = { artistBandcampLinks: async ids => {
    assert.deepEqual(ids, ['a', 'b']);
    return response;
  } };
  const expected = [['a', 'https://first.bandcamp.com/'], ['a', 'https://second.bandcamp.com/']];
  assert.deepEqual(Object.values(await importArtistBandcampLinks(file, catalog)), [2, 1, 2]);
  assert.deepEqual(readLinks(), expected);
  await importArtistBandcampLinks(file, catalog);
  assert.deepEqual(readLinks(), expected, 'rerunning does not duplicate relationships');

  response = [{ artistMbid: 'a', urls: [] }];
  await assert.rejects(importArtistBandcampLinks(file, catalog), /incomplete/);
  assert.deepEqual(readLinks(), expected);
  response = [{ artistMbid: 'a', urls: [] }, { artistMbid: 'b', urls: ['https://bandcamp.com.attacker.test/'] }];
  await assert.rejects(importArtistBandcampLinks(file, catalog), /invalid Bandcamp URL/);
  assert.deepEqual(readLinks(), expected, 'invalid results cannot erase an earlier artist in the same batch');
  response = [{ artistMbid: 'a', urls: [] }, { artistMbid: 'b', urls: ['https://third.bandcamp.com/'] }];
  await importArtistBandcampLinks(file, catalog);
  assert.deepEqual(readLinks(), [['b', 'https://third.bandcamp.com/']]);
});

test('chooses the first digital edition and uses geography and album context for ties', () => {
  const physical = { albumMbid: 'album', mbid: 'physical', digital: false, dates: ['1969-09-26'],
    countries: ['GB'], originMatch: true, tracks: {} };
  const digital = { ...physical, mbid: 'digital', digital: true, dates: ['2009-09-09'] };
  const cd = { ...digital, mbid: 'cd', dates: ['1987-04-01'] };
  const american = { ...digital, mbid: 'american', countries: ['US'], originMatch: false };
  const worldwide = { ...digital, mbid: 'worldwide', countries: ['XW'], originMatch: false };
  const complete = { ...american, mbid: 'complete', tracks: { song: ['track'], bonus: ['b1', 'b2'] } };
  const pick = (editions, country) => chooseDefaultEditions(editions, country).get('album');

  assert.equal(pick([physical, { ...physical, mbid: 'reissue', dates: ['1987-04-01'], countries: ['US'] }]).mbid, 'physical');
  assert.equal(pick([physical, digital, { ...american, dates: ['2010-01-01'] }]).mbid, 'digital');
  assert.equal(pick([physical, cd, digital]).mbid, 'cd');
  assert.equal(pick([{ ...digital, dates: ['2009'] }, { ...american, dates: [] }]).mbid, 'digital');
  assert.equal(pick([digital, worldwide, american]).mbid, 'american');
  assert.equal(pick([digital, worldwide, american], 'CA').mbid, 'digital');
  assert.equal(pick([american, complete]).coverage, 2);
  assert.equal(pick([american, complete]).mbid, 'complete');
});

test('sorts by estimated midpoints while retaining the original release-date precision', () => {
  const edition = { albumMbid: 'album', digital: true, countries: [], originMatch: false, tracks: {} };
  const pick = (first, second) => chooseDefaultEditions([
    { ...edition, mbid: 'local', countries: ['US'], dates: first },
    { ...edition, mbid: 'other', dates: second },
  ]).get('album');

  assert.equal(pick(['1995-06'], ['1995-06-08']).date, '1995-06-08');
  assert.equal(pick(['1995-04'], ['1995-06-08']).date, '1995-04');
  assert.equal(pick(['1995-06'], ['1995-06-15']).date, '1995-06-15');
  assert.equal(pick(['1995-06'], ['1995-06-22']).date, '1995-06');
  assert.equal(pick(['1995'], ['1995-07-02']).date, '1995-07-02');
  assert.equal(pick(['1995'], ['1995-07-03']).date, '1995');
  assert.equal(pick(['1995-02'], ['1995-02-15']).date, '1995-02');
  assert.equal(pick(['1996-02'], ['1996-02-15']).date, '1996-02-15');
  assert.equal(pick(['1995-06-22', '1995-06'], ['1995-06-19']).date, '1995-06');
});

test('uses distinct album recordings and keeps the source release-track ID', async t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'mediation-editions-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'catalog.sqlite');
  const base = { artist: { match: { mbid: 'artist' } }, album: { match: { mbid: 'album' } }, conflicts: [] };
  const match = (mbid, trackMbid) => ({ ...base, track: { match: { mbid, trackMbid } } });
  const first = match('song', 'source-track');
  const duplicate = match('bonus', null);
  const conflict = { ...match('other', null), conflicts: [{ type: 'album' }] };
  saveLastFmCatalog(file, ['song', 'song (alternate title)', 'bonus', 'other'].map(title => ({
    artist: 'Artist', album: 'Album', title,
  })), [first, first, duplicate, conflict]);
  const choices = await resolveDefaultEditions(readAlbumObservations(file), {
    async editions(observations) {
      assert.deepEqual(observations, [
        { albumMbid: 'album', recordingMbid: 'bonus' },
        { albumMbid: 'album', recordingMbid: 'song' },
      ]);
      return [{ albumMbid: 'album', mbid: 'edition', digital: true, dates: ['2009-09-09'],
        countries: ['US'], originMatch: false, tracks: { song: ['preferred-track'], bonus: ['b1', 'b2'] } }];
    },
  }, 'US');
  saveDefaultEditions(file, choices);
  assert.equal(defaultEditionFor(first, choices).trackMbid, 'preferred-track');
  assert.equal(defaultEditionFor(duplicate, choices).trackMbid, null);
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const rows = db.prepare(`
      SELECT m.title, m.release_track_mbid AS source, d.release_track_mbid AS preferred
      FROM lastfm_matches m LEFT JOIN lastfm_default_edition_tracks d USING (source_key)
      ORDER BY m.title
    `).all();
    assert.deepEqual(rows.map(row => Object.values(row)), [
      ['bonus', null, null],
      ['other', null, null],
      ['song', 'source-track', 'preferred-track'],
      ['song (alternate title)', 'source-track', 'preferred-track'],
    ]);
  } finally {
    db.close();
  }
});
