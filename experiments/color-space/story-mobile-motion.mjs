// A swipe moves the actual text. Only the model needs a clock. Feed the same
// beat and departure values to the renderer that desktop derives from scroll.
const duration = {
  begin: 4100, values: 4600, hue: 3900, saturation: 2900, lightness: 3800,
  pair: 8100, third: 5300, hypothesis: 2700, linear: 1800, path: 2300,
  handles: 2300, routes: 7400, 'rgb-red': 1500, 'rgb-green': 1700,
  'rgb-blue': 2000, 'rgb-pair': 1800,
};
const repeats = new Set(['pair', 'third', 'routes']);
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
