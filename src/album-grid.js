// Shared by the library and the border scrollbars.
function wheelNotches(event) {
  const count = Math.abs(event.wheelDeltaY) / 120;
  return Number.isInteger(count) ? count : 0;
}

function createWheelMotion() {
  let wheelTarget = null, region = null;
  let wheelFrame = null;
  function resetWheelTarget() {
    if (wheelFrame !== null) cancelAnimationFrame(wheelFrame);
    wheelFrame = wheelTarget = null;
  }

  function move(scroll, distance) {
    if (scroll !== region) resetWheelTarget();
    region = scroll;
    const direction = Math.sign(distance);
    const current = scroll.scrollTop;
    // Accumulate successive notches. A reversal starts at the visible position.
    const start = wheelTarget !== null && direction === Math.sign(wheelTarget - current) ? wheelTarget : current;
    const top = Math.max(0, Math.min(scroll.scrollHeight - scroll.clientHeight,
      start + distance));
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    resetWheelTarget();
    if (top === current || reduced) {
      scroll.scrollTo({ top, behavior: 'instant' });
      return;
    }
    wheelTarget = top;
    const started = performance.now();
    function step(now) {
      const t = Math.max(0, Math.min(1, (now - started) / 220));
      scroll.scrollTo({ top: current + (top - current) * t * t, behavior: 'instant' });
      if (t < 1) wheelFrame = requestAnimationFrame(step);
      else wheelFrame = wheelTarget = null;
    }
    wheelFrame = requestAnimationFrame(step);
  }

  return { move, cancel: resetWheelTarget };
}

// TanStack calculates the vertical window. Each mounted row shares the window's columns.
function createAlbumGrid({ grid, scroll, subscribe, createTile, rangeChanged, viewportChanged, tilesChanged }) {
  const { Virtualizer, elementScroll, observeElementOffset } = TanStackVirtual;
  const tiles = new Map();
  const tileWindow = document.createElement('div');
  tileWindow.className = 'album-grid-window';
  const motion = createAlbumReflow(tileWindow, scroll);
  let albums = [], layout = null, active = false, updating = false;
  let firstMounted = -1, lastMounted = -1, mountedColumns = 0, pendingFocus = null;
  let reportRect, reportOffset;
  let directScroll = null;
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

  function reconcileRows(rows, first, end, change) {
    let replacedTile = false;
    for (const [index, tile] of tiles) {
      if (index >= first && index < end) continue;
      motion.forget(tile);
      tile.remove();
      tiles.delete(index);
    }

    for (let index = first; index < end; index++) {
      const album = albums[index];
      let tile = tiles.get(index);
      if (tile && tile.album !== album) {
        motion.forget(tile);
        tile.remove();
        tile = null;
        replacedTile = true;
      }
      if (!tile) {
        tile = album ? createTile(album) : document.createElement('div');
        if (!album) {
          tile.className = 'album-grid-placeholder';
          tile.setAttribute('aria-hidden', 'true');
        }
        tile.album = album;
        tile.dataset.albumIndex = index;
        tiles.set(index, tile);
      }
    }
    motion.arrange(rows, tiles, layout, change);
    return replacedTile;
  }

  function renderWindow({ resized = false, change, dataChanged = false } = {}) {
    const rows = virtualizer.getVirtualItems();
    const first = (rows[0]?.index ?? 0) * layout.columns;
    const end = rows.length ? Math.min(albums.length, (rows.at(-1).index + 1) * layout.columns) : 0;
    const range = virtualizer.range;
    const mountChanged = first !== firstMounted || end !== lastMounted;
    const columnsChanged = layout.columns !== mountedColumns;
    if (mountChanged || resized) {
      tileWindow.style.top = (rows.length ? rows[0].start - layout.margin : 0) + 'px';
    }
    let changed = mountChanged || columnsChanged;
    if (changed || dataChanged) {
      const replacedTile = reconcileRows(rows, first, end, change);
      changed ||= replacedTile;
      firstMounted = first;
      lastMounted = end;
      mountedColumns = layout.columns;
    }
    const visibleStart = range ? range.startIndex * layout.columns : 0;
    const visibleEnd = range ? Math.min(albums.length, (range.endIndex + 1) * layout.columns) : 0;
    viewportChanged(albums, visibleStart, visibleEnd, dataChanged);
    rangeChanged?.(albums, first, end, visibleStart, visibleEnd);
    if (changed) tilesChanged();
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
    const coverSize = parseFloat(styles.getPropertyValue('--album-cover-size'));
    const gap = parseFloat(styles.rowGap);
    const captionHeight = parseFloat(styles.getPropertyValue('--album-caption-height'));
    const headingGap = parseFloat(styles.getPropertyValue('--album-heading-gap'));
    const hasCaption = styles.getPropertyValue('--album-caption-display').trim() !== 'none';
    const bounds = grid.getBoundingClientRect();
    const columns = Math.max(1, Math.floor((bounds.width + gap) / (coverSize + gap)));
    return {
      columns, gap, coverSize, pitch: coverSize + gap,
      rowHeight: coverSize + (hasCaption ? headingGap + captionHeight : 0),
      margin: bounds.top - scroll.getBoundingClientRect().top - scroll.clientTop + scroll.scrollTop,
      paddingStart: parseFloat(scrollStyles.paddingTop) || 0,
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
    tileWindow.style.setProperty('--album-row-height', next.rowHeight + 'px');
    virtualizer._willUpdate();
    reportRect(next.viewport);
    if (scroll.scrollTop !== offset) {
      directScroll = null;
      scroll.scrollTop = offset;
    }
    reportOffset(scroll.scrollTop, false);
    updating = false;
  }

  function resize() {
    if (!active || !albums.length) return;
    const next = readLayout(), previous = layout, offset = scroll.scrollTop;
    const rowChanged = next.columns !== previous.columns || next.rowHeight !== previous.rowHeight ||
      next.margin !== previous.margin || next.gap !== previous.gap;
    if (!rowChanged && next.pitch === previous.pitch && next.viewport.height === previous.viewport.height &&
        next.viewport.width === previous.viewport.width && next.paddingStart === previous.paddingStart &&
        next.paddingEnd === previous.paddingEnd) return;
    let target = offset;
    let rowDelta = 0;
    if (rowChanged && offset >= previous.margin) {
      const stride = previous.rowHeight + previous.gap;
      const row = Math.floor((offset - previous.margin) / stride);
      const progress = (offset - rowTop(row * previous.columns, previous)) / stride;
      const anchor = Math.min(albums.length - 1, row * previous.columns);
      rowDelta = Math.floor(anchor / next.columns) - row;
      target = rowTop(anchor, next) + progress * (next.rowHeight + next.gap);
    }
    configure(next, target);
    renderWindow({ resized: rowChanged, change: next.columns !== previous.columns
      ? { previous, rowDelta, scrollDelta: scroll.scrollTop - offset } : undefined });
  }

  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
  // The scrollport supplies the available width. The grid's synthetic height
  // is an output of resize(), and observing it feeds our own writes back in.
  observer?.observe(scroll);
  if (!observer) window.addEventListener('resize', resize);

  const wheelMotion = createWheelMotion();
  const resetWheelTarget = wheelMotion.cancel;

  function onKeyDown() {
    resetWheelTarget();
    if (!directScroll?.autoscrolling) directScroll = null;
  }

  function scrollByRow(event) {
    directScroll = null;
    if (!layout || !event.cancelable || event.defaultPrevented || event.ctrlKey || event.shiftKey ||
        event.altKey || event.metaKey || event.deltaX || !event.deltaY) return resetWheelTarget();
    const detents = wheelNotches(event);
    if (!detents) return resetWheelTarget();
    event.preventDefault();
    wheelMotion.move(scroll, Math.sign(event.deltaY) * detents * (layout.rowHeight + layout.gap));
  }

  function snapToRow(netMotion = directScroll?.releaseMotion ?? directScroll?.sample(scroll.scrollTop) ?? 0) {
    if (!layout) return;
    const current = scroll.scrollTop;
    directScroll = null;
    const stride = layout.rowHeight + layout.gap;
    const first = layout.margin - layout.paddingStart;
    const row = Math.max(0, nearestSnapIndex(current - first, stride, netMotion));
    const top = Math.max(0, Math.min(scroll.scrollHeight - scroll.clientHeight, first + row * stride));
    if (Math.abs(top - current) < 1) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    scroll.scrollTo({ top, behavior: reduced ? 'instant' : 'smooth' });
  }

  function onNativeScrollInput({ autoscrolling }) {
    resetWheelTarget();
    if (!layout) return;
    if (autoscrolling === true) {
      directScroll = { start: scroll.scrollTop, autoscrolling: true, sample: createSnapMotion(scroll.scrollTop) };
    } else if (autoscrolling === false) {
      if (!directScroll?.autoscrolling) return;
      directScroll.autoscrolling = false;
      directScroll.releaseMotion = directScroll.sample(scroll.scrollTop);
      // Returning to the center of the autoscroll indicator can settle before the user exits.
      if (scroll.scrollTop === directScroll.start) directScroll = null;
      else if (scroll.scrollTop === directScroll.settledAt) snapToRow();
    }
  }

  function onScrollEnd() {
    if (!directScroll) return;
    if (directScroll.autoscrolling) directScroll.settledAt = scroll.scrollTop;
    else snapToRow();
  }
  const unsubscribeNativeScroll = subscribe?.('native-scroll-input', onNativeScrollInput);
  function sampleScroll() { directScroll?.sample(scroll.scrollTop); }
  scroll.addEventListener('scroll', sampleScroll, { passive: true });

  function clear() {
    if (!active) return;
    active = false;
    scroll.removeEventListener('wheel', scrollByRow);
    scroll.removeEventListener('pointerdown', resetWheelTarget);
    scroll.removeEventListener('keydown', onKeyDown);
    scroll.removeEventListener('scrollend', onScrollEnd);
    resetWheelTarget();
    directScroll = null;
    albums = [];
    pendingFocus = null;
    tiles.clear();
    motion.reset();
    firstMounted = lastMounted = -1;
    mountedColumns = 0;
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
    directScroll = null;
    scroll.scrollTop = rowTop(next, layout);
    reportOffset(scroll.scrollTop, false);
    renderWindow();
  }
  tileWindow.addEventListener('keydown', continueTab);

  return {
    beginScrollDrag() { resetWheelTarget(); directScroll = null; },
    snapToRow,
    scrollByRow,
    setAlbums(next, { scrollTop = scroll.scrollTop } = {}) {
      if (!next.length) {
        clear();
        grid.replaceChildren();
        viewportChanged(next, 0, 0);
        tilesChanged();
        return;
      }
      if (!active) {
        scroll.addEventListener('wheel', scrollByRow, { passive: false });
        scroll.addEventListener('pointerdown', resetWheelTarget);
        scroll.addEventListener('keydown', onKeyDown);
        scroll.addEventListener('scrollend', onScrollEnd);
      }
      active = true;
      if (albums === next && tileWindow.isConnected) {
        if (scroll.scrollTop !== scrollTop) {
          directScroll = null;
          scroll.scrollTop = scrollTop;
          reportOffset(scroll.scrollTop, false);
        }
        renderWindow({dataChanged:true});
        return;
      }
      albums = next;
      motion.settle();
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
      motion.destroy();
      unmount();
      observer?.disconnect();
      unsubscribeNativeScroll?.();
      scroll.removeEventListener('scroll', sampleScroll);
      window.removeEventListener('resize', resize);
    },
  };
}
