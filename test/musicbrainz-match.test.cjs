const { test } = require('node:test');
const assert = require('node:assert/strict');
const { matchMusicBrainz, matchMusicBrainzBatch } = require('../src/musicbrainz-match.cjs');

function gid(id) {
  return '01234567-89ab-cdef-0123-' + String(id).padStart(12, '0');
}

function artist(id, name, fields = {}) {
  return { id, mbid: gid(id), name, aliases: [], ...fields };
}

function album(id, name, credit, fields = {}) {
  return { id, mbid: gid(id), name, credit, editions: [], ...fields };
}

function track(id, name, credit, fields = {}) {
  return { id, mbid: gid(id), name, credit, ...fields };
}

function catalog(rows) {
  const calls = [];
  return {
    calls,
    ...Object.fromEntries(['artists', 'albums', 'tracks', ...('albumTracks' in rows ? ['albumTracks'] : [])]
      .map(stage => [stage, async context => {
        calls.push({ stage, context });
        return rows[stage] ?? (stage === 'albumTracks' ? null : []);
      }])),
  };
}

test('passes shortlisted artists and albums into track lookup', async () => {
  const main = artist(1, 'The Signals', { aliases: ['Signals'] });
  const namesake = artist(2, 'Another Act');
  const store = catalog({
    artists: [main],
    albums: [album(3, 'Reception', [main]), album(4, 'Reception', [namesake])],
    tracks: [
      track(5, 'Interference', [namesake], { releaseGroupId: 4 }),
      track(6, 'Interference', [main], { releaseGroupId: 3 }),
    ],
  });
  const result = await matchMusicBrainz({ artist: 'Signals', album: 'Reception', title: 'Interference' }, store);
  assert.deepEqual(store.calls.map(call => call.stage), ['artists', 'albums', 'tracks']);
  assert.deepEqual(store.calls[1].context.artistIds, [1]);
  assert.deepEqual(store.calls[2].context.albumIds, [3]);
  assert.equal(result.artist.match.mbid, gid(1));
  assert.equal(result.album.match.mbid, gid(3));
  assert.equal(result.track.match.mbid, gid(6));
});

test('uses featured credit as context and keeps a requested remix distinct', async () => {
  const main = artist(1, 'The Signals');
  const guest = artist(2, 'Night Owl');
  const store = catalog({
    artists: [main],
    tracks: [
      track(3, 'Interference', [main, guest]),
      track(4, 'Interference (Otter Remix)', [main]),
      track(5, 'Interference (Otter Remix)', [main, guest]),
    ],
  });
  const result = await matchMusicBrainz({
    artist: 'The Signals ft. Night Owl', title: 'Interference (Otter Remix)',
  }, store);
  assert.equal(result.track.match.mbid, gid(5));
  assert.ok(result.track.match.signals.some(signal => signal.code === 'featured-artist-credit'));
  assert.equal(result.track.candidates.find(candidate => candidate.id === 3).eligible, false);
});

test('keeps two editions together when they reference the same recording', async () => {
  const main = artist(1, 'The Signals');
  const common = { releaseGroupId: 3, discPosition: 2, trackPosition: 4 };
  const store = catalog({
    artists: [main],
    albums: [album(3, 'Reception', [main])],
    tracks: [
      track(4, 'Interference', [main], { ...common, trackMbid: gid(10), releaseMbid: gid(20), length: 201000 }),
      track(4, 'Interference', [main], { ...common, trackMbid: gid(11), releaseMbid: gid(21), length: 201000 }),
      track(5, 'Interference', [main], { ...common, trackMbid: gid(12), releaseMbid: gid(20), length: 251000 }),
    ],
  });
  const result = await matchMusicBrainz({
    artist: 'The Signals', album: 'Reception [Disc-2]', title: 'Interference', trackNumber: 4, durationMs: 200000,
  }, store);
  assert.equal(store.calls[2].context.discNumber, 2);
  assert.equal(result.track.match.mbid, gid(4));
  assert.equal(result.track.match.trackMbid, null);
  assert.equal(result.track.match.appearances.length, 2);
});

test('distinguishes supplied track, recording and release identities', async () => {
  const main = artist(1, 'The Signals', { recordingArtist: true });
  const store = catalog({
    artists: [main],
    albums: [album(3, 'Reception', [main], {
      trackRelease: true,
      editions: [{ id: 20, mbid: gid(20), name: 'Reception', years: [2002], trackRelease: true }],
    })],
    tracks: [
      track(4, 'Interference', [main], { idMatch: true, trackIdMatch: true, trackMbid: gid(10), releaseGroupId: 3 }),
    ],
  });
  const result = await matchMusicBrainz({ trackMbid: gid(99) }, store);
  assert.equal(result.artist.match.mbid, gid(1));
  assert.equal(result.album.match.mbid, gid(3));
  assert.deepEqual(store.calls[2].context.releaseIds, [20]);
  assert.equal(result.track.suppliedMbid, gid(99));
  assert.equal(result.track.resolvedMbid, gid(10));
  assert.equal(result.track.match.mbid, gid(4));
});

test('allows an explicit album artist to identify a compilation', async () => {
  const main = artist(1, 'The Signals');
  const compilation = artist(2, 'Various Artists');
  const store = catalog({
    artists: [main],
    albums: [album(3, 'Collected Songs', [main]), album(4, 'Collected Songs', [compilation])],
    tracks: [track(6, 'Interference', [main], { releaseGroupId: 4 })],
  });
  const result = await matchMusicBrainz({
    artist: 'The Signals', albumArtist: 'Various Artists', album: 'Collected Songs', title: 'Interference',
  }, store);
  assert.equal(result.album.match.mbid, gid(4));
  assert.equal(result.track.match.mbid, gid(6));
});

test('uses an album title as track context when the artist field is missing', async () => {
  const main = artist(1, 'The Signals');
  const store = catalog({
    albums: [album(3, 'Reception', [main])],
    tracks: [
      track(5, 'Interference', [main]),
      track(6, 'Interference', [main], { releaseGroupId: 3 }),
    ],
  });
  const result = await matchMusicBrainz({ album: 'Reception', title: 'Interference' }, store);
  assert.equal(result.artist.status, 'insufficient-context');
  assert.equal(result.album.status, 'ambiguous');
  assert.equal(result.track.match.mbid, gid(6));
});

test('leaves homonyms and unresolved versions for review', async () => {
  const main = artist(1, 'The Signals');
  const store = catalog({
    artists: [main, artist(2, 'The Signals')],
    tracks: [track(3, 'Interference', [main])],
  });
  const result = await matchMusicBrainz({ artist: 'The Signals', title: 'Interference (Live, 1998)' }, store);
  assert.equal(result.artist.status, 'ambiguous');
  assert.equal(result.album.status, 'insufficient-context');
  assert.equal(result.track.status, 'ambiguous');
  assert.equal(result.track.match, null);
});

test('checks recording membership before treating mismatched edition IDs as an album conflict', async () => {
  const main = artist(1, 'The Signals');
  const store = catalog({
    artists: [main],
    albums: [album(3, 'Reception', [main], {
      idMatch: true,
      editions: [{ id: 20, mbid: gid(20), name: 'Reception', years: [], idMatch: true }],
    })],
    tracks: [track(4, 'Interference', [main], {
      idMatch: true, trackIdMatch: true, trackMbid: gid(10), releaseGroupId: 3, releaseMbid: gid(21),
    })],
  });
  const input = { albumMbid: gid(20), trackMbid: gid(10) };
  const sameGroup = await matchMusicBrainz(input, store);
  assert.equal(sameGroup.albumAlignment, 'recording-on-album-group');
  assert.deepEqual(sameGroup.conflicts, []);

  const candidates = await store.albums({});
  const tracks = await store.tracks({});
  tracks[0].releaseGroupId = 30;
  const mismatch = await matchMusicBrainz(input, store);
  assert.equal(mismatch.albumAlignment, 'recording-not-listed-on-album-group');
  assert.deepEqual(mismatch.conflicts, ['album-and-release-track-mbids-disagree']);

  candidates[0].recordingOnAlbum = true;
  const compilation = await matchMusicBrainz(input, store);
  assert.equal(compilation.albumAlignment, 'recording-on-album-group');
  assert.deepEqual(compilation.conflicts, []);

  candidates[0].recordingOnSuppliedRelease = true;
  const edition = await matchMusicBrainz(input, store);
  assert.equal(edition.albumAlignment, 'recording-on-supplied-release');
  assert.deepEqual(edition.conflicts, []);
});

test('leaves all stages empty without input and falls back from an unresolved ID', async () => {
  const empty = catalog({});
  const noContext = await matchMusicBrainz({}, empty);
  assert.deepEqual(empty.calls, []);
  assert.equal(noContext.track.status, 'insufficient-context');
  const result = await matchMusicBrainz({ artist: 'The Signals', artistMbid: gid(99) },
    catalog({ artists: [artist(1, 'The Signals')] }));
  assert.equal(result.artist.suppliedMbid, gid(99));
  assert.equal(result.artist.resolvedMbid, null);
  assert.equal(result.artist.match.mbid, gid(1));
});

test('reuses a confirmed album and its track list, then resolves a conjunction variant locally', async () => {
  const main = artist(1, 'The Signals');
  const store = catalog({
    artists: [main],
    albums: [album(3, 'Reception', [main])],
    albumTracks: [
      track(4, 'First Track', [main], { releaseGroupId: 3 }),
      track(5, 'You and Me', [main], { releaseGroupId: 3 }),
    ],
  });
  const results = await matchMusicBrainzBatch([
    { artist: 'The Signals', album: 'Reception', title: 'You & Me' },
    { artist: 'The Signals', album: 'Reception', title: 'First Track' },
  ], store);
  assert.deepEqual(store.calls.map(call => call.stage), ['artists', 'albums', 'albumTracks']);
  assert.deepEqual(results.map(result => result.track.match.mbid), [gid(5), gid(4)]);
  assert.ok(results[0].track.match.signals.some(signal => signal.code === 'title-conjunction'));
});

test('prefers an exact album track and leaves tied conjunction variants for review', async () => {
  const main = artist(1, 'The Signals');
  const context = { artist: 'The Signals', album: 'Reception', title: 'You & Me' };
  const rows = {
    artists: [main],
    albums: [album(3, 'Reception', [main])],
    albumTracks: [
      track(4, 'You and Me', [main], { releaseGroupId: 3, trackPosition: 1 }),
      track(5, 'You and Me', [main], { releaseGroupId: 3, trackPosition: 2 }),
    ],
  };
  const tied = await matchMusicBrainz(context, catalog(rows));
  assert.equal(tied.track.status, 'ambiguous');
  const positioned = await matchMusicBrainz({ ...context, trackNumber: 2 }, catalog(rows));
  assert.equal(positioned.track.match.mbid, gid(5));
  rows.albumTracks.push(track(6, 'You & Me', [main], { releaseGroupId: 3 }));
  const exact = await matchMusicBrainz(context, catalog(rows));
  assert.equal(exact.track.match.mbid, gid(6));
  assert.ok(exact.track.match.signals.some(signal => signal.code === 'name'));
});

test('keeps homonymous artist contexts separate and returns results in input order', async () => {
  const first = artist(1, 'Shared Name', { idMatch: true });
  const second = artist(2, 'Shared Name', { idMatch: true });
  const lookups = [];
  const store = {
    async artists(context) {
      lookups.push(context.artistMbid);
      return [context.artistMbid === first.mbid ? first : second];
    },
  };
  const results = await matchMusicBrainzBatch([
    { artist: second.name, artistMbid: second.mbid },
    { artist: first.name, artistMbid: first.mbid },
    { artist: second.name, artistMbid: second.mbid },
  ], store);
  assert.deepEqual(lookups, [first.mbid, second.mbid]);
  assert.deepEqual(results.map(result => result.artist.match.mbid), [second.mbid, first.mbid, second.mbid]);
});

test('uses the ordinary fallback for an incomplete track list, a known ID, or an unmatched version', async () => {
  const main = artist(1, 'The Signals');
  const data = {
    artists: [main],
    albums: [album(3, 'Reception', [main])],
    albumTracks: [track(4, 'You and Me', [main], { releaseGroupId: 3 })],
  };
  const context = { artist: 'The Signals', album: 'Reception', title: 'You & Me' };
  const incomplete = catalog({ ...data, albumTracks: null });
  await matchMusicBrainz(context, incomplete);
  assert.deepEqual(incomplete.calls.map(call => call.stage), ['artists', 'albums', 'albumTracks', 'tracks']);

  const known = catalog({ ...data, tracks: [track(8, 'You & Me', [main], { idMatch: true })] });
  const identified = await matchMusicBrainz({ ...context, trackMbid: gid(8) }, known);
  assert.deepEqual(known.calls.map(call => call.stage), ['artists', 'albums', 'tracks']);
  assert.equal(identified.track.resolvedMbid, gid(8));

  const stale = catalog(data);
  const recovered = await matchMusicBrainz({ ...context, trackMbid: gid(9) }, stale);
  assert.deepEqual(stale.calls.map(call => call.stage), ['artists', 'albums', 'tracks', 'albumTracks']);
  assert.equal(recovered.track.suppliedMbid, gid(9));
  assert.equal(recovered.track.resolvedMbid, null);
  assert.equal(recovered.track.match.mbid, gid(4));

  const version = catalog(data);
  await matchMusicBrainz({ ...context, title: 'You & Me (Live)' }, version);
  assert.equal(version.calls.at(-1).stage, 'tracks');
});
