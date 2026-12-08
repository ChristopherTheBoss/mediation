function createBorderScrollbar({id, label, side='right', targets, content, grid, onManual}) {
  const rail = document.createElement('div');
  rail.id = id;
  rail.className = 'border-scrollbar';
  rail.dataset.side = side;
  rail.tabIndex = 0;
  rail.setAttribute('role', 'scrollbar');
  rail.setAttribute('aria-label', label);
  rail.setAttribute('aria-orientation', 'vertical');
  rail.setAttribute('aria-valuemin', '0');
  const thumb = document.createElement('div');
  thumb.className = 'border-scroll-thumb';
  rail.append(thumb);
  document.body.prepend(rail);
  let scroll = targets[0];
  let active = null;
  let feedbackTimer;
  let drag = null;
  let metrics;
  let timer=null,pending=null;
  function lock(){
    if(!onManual)return;
    onManual();
    clearTimeout(timer);
    timer=setTimeout(()=>{
      if(drag)return lock();
      timer=null;
      const center=pending;
      pending=null;
      center?.();
    },30000);
  }
  rail.requestCenter=center=>{
    if(timer!==null)pending=center;
    else center();
  };
  const listeners = new AbortController();
  const motion = createWheelMotion();
  const overflows = node => node.clientHeight > 0 && node.scrollHeight > node.clientHeight;
  for(const target of targets){
    target.addEventListener('wheel',event=>{
      if(grid || event.defaultPrevented || event.ctrlKey || !event.deltaY) return;
      // Let nested editors handle their own wheel gestures first.
      if(event.target.closest?.('textarea,select')) return;
      const region = overflows(target) ? target : targets.find(overflows);
      if(region) wheel(event, region);
      else lock();
    },{passive:false,signal:listeners.signal});
    target.addEventListener('pointerdown',event=>{
      motion.cancel();
      if(event.button===1||event.pointerType==='touch'||timer!==null)lock();
    });
    target.addEventListener('keydown',event=>{
      motion.cancel();
      if(!event.defaultPrevented&&['ArrowUp','ArrowDown','PageUp','PageDown','Home','End'].includes(event.key))lock();
    });
  }

  // Keep the native scroll position authoritative, including during virtual reflows.
  function sync() {
    // Nested panels share a rail. Prefer the last scrolled region while it is visible.
    if (!drag) {
      if (active && !overflows(active)) active = null;
      scroll = active || targets.find(overflows) || targets[0];
    }
    if (rail.getAttribute('aria-controls') !== scroll.id) rail.setAttribute('aria-controls', scroll.id);
    const { top, height } = rail.getBoundingClientRect();
    const viewport = scroll.clientHeight;
    const total = scroll.scrollHeight;
    const max = Math.max(0, total - viewport);
    const length = Math.min(height, Math.max(28, height * viewport / Math.max(1, total)));
    const travel = height - length;
    const offset = max ? travel * scroll.scrollTop / max : 0;
    rail.toggleAttribute('data-scrollable', max > 0 && travel > 0 && viewport > 0);
    rail.setAttribute('aria-valuemax', max);
    rail.setAttribute('aria-valuenow', Math.round(scroll.scrollTop));
    thumb.style.height = length + 'px';
    thumb.style.transform = 'translateY(' + offset + 'px)';
    metrics = { top, max, travel, offset };
  }

  thumb.addEventListener('pointerdown', event => {
    if (drag || event.button !== 0 || event.isPrimary === false) return;
    sync();
    const { top, offset } = metrics;
    grid?.beginScrollDrag();
    motion.cancel();
    lock();
    rail.setPointerCapture(event.pointerId);
    drag = {
      id: event.pointerId,
      grab: event.clientY - top - offset,
      sample: createSnapMotion(scroll.scrollTop, event.timeStamp),
    };
    rail.toggleAttribute('data-dragging', true);
    event.preventDefault();
  });

  function move(event) {
    const { top, max, travel } = metrics;
    if (travel) {
      const fraction = (event.clientY - top - drag.grab) / travel;
      scroll.scrollTop = Math.max(0, Math.min(1, fraction)) * max;
    }
    return drag.sample(scroll.scrollTop, event.timeStamp);
  }
  rail.addEventListener('pointermove', event => {
    if (drag && drag.id === event.pointerId) move(event);
  });
  function finish(event) {
    if (!drag || drag.id !== event.pointerId) return;
    const motion = event.type === 'pointerup' ? move(event) : 0;
    drag = null;
    lock();
    rail.removeAttribute('data-dragging');
    if (scroll.scrollTop > 0 && scroll.scrollTop < scroll.scrollHeight - scroll.clientHeight) {
      grid?.snapToRow(motion);
    }
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    rail.addEventListener(type, finish);
  }

  function wheel(event, region = scroll) {
    if (event.defaultPrevented || event.ctrlKey || !event.deltaY) return;
    lock();
    grid?.scrollByRow(event);
    if (event.defaultPrevented) return;
    event.preventDefault();
    const unit = [1, 16, region.clientHeight][event.deltaMode];
    const distance = event.deltaY * unit;
    if (!grid && wheelNotches(event)) {
      motion.move(region, distance);
    } else {
      motion.cancel();
      region.scrollTop += distance;
    }
  }
  rail.addEventListener('wheel',wheel,{passive:false});
  // The transparent track passes clicks through to the window resize handles.
  // Route wheel gestures across the whole track, including its inward hit area.
  document.addEventListener('wheel',event=>{
    if(rail.contains(event.target)||!rail.hasAttribute('data-scrollable')||document.querySelector('dialog[open]'))return;
    const box=rail.getBoundingClientRect();
    const x=side==='left'?event.clientX-box.left:box.right-event.clientX;
    if(x>=0&&x<=12&&event.clientY>=box.top&&event.clientY<box.bottom)wheel(event);
  },{capture:true,passive:false,signal:listeners.signal});
  rail.addEventListener('keydown', event => {
    const page = scroll.clientHeight;
    const next = {
      ArrowUp: scroll.scrollTop - 40, ArrowDown: scroll.scrollTop + 40,
      PageUp: scroll.scrollTop - page, PageDown: scroll.scrollTop + page,
      Home: 0, End: scroll.scrollHeight - page,
    }[event.key];
    if (!Number.isFinite(next)) return;
    motion.cancel();
    lock();
    event.preventDefault();
    grid?.beginScrollDrag();
    scroll.scrollTop = next;
  });

  const observer = window.ResizeObserver && new ResizeObserver(sync);
  const changes = new MutationObserver(sync);
  for (const target of targets) {
    target.classList.add('border-scroll-source');
    observer?.observe(target);
    target.addEventListener('scroll', () => {
      if(timer!==null)lock();
      active = target;
      sync();
      rail.classList.add('scrolling');
      clearTimeout(feedbackTimer);
      feedbackTimer = setTimeout(() => rail.classList.remove('scrolling'), 500);
    }, { passive: true, signal: listeners.signal });
  }
  // The virtual library already exposes its full extent through a sized wrapper.
  if (content) observer?.observe(content);
  else changes.observe(targets.at(-1), {
    childList: true, subtree: true, characterData: true,
  });
  observer?.observe(rail);
  sync();
  window.addEventListener('pagehide', () => {
    listeners.abort();
    motion.cancel();
    clearTimeout(timer);
    clearTimeout(feedbackTimer);
    observer?.disconnect();
    changes.disconnect();
  }, { once: true });
  return rail;
}
