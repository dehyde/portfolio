import { controlPosition, lerp, spaces } from './model.mjs?v=no-hue-badge';

// Chapter demonstrations run on their own clock while the caption is at rest.
const duration = {
  begin: 4100, values: 4600, hue: 3900, saturation: 2900, lightness: 3800,
  pair: 8100, third: 5300, hypothesis: 2700, linear: 1800, path: 2300,
  handles: 2300, 'rgb-red': 1500, 'rgb-green': 1700,
  'rgb-blue': 2000, 'rgb-pair': 1800,
};
const repeats = new Set(['pair', 'third']);
const unit = n => Math.max(0, Math.min(1, n));

export function createMobileStoryMotion(ids) {
  let lastTime, active, elapsed = 0, beat = 0;
  let travel, serial = 0, previous;
  return function sample(target, now, paused, reduced) {
    const dt = Math.max(0, Math.min(64, now - (lastTime ?? now)));
    lastTime = now;
    if (target < 0) {
      active = travel = previous = undefined;
      return { index: 0, beat: 0, leaving: 0, moving: false };
    }
    let arrived = false;
    if (active === undefined || reduced || Math.abs(target - previous) > 1.5) {
      // Direct chapter links and reduced motion need no intervening frames.
      travel = undefined;
      active = Math.round(target);
      elapsed = 0;
      arrived = true;
    } else if (target !== active || travel) {
      // A normal reversal retraces the same two frames. A second swipe beyond
      // either end starts a new blend from the frame actually on screen.
      const outside = travel && (target < Math.min(travel.start, travel.end) ||
        target > Math.max(travel.start, travel.end));
      const redirect = travel && travel.start !== active && target !== previous &&
        Math.sign(target - previous) !== Math.sign(travel.end - travel.start);
      if (!travel || outside || redirect) {
        const start = previous;
        const end = target > start ? Math.ceil(target) : Math.floor(target);
        const turnsDisk = ids[Math.floor(Math.min(start, end))] === 'saturation';
        travel = { id: ++serial, start, end, progress: 0, ms: turnsDisk ? 1000 : 800 };
      }
      previous = target;
      const wanted = unit((target - travel.start) / (travel.end - travel.start));
      const step = dt / travel.ms;
      const delta = wanted - travel.progress;
      travel.progress = Math.abs(delta) <= step ? wanted : travel.progress + Math.sign(delta) * step;
      const t = travel.progress;
      if (t < 1 && (t > 0 || wanted > 0)) {
        return {
          index: travel.end, beat: travel.end === active ? beat : 0, leaving: 0,
          moving: t !== wanted, transition: { id: travel.id, progress: t * t * (3 - 2 * t) },
        };
      }
      if (t === 1 && active !== travel.end) {
        active = travel.end;
        elapsed = 0;
      }
      travel = undefined;
      arrived = true;
    }
    previous = target;
    if (!paused && !arrived) elapsed += dt;
    const id = ids[active];
    const progress = elapsed / (duration[id] || 1);
    const loop = repeats.has(id);
    if (reduced || !duration[id]) beat = 1;
    else beat = loop ? 1 - Math.abs(1 - progress % 2) : unit(progress);
    return { index: active, beat, leaving: 0, moving: !paused && !reduced && !!duration[id] && (loop || beat < 1) };
  };
}

// Blend the two rendered poses, never the demonstration timeline between them.
function mixVector(a, b, t) {
  return a.map((value, i) => lerp(value, b[i], t));
}

function mixMarker(a, b, t) {
  const [h, s, l] = spaces.hsl.coords(a);
  const [h2, s2, l2] = spaces.hsl.coords(b);
  // Keep a saturated point on the wheel and take the short way across hue zero.
  const delta = ((h2 - h + 540) % 360) - 180;
  const hue = !s ? h2 : !s2 ? h : h + delta * t;
  return spaces.hsl.color([(hue + 360) % 360, lerp(s, s2, t), lerp(l, l2, t)]);
}

function mixConstruction(a, b, t) {
  if (!a && !b) return null;
  const full = [1, 1, 1];
  return {
    channels: mixVector(a?.channels ?? full, b?.channels ?? full, t),
    opacity: lerp(a?.opacity ?? 0, b?.opacity ?? 0, t),
  };
}

export function blendMobileView(from, to, t) {
  const sameSpace = from.space === to.space;
  const base = t < .5 ? from : to;
  const view = { ...base, unlock: to.unlock, interactive: false, demo: null, pointDrag: null,
    selected: null, hoverAxis: null, hoverHandle: null, guideAxis: null, guideCoords: undefined };
  for (const key of ['zoomFactor', 'pairFrame', 'thirdFrame', 'storyHeight', 'showPair', 'questionFocus']) {
    view[key] = lerp(from[key], to[key], t);
  }
  view.camera = {};
  for (const key of ['yaw', 'pitch', 'roll']) view.camera[key] = lerp(from.camera[key], to.camera[key], t);

  // The cylinder and cube have different axes. Retire one frame before
  // introducing the other, keeping the palette visible across the change.
  const visibility = Math.abs(2 * t - 1);
  for (const key of ['markerOpacity', 'pair', 'path', 'handles', 'referenceOpacity', 'axisOpacity', 'labelOpacity']) {
    view[key] = sameSpace ? lerp(from[key], to[key], t) : base[key] * visibility;
  }
  if (!sameSpace) {
    if (base.cubeConstruction) view.cubeConstruction = { ...base.cubeConstruction, opacity: base.cubeConstruction.opacity * visibility };
    return view;
  }
  view.volume = lerp(from.volume, to.volume, t);
  view.axisMode = view.volume ? 'all' : 'hue';
  view.cubeConstruction = mixConstruction(from.cubeConstruction, to.cubeConstruction, t);
  view.marker = mixMarker(from.marker, to.marker, t);
  view.markerScale = lerp(from.markerScale, to.markerScale, t);
  view.markerFocus = lerp(from.markerFocus, to.markerFocus, t);
  // Yellow is already the first frame of the rolling “Hue 60” label.
  const sameLabel = from.readout === (to.outgoingLabel ?? to.readout);
  view.labelReveal = sameLabel ? lerp(from.labelReveal, to.labelReveal, t) : base.labelReveal * visibility;
  // Names are discrete examples. Close one point and open the next without
  // sending a mislabeled color around a wheel that has not appeared yet.
  if ((from.discreteColor || to.discreteColor) &&
      from.marker.some((value, i) => Math.abs(value - to.marker[i]) > .001)) {
    view.marker = base.marker;
    view.markerScale = base.markerScale * visibility;
    view.labelReveal = base.labelReveal * visibility;
  } else if (/^Hue /.test(from.readout) && /^Hue /.test(to.readout)) {
    view.readout = 'Hue ' + Math.round(spaces.hsl.coords(view.marker)[0]) % 360;
    view.labelReveal = lerp(from.labelReveal, to.labelReveal, t);
  }
  // Keep the existing palette buffers when only the camera or axes move.
  const space = spaces[view.space];
  if (from.controls !== to.controls && !from.controls.every((color, i) =>
    from.freeHandles[i] === to.freeHandles[i] && color.every((v, j) => v === to.controls[i][j]))) {
    view.freeHandles = [];
    view.controls = from.controls.map((color, i) => {
      const target = to.controls[i];
      const start = controlPosition(space, color, from.freeHandles[i]);
      const end = controlPosition(space, target, to.freeHandles[i]);
      const position = mixVector(start, end, t);
      if (from.freeHandles[i]?.space === view.space || to.freeHandles[i]?.space === view.space) {
        view.freeHandles[i] = { space: view.space, position };
      }
      return space.color(space.unproject(position));
    });
  }
  if (from.showPair === 1 && to.showPair === 1) view.marker = view.controls[0];
  const third = from.thirdCandidate ?? to.thirdCandidate;
  if (third) view.thirdCandidate = { phase: third.phase,
    opacity: lerp(from.thirdCandidate?.opacity ?? 0, to.thirdCandidate?.opacity ?? 0, t) };
  return view;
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
