// TanStack calculates the vertical window. CSS Grid lays out the tiles within it.
function createAlbumGrid({ grid, scroll, createTile, viewportChanged, tilesChanged }) {
  const { Virtualizer, elementScroll, observeElementOffset } = TanStackVirtual;
  const tiles = new Map();
  const tileWindow = document.createElement('div');
  tileWindow.className = 'album-grid-window';
  let albums = [], layout = null, active = false, updating = false;
  let firstMounted = -1, lastMounted = -1;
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

  function renderWindow({ resized = false, scrollDelta = 0 } = {}) {
    const rows = virtualizer.getVirtualItems();
    const first = (rows[0]?.index ?? 0) * layout.columns;
    const end = rows.length ? Math.min(albums.length, (rows.at(-1).index + 1) * layout.columns) : 0;
    const range = virtualizer.range;
    const mountChanged = first !== firstMounted || end !== lastMounted;
    if (mountChanged || resized) {
      tileWindow.style.top = (rows.length ? rows[0].start - layout.margin : 0) + 'px';
    }
    if (mountChanged) {
      for (const [index, tile] of tiles) {
        if (index >= first && index < end) continue;
        tile.remove();
        tiles.delete(index);
      }
      // Preserve the existing nodes in the overlap, including their focus and animations.
      let next = tileWindow.firstElementChild;
      for (let index = first; index < end; index++) {
        const tile = tiles.get(index);
        if (tile) {
          next = tile.nextElementSibling;
        } else {
          const tile = createTile(albums[index]);
          tile.dataset.albumIndex = index;
          tileWindow.insertBefore(tile, next);
          tiles.set(index, tile);
        }
      }
      firstMounted = first;
      lastMounted = end;
    }
    viewportChanged(albums, range ? range.startIndex * layout.columns : 0,
      range ? Math.min(albums.length, (range.endIndex + 1) * layout.columns) : 0);
    if (mountChanged || resized) tilesChanged({ resized, scrollDelta });
  }

  function readLayout() {
    const styles = getComputedStyle(grid), scrollStyles = getComputedStyle(scroll);
    const minCover = parseFloat(styles.getPropertyValue('--album-min-cover'));
    const columnGap = parseFloat(styles.columnGap);
    const gap = parseFloat(styles.rowGap);
    const captionHeight = parseFloat(styles.getPropertyValue('--album-caption-height'));
    const headingGap = parseFloat(styles.getPropertyValue('--album-heading-gap'));
    const bounds = grid.getBoundingClientRect();
    const columns = Math.max(1, Math.floor((bounds.width + columnGap) / (minCover + columnGap)));
    const coverSize = Math.max(minCover, (bounds.width - columnGap * (columns - 1)) / columns);
    return {
      columns, gap, rowHeight: coverSize + headingGap + captionHeight,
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
    if (next < 0 || next >= albums.length || tiles.has(next)) return;
    event.preventDefault();
    scroll.scrollTop = rowTop(next, layout);
    reportOffset(scroll.scrollTop, false);
    tiles.get(next)?.querySelector('.album-open').focus();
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
      albums = next;
      tiles.clear();
      firstMounted = lastMounted = -1;
      tileWindow.replaceChildren();
      if (!tileWindow.isConnected) grid.replaceChildren(tileWindow);
      configure(readLayout(), scrollTop);
      renderWindow();
    },
    tiles: () => tiles.values(),
    clear,
    destroy() {
      clear();
      unmount();
      observer?.disconnect();
      window.removeEventListener('resize', resize);
    },
  };
}
