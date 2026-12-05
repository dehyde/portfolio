// The last chapter can hand off through its button or a deliberate pull past
// the scroll limit. A wheel stream has no physical press/release events.
export function bindStoryFinish(scroll, button, duration, finish, busy, signal) {
  const atEnd = () => scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop <= 1;
  const wheelGap = 160;
  const wheelReleaseDelay = 90;
  let pointer, hold, timer, wheelTimeout;
  let committed = false;
  let lastWheel = -Infinity, wheelEligible = false, suppressClick = false;
  const options = { signal };
  button.style.setProperty('--finish-hold', duration + 'ms');

  function reset() {
    clearTimeout(timer);
    clearTimeout(wheelTimeout);
    pointer = hold = null;
    if (!committed) {
      delete button.dataset.holding;
      button.style.removeProperty('--wheel-fill');
    }
  }
  function keepTouchHold(event) {
    // Reserve upward pulls only. Native scrolling and pinch zoom retain their
    // default behavior in the other direction and for multiple contacts.
    const touch = event.touches[0];
    if (pointer && event.touches.length === 1 && event.cancelable &&
        pointer.y - touch.clientY > Math.abs(touch.clientX - pointer.x)) event.preventDefault();
  }
  function updateEnd() {
    const end = atEnd() && !scroll.closest('[hidden]');
    if (end) scroll.addEventListener('touchmove', keepTouchHold, { signal, passive: false });
    else scroll.removeEventListener('touchmove', keepTouchHold);
    if (!end) reset();
  }
  function complete() {
    if (committed) return;
    if (!atEnd() || busy()) return reset();
    committed = true;
    reset();
    finish();
  }
  function begin(source, now) {
    hold = { source, start: now };
    button.dataset.holding = source;
    if (source === 'pointer') timer = setTimeout(complete, duration);
  }
  function usable(target) {
    return target instanceof Element &&
      (target.closest('#finish-story') || !target.closest('a, button, summary, input, select, textarea, [contenteditable="true"], [role="dialog"]'));
  }

  window.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return reset();
    reset();
    suppressClick = false;
    if (atEnd() && !busy() && usable(event.target)) {
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, threshold: event.pointerType === 'touch' ? 4 : 8 };
    }
  }, options);
  window.addEventListener('pointermove', event => {
    if (pointer?.id !== event.pointerId) return;
    if (!event.buttons || !atEnd() || busy()) return reset();
    const up = pointer.y - event.clientY;
    const across = Math.abs(event.clientX - pointer.x);
    if (up < -8 || across > Math.max(8, up)) return reset();
    if (up < pointer.threshold) {
      if (hold) reset();
      return;
    }
    if (!hold) {
      suppressClick = true;
      begin('pointer', performance.now());
    }
    // Keep a vertical pull on the plot from simultaneously orbiting the cube.
    event.stopPropagation();
  }, { signal, capture: true });
  const release = event => {
    if (pointer?.id === event.pointerId) reset();
  };
  window.addEventListener('pointerup', release, options);
  window.addEventListener('pointercancel', release, options);
  window.addEventListener('pointerout', event => { if (!event.relatedTarget) release(event); }, options);

  window.addEventListener('wheel', event => {
    if (committed) return;
    const now = performance.now();
    const gap = now - lastWheel;
    if (gap > wheelGap) wheelEligible = atEnd();
    lastWheel = now;
    if (pointer) return;
    if (event.momentum || (hold?.source === 'wheel' && gap > wheelReleaseDelay) ||
        !wheelEligible || !atEnd() || busy() || !usable(event.target) ||
        event.ctrlKey || event.metaKey || event.deltaY <= 0 || Math.abs(event.deltaX) > event.deltaY) {
      wheelEligible = false;
      return reset();
    }
    const delta = event.deltaY;
    if (!hold) {
      if (event.deltaMode === 0 && delta < 2) return;
      begin('wheel', now);
      hold.peak = hold.lastDelta = delta;
      hold.decreases = 0;
    }
    // Some browsers do not report momentum. A run of shrinking pixel deltas
    // is the usable release signal there. Ignore the rest of that wheel burst.
    if (typeof event.momentum !== 'boolean' && event.deltaMode === 0) {
      if (delta > hold.lastDelta) {
        hold.peak = delta;
        hold.decreases = 0;
      } else if (delta < hold.lastDelta) {
        hold.decreases++;
      }
      if (delta < 2 || (hold.decreases >= 2 && delta <= hold.peak * .75)) {
        wheelEligible = false;
        return reset();
      }
      hold.lastDelta = delta;
    }
    clearTimeout(wheelTimeout);
    const progress = Math.min(1, (now - hold.start) / duration);
    button.style.setProperty('--wheel-fill', String(progress));
    if (progress === 1) return complete();
    wheelTimeout = setTimeout(() => { wheelEligible = false; reset(); }, wheelReleaseDelay);
  }, { signal, passive: true, capture: true });
  button.addEventListener('click', event => {
    if (event.detail && suppressClick) return;
    finish();
  }, options);
  scroll.addEventListener('scroll', updateEnd, { signal, passive: true });
  window.addEventListener('resize', updateEnd, options);
  window.addEventListener('blur', reset, options);
  window.addEventListener('keydown', event => { if (event.key === 'Escape') reset(); }, options);
  document.addEventListener('visibilitychange', () => { if (document.hidden) reset(); }, options);
  signal.addEventListener('abort', () => { committed = false; reset(); }, { once: true });
  updateEnd();
}
