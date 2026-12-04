// A swipe moves the actual text. Only the model needs a clock. Feed the same
// beat and departure values to the renderer that desktop derives from scroll.
const duration = {
  begin: 4100, values: 4600, hue: 3900, saturation: 2900, lightness: 3800,
  pair: 8100, third: 5300, hypothesis: 2700, linear: 1800, path: 2300,
  handles: 2300, 'rgb-red': 1500, 'rgb-green': 1700,
  'rgb-blue': 2000, 'rgb-pair': 1800,
};
const repeats = new Set(['pair', 'third']);
const unit = n => Math.max(0, Math.min(1, n));

export function createMobileStoryMotion(ids) {
  let position, lastTime, active, elapsed = 0, beat = 0;
  return function sample(target, now, paused, reduced) {
    // The splash folds into the first blue point on every visit.
    if (target < 0) {
      active = position = undefined;
      return { index: 0, beat: 0, leaving: 0, moving: false };
    }
    const dt = Math.max(0, Math.min(64, now - (lastTime ?? now)));
    lastTime = now;
    if (position == null || reduced || Math.abs(target - position) > 1.5) position = target;
    const lower = Math.floor(Math.min(position, target));
    const step = dt / (ids[lower] === 'saturation' ? 960 : 400);
    position = Math.abs(target - position) <= step ? target : position + Math.sign(target - position) * step;

    const index = Math.floor(position);
    const fraction = position - index;
    const moving = position !== target;
    if (fraction > 0) {
      // Finish the outgoing demonstration, then turn the model. Reversing
      // the swipe traces the same transition without restarting the example.
      if (fraction >= .84) {
        const incoming = active === index + 1 ? beat : 0;
        return { index: index + 1, beat: incoming * unit((fraction - .84) / .16), leaving: 0, moving };
      }
      const outgoing = active === index ? beat : repeats.has(ids[index]) ? 1 : 0;
      const finish = ids[index] === 'pair' ? 0 : unit(fraction / .16);
      return { index, beat: outgoing + (1 - outgoing) * finish, leaving: unit((fraction - .16) / .68), moving };
    }
    const id = ids[index];
    if (active !== index) {
      const returning = active > index;
      active = index;
      elapsed = returning && repeats.has(id) ? duration[id] : 0;
    } else if (!paused) elapsed += dt;
    const progress = elapsed / (duration[id] || 1);
    const loop = repeats.has(id);
    if (reduced || !duration[id]) beat = 1;
    else beat = loop ? 1 - Math.abs(1 - progress % 2) : unit(progress);
    return { index, beat, leaving: 0, moving: moving || (!paused && !reduced && !!duration[id] && (loop || beat < 1)) };
  };
}

// Unlike the pair examples, the path sequence wraps forward and keeps its
// last frame when the reader leaves. Sleep through the still part of each beat.
export function routeFrame(elapsedMs) {
  const period = 1150;
  const hold = 620;
  const time = elapsedMs % period;
  const t = unit((time - hold) / (period - hold));
  return {
    route: Math.floor(elapsedMs / period) + t * t * (3 - 2 * t),
    wait: Math.max(0, hold - time),
  };
}

// A finger owns at most one chapter boundary. Temporarily suspend CSS snapping
// so fractional positions survive both the drag and the release animation.
export function bindChapterSwipes(scroll, enabled, motion, signal) {
  let drag, destination, frame;
  const passive = { signal, passive: true };

  function reset() {
    cancelAnimationFrame(frame);
    drag = destination = null;
    scroll.style.removeProperty('scroll-snap-type');
  }

  function settle(top) {
    destination = top;
    const start = scroll.scrollTop;
    const distance = top - start;
    const duration = motion.matches ? 0 : Math.min(340, 150 + Math.abs(distance) * .26);
    const began = performance.now();
    function advance(now) {
      const t = duration ? unit((now - began) / duration) : 1;
      scroll.scrollTop = start + distance * (1 - (1 - t) ** 3);
      if (t < 1 && Math.abs(distance) > 1) frame = requestAnimationFrame(advance);
      else {
        scroll.scrollTop = top;
        reset();
      }
    }
    advance(began);
  }

  function cancel() {
    if (drag) settle(drag.home);
    drag = null;
  }

  scroll.addEventListener('touchstart', event => {
    if (event.touches.length !== 1) return cancel();
    if (!enabled() || event.target.closest('#essay-plot span, .about-card')) return;
    const pages = [...scroll.querySelectorAll(':scope > :is(#essay-entrance:not([hidden]), section)')];
    const height = scroll.clientHeight;
    const origin = scroll.scrollTop;
    // Interrupt at the visible position, counting the previous swipe only once.
    const home = destination ?? origin;
    const index = pages.findLastIndex(page => page.offsetTop <= home + height / 2);
    const page = pages[index];
    if (!page) return;
    cancelAnimationFrame(frame);
    destination = null;
    const top = page.offsetTop;
    const bottom = top + Math.max(0, page.offsetHeight - height);
    const previous = pages[index - 1];
    const back = previous ? Math.max(previous.offsetTop, top - height) : top;
    const next = pages[index + 1]?.offsetTop ?? bottom;
    const { clientX, clientY } = event.touches[0];
    drag = { origin, home, top, bottom, back, next, clientX, clientY };
    scroll.style.scrollSnapType = 'none';
  }, passive);

  scroll.addEventListener('touchmove', event => {
    if (!drag || event.touches.length !== 1) return;
    const { origin, home, top, bottom, back, next, clientY } = drag;
    // Read an oversized caption to its edge before leaving on the next swipe.
    const min = home <= top + 1 ? back : top;
    const max = home >= bottom - 1 ? next : bottom;
    const offset = origin + clientY - event.touches[0].clientY;
    scroll.scrollTop = Math.max(Math.min(origin, min), Math.min(Math.max(origin, max), offset));
  }, passive);

  scroll.addEventListener('touchend', event => {
    if (!drag || event.touches.length) return;
    const { home, top, bottom, back, next, clientX, clientY } = drag;
    drag = null;
    const end = event.changedTouches[0];
    const dy = clientY - end.clientY;
    if (Math.abs(dy) < Math.max(44, Math.abs(clientX - end.clientX))) return settle(home);
    if (event.cancelable) event.preventDefault();
    if (dy > 0 && home >= bottom - 1) return settle(next);
    if (dy < 0 && home <= top + 1) return settle(back);
    settle(Math.max(top, Math.min(bottom, home + dy)));
  }, { signal, passive: false });

  scroll.addEventListener('touchcancel', cancel, passive);
  window.addEventListener('blur', cancel, passive);
  window.addEventListener('orientationchange', reset, passive);
  signal.addEventListener('abort', reset, { once: true });
}
