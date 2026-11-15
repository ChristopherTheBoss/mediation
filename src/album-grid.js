// TanStack calculates the vertical window. CSS Grid lays out the tiles within it.
function createAlbumGrid({ grid, scroll, createTile, rangeChanged, viewportChanged, tilesChanged }) {
  const { Virtualizer, elementScroll, observeElementOffset } = TanStackVirtual;
  const tiles = new Map();
  const tileWindow = document.createElement('div');
  tileWindow.className = 'album-grid-window';
  let albums = [], layout = null, active = false, updating = false;
  let firstMounted = -1, lastMounted = -1, pendingFocus = null;
  let reportRect, reportOffset;
  const virtualizer = new Virtualizer({
    enabled: false,
    count: 0,
    getScrollElement: () => scroll,
    initialOffset: () => scroll.scrollTop,
    estimateSize: () => layout.rowHeight,
    scrollToFn: elementScroll,
    useScrollendEvent: true,
    observeElementRect(instance, callback) {
      reportRect = callback;
      callback(layout.viewport);
      return () => { reportRect = undefined; };
    },
    observeElementOffset(instance, callback) {
      reportOffset = callback;
      const cleanup = observeElementOffset(instance, callback);
      return () => {
        cleanup?.();
        reportOffset = undefined;
      };
    },
    onChange: () => {
      if (!updating) renderWindow();
    },
  });
  const unmount = virtualizer._didMount();

  function renderWindow({ resized = false, scrollDelta = 0, dataChanged = false } = {}) {
    const rows = virtualizer.getVirtualItems();
    const first = (rows[0]?.index ?? 0) * layout.columns;
    const end = rows.length ? Math.min(albums.length, (rows.at(-1).index + 1) * layout.columns) : 0;
    const range = virtualizer.range;
    const mountChanged = first !== firstMounted || end !== lastMounted;
    if (mountChanged || resized) {
      tileWindow.style.top = (rows.length ? rows[0].start - layout.margin : 0) + 'px';
    }
    let changed = mountChanged;
    if (mountChanged || dataChanged) {
      for (const [index, tile] of tiles) {
        if (index >= first && index < end) continue;
        tile.remove();
        tiles.delete(index);
      }
      // Preserve the existing nodes in the overlap, including their focus and animations.
      let next = tileWindow.firstElementChild;
      for (let index = first; index < end; index++) {
        let tile = tiles.get(index);
        const album = albums[index];
        if (tile && tile.album !== album) {
          if (next === tile) next = tile.nextElementSibling;
          tile.remove();
          tile = null;
          changed = true;
        }
        if (tile) {
          next = tile.nextElementSibling;
        } else {
          tile = album ? createTile(album) : document.createElement('div');
          if (!album) {
            tile.className = 'album-grid-placeholder';
            tile.setAttribute('aria-hidden', 'true');
          }
          tile.album = album;
          tile.dataset.albumIndex = index;
          tileWindow.insertBefore(tile, next);
          tiles.set(index, tile);
        }
      }
      firstMounted = first;
      lastMounted = end;
    }
    const visibleStart = range ? range.startIndex * layout.columns : 0;
    const visibleEnd = range ? Math.min(albums.length, (range.endIndex + 1) * layout.columns) : 0;
    viewportChanged(albums, visibleStart, visibleEnd, dataChanged);
    rangeChanged?.(albums, first, end, visibleStart, visibleEnd);
    if (changed || resized) tilesChanged({ resized, scrollDelta });
    if (pendingFocus !== null) {
      const button = tiles.get(pendingFocus)?.querySelector('.album-open');
      if (button) {
        pendingFocus = null;
        if (document.activeElement === document.body || tileWindow.contains(document.activeElement)) button.focus();
      }
    }
  }

  function readLayout() {
    const styles = getComputedStyle(grid), scrollStyles = getComputedStyle(scroll);
    const minCover = parseFloat(styles.getPropertyValue('--album-min-cover'));
    const columnGap = parseFloat(styles.columnGap);
    const gap = parseFloat(styles.rowGap);
    const captionHeight = parseFloat(styles.getPropertyValue('--album-caption-height'));
    const headingGap = parseFloat(styles.getPropertyValue('--album-heading-gap'));
    const hasCaption = styles.getPropertyValue('--album-caption-display').trim() !== 'none';
    const bounds = grid.getBoundingClientRect();
    const columns = Math.max(1, Math.floor((bounds.width + columnGap) / (minCover + columnGap)));
    const coverSize = Math.max(minCover, (bounds.width - columnGap * (columns - 1)) / columns);
    return {
      columns, gap, rowHeight: coverSize + (hasCaption ? headingGap + captionHeight : 0),
      margin: bounds.top - scroll.getBoundingClientRect().top - scroll.clientTop + scroll.scrollTop,
      paddingEnd: parseFloat(scrollStyles.paddingBottom) || 0,
      viewport: { width: scroll.clientWidth, height: scroll.clientHeight },
    };
  }

  function rowTop(index, metrics) {
    return metrics.margin + Math.floor(index / metrics.columns) * (metrics.rowHeight + metrics.gap);
  }

  function configure(next, offset) {
    const sizeChanged = !layout || layout.rowHeight !== next.rowHeight;
    layout = next;
    updating = true;
    virtualizer.setOptions({
      ...virtualizer.options, enabled: true, count: Math.ceil(albums.length / next.columns),
      gap: next.gap, scrollMargin: next.margin, paddingEnd: next.paddingEnd,
      overscan: Math.max(2, Math.ceil(18 / next.columns)),
    });
    if (sizeChanged) virtualizer.measure();
    grid.style.height = Math.max(0, virtualizer.getTotalSize() - next.paddingEnd) + 'px';
    tileWindow.style.setProperty('--album-columns', next.columns);
    virtualizer._willUpdate();
    reportRect(next.viewport);
    if (scroll.scrollTop !== offset) scroll.scrollTop = offset;
    reportOffset(scroll.scrollTop, false);
    updating = false;
  }

  function resize() {
    if (!active || !albums.length) return;
    const next = readLayout(), previous = layout, offset = scroll.scrollTop;
    const rowChanged = next.columns !== previous.columns || next.rowHeight !== previous.rowHeight ||
      next.margin !== previous.margin || next.gap !== previous.gap;
    if (!rowChanged && next.viewport.height === previous.viewport.height &&
        next.viewport.width === previous.viewport.width && next.paddingEnd === previous.paddingEnd) return;
    let target = offset;
    if (rowChanged && offset >= previous.margin) {
      const stride = previous.rowHeight + previous.gap;
      const row = Math.floor((offset - previous.margin) / stride);
      const progress = (offset - rowTop(row * previous.columns, previous)) / stride;
      const anchor = Math.min(albums.length - 1, row * previous.columns);
      target = rowTop(anchor, next) + progress * (next.rowHeight + next.gap);
    }
    configure(next, target);
    renderWindow({ resized: rowChanged, scrollDelta: scroll.scrollTop - offset });
  }

  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
  observer?.observe(grid);
  observer?.observe(scroll);
  if (!observer) window.addEventListener('resize', resize);

  function clear() {
    if (!active) return;
    active = false;
    albums = [];
    pendingFocus = null;
    tiles.clear();
    firstMounted = lastMounted = -1;
    tileWindow.replaceChildren();
    tileWindow.remove();
    grid.style.removeProperty('height');
    virtualizer.setOptions({ ...virtualizer.options, enabled: false, count: 0 });
    virtualizer._willUpdate();
    layout = null;
  }

  // Native tab order covers the mounted window. At its edge, bring the next
  // tile into range before focusing it.
  function continueTab(event) {
    if (!active || event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return;
    const tile = event.target.closest('.album-group');
    if (!tile) return;
    const next = Number(tile.dataset.albumIndex) + (event.shiftKey ? -1 : 1);
    if (next < 0 || next >= albums.length || tiles.get(next)?.album) return;
    event.preventDefault();
    pendingFocus = next;
    scroll.scrollTop = rowTop(next, layout);
    reportOffset(scroll.scrollTop, false);
    renderWindow();
  }
  tileWindow.addEventListener('keydown', continueTab);

  return {
    setAlbums(next, { scrollTop = scroll.scrollTop } = {}) {
      if (!next.length) {
        clear();
        grid.replaceChildren();
        viewportChanged(next, 0, 0);
        tilesChanged();
        return;
      }
      active = true;
      if (albums === next && tileWindow.isConnected) {
        if (scroll.scrollTop !== scrollTop) {
          scroll.scrollTop = scrollTop;
          reportOffset(scroll.scrollTop, false);
        }
        renderWindow({dataChanged:true});
        return;
      }
      albums = next;
      pendingFocus = null;
      firstMounted = lastMounted = -1;
      if (!tileWindow.isConnected) grid.replaceChildren(tileWindow);
      configure(readLayout(), scrollTop);
      renderWindow({ dataChanged: true });
    },
    refresh() { if (active) renderWindow({ dataChanged: true }); },
    tiles: () => tiles.values(),
    mountedRange: () => [firstMounted, lastMounted],
    clear,
    destroy() {
      clear();
      unmount();
      observer?.disconnect();
      window.removeEventListener('resize', resize);
    },
  };
}
