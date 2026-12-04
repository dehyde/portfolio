// Mobile story examples can play while the reader pauses. Axis demonstrations
// remain entirely scroll-driven. Keep this state separate from desktop motion.
export function createMobileStoryMotion(schedule, signal) {
  let active, beat = 0, direction = 1, lastTime, lastScroll, timer;
  let boost = 0;
  const durations = { begin: 5000, pair: 8500, third: 6000, routes: 7500 };

  function stop() {
    clearTimeout(timer);
    timer = undefined;
    boost = 0;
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
      // Swipes change playback speed without jumping to another example.
      // Integrate the decay so the boost also settles between sparse frames.
      const decay = Math.exp(-elapsed / 110);
      boost = Math.min(1.5, boost + distance / 50);
      const extraTime = boost * 110 * (1 - decay);
      boost *= decay;
      beat += direction * (elapsed + extraTime) / durations[chapter];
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

// The disk opens between phases 0 and 1. Negative values scrub saturation,
// and values above 1 scrub lightness. Limit only the turn and its catch-up,
// leaving native scrolling, captions and ordinary axis scrubbing untouched.
export function createDepthTransition() {
  let phase = null, lastTime = 0, catchingUp = false;
  return (target, now) => {
    const elapsed = Math.min(50, Math.max(0, now - lastTime));
    lastTime = now;
    const sameAxis = (target <= 0 && phase <= 0) || (target >= 1 && phase >= 1);
    if (target === null || phase === null || (!catchingUp && sameAxis)) {
      phase = target;
    } else {
      const direction = Math.sign(target - phase);
      const turning = direction > 0 ? phase < 1 : phase > 0;
      if (turning) phase = Math.max(0, Math.min(1, phase));
      const step = elapsed / (turning ? 740 : 320);
      phase = Math.abs(target - phase) <= step ? target : phase + direction * step;
    }
    catchingUp = phase !== target;
    return phase;
  };
}
