function scrobbleNameKey(...names) {
  return JSON.stringify(names.map(name => String(name ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()));
}

function indexScrobbleLibrary({ albums = [], counts = [], cachedCovers = [] }) {
  function addUnique(index, key, value) {
    if (!index.has(key)) index.set(key, value);
    else if (index.get(key) !== value) index.set(key, null);
  }
  const albumNames = new Map(), trackNames = new Map(), playCounts = new Map(), playsBySource = new Map(), searchText = new WeakMap();
  for (const album of albums) {
    for (const [title, artist] of [[album.title, album.artist], ...album.aliases]) {
      addUnique(albumNames, scrobbleNameKey(title, artist), album);
    }
    const names = new Map();
    for (const track of album.tracks) {
      for (const [title, artist] of [[track.title, track.artist], ...track.aliases]) {
        addUnique(names, scrobbleNameKey(title, artist), track);
      }
    }
    trackNames.set(album.id, names);
  }
  for (const row of counts) {
    const key = scrobbleNameKey(row.title, row.artist, row.album);
    playCounts.set(key, (playCounts.get(key) || 0) + row.plays);
    if (!playsBySource.has(key)) playsBySource.set(key, []);
    playsBySource.get(key).push(row);
  }
  function trackFor(item, album) {
    const key = scrobbleNameKey(item.tags?.title || item.title, item.tags?.artist);
    if (!album) return;
    if (trackNames.has(album.id)) return trackNames.get(album.id).get(key);
    const matches = album.tracks.filter(track => [[track.title, track.artist], ...track.aliases]
      .some(names => scrobbleNameKey(...names) === key));
    return matches.length === 1 ? matches[0] : undefined;
  }
  return {
    albums,
    cachedCovers: new Set(cachedCovers),
    matchesSearch(album, query) {
      if (!searchText.has(album)) {
        const terms = [album.title, album.artist, ...album.aliases.flat()];
        for (const track of album.tracks) terms.push(track.title, track.artist, ...track.aliases.flat());
        searchText.set(album, terms.map(term => term.toLowerCase()));
      }
      return searchText.get(album).some(term => term.includes(query));
    },
    albumFor: (title, artist) => albumNames.get(scrobbleNameKey(title, artist)),
    albumPlaytime(album, imported) {
      let total = imported?.playtimeMs ?? 0;
      const seen = new Set();
      for (const item of album.tracks) {
        if (!Number.isFinite(item.duration) || item.duration <= 0) continue;
        const key = scrobbleNameKey(item.tags?.title || item.title, item.tags?.artist, item.tags?.album);
        if (seen.has(key)) continue;
        seen.add(key);
        for (const row of playsBySource.get(key) ?? []) {
          if (imported && row.albumId && row.albumId !== imported.id) continue;
          const alreadyTimed = imported && row.albumId === imported.id ? row.timedPlays : 0;
          total += (row.plays - (alreadyTimed ?? 0)) * Math.round(item.duration * 1000);
        }
      }
      return total;
    },
    trackFor,
    playsFor(item, album) {
      return trackFor(item, album)?.plays ??
        playCounts.get(scrobbleNameKey(item.tags?.title || item.title, item.tags?.artist, item.tags?.album)) ?? 0;
    },
  };
}

function createScrobbleCoverQueue(root, {
  getCover, lookahead = 18, cacheLookahead = 36, concurrency = 4, settleMs = 150, prefetch, cancelPrefetch,
} = {}) {
  let albums = [], firstVisible = 0, endVisible = 0, pending = [], active = 0, destroyed = false;
  let scrollTimer = null, scrollTop = root.scrollTop, backward = false;
  let cacheReads = 0, cachePending = [], cacheScrolling = false;
  let backgroundTimer = null, backgroundRequest = null, backgroundItems = [];
  const backgroundKeys = new Set();
  let nextBackgroundAt = 0;
  let retained = new Set();
  let cachedRangeCovers = new Set();
  const attempted = new WeakMap();
  const loading = new WeakMap();
  const cacheMisses = new WeakMap();
  function updateVisibility() {
    if (root.scrollTop !== scrollTop) onScroll();
    const range = viewportRange(lookahead);
    retainViewport(range, viewportRange(cacheLookahead));
    if (scrollTimer === null) loadViewport(range);
    else if (!cacheScrolling) loadCachedViewport(range);
  }

  function releaseCover(cover) {
    cover.coverInRange = false;
    if (cover.syncScrobbleCover) cover.syncScrobbleCover();
    else if (cover.querySelector('.album-cover-image')) {
      cover.textContent = '';
      cover.releaseLocalCover?.();
      if (!loading.has(cover)) attempted.delete(cover);
    }
  }

  function viewportRange(size) {
    if (endVisible <= firstVisible) return null;
    const first = firstVisible, last = endVisible - 1;
    const after = albums.length - 1 - last;
    const start = Math.max(0, first - size - Math.max(0, size - after));
    const end = Math.min(albums.length, last + 1 + size + Math.max(0, size - first));
    return { first, last, start, end };
  }

  function retainViewport(range, cacheRange) {
    const nextWarm = new Set();
    for (const album of cacheRange ? albums.slice(cacheRange.start, cacheRange.end) : []) {
      const cover = getCover(album);
      if (!cover?.loadScrobbleCover) continue;
      cover.scrobbleInRange = true;
      nextWarm.add(cover);
    }
    for (const cover of cachedRangeCovers) {
      if (nextWarm.has(cover)) continue;
      cover.scrobbleInRange = false;
      cover.syncScrobbleCover?.();
      if (!loading.has(cover)) attempted.delete(cover);
    }
    cachedRangeCovers = nextWarm;

    const next = new Set();
    if (range) {
      const { start, end } = range;
      for (const album of albums.slice(start, end)) {
        const cover = getCover(album);
        if (!cover) continue;
        if (cover.coverInRange !== true) {
          cover.coverInRange = true;
          cover.syncScrobbleCover?.();
        }
        next.add(cover);
      }
    }
    for (const cover of retained) if (!next.has(cover)) releaseCover(cover);
    retained = next;
  }

  function finishCover(cover, load, loaded) {
    if (loading.get(cover) === load) loading.delete(cover);
    if (loaded && !coverInCacheRange(cover) && attempted.get(cover) === load) attempted.delete(cover);
  }

  function coverInCacheRange(cover) {
    return (cover.scrobbleInRange ?? cover.coverInRange) !== false;
  }

  function loadCached(candidates) {
    cachePending = candidates.map(getCover);
    drainCache();
  }

  function needsCacheRead(cover) {
    const load = cover?.loadScrobbleCover;
    return load && coverInCacheRange(cover) && cover.isScrobbleCoverCached?.() &&
      attempted.get(cover) !== load && cacheMisses.get(cover) !== load;
  }

  function drainCache() {
    if (destroyed) return;
    if (cachePending.length && root.scrollTop !== scrollTop) onScroll();
    while (!cacheScrolling && cacheReads < 6 && cachePending.length) {
      const cover = cachePending.shift();
      if (!needsCacheRead(cover)) continue;
      const load = cover.loadScrobbleCover;
      attempted.set(cover, load);
      loading.set(cover, load);
      cacheReads++;
      interrupt();
      Promise.resolve().then(() => {
        if (destroyed || cacheScrolling || root.scrollTop !== scrollTop ||
            !coverInCacheRange(cover)) return null;
        return load(true);
      }).catch(() => false).then(loaded => {
        finishCover(cover, load, loaded);
        if (loaded || destroyed || attempted.get(cover) !== load) return;
        attempted.delete(cover);
        if (loaded === false && coverInCacheRange(cover)) cacheMisses.set(cover, load);
        if (scrollTimer === null) loadViewport();
      }).finally(() => { cacheReads--; drainCache(); scheduleBackground(); });
    }
  }

  function viewportCandidates({ first, last, start, end }) {
    const above = albums.slice(start, first).reverse();
    const below = albums.slice(last + 1, end);
    return [...albums.slice(first, last + 1), ...(backward ? above : below), ...(backward ? below : above)];
  }

  function cacheCandidates(range) {
    const outer = viewportRange(cacheLookahead);
    const above = albums.slice(outer.start, range.start).reverse();
    const below = albums.slice(range.end, outer.end);
    return [...viewportCandidates(range), ...(backward ? above : below), ...(backward ? below : above)];
  }

  function loadViewport(range = viewportRange(lookahead)) {
    pending = range ? viewportCandidates(range).map(getCover) : [];
    loadCachedViewport(range);
    drain();
  }

  function loadCachedViewport(range) {
    if (range) {
      for (const album of viewportCandidates(range)) {
        const cover = getCover(album);
        if (cover?.isConnected) cover.loadLocalCover?.();
      }
    }
    loadCached(range ? cacheCandidates(range) : []);
  }

  function onScroll() {
    const next = root.scrollTop;
    if (next === scrollTop) return;
    backward = next < scrollTop;
    scrollTop = next;
    pending = [];
    cachePending = [];
    cacheScrolling = true;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      if (root.scrollTop !== scrollTop) {
        onScroll();
        return;
      }
      scrollTimer = null;
      cacheScrolling = false;
      updateVisibility();
    }, settleMs);
    interrupt();
  }

  function onScrollEnd() {
    if (!cacheScrolling) return;
    if (root.scrollTop !== scrollTop) onScroll();
    cacheScrolling = false;
    updateVisibility();
  }

  root.addEventListener('scroll', onScroll, { passive: true });
  root.addEventListener('scrollend', onScrollEnd);

  function interrupt() {
    if (!prefetch) return;
    nextBackgroundAt = performance.now() + 1000;
    clearTimeout(backgroundTimer);
    backgroundTimer = null;
    if (backgroundRequest && !backgroundRequest.interrupted) {
      backgroundRequest.interrupted = true;
      void Promise.resolve(cancelPrefetch?.()).catch(() => {});
    }
    scheduleBackground();
  }

  function scheduleBackground() {
    if (!prefetch || destroyed || scrollTimer !== null || active || cacheReads ||
        pending.length || cachePending.length || backgroundRequest || backgroundTimer !== null || !backgroundItems.length) return;
    backgroundTimer = setTimeout(() => {
      backgroundTimer = null;
      if (root.scrollTop !== scrollTop) { onScroll(); return; }
      const items = backgroundItems;
      const item = items.shift();
      const request = { interrupted: false };
      backgroundRequest = request;
      nextBackgroundAt = performance.now() + 1000;
      Promise.resolve().then(() => request.interrupted ? null : prefetch(item))
        .catch(() => false).then(result => {
          if (items === backgroundItems && (request.interrupted || result === null)) items.push(item);
        }).finally(() => {
          if (backgroundRequest === request) backgroundRequest = null;
          scheduleBackground();
        });
    }, Math.max(0, nextBackgroundAt - performance.now()));
  }

  function drain() {
    if (destroyed) return;
    if (pending.length && root.scrollTop !== scrollTop) onScroll();
    while (scrollTimer === null && active < concurrency && pending.length) {
      const cover = pending.shift();
      if (!cover?.loadScrobbleCover || attempted.get(cover) === cover.loadScrobbleCover || needsCacheRead(cover)) continue;
      const load = cover.loadScrobbleCover;
      attempted.set(cover, load);
      loading.set(cover, load);
      active++;
      interrupt();
      Promise.resolve().then(() => {
        if (destroyed || !cover.coverInRange || scrollTimer !== null || root.scrollTop !== scrollTop) {
          if (attempted.get(cover) === load) attempted.delete(cover);
          return;
        }
        return load();
      }).then(loaded => finishCover(cover, load, loaded), () => finishCover(cover, load, false))
        .finally(() => { active--; drain(); }).catch(() => {});
    }
    scheduleBackground();
  }
  return {
    setBackground(items) {
      backgroundItems = [...items];
      backgroundKeys.clear();
      for (const item of items) backgroundKeys.add(item.releaseId + '-' + item.id);
      interrupt();
    },
    addBackground(items) {
      for (const item of items) {
        const key = item.releaseId + '-' + item.id;
        if (backgroundKeys.has(key)) continue;
        backgroundKeys.add(key);
        backgroundItems.push(item);
      }
      scheduleBackground();
    },
    interrupt,
    updateViewport(next, first, end, changed=false) {
      if (!changed && next === albums && first === firstVisible && end === endVisible) return;
      interrupt();
      albums = next;
      firstVisible = first;
      endVisible = end;
      pending = [];
      cachePending = [];
      updateVisibility();
      scheduleBackground();
    },
    destroy() {
      destroyed = true;
      interrupt();
      root.removeEventListener('scroll', onScroll);
      root.removeEventListener('scrollend', onScrollEnd);
      clearTimeout(scrollTimer);
      retainViewport(null, null);
      albums = [];
      pending = [];
      cachePending = [];
    },
  };
}
