const { test } = require('node:test');
const assert = require('node:assert/strict');
const { splitTitleMetadata, splitAlbumMetadata, splitArtistMetadata } = require('../src/title-metadata.cjs');

test('extracts remaster years on either side of the label', () => {
  for (const [rawTitle, baseTitle, label, year] of [
    ['Jealous Guy - Remastered 2010', 'Jealous Guy', 'Remastered 2010', 2010],
    ['Red Right Hand - 2011 - Remaster', 'Red Right Hand', '2011 - Remaster', 2011],
    ['Where Is My Mind? — 2007 Remaster', 'Where Is My Mind?', '2007 Remaster', 2007],
  ]) {
    assert.deepEqual(splitTitleMetadata(rawTitle), {
      rawTitle, baseTitle, suffixes: [{ type: 'remaster', label, year }],
    });
  }
});

test('keeps a bit depth without assigning a century to an ambiguous year', () => {
  const { baseTitle, suffixes } = splitTitleMetadata('Heart Of Glass [24-Bit Digitally Remastered 01]');
  assert.equal(baseTitle, 'Heart Of Glass');
  assert.deepEqual(suffixes, [
    { type: 'remaster', label: '24-Bit Digitally Remastered 01', bitDepth: 24 },
  ]);
});

test('extracts adjacent and compound labels in source order', () => {
  const { baseTitle, suffixes } = splitTitleMetadata(
    'Paper Planes (Feat. Bun B & Rich Boy) [Diplo Remix] - Mono / Remastered 2011',
  );
  assert.equal(baseTitle, 'Paper Planes');
  assert.deepEqual(suffixes, [
    { type: 'featuredArtist', label: 'Feat. Bun B & Rich Boy', credit: 'Bun B & Rich Boy' },
    { type: 'mix', label: 'Diplo Remix', name: 'Diplo' },
    { type: 'format', label: 'Mono', format: 'Mono' },
    { type: 'remaster', label: 'Remastered 2011', year: 2011 },
  ]);
});

test('preserves nested credits and handles unbracketed featuring for review', () => {
  const nested = splitTitleMetadata('She - (featuring Tyler [The Creator])');
  assert.equal(nested.baseTitle, 'She');
  assert.equal(nested.suffixes[0].credit, 'Tyler [The Creator]');
  const inline = splitTitleMetadata('Girl, so confusing featuring lorde');
  assert.equal(inline.baseTitle, 'Girl, so confusing');
  assert.deepEqual(inline.suffixes, [
    { type: 'featuredArtist', label: 'featuring lorde', credit: 'lorde', review: true },
  ]);
});

test('treats ft., feat., and featuring alike across metadata fields', () => {
  for (const split of [splitTitleMetadata, splitAlbumMetadata, splitArtistMetadata]) {
    for (const marker of ['ft.', 'feat.', 'featuring']) {
      const label = marker + ' Guest Artist';
      const credit = { type: 'featuredArtist', label, credit: 'Guest Artist' };
      assert.deepEqual(split('Name (' + label + ')').suffixes, [credit]);
      assert.deepEqual(split('Name ' + label).suffixes, [{ ...credit, review: true }]);
    }
  }
});

test('preserves a subtitle before a recognized speed edit', () => {
  const { baseTitle, suffixes } = splitTitleMetadata("Gary's Song (Gary Come Home) - slowed + reverb");
  assert.equal(baseTitle, "Gary's Song (Gary Come Home)");
  assert.equal(suffixes[0].type, 'speed');
  assert.equal(suffixes[0].speed, 'slowed');
});

test('keeps separators within live details and quoted release sources', () => {
  const live = splitTitleMetadata("I'll Be Your Mirror - Live at End of Cole Avenue, Dallas, TX / 1969");
  assert.equal(live.baseTitle, "I'll Be Your Mirror");
  assert.equal(live.suffixes[0].details, 'at End of Cole Avenue, Dallas, TX / 1969');
  const dated = splitTitleMetadata('Country Death Song (Live, 1998)');
  assert.deepEqual(dated.suffixes, [{ type: 'live', label: 'Live, 1998', year: 1998 }]);
  const source = splitTitleMetadata('Theme - From "Film - Part 2" Soundtrack');
  assert.equal(source.baseTitle, 'Theme');
  assert.equal(source.suffixes[0].source, '"Film - Part 2"');
});

test('preserves meaningful title text without a recognizable trailing annotation', () => {
  for (const rawTitle of [
    'Live at Dominoes',
    "Everybody's Gotta Live",
    'Gronlandic Edit',
    'Another Brick in the Wall (Part 1)',
    'Do You Love Me? (part 2)',
    '(I Can’t Get No) Satisfaction',
    'Theme (Part 2 - Live at Night)',
    'Theme (Part 2] - Live',
    'Theme feat. Artist - Part 2',
    'After All (Live My Life)',
    'Theme - 2009 Remastered 2011',
    '  A Hard Day’s Night  ',
  ]) {
    assert.deepEqual(splitTitleMetadata(rawTitle), { rawTitle, baseTitle: rawTitle, suffixes: [] });
  }
});

test('proposes a named version while retaining the source title', () => {
  const rawTitle = 'Summer Babe (Winter Version)';
  assert.deepEqual(splitTitleMetadata(rawTitle), {
    rawTitle,
    baseTitle: 'Summer Babe',
    suffixes: [{ type: 'version', label: 'Winter Version', name: 'Winter', review: true }],
  });
});

test('extracts album edition, soundtrack, and disc labels', () => {
  const rawAlbum = 'Braid, Anniversary Edition (Original Soundtrack)';
  assert.deepEqual(splitAlbumMetadata(rawAlbum), {
    rawAlbum,
    baseAlbum: 'Braid',
    suffixes: [
      { type: 'edition', label: 'Anniversary Edition', name: 'Anniversary' },
      { type: 'soundtrack', label: 'Original Soundtrack', name: 'Original Soundtrack' },
    ],
  });
  assert.deepEqual(splitAlbumMetadata('The Story Of Trojan Records (Disc #1: 25 Big Ones - UK Hits)').suffixes, [
    { type: 'disc', label: 'Disc #1: 25 Big Ones - UK Hits', number: 1, subtitle: '25 Big Ones - UK Hits' },
  ]);
  assert.deepEqual(splitAlbumMetadata('Rubber Soul (Remastered 2009)').suffixes, [
    { type: 'remaster', label: 'Remastered 2009', year: 2009 },
  ]);
});

test('preserves album numbers and nicknames that could identify the release', () => {
  for (const rawAlbum of ['Crystal Castles (II)', 'Weezer (Blue Album)', 'Enter the Wu-Tang (36 Chambers)', 'Instrument Soundtrack']) {
    assert.deepEqual(splitAlbumMetadata(rawAlbum), { rawAlbum, baseAlbum: rawAlbum, suffixes: [] });
  }
});

test('extracts explicit artist credits while keeping the recorded artist string', () => {
  const rawArtist = '姫野湖鳥(CV:田村ゆかり)';
  assert.deepEqual(splitArtistMetadata(rawArtist), {
    rawArtist,
    baseArtist: '姫野湖鳥',
    suffixes: [{ type: 'voiceActor', label: 'CV:田村ゆかり', credit: '田村ゆかり' }],
  });
  assert.deepEqual(splitArtistMetadata('オグリキャップ (CV. 高柳知葉)').suffixes, [
    { type: 'voiceActor', label: 'CV. 高柳知葉', credit: '高柳知葉' },
  ]);
  assert.deepEqual(splitArtistMetadata('Von D featuring PhePhe').suffixes, [
    { type: 'featuredArtist', label: 'featuring PhePhe', credit: 'PhePhe', review: true },
  ]);
});

test('preserves artist names with punctuation, translations, and group words', () => {
  for (const rawArtist of [
    '10 Ft. Ganja Plant', 'AC/DC', 'Sunn O)))', 'Maki Asakawa (浅川マキ)',
    'Empire! Empire! (I Was a Lonely Estate)', 'Les Misérables - International Cast',
  ]) {
    assert.deepEqual(splitArtistMetadata(rawArtist), { rawArtist, baseArtist: rawArtist, suffixes: [] });
  }
});
