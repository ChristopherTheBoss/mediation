// Album rows have two independent motions: a shared shift along the tracks and
// a fade for each cover that wraps. TanStack still owns the mounted window.
function createAlbumReflow(container, scroll) {
  let rows = new Map(), activeRows = new Set();
  const states = new Map(), shifts = new Set();
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const clock = () => document.timeline?.currentTime ?? performance.now();
  const rest = { x: 0, y: 0, spacing: 0, vx: 0, vy: 0, vs: 0 };

  function settings() {
    const css = getComputedStyle(container);
    const value = name => css.getPropertyValue('--album-' + name).trim();
    const ms = time => parseFloat(time) * (time.endsWith('ms') ? 1 : 1000);
    const offset = (value('warp-offset') || '20ms 5ms').split(/\s+/).map(ms);
    return {
      out: ms(value('warp-out') || '200ms'), enter: ms(value('warp-in') || '200ms'),
      easing: value('warp-easing') || 'ease-in-out',
      groupOffset: offset.length > 1 ? offset[0] : null, elementOffset: offset.at(-1),
      chase: ms(value('shift-delay') || '-100ms'),
      speed: Math.max(.01, parseFloat(value('shift-cells-per-second')) || 5),
    };
  }

  function move(parent, node, before) {
    if (node.isConnected && parent.isConnected && parent.moveBefore) {
      parent.moveBefore(node, before);
    } else parent.insertBefore(node, before);
  }

  function place(state, parent, column) {
    const tile = state.tile;
    if (tile.parentElement !== parent) {
      const before = Array.from(parent.children).find(peer => Number(peer.dataset.albumIndex) > state.index);
      move(parent, tile, before || null);
    }
    const line = String(column + 1);
    if (tile.style.gridColumnStart !== line) {
      tile.style.gridColumnStart = line;
      tile.style.setProperty('--album-column-index', column);
    }
  }

  function unpark(state) {
    if (!state.park) return;
    state.park = null;
    state.tile.classList.remove('album-warp-out');
    for (const property of ['left', 'top', 'width']) state.tile.style.removeProperty(property);
  }

  function prune(row) {
    if (row && !activeRows.has(row) && row.childElementCount === 1 && !row.track.childElementCount) {
      if (rows.get(Number(row.dataset.albumRow)) === row) rows.delete(Number(row.dataset.albumRow));
      row.remove();
    }
  }

  function land(state) {
    const source = state.row;
    unpark(state);
    state.row = state.target;
    state.column = state.targetColumn;
    state.shift = null;
    place(state, state.row.track.motion ? state.row : state.row.track, state.column);
    if (source !== state.row) prune(source);
  }

  function cancelFade(state) {
    if (state.fade) {
      state.fade.onfinish = null;
      state.fade.cancel();
      state.fade = null;
    }
  }

  function finishShift(shift) {
    const row = shift.layer.parentElement;
    if (shift.layer.motion === shift) {
      shift.layer.motion = null;
      shift.layer.classList.remove('is-shifting');
    }
    for (const state of shift.members) if (state.shift === shift) land(state);
    shift.animation.onfinish = null;
    shift.animation.cancel();
    if (shift.layer !== row.track) shift.layer.remove();
    if (!row.track.motion) {
      for (const child of Array.from(row.children)) {
        const state = states.get(child);
        if (state && !state.park && state.target === row) land(state);
      }
    }
    prune(row);
    shifts.delete(shift);
  }

  function forget(tile) {
    const state = states.get(tile);
    if (!state) return;
    state.shift?.members.delete(state);
    cancelFade(state);
    states.delete(tile);
  }

  function settle() {
    for (const shift of shifts) finishShift(shift);
    for (const state of states.values()) {
      cancelFade(state);
      if (state.target && (state.shift || state.park)) land(state);
    }
  }

  function fadeOut(state, box, until, reveal, duration, opacity, options, now) {
    const tile = state.tile;
    cancelFade(state);
    state.shift = null;
    state.park = box;
    tile.classList.add('album-warp-out');
    tile.style.left = box.x + 'px';
    tile.style.top = box.y + 'px';
    tile.style.width = box.width + 'px';
    place(state, state.row, state.column);
    tile.style.removeProperty('grid-column-start');
    state.until = until;
    const fade = tile.animate([{opacity}, {opacity: 0}], {
      duration, delay: Math.max(0, until - duration - now), fill: 'both', easing: options.easing,
    });
    state.fade = fade;
    fade.startTime = now;
    fade.onfinish = () => {
      if (state.fade !== fade) return;
      // The source is now invisible. Reparent the very same cover into the
      // latest requested slot, even if several column changes happened since.
      land(state);
      const arrival = tile.animate([{opacity: 0}, {opacity: 1}], {
        duration: options.enter, fill: 'both', easing: options.easing,
      });
      arrival.startTime = Math.max(until, reveal);
      cancelFade(state);
      state.fade = arrival;
      arrival.onfinish = () => { if (state.fade === arrival) cancelFade(state); };
    };
  }

  function startShift(group, now, layout, wait, speed) {
    const { from, members, target } = group;
    let distance = 0, lastColumn = 0;
    for (const {targetColumn} of members) {
      lastColumn = Math.max(lastColumn, targetColumn);
      distance = Math.max(distance, Math.hypot(from.x + targetColumn * from.spacing, from.y));
    }
    // Cubic ease-in/out reaches 1.5 times its mean speed. On interruption
    // the initial tangent carries the current velocity, including reversals.
    const duration = Math.max(100, 1500 * distance / layout.pitch / speed);
    if (distance < .1 && Math.abs(from.vx) + Math.abs(from.vy) + lastColumn * Math.abs(from.vs) < .001) {
      for (const state of members) land(state);
      return;
    }
    const start = now + wait;
    function sample(time) {
      const u = Math.min(1, Math.max(0, (time - start) / duration));
      const hold = (1 - u) ** 2 * (1 + 2 * u), tangent = u * (1 - u) ** 2;
      const slope = 6 * u * (u - 1) / duration, tangentSlope = (1 - u) * (1 - 3 * u);
      return {
        x: from.x * hold + from.vx * duration * tangent,
        y: from.y * hold + from.vy * duration * tangent,
        spacing: from.spacing * hold + from.vs * duration * tangent,
        vx: from.x * slope + from.vx * tangentSlope,
        vy: from.y * slope + from.vy * tangentSlope,
        vs: from.spacing * slope + from.vs * tangentSlope,
      };
    }
    // Normally the existing row track already owns every shifting cover.
    // An interruption can give some covers a different starting velocity.
    // Only that case needs a second, temporary animation target.
    let layer = target.track;
    if (!Array.from(layer.children).every(tile => members.has(states.get(tile)))) {
      layer = document.createElement('div');
      layer.className = 'album-grid-shift';
      target.append(layer);
    }
    const frames = [];
    const steps = Math.min(60, Math.max(8, Math.ceil(duration / 16)));
    for (let step = 0; step <= steps; step++) {
      const p = sample(start + duration * step / steps);
      const frame = {transform: 'translate(' + p.x + 'px,' + p.y + 'px)'};
      if (from.spacing || from.vs) frame['--album-shift-spacing'] = p.spacing + 'px';
      frames.push(frame);
    }
    layer.classList.toggle('is-shifting', !!(from.spacing || from.vs));
    const animation = layer.animate(frames, {duration, delay: wait, fill: 'both'});
    animation.startTime = now;
    const shift = { layer, members, animation, start, sample };
    layer.motion = shift;
    shifts.add(shift);
    for (const state of members) {
      state.shift = shift;
      state.row = target;
      state.column = state.targetColumn;
      place(state, layer, state.column);
    }
    animation.onfinish = () => { if (shifts.has(shift)) finishShift(shift); };
  }

  // Use only rows participating in this wave. A deep scroll offset must
  // never turn a stagger into a delay of hundreds of rows.
  function offsets(departures, rowOf, options) {
    const ordered = [...departures].sort((a, b) => rowOf(a) - rowOf(b) || a.state.index - b.state.index);
    const times = new Map();
    let last = null, group = -1, element = 0;
    for (const item of ordered) {
      const row = rowOf(item);
      if (row !== last) { group++; element = 0; last = row; }
      const delay = options.groupOffset === null ? times.size * options.elementOffset
        : group * options.groupOffset + element++ * options.elementOffset;
      times.set(item, delay);
    }
    return times;
  }

  function arrange(virtualRows, tiles, layout, change) {
    const now = clock();
    const animated = change && !document.hidden && !reduced?.matches && typeof container.animate === 'function';
    const previousRows = rows, first = virtualRows[0]?.index;
    rows = new Map();
    let before = container.firstElementChild;
    for (const {index} of virtualRows) {
      let row = previousRows.get(index - (change?.rowDelta || 0));
      if (!row) {
        row = document.createElement('div');
        row.className = 'album-grid-row';
        row.track = document.createElement('div');
        row.track.className = 'album-grid-shift';
        row.append(row.track);
        container.insertBefore(row, before);
      }
      if (row.dataset.albumRow !== String(index)) row.dataset.albumRow = index;
      const line = String(index - first + 1);
      if (row.style.gridRowStart !== line) row.style.gridRowStart = line;
      before = row.nextElementSibling;
      rows.set(index, row);
    }
    activeRows = new Set(rows.values());
    const departures = [], groups = new Map(), chase = new Map(), samples = new Map();
    const rowTop = (index, metrics) => metrics.margin + index * (metrics.rowHeight + metrics.gap);
    const viewTop = scroll.scrollTop, viewBottom = viewTop + scroll.clientHeight;
    const visible = (y, height) => y < viewBottom && y + height > viewTop;
    const previous = change?.previous;
    const options = animated && settings();
    // A short last row can disappear entirely when its covers fit the row
    // above. Keep its real DOM parent alive until the last departure lands.
    for (const [index, row] of previousRows) {
      const source = index + (change?.rowDelta || 0);
      if (!activeRows.has(row) && source >= first && !rows.has(source) &&
          (animated || (!change && row.querySelector('.album-warp-out'))) &&
          visible(rowTop(index, previous || layout) + (change?.scrollDelta || 0), (previous || layout).rowHeight)) {
        rows.set(source, row);
        row.dataset.albumRow = source;
        row.style.gridRowStart = source - first + 1;
      }
    }
    for (const [index, tile] of tiles) {
      const dest = Math.floor(index / layout.columns), column = index % layout.columns;
      const target = rows.get(dest);
      let state = states.get(tile);
      if (!state) {
        state = {tile, index, target, targetColumn: column};
        states.set(tile, state);
        land(state);
        continue;
      }
      state.target = target;
      state.targetColumn = column;
      const source = Number(state.row.dataset.albumRow);
      const sourceMounted = rows.get(source) === state.row;
      if (!change && sourceMounted && (state.park || (state.row === target && state.column === column))) continue;
      state.shift?.members.delete(state);
      if (!animated || !sourceMounted) {
        cancelFade(state);
        land(state);
        continue;
      }
      const sourceY = rowTop(source - change.rowDelta, previous) + change.scrollDelta;
      const destY = rowTop(dest, layout);
      if (!visible(sourceY, previous.rowHeight) && !visible(destY, layout.rowHeight)) {
        cancelFade(state);
        land(state);
        continue;
      }
      if (state.park) {
        // Keep fading in the source row. Only the destination and the source
        // row's origin have changed; the original opacity clock keeps running.
        state.park.y += sourceY - rowTop(source, layout);
        tile.style.top = state.park.y + 'px';
        chase.set(state.row, Math.max(chase.get(state.row) || 0, state.until));
        continue;
      }
      const old = state.shift;
      if (old && !samples.has(old)) samples.set(old, old.sample(now));
      const pose = samples.get(old) || rest;
      const pitch = previous.pitch + pose.spacing;
      if (state.row !== target) {
        const box = {x: pose.x + state.column * pitch, y: sourceY - rowTop(source, layout) + pose.y,
          width: previous.coverSize};
        const opacity = state.fade ? Number(getComputedStyle(tile).opacity) : 1;
        if (state.fade && opacity === 0) {
          land(state);
          continue;
        }
        departures.push({state, source, dest, box, opacity});
      } else {
        const slots = state.column - column;
        // Carry the old distance between column origins through the shift.
        // Each cover translates by its column share; the artwork never scales.
        const from = {x: pose.x + slots * pitch, y: sourceY - destY + pose.y, spacing: pitch - layout.pitch,
          vx: pose.vx + slots * pose.vs, vy: pose.vy, vs: pose.vs};
        let cohorts = groups.get(target);
        if (!cohorts) groups.set(target, cohorts = new Map());
        let group = cohorts.get(old);
        if (!group) cohorts.set(old, group = {target, from, members: new Set(), old});
        group.members.add(state);
      }
    }
    if (animated) {
      const outTimes = offsets(departures, item => item.source, options);
      const inTimes = offsets(departures, item => item.dest, options);
      for (const item of departures) {
        const {state, box, opacity} = item;
        const duration = options.out * opacity;
        const until = now + outTimes.get(item) + duration;
        fadeOut(state, box, until, now + options.out + inTimes.get(item), duration, opacity, options, now);
        chase.set(state.row, Math.max(chase.get(state.row) || 0, until));
      }
      for (const [row, cohorts] of groups) {
        for (const group of cohorts.values()) {
          const waitUntil = group.old?.start ?? ((chase.get(row) ?? now) + options.chase);
          startShift(group, now, layout, Math.max(0, waitUntil - now), options.speed);
        }
      }
    }
    for (const shift of shifts) if (!shift.members.size) finishShift(shift);
    for (const row of previousRows.values()) {
      if (rows.get(Number(row.dataset.albumRow)) !== row) row.remove();
      else prune(row);
    }
  }

  function reset() {
    for (const tile of states.keys()) forget(tile);
    for (const shift of shifts) finishShift(shift);
    rows.clear();
    activeRows.clear();
  }
  function visibilityChanged() { if (document.hidden) settle(); }
  reduced?.addEventListener('change', settle);
  document.addEventListener('visibilitychange', visibilityChanged);
  return { arrange, forget, settle, reset, destroy() {
    reset();
    reduced?.removeEventListener('change', settle);
    document.removeEventListener('visibilitychange', visibilityChanged);
  }};
}
