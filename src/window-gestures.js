function bindWindowGestures({ drag, frame, send, maximize }) {
  const root = document.documentElement;
  let gesture = null;
  let updateFrame = null;
  let moved = false;
  let pulloutGeneration = 0;
  // The outer edge follows the pointer. The content takes 1/16 of its travel.
  const pulloutShare = 15 / 16;

  function update() {
    updateFrame = null;
    if (gesture) send('update', gesture.centered);
  }

  function scheduleUpdate(centered) {
    gesture.centered = centered;
    if (updateFrame === null) updateFrame = requestAnimationFrame(update);
  }

  function move(event) {
    if (gesture?.pointerId !== event.pointerId) return;
    gesture.pullout?.sample(event.screenX, event.timeStamp);
    if (gesture.kind === 'move') moved = true;
    scheduleUpdate(event.altKey);
  }

  async function settlePullout(pullout, release) {
    const styles = getComputedStyle(root);
    const pitch = parseFloat(styles.getPropertyValue('--album-cover-size')) +
      parseFloat(styles.getPropertyValue('--album-grid-gap'));
    const delta = await send('snap', { pitch, travel: release.screenX - pullout.startX,
      netMotion: pullout.sample(release.screenX, release.timeStamp) });
    if (pullout.generation !== pulloutGeneration) return;
    if (!Number.isFinite(delta)) {
      root.style.removeProperty('--pullout-width');
      send('end');
      return;
    }
    const width = Math.max(0, pullout.width + delta * pulloutShare);
    const started = performance.now();
    const instant = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    async function tick(now) {
      if (pullout.generation !== pulloutGeneration) return;
      const time = instant ? 1 : Math.min(1, Math.max(0, (now - started) / 220));
      const remaining = (1 - time) ** 3;
      root.style.setProperty('--pullout-width', width * remaining + 'px');
      const active = await send('snap-step', 1 - remaining);
      if (pullout.generation !== pulloutGeneration) return;
      if (active && time < 1) requestAnimationFrame(tick);
      else root.style.removeProperty('--pullout-width');
    }
    tick(started);
  }

  function finish(releaseEvent) {
    if (!gesture) return;
    if (updateFrame !== null) {
      cancelAnimationFrame(updateFrame);
      updateFrame = null;
      if (releaseEvent) update();
    }
    const { target, pointerId, pullout } = gesture;
    gesture = null;
    delete root.dataset.windowGesture;
    target.removeEventListener('pointermove', move);
    if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
    if (pullout && releaseEvent) void settlePullout(pullout, releaseEvent);
    else {
      send('end');
      if (pullout) root.style.removeProperty('--pullout-width');
    }
  }

  for (const target of [drag, ...frame.querySelectorAll('[data-window-edge]')]) {
    const kind = target.dataset.windowEdge || 'move';
    target.addEventListener('pointerdown', event => {
      if (gesture || event.button !== 0 || !event.isPrimary) return;
      ++pulloutGeneration;
      if (kind === 'move') moved = false;
      gesture = { target, kind, pointerId: event.pointerId, centered: event.altKey };
      if (kind === 'e' && !event.altKey) {
        const surface = document.querySelector('.window-surface');
        const startWindowWidth = window.innerWidth;
        const bounds = surface.getBoundingClientRect();
        const width = Math.max(0, startWindowWidth - bounds.right - bounds.left);
        root.style.setProperty('--pullout-min-content', Math.min(960, startWindowWidth - width) + 'px');
        gesture.pullout = { width, startX: event.screenX, generation: pulloutGeneration,
          sample: createSnapMotion(event.screenX, event.timeStamp) };
        root.style.setProperty('--pullout-width',
          `max(0px, calc(${width}px + (100vw - ${startWindowWidth}px) * ${pulloutShare}))`);
      } else root.style.removeProperty('--pullout-width');
      root.dataset.windowGesture = kind === 'move' ? 'move' : 'resize';
      target.setPointerCapture(event.pointerId);
      target.addEventListener('pointermove', move);
      send('begin', kind);
    });
    target.addEventListener('pointerup', event => {
      if (gesture?.pointerId === event.pointerId) finish(event);
    });
    for (const name of ['pointercancel', 'lostpointercapture']) {
      target.addEventListener(name, event => {
        if (gesture?.pointerId === event.pointerId) finish();
      });
    }
  }

  drag.addEventListener('dblclick', () => {
    if (!moved) maximize();
  });
  for (const name of ['keydown', 'keyup']) {
    window.addEventListener(name, event => {
      if (gesture && gesture.kind !== 'move' && event.key === 'Alt') scheduleUpdate(event.altKey);
    });
  }
  window.addEventListener('blur', () => {
    root.setAttribute('data-window-inactive', '');
    finish();
  });
  window.addEventListener('focus', () => root.removeAttribute('data-window-inactive'));
}
