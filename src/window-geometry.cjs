const { nearestSnapIndex } = require('./snap-motion.js');
const resizeEdges = new Set(['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']);

function resizeAxis(origin, size, delta, direction, minimum, centered) {
  if (!direction) return [origin, size];
  const next = Math.max(minimum, size + direction * delta * (centered ? 2 : 1));
  const offset = centered ? (size - next) / 2 : direction < 0 ? size - next : 0;
  return [Math.round(origin + offset), next];
}

function resizeBounds(bounds, edge, dx, dy, { minWidth, minHeight }, centered) {
  const horizontal = edge.includes('w') ? -1 : Number(edge.includes('e'));
  const vertical = edge.includes('n') ? -1 : Number(edge.includes('s'));
  const [x, width] = resizeAxis(bounds.x, bounds.width, dx, horizontal, minWidth, centered);
  const [y, height] = resizeAxis(bounds.y, bounds.height, dy, vertical, minHeight, centered);
  return { x, y, width, height };
}

function createWindowGeometry(window, screen, limits) {
  let gesture = null;
  let snap = null;
  let initialGridFitted = false;

  function fitInitialGrid({gridWidth, availableHeight, coverSize, gap}, zoom) {
    if (initialGridFitted || gesture || snap || window.isMaximized()) return;
    if (![gridWidth, availableHeight, coverSize, gap, zoom].every(Number.isFinite) ||
        gridWidth <= 0 || availableHeight <= 0 || coverSize <= 0 || gap < 0 || zoom <= 0) return;
    const bounds = window.getBounds();
    const area = screen.getDisplayMatching(bounds).workArea;
    const pitch = coverSize + gap;
    const chromeWidth = bounds.width - gridWidth * zoom;
    const minimumColumns = Math.ceil(((limits.minWidth - chromeWidth) / zoom + gap) / pitch);
    const maximumColumns = Math.floor(((area.width - chromeWidth) / zoom + gap) / pitch);
    const columns = Math.max(1, minimumColumns, Math.min(6, maximumColumns));
    // Round outward so fractional zoom never leaves the last cover just short of fitting.
    const width = Math.max(limits.minWidth, Math.min(area.width, Math.ceil(chromeWidth + (columns * pitch - gap) * zoom)));
    // Five pitches include the final gap above the player. Now Playing uses two.
    const idealHeight = Math.ceil(bounds.height + (5 * pitch - availableHeight) * zoom);
    const height = Math.max(limits.minHeight, Math.min(area.height, idealHeight));
    const x = area.x + Math.round((area.width - width) / 2);
    const y = area.y + Math.round((area.height - height) / 2);
    initialGridFitted = true;
    window.setBounds({ x, y, width, height });
  }

  function begin(kind) {
    snap = null;
    if (kind !== 'move' && !resizeEdges.has(kind)) throw new Error('Unknown window gesture');
    if (window.isMaximized() && kind !== 'move') return;
    // Use Electron's screen coordinates throughout, independent of renderer zoom.
    gesture = { kind, bounds: window.getBounds(), pointer: screen.getCursorScreenPoint() };
  }

  function update(centered) {
    if (!gesture) return;
    const point = screen.getCursorScreenPoint();
    const { kind, bounds, pointer } = gesture;
    const dx = point.x - pointer.x, dy = point.y - pointer.y;
    const current = window.getBounds();
    if (kind === 'move') {
      if (window.isMaximized()) {
        if (!dx && !dy) return;
        const anchor = Math.min(1, Math.max(0, (pointer.x - bounds.x) / bounds.width));
        window.unmaximize();
        const restored = window.getBounds();
        window.setPosition(point.x - Math.round(anchor * restored.width), point.y - (pointer.y - bounds.y));
        gesture = { kind, bounds: window.getBounds(), pointer: point };
        return;
      }
      const x = bounds.x + dx, y = bounds.y + dy;
      if (x !== current.x || y !== current.y) window.setPosition(x, y);
    } else {
      const next = resizeBounds(bounds, kind, dx, dy, limits, centered === true);
      if (Object.keys(next).some(key => next[key] !== current[key])) window.setBounds(next);
    }
  }

  function startSnap(pitch, travel, netMotion) {
    if (gesture?.kind !== 'e' || !Number.isFinite(pitch) || pitch <= 0 || !Number.isFinite(travel)) return null;
    const original = gesture.bounds;
    const current = window.getBounds();
    const columns = nearestSnapIndex(travel, pitch, netMotion);
    const target = Math.max(limits.minWidth, original.width + Math.round(columns * pitch));
    gesture = null;
    snap = { current, target };
    return current.width - original.width;
  }

  function stepSnap(progress) {
    if (!snap || !Number.isFinite(progress) || progress < 0 || progress > 1) return false;
    const { current, target } = snap;
    const width = Math.round(current.width + (target - current.width) * progress);
    if (window.getBounds().width !== width) window.setBounds({ ...current, width });
    if (progress === 1) snap = null;
    return true;
  }

  function end() {
    const widthChange = gesture ? window.getBounds().width - gesture.bounds.width : 0;
    gesture = null;
    snap = null;
    return widthChange;
  }

  return { begin, update, end, startSnap, stepSnap, fitInitialGrid };
}

module.exports = { createWindowGeometry, resizeBounds };
