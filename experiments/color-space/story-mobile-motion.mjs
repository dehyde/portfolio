// Mobile story examples can play while the reader pauses. Axis demonstrations
// remain entirely scroll-driven. Keep this state separate from desktop motion.
export function createMobileStoryMotion(schedule, signal) {
  let active, beat = 0, direction = 1, lastTime, lastScroll, timer;
  const durations = { begin: 6000, pair: 8500, third: 6000, routes: 7500 };

  function stop() {
    clearTimeout(timer);
    timer = undefined;
    active = undefined;
    lastTime = undefined;
    lastScroll = undefined;
  }
  signal.addEventListener('abort', stop, { once: true });

  return function progress(chapter, scrollBeat, enabled, scrollPosition) {
    if (!enabled || !durations[chapter] || document.hidden) {
      stop();
      return scrollBeat;
    }
    const now = performance.now();
    if (active !== chapter) {
      stop();
      active = chapter;
      beat = Math.min(.999, Math.max(0, scrollBeat));
      direction = beat > .9 ? -1 : 1;
      lastTime = now;
      lastScroll = scrollPosition;
    } else {
      const elapsed = Math.min(100, now - lastTime);
      const distance = Number.isFinite(scrollPosition) && Number.isFinite(lastScroll)
        ? Math.abs(scrollPosition - lastScroll) : 0;
      const scrollBoost = Math.min(.018, distance * .00018);
      beat += direction * (elapsed / durations[chapter] + scrollBoost);
      lastScroll = scrollPosition;
      if (beat >= .999) { beat = .999; direction = -1; }
      if (beat <= 0) { beat = 0; direction = 1; }
      lastTime = now;
    }
    clearTimeout(timer);
    timer = setTimeout(schedule, 33);
    return beat;
  };
}
