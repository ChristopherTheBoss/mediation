const { test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { DatabaseSync } = require('node:sqlite');
const { saveLastFmCatalog, saveDefaultEditions, readDefaultEditionIds, saveSpotifyAlbumIds } = require('../src/lastfm-catalog.cjs');
const { loadScrobbleLibrary, loadScrobbleAlbum, startScrobbleBrowse,
  refreshScrobblePlaytime, updateScrobblePlaytime } = require('../src/scrobble-library.cjs');
const { ScrobbleCovers } = require('../src/scrobble-covers.cjs');

function fixtureDirectory(t) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'mediation-scrobble-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('counts each imported play and merges aliases by matched recording for the selected account', async t => {
  const directory = fixtureDirectory(t);
  const db = new DatabaseSync(path.join(directory, 'library.sqlite'));
  db.exec(readFileSync(path.join(__dirname, '../backend/src/schema.sql'), 'utf8'));
  const insert = db.prepare("INSERT INTO lastfm_listens VALUES (?, ?, ?, 'Artist', 'Album', '', '', '', NULL, NULL)");
  insert.run('First', 1, 'Title');
  insert.run('First', 2, 'Title');
  insert.run('First', 3, 'Title (Remaster)');
  insert.run('Second', 1, 'Title');
  db.close();

  const catalog = path.join(directory, 'lastfm-catalog.sqlite');
  const matches = ['Title', 'Title (Remaster)'].map(title => ({
    artist: 'Artist', album: 'Album', title, artistMbid: '', albumMbid: '', trackMbid: '',
  }));
  const result = { artist: { match: null }, album: { match: { mbid: 'group', name: 'Album' } },
    track: { match: { mbid: 'recording', name: 'Title', length: 125000 } }, conflicts: [] };
  saveLastFmCatalog(catalog, matches, [result, result]);
  saveDefaultEditions(catalog, new Map([['group', { mbid: 'edition', date: '1995-06', tracks: {} }]]));
  const spotifyAlbumId = '0sNOF9WDwhWunNAHPD3Baj';
  saveSpotifyAlbumIds(catalog, readDefaultEditionIds(catalog), new Map([['group', spotifyAlbumId]]));
  const data = await loadScrobbleLibrary(directory, 'first');
  assert.equal(data.albums[0].spotifyAlbumId, spotifyAlbumId);
  assert.deepEqual(data.albums.map(album => [album.releaseId, album.date, album.tracks[0].plays]), [['edition', '1995-06', 3]]);
  assert.equal(data.albums[0].tracks.length, 1);
  assert.equal(data.albums[0].playtimeMs, 375000);
  function storedTotals() {
    const db = new DatabaseSync(path.join(directory, 'library.sqlite'), { readOnly: true });
    try {
      const sql = 'SELECT album_id, playtime_ms FROM lastfm_album_playtime WHERE account=? ORDER BY playtime_ms DESC, album_id';
      assert.match(db.prepare('EXPLAIN QUERY PLAN ' + sql).get('first').detail, /lastfm_album_playtime_rank/);
      return db.prepare(sql).all('first').map(row => Object.values(row));
    } finally { db.close(); }
  }
  assert.deepEqual(storedTotals(), [['group', 375000]]);
  const updated = new DatabaseSync(path.join(directory, 'library.sqlite'));
  updated.prepare("INSERT INTO lastfm_listens VALUES ('First', 4, 'Title', 'Artist', 'Album', 'new-track-id', '', '', NULL, NULL)").run();
  updated.close();
  await updateScrobblePlaytime(directory, 'first');
  assert.deepEqual(storedTotals(), [['group', 500000]]);
  assert.equal((await loadScrobbleLibrary(directory, 'first')).albums[0].playtimeMs, 500000);
  const rematch = { ...result, album: { match: { mbid: 'other', name: 'Another album' } },
    track: { match: { mbid: 'other-recording', name: 'Title', length: 60000 } } };
  saveLastFmCatalog(catalog, [matches[0]], [rematch]);
  saveDefaultEditions(catalog, new Map([
    ['group', { mbid: 'edition', tracks: {} }], ['other', { mbid: 'other-edition', tracks: {} }],
  ]));
  refreshScrobblePlaytime(path.join(directory, 'library.sqlite'), catalog);
  assert.deepEqual(storedTotals(), [['other', 180000], ['group', 125000]]);
  const browse = startScrobbleBrowse(directory, 'first', {
    sort: 'playtime', query: 'remaster',
    local: [{ key: 'local', title: 'Another album', artist: 'Artist', latest: 0, visible: false, trackCount: 1,
      sources: [['Artist', 'Title', 'Album', 125000]] }],
  });
  try {
    const overview = await browse.ready;
    assert.deepEqual([overview.count, overview.tracks], [1, 1]);
    assert.equal(overview.albums, undefined);
    const [album] = await browse.range(0, 1);
    assert.equal(album.id, 'group');
    assert.equal(album.playtimeMs, 125000);
    assert.equal(album.tracks, undefined);
    const detail = await loadScrobbleAlbum(directory, 'first', album.id);
    assert.equal(detail.tracks[0].plays, 1);
  } finally { await browse.close(); }
  assert.deepEqual(await loadScrobbleLibrary(directory, null), { albums: [], counts: [] });
});

test('250px cover lookup falls back to release-group art and caches a resized 150px image', async t => {
  const directory = fixtureDirectory(t);
  const release = '6bb3793b-f991-378e-9bff-0bd3117f2298', group = '9162580e-5df4-32de-80cc-f45a8d8a9b1d';
  const calls = [];
  const png = Buffer.from([137,80,78,71,13,10,26,10]);
  let resized = 0;
  const nativeImage = { createFromBuffer: () => ({
    isEmpty: () => false, getSize: () => ({ width: 250, height: 250 }),
    resize: options => {
      assert.deepEqual(options, { width: 150, height: 150, quality: 'best' });
      resized++;
      return { isEmpty: () => false, getSize: () => options, toPNG: () => png };
    },
  }) };
  const artwork = new ScrobbleCovers(directory, { nativeImage, fetch: async url => {
    calls.push(url);
    if (url.includes('/release/')) return new Response(null, { status: 404 });
    if (url.includes('/release-group/')) return new Response(null, { status: 307, headers: { Location: 'http://archive.org/cover.jpg' } });
    return new Response(Uint8Array.of(0xff, 0xd8, 0xff));
  } });
  assert.equal((await artwork.response(release, group)).headers.get('content-type'), 'image/png');
  const cached = new ScrobbleCovers(directory, { nativeImage, fetch: () => assert.fail('Unexpected download') });
  assert.deepEqual(await cached.cachedKeys(), [release + '-' + group]);
  assert.equal((await cached.response(release, group, { cacheOnly: true })).status, 200);
  assert.equal((await cached.response(group, release, { cacheOnly: true })).status, 404);
  assert.equal(resized, 1);
  assert.deepEqual(calls, [
    'https://coverartarchive.org/release/' + release + '/front-250',
    'https://coverartarchive.org/release-group/' + group + '/front-250',
    'https://archive.org/cover.jpg',
  ]);
});

test('an existing rectangular cover is resized to 150px on its longest edge without a download', async t => {
  const directory = fixtureDirectory(t);
  const release = '6bb3793b-f991-378e-9bff-0bd3117f2298', group = '9162580e-5df4-32de-80cc-f45a8d8a9b1d';
  const cache = path.join(directory, 'scrobble-covers');
  const legacy = path.join(cache, release + '-' + group);
  mkdirSync(cache);
  writeFileSync(legacy, Uint8Array.of(0xff, 0xd8, 0xff));
  const png = Buffer.from([137,80,78,71,13,10,26,10]);
  const nativeImage = {
    createFromBuffer: () => ({
      isEmpty: () => false, getSize: () => ({ width: 250, height: 125 }),
      resize: options => {
        assert.deepEqual(options, { width: 150, height: 75, quality: 'best' });
        return { isEmpty: () => false, toPNG: () => png };
      },
    }),
  };
  const artwork = new ScrobbleCovers(directory, { nativeImage, fetch: () => assert.fail('Unexpected download') });
  assert.equal((await artwork.response(release, group)).status, 200);
  assert.deepEqual(readFileSync(legacy + '-fit-150.png'), png);
  assert.equal(existsSync(legacy), false);
});

test('the padded thumbnail cache is migrated without resizing cover pixels or downloading again', async t => {
  const directory = fixtureDirectory(t);
  const release = '6bb3793b-f991-378e-9bff-0bd3117f2298', group = '9162580e-5df4-32de-80cc-f45a8d8a9b1d';
  const cache = path.join(directory, 'scrobble-covers');
  const key = path.join(cache, release + '-' + group);
  mkdirSync(cache);
  const png = Buffer.from([137,80,78,71,13,10,26,10]);
  writeFileSync(key + '-150.png', png);
  const pixels = Buffer.alloc(150 * 150 * 4);
  pixels.fill(255, 37 * 150 * 4, 112 * 150 * 4);
  const nativeImage = {
    createFromBuffer: () => ({
      isEmpty: () => false,
      getSize: () => ({ width: 150, height: 150 }),
      toBitmap: () => pixels,
      crop: bounds => {
        assert.deepEqual(bounds, { x: 0, y: 37, width: 150, height: 75 });
        return { toPNG: () => png };
      },
    }),
  };
  const artwork = new ScrobbleCovers(directory, { nativeImage, fetch: () => assert.fail('Unexpected download') });
  assert.equal((await artwork.response(release, group)).status, 200);
  assert.deepEqual(readFileSync(key + '-fit-150.png'), png);
  assert.equal(existsSync(key + '-150.png'), false);
});

test('cover queue skips passing albums and shifts its 36-album buffer at the ends', async () => {
  const root = new EventTarget();
  root.scrollTop = 0;
  const timers = new Map();
  let timerId = 0;
  const context = vm.createContext({
    setTimeout(callback) { timers.set(++timerId, callback); return timerId; },
    clearTimeout(id) { timers.delete(id); },
  });
  vm.runInContext(readFileSync(path.join(__dirname, '../src/scrobble-library.js'), 'utf8'), context);
  const loaded = [];
  const sections = Array.from({ length: 110 }, (_, index) => {
    const cover = { isConnected: true, querySelector: () => null, loadScrobbleCover: () => loaded.push(index) };
    return { querySelector: () => cover };
  });
  const queue = context.createScrobbleCoverQueue(root, { getCover: section => section.querySelector() });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  function scroll(scrollTop, first, end) {
    root.scrollTop = scrollTop;
    root.dispatchEvent(new Event('scroll'));
    queue.updateViewport(sections, first, end);
  }
  function settle() {
    assert.equal(timers.size, 1);
    const [[id, callback]] = timers;
    timers.delete(id);
    callback();
  }
  queue.updateViewport(sections, 0, 0);
  await flush();
  assert.equal(loaded.length, 0);
  queue.updateViewport(sections, 0, 2);
  await flush();
  assert.deepEqual(loaded, Array.from({ length: 38 }, (_, index) => index));
  scroll(120, 23, 25);
  await flush();
  scroll(240, 55, 57);
  await flush();
  assert.equal(loaded.length, 38);
  settle();
  await flush();
  assert.deepEqual(sections.filter(section => section.querySelector().coverInRange), sections.slice(37,75));
  assert.deepEqual(loaded.slice(38,58), Array.from({ length: 20 }, (_, index) => index + 55));
  scroll(400, 109, 110);
  settle();
  await flush();
  assert.deepEqual(sections.filter(section => section.querySelector().coverInRange), sections.slice(73));
  assert.equal(loaded.length, 110);
  scroll(250, 60, 61);
  queue.destroy();
  assert.equal(timers.size, 0);
  assert.equal(loaded.length, 110);
});

test('scrollend resumes cache reads immediately while downloads still wait', async () => {
  const root = new EventTarget();
  root.scrollTop = 0;
  const context = vm.createContext({
    setTimeout, clearTimeout,
  });
  vm.runInContext(readFileSync(path.join(__dirname, '../src/scrobble-library.js'), 'utf8'), context);
  const requests = [];
  let finishDownload;
  const download = new Promise(resolve => { finishDownload = resolve; });
  const sections = Array.from({ length: 5 }, (_, index) => {
    const cover = {
      isConnected: true, hasCachedScrobbleCover: index === 3,
      querySelector: () => null,
      isScrobbleCoverCached() { return this.hasCachedScrobbleCover; },
      loadScrobbleCover: cacheOnly => {
        requests.push([index, !!cacheOnly]);
        return index === 0 ? download : true;
      },
    };
    return { querySelector: () => cover };
  });
  const queue = context.createScrobbleCoverQueue(root, { getCover: section => section.querySelector(), concurrency: 1 });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  queue.updateViewport(sections, 0, 0);
  queue.updateViewport(sections, 0, 1);
  await flush();
  assert.deepEqual(requests, [[3, true], [0, false]], 'cached lookahead bypasses the download limit');
  root.scrollTop = 200;
  root.dispatchEvent(new Event('scroll'));
  sections[4].querySelector().hasCachedScrobbleCover = true;
  queue.updateViewport(sections, 3, 4);
  await flush();
  assert.deepEqual(requests, [[3, true], [0, false]], 'moving through the buffer starts no reads');
  root.dispatchEvent(new Event('scrollend'));
  await flush();
  assert.deepEqual(requests, [[3, true], [0, false], [4, true]]);
  finishDownload();
  await flush();
  assert.deepEqual(requests, [[3, true], [0, false], [4, true]], 'scrollend does not start more downloads');
  queue.destroy();
});

test('fast scrolling drops queued reads and the fallback timer resumes at the final viewport', async () => {
  const root = new EventTarget();
  root.scrollTop = 0;
  const timers = new Map();
  let timerId = 0;
  const context = vm.createContext({
    setTimeout(callback) { timers.set(++timerId, callback); return timerId; },
    clearTimeout(id) { timers.delete(id); },
  });
  vm.runInContext(readFileSync(path.join(__dirname, '../src/scrobble-library.js'), 'utf8'), context);
  const started = [], reads = [];
  const sections = Array.from({ length: 100 }, (_, index) => {
    const cover = {
      isConnected: true,
      querySelector: () => null,
      isScrobbleCoverCached: () => true,
      loadScrobbleCover(cacheOnly) {
        started.push([index, cacheOnly]);
        return new Promise(resolve => reads.push(resolve));
      },
    };
    return { querySelector: () => cover };
  });
  const queue = context.createScrobbleCoverQueue(root, { getCover: section => section.querySelector() });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  queue.updateViewport(sections, 0, 0);
  queue.updateViewport(sections, 0, 1);
  await flush();
  assert.deepEqual(started, Array.from({ length: 6 }, (_, index) => [index, true]));
  root.scrollTop = 1200;
  root.dispatchEvent(new Event('scroll'));
  queue.updateViewport(sections, 45, 46);
  root.scrollTop = 1800;
  root.dispatchEvent(new Event('scroll'));
  queue.updateViewport(sections, 70, 71);
  reads.splice(0).forEach(resolve => resolve(true));
  await flush();
  assert.equal(started.length,6);
  assert.equal(timers.size,1);
  const [[id, settle]]=timers;
  timers.delete(id);
  settle();
  await flush();
  assert.deepEqual(started.slice(6), Array.from({ length: 6 }, (_, index) => [70 + index, true]));
  queue.destroy();
  reads.splice(0).forEach(resolve => resolve(true));
});

test('offscreen covers release their image and reload from cache when they return', async () => {
  const root = new EventTarget();
  root.scrollTop = 0;
  const context = vm.createContext({
    setTimeout, clearTimeout,
  });
  vm.runInContext(readFileSync(path.join(__dirname, '../src/scrobble-library.js'), 'utf8'), context);
  const requests = [];
  const sections = Array.from({ length: 90 }, (_, index) => {
    const cover = {
      isConnected: true,
      isScrobbleCoverCached: () => true,
      loadScrobbleCover(cacheOnly) { requests.push([index, cacheOnly]); cover.textContent = 'image'; return true; },
      querySelector() { return this.textContent === 'image' ? {} : null; },
    };
    return { querySelector: () => cover };
  });
  const queue = context.createScrobbleCoverQueue(root, { getCover: section => section.querySelector() });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  queue.updateViewport(sections, 0, 0);
  queue.updateViewport(sections, 0, 1);
  await flush();
  assert.equal(sections[0].querySelector().textContent, 'image');
  queue.updateViewport(sections, 89, 90);
  await flush();
  assert.equal(sections[0].querySelector().textContent, '');
  assert.equal(sections[89].querySelector().textContent, 'image');
  queue.updateViewport(sections, 0, 1);
  await flush();
  assert.equal(sections[0].querySelector().textContent, 'image');
  assert.deepEqual(requests.filter(([index]) => index === 0), [[0, true], [0, true]]);
  queue.destroy();
});

test('idle cover prefetch waits for both foreground queues and yields to user input', async () => {
  const root = new EventTarget();
  root.scrollTop = 0;
  const timers = new Map();
  let timerId = 0, now = 0;
  const context = vm.createContext({
    setTimeout(callback, delay) { timers.set(++timerId, { callback, delay }); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    performance: { now: () => now },
  });
  vm.runInContext(readFileSync(path.join(__dirname, '../src/scrobble-library.js'), 'utf8'), context);
  let finishRead, finishDownload, finishPrefetch;
  const read = new Promise(resolve => { finishRead = resolve; });
  const download = new Promise(resolve => { finishDownload = resolve; });
  const sections = [read, download].map((promise, index) => {
    const cover = { isConnected: true, querySelector: () => null, isScrobbleCoverCached: () => !index, loadScrobbleCover: () => promise };
    return { querySelector: () => cover };
  });
  const requests = [];
  let cancellations = 0;
  const queue = context.createScrobbleCoverQueue(root, {
    getCover: section => section.querySelector(),
    prefetch: album => {
      requests.push(album);
      return new Promise(resolve => { finishPrefetch = resolve; });
    },
    cancelPrefetch: () => { cancellations++; finishPrefetch(null); },
  });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const tick = () => {
    assert.equal(timers.size, 1);
    const [[id, { callback, delay }]] = timers;
    assert.equal(delay, 1000);
    timers.delete(id);
    now += delay;
    callback();
  };
  queue.setBackground(['first', 'second']);
  queue.updateViewport(sections, 0, sections.length);
  await flush();
  assert.equal(timers.size, 0);
  finishDownload(true);
  await flush();
  assert.equal(timers.size, 0, 'cache reads also defer prefetch');
  finishRead(true);
  await flush();
  tick();
  await flush();
  assert.deepEqual(requests, ['first']);
  queue.interrupt();
  await flush();
  assert.equal(cancellations, 1);
  tick();
  await flush();
  assert.deepEqual(requests, ['first', 'second']);
  finishPrefetch(true);
  await flush();
  tick();
  await flush();
  assert.deepEqual(requests, ['first', 'second', 'first']);
  queue.destroy();
  await flush();
  assert.equal(timers.size, 0);
});

test('canceling an active background download lets foreground retry that cover immediately', async t => {
  const directory = fixtureDirectory(t);
  const release = '6bb3793b-f991-378e-9bff-0bd3117f2298', group = '9162580e-5df4-32de-80cc-f45a8d8a9b1d';
  const png = Buffer.from([137,80,78,71,13,10,26,10]);
  const nativeImage = { createFromBuffer: () => ({
    isEmpty: () => false, getSize: () => ({ width: 250, height: 250 }),
    resize: () => ({ isEmpty: () => false, toPNG: () => png }),
  }) };
  let firstFetch, calls = 0;
  const fetching = new Promise(resolve => { firstFetch = resolve; });
  const covers = new ScrobbleCovers(directory, { nativeImage, fetch: async (url, { signal }) => {
    if (++calls > 1) return new Response(Uint8Array.of(0xff, 0xd8, 0xff));
    firstFetch(signal);
    return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  } });
  const background = covers.prefetch(release, group);
  const signal = await fetching;
  covers.cancelPrefetch();
  assert.equal(signal.aborted, true);
  const foreground = await covers.response(release, group);
  assert.equal(foreground.status, 200);
  assert.equal(await background, null);
  assert.equal(await covers.prefetch(release, group), true);
  assert.equal(calls, 2);
});
