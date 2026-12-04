// Mobile story examples can play while the reader pauses. Axis demonstrations
// remain entirely scroll-driven. Keep this state separate from desktop motion.
export function createMobileStoryMotion(schedule, signal) {
  let active, beat = 0, direction = 1, lastTime, timer;
  const durations = { begin: 12000, pair: 17000, routes: 15000 };

  function stop() {
    clearTimeout(timer);
    timer = undefined;
    active = undefined;
    lastTime = undefined;
  }
  signal.addEventListener('abort', stop, { once: true });

  return function progress(chapter, scrollBeat, enabled) {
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
    } else {
      const elapsed = Math.min(100, now - lastTime);
      beat += direction * elapsed / durations[chapter];
      if (beat >= .999) { beat = .999; direction = -1; }
      if (beat <= 0) { beat = 0; direction = 1; }
      lastTime = now;
    }
    clearTimeout(timer);
    timer = setTimeout(schedule, 33);
    return beat;
  };
}
