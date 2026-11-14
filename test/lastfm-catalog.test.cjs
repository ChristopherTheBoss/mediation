const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { lastFmIdentity } = require('../src/lastfm-identity.cjs');
const { readAlbumObservations, saveDefaultEditions, saveLastFmCatalog } = require('../src/lastfm-catalog.cjs');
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
