// Scroll supplies temporary presentation values to the studio's existing renderer.
import { channelGuides, channelTrack, clamp, editableColor, fromHex, hex, isEditablePosition, lerp, positionOf, spaces, trackValueAt } from './model.mjs?v=no-hue-badge';
import { guideAt } from './plot.mjs?v=touch-rails';
import { homeCamera, moveProjectedPoint, setEndpointSlice } from './camera.mjs?v=curve-routes';
import { createStoryCursor } from './story-cursor.mjs?v=continuous-cursor';
import { plotCursor, trackCursor } from './interaction-cursor.mjs';

import { bindStoryFinish } from './story-finish.mjs?v=mobile-pull';
import { blendMobileView, bindChapterSwipes, createMobileStoryMotion, routeFrame } from './story-mobile-motion.mjs?v=direct-poses';

export const mobileLayout = matchMedia('(max-width: 760px), (hover: none) and (pointer: coarse) and (max-width: 1024px) and (max-height: 540px)');
const touchInput = matchMedia('(hover: none) and (pointer: coarse)');
let storyCursor;

// Scroll snapping can settle a pixel short of the measured chapter offset.
// The folded hero point and the named-color animation must hand off together.
export function reachedChapter(scrollTop, chapterTop) {
  return scrollTop + 1 >= chapterTop;
}

export function reveal(t, start, end) {
  const u = clamp((t - start) / (end - start));
  return u * u * (3 - 2 * u);
}

// Start gently, carry more speed through the first half and settle without overshoot.
function handoffEase(progress, start, end) {
  const t = clamp((progress - start) / (end - start));
  return t * t * (3 - 2 * t + 1.65 * (1 - t) ** 2);
}

const namedHues = [
  { name: 'Blue', hue: 240 },
  { name: 'Purple', hue: 280 },
  { name: 'Green', hue: 120 },
  { name: 'Yellow', hue: 60 },
];

function namedColorAt(progress, reversed, reduced) {
  const position = progress * namedHues.length;
  const slot = Math.min(Math.floor(position), namedHues.length - 1);
  const color = namedHues[reversed ? namedHues.length - 1 - slot : slot];
  const phase = position - slot;
  const fromHero = !reversed && slot === 0;
  const holdsStart = reversed && slot === 0;
  const holdsEnd = slot === namedHues.length - 1;
  const arrival = reduced || holdsStart ? 1 : 1 - (1 - clamp(phase / .36)) ** 3;
  const labelIn = reduced || holdsStart ? 1 : reveal(phase, .20, .36);
  const labelOut = reduced || holdsEnd ? 1 : 1 - reveal(phase, .76, .84);
  const departure = reduced || holdsEnd ? 1 : 1 - reveal(phase, .84, 1);
  // Blue grows from the folded curve's existing endpoint. Subsequent points
  // start at zero. Yellow carries its full size into the values chapter.
  return { ...color, focus: fromHero ? arrival : 1,
    scale: (fromHero ? 1 : arrival) * departure, labelReveal: labelIn * labelOut };
}

// Demonstrations live inside the pinned part of their chapter.
const colorMove = { index: 0, approach: .14, start: .23, end: .88, catchUpMs: 950 };
// Touch needs no cursor approach or return. Allow the ring, surface or
// handles to appear, then use the remaining swipe to move the point.
const demonstratedMoves = {
  hue: { ...colorMove, axis: 0, touchStart: .12, touchEnd: .98 },
  saturation: { ...colorMove, axis: 1, touchStart: .19, touchEnd: .98 },
  lightness: { ...colorMove, axis: 2, touchStart: .02, touchEnd: .98 },
  path: { index: 1, start: .29, end: .74, touchStart: .14, touchEnd: .98 },
  handles: { index: 2, start: .24, end: .74, touchStart: .02, touchEnd: .96 },
};

// Move a preset handle with its endpoint, preserving their relative hue,
// saturation and lightness. Keep handles away from the HSL poles, where
// conversion to a displayed black or white would discard their hue.
function moveHandle(original, handle, endpoint) {
  const hsl = spaces.hsl;
  if (hex(original) === hex(endpoint)) return handle;
  const [h0, s0, l0] = hsl.coords(original);
  const [h1, s1, l1] = hsl.coords(handle);
  const [h, s, l] = hsl.coords(endpoint);
  return hsl.color([((s ? h : h0) + h1 - h0 + 360) % 360,
    clamp(s + s1 - s0, 0, 100), clamp(l + l1 - l0, 5, 95)]);
}

function bendControls(pair, targets, firstBend, lastBend) {
  const hsl = spaces.hsl;
  const [start, end] = pair.map(rgb => positionOf(hsl, rgb));
  const handles = targets.map((target, i) => {
    const bend = i === 0 ? firstBend : lastBend;
    if (bend === 1) return target;
    const goal = positionOf(hsl, target);
    const position = start.map((v, axis) => lerp(lerp(v, end[axis], (i + 1) / 3), goal[axis], bend));
    return hsl.color(hsl.unproject(position));
  });
  return [pair[0], ...handles, pair[1]];
}

// The first three poses are also the desktop comparison. Each pair gives
// independent HSL targets for the two diamonds. A null handle lies on the
// straight line between the current endpoints. The opening pose is inherited.
const routePoses = [
  null,
  [[261, 98, 88], [347, 98, 91]], // Wide, high arch.
  [[160, 99, 9], [319, 100, 83]], // Opposite heights and depths.
  [null, null],
  [[28, 99, 94], [252, 99, 86]], // Cross the handles.
  [[194, 98, 12], [88, 99, 8]],
  [[303, 99, 89], null],
  [[75, 96, 10], [279, 99, 80]],
  [[224, 100, 84], [45, 100, 9]],
  [null, [137, 100, 7]],
  [[355, 99, 70], [245, 99, 9]],
  [[106, 100, 57], [198, 98, 93]],
];

function routeHandle(pair, original, index, route, weight) {
  if (!route || !weight) return original;
  const space = spaces.hsl;
  function point(step) {
    const pose = routePoses[step % routePoses.length];
    if (!pose) return positionOf(space, original);
    if (pose[index]) return space.position(pose[index]);
    const [start, end] = pair.map(rgb => positionOf(space, rgb));
    return start.map((v, axis) => lerp(v, end[axis], (index + 1) / 3));
  }
  // Travel through the cylinder in Cartesian coordinates, including across
  // its center, without spinning around the hue seam.
  const step = Math.floor(route);
  const from = point(step), to = point(step + 1);
  const start = positionOf(space, original);
  const position = from.map((v, axis) => lerp(start[axis], lerp(v, to[axis], route - step), weight));
  return space.color(space.unproject(position));
}

export function startEssay(controls, present, finish, chapterHash, selectPoint) {
  const cursor = storyCursor ??= createStoryCursor();
  cursor.start();
  const panel = document.querySelector('#essay');
  const scroll = document.querySelector('#essay-scroll');
  const skip = document.querySelector('#skip-essay');
  const chapters = [...scroll.querySelectorAll(':scope > section')];
  const chapterIndices = new Map(chapters.map((chapter, i) => [chapter.id, i]));
  const questionIndex = chapterIndices.get('hypothesis');
  const cubeCamera = homeCamera();
  const question = chapters[questionIndex];
  const phrases = question.querySelectorAll('h2 > span');
  const questionCopy = question.querySelector('p');
  let captionStops = [];
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.documentElement;
  const main = document.querySelector('main');
  const canvas = document.querySelector('#plot');
  const interaction = document.querySelector('#essay-plot');
  const workbench = main.querySelector('.workbench');
  const palette = main.querySelector('.palette');
  const countControls = palette.querySelector('.palette-controls');
  const pair = [controls[0], controls[3]];
  const targets = [controls[1], controls[2]];
  const examples = [pair.slice(), ...[
    ['#193E42', '#F8C589'], ['#947A84', '#CEAC99'], ['#21193C', '#AFA2FF'],
    ['#F0C6A8', '#63364E'], ['#2857C6', '#F4AB43'],
  ].map(colors => colors.map(fromHex))];
  let pairChosen = false;
  let lastPairKey;
  let mobileThirdReady = false;
  let unlock = 0, exitFrame = 0;
  const freeHandles = [null, null, null, null];
  let activeControls, activeFreeHandles;
  let drawing, view, dragging, singleColor;
  let swipeSource, swipeId;
  let yawOffset = 0, pitchOffset = 0;
  let selected = null, hoverHandle = null, hoverAxis = null;
  let manualChapter = null;
  const customHandles = new Set();
  let previousBends = [];
  let editedPair = false;
  const [hue, sat, light] = spaces.hsl.coords(controls[0]);
  const events = new AbortController();
  const options = { signal: events.signal };
  events.signal.addEventListener('abort', () => interaction.replaceChildren(), { once: true });
  // Keep fixed controls in the native scroll chain, including a swipe that starts on a button.
  const touchControls = scroll.querySelector('.story-touch-controls');
  const overlays = [document.querySelector('.top'), palette, skip.parentElement].map(element => ({
    element, parent: element.parentNode, next: element.nextSibling,
  }));
  function placeControls(inScroller) {
    for (const { element, parent, next } of overlays) {
      if (inScroller) touchControls.append(element);
      else if (element.parentNode !== parent) parent.insertBefore(element, next);
    }
  }
  placeControls(mobileLayout.matches);
  mobileLayout.addEventListener('change', event => placeControls(event.matches), options);
  events.signal.addEventListener('abort', () => placeControls(false), { once: true });

  let pending = 0;
  let previousProgress = -1;
  const mobileMotion = createMobileStoryMotion(chapters.map(chapter => chapter.id));
  const routesChapter = chapterIndices.get('routes');
  let routeElapsed = 0, routeTime, routeTimer, heldRoute;

  function pauseRoutes() {
    clearTimeout(routeTimer);
    routeTime = undefined;
  }
  events.signal.addEventListener('abort', pauseRoutes, { once: true });

  function updateRoutes(playing) {
    if (!playing) {
      if (routeTime !== undefined) pauseRoutes();
      return;
    }
    const now = performance.now();
    if (routeTime !== undefined) routeElapsed += now - routeTime;
    routeTime = now;
    const frame = routeFrame(routeElapsed);
    heldRoute = frame.route;
    clearTimeout(routeTimer);
    if (frame.wait) routeTimer = setTimeout(redraw, frame.wait);
    else redraw();
  }

  const snaps = () => mobileLayout.matches && touchInput.matches;
  let previousChapter = 0;
  let moveProgress = 0;
  let lastDragFrame, grabOffset;
  const holdDuration = 800;
  let holdSource;
  let holdTimer;
  skip.style.setProperty('--skip-hold-duration', holdDuration + 'ms');
  const setSkipLabel = () => skip.setAttribute('aria-label', touchInput.matches ? 'Open the playground' : 'Hold Space to skip to playground');
  setSkipLabel();
  touchInput.addEventListener('change', setSkipLabel, options);
  main.inert = true;
  workbench.inert = palette.inert = countControls.inert = true;
  panel.style.setProperty('--mark-paper', hex(controls[0]));
  panel.style.setProperty('--mark-ink', hex(controls[3]));
  panel.hidden = false;

  function enter(direct, openingControls) {
    cancelSkip();
    cancelAnimationFrame(exitFrame);
    if (root.hasAttribute('data-story-exit')) {
      root.dataset.playgroundArrival = '';
      setTimeout(() => delete root.dataset.playgroundArrival, 220);
    }
    delete root.dataset.storyExit;
    delete root.dataset.storyRgbChapter;
    delete root.dataset.storyPair;
    delete root.dataset.storyThird;
    root.style.removeProperty('--third-presence');
    root.style.removeProperty('--story-pair-frame');
    root.style.removeProperty('--story-third-frame');
    skip.parentElement.hidden = false;
    skip.inert = false;
    events.abort();
    cancelAnimationFrame(pending);
    panel.hidden = true;
    panel.inert = false;
    cursor.release();
    interaction.hidden = true;
    delete root.dataset.guided;
    main.inert = false;
    workbench.inert = palette.inert = countControls.inert = false;
    document.title = 'Color Coordinates Playground';
    history.replaceState(null, '', direct ? 'playground.html' : 'playground.html?from=story');
    const visiblePalette = swipeSource && view.showPair === 1 ? view : null;
    const finishedControls = previousChapter >= chapterIndices.get('routes') ? activeControls : [pair[0], ...targets, pair[1]];
    finish(direct, openingControls ?? visiblePalette?.controls ?? finishedControls, [...(visiblePalette?.freeHandles ?? freeHandles)],
      Boolean(openingControls) || editedPair || customHandles.size > 0, view?.camera, Boolean(openingControls));
    document.querySelector('#plot').focus({ preventScroll: true });
  }

  function skipToPlayground(openingControls) {
    enter(true, openingControls);
  }

  function cancelSkip(source) {
    if (source !== undefined && holdSource !== source) return;
    clearTimeout(holdTimer);
    holdSource = undefined;
    delete skip.dataset.holding;
  }

  function startSkip(source) {
    if (skip.hasAttribute('data-open') || holdSource !== undefined || skip.inert || panel.hidden) return;
    holdSource = source;
    skip.dataset.holding = '';
    holdTimer = setTimeout(() => {
      if (skip.inert || panel.hidden) cancelSkip();
      else skipToPlayground();
    }, holdDuration);
  }

  function sync() {
    cancelAnimationFrame(pending);
    pending = 0;
    if (panel.hidden) return;
    // Section offsets also account for wrapped text and browser text zoom.
    const top = scroll.scrollTop;
    if (top === previousProgress) return;
    previousProgress = top;
    const nextIndex = chapters.findIndex(chapter => !reachedChapter(top, chapter.offsetTop));
    let index = nextIndex < 0 ? chapters.length - 1 : Math.max(0, nextIndex - 1);
    const section = chapters[index];
    const local = Math.max(0, top - section.offsetTop);
    const frameHeight = section.firstElementChild.offsetHeight;
    const readingDistance = Math.max(0, frameHeight - scroll.clientHeight);
    const demonstrationDistance = section.offsetHeight - frameHeight;
    const demonstrationEnd = readingDistance + demonstrationDistance;
    const touchStory = snaps();
    let transition, playComparison = false;
    let beat = motion.matches ? 1 : clamp((local - readingDistance) / Math.max(1, demonstrationDistance));
    let leaving = clamp((local - demonstrationEnd) / Math.max(1, section.offsetHeight - demonstrationEnd));
    if (touchStory) {
      const fraction = clamp((local - readingDistance) / scroll.clientHeight);
      const offset = fraction < .002 ? 0 : fraction > .998 ? 1 : fraction;
      const target = reachedChapter(top, chapters[0].offsetTop) ? Math.min(chapters.length - 1, index + offset) : -1;
      const paused = document.hidden || dragging || exitFrame ||
        manualChapter === index || (section.id === 'pair' && pairChosen);
      const sample = mobileMotion(target, performance.now(), paused, motion.matches);
      ({ index, beat, leaving, transition } = sample);
      if (transition && transition.id !== swipeId) swipeSource = view;
      swipeId = transition?.id;
      if (!transition) swipeSource = undefined;
      playComparison = target === routesChapter && index === routesChapter && !transition && !sample.moving &&
        !paused && !motion.matches;
      if (sample.moving && !document.hidden && !exitFrame) redraw();
    }
    const chapter = chapters[index];
    if ((!transition || previousChapter !== questionIndex) && (index === questionIndex || index !== previousChapter)) {
      const progress = motion.matches || index > questionIndex ? 1 : index === questionIndex ? beat : 0;
      phrases.forEach((phrase, i) => {
        const start = (i - 1) * .105 + .035;
        const amount = i === 0 ? 1 : reveal(progress, start, start + .135);
        phrase.style.opacity = amount;
        phrase.style.transform = 'translateY(' + (1 - amount) * .22 + 'em)';
      });
      questionCopy.style.opacity = reveal(progress, .75, .85);
    }
    const questionFocus = index === questionIndex ? 1 - reveal(leaving, .05, .9)
      : index === questionIndex - 1 ? reveal(leaving, .15, .9) : 0;
    const band = scroll.clientHeight;
    for (const { frame, start, end, height } of captionStops) {
      const distance = top < start ? start - top : top > end ? end - top : 0;
      const u = Math.min(1, Math.abs(distance) / band);
      const travel = motion.matches ? distance : distance * u * u * (3 - 2 * u);
      const y = clamp(travel, -height, height);
      const placement = '0 ' + y + 'px';
      if (frame.style.translate !== placement) frame.style.translate = placement;
    }

    if (index !== previousChapter && !dragging && !transition) {
      manualChapter = null;
      selected = hoverHandle = hoverAxis = null;
    }
    const manual = dragging || manualChapter === index;
    const move = demonstratedMoves[chapter.id];
    let demo = null;
    if (move) {
      const start = touchStory ? move.touchStart : move.start;
      const end = touchStory ? move.touchEnd : move.end;
      const wanted = clamp((beat - start) / (end - start));
      if (index !== previousChapter) {
        moveProgress = index < previousChapter ? 1 : 0;
        lastDragFrame = undefined;
      }
      const pendingMove = !touchStory && moveProgress !== wanted;
      const inRange = touchStory ? beat >= start && beat < end : beat >= (move.approach ?? .07) && beat < .9;
      if (!motion.matches && !manual && (pendingMove || inRange)) {
        const arrived = cursor.hasArrived(chapter.id);
        demo = {
          id: chapter.id, index: move.index, axis: move.axis,
          hovering: beat >= start - .06 || pendingMove,
          pressed: (beat >= start && beat < end) || pendingMove,
        };
        if (touchStory || !cursor.hasMouse()) {
          if (touchStory || !cursor.awaitingReentry()) moveProgress = wanted;
          lastDragFrame = undefined;
        } else if (arrived) {
          const now = performance.now();
          // Bound catch-up after a fast scroll or a suspended frame.
          const step = Math.min(50, now - (lastDragFrame ?? now)) / (move.catchUpMs ?? 320);
          moveProgress += clamp(wanted - moveProgress, -step, step);
          lastDragFrame = now;
          if (pendingMove) redraw();
        } else {
          lastDragFrame = undefined;
        }
      } else {
        if (!manual) moveProgress = wanted;
        lastDragFrame = undefined;
      }
    }
    if (!transition) previousChapter = index;

    function dragAmount(id) {
      const step = chapterIndices.get(id);
      return index === step ? reveal(moveProgress, 0, 1) : Number(index > step);
    }
    function demonstrate(id, start, end, touchStart = start, touchEnd = end) {
      const step = chapterIndices.get(id);
      if (index !== step) return Number(index > step);
      return touchStory ? reveal(beat, touchStart, touchEnd) : reveal(beat, start, end);
    }
    function prepare(id) {
      const step = chapterIndices.get(id);
      if (index >= step) return 1;
      return !motion.matches && index === step - 1 ? reveal(leaving, .12, .9) : 0;
    }

    const naming = chapter.id === 'begin';
    const numbering = chapter.id === 'values';
    const named = namedColorAt(naming || numbering ? beat : 1, !naming, motion.matches);
    const labelRoll = numbering ? (motion.matches ? 1 : reveal(beat, 0, .085)) : 1;
    const ring = demonstrate('hue', .02, .12, 0, .12);
    const depth = prepare('lightness');
    const showPair = prepare('pair');
    const pairChapter = chapterIndices.get('pair');
    let pairBeat = index < pairChapter ? 0 : index === pairChapter ? beat : 1;
    // The third-color comparison uses the close pair. Mobile interpolates
    // directly to this pose from the last visible pair.
    if (touchStory && index > pairChapter && index <= questionIndex) pairBeat = 2 / (examples.length - 1);
    const pairKey = pairBeat + '/' + index;
    if (!pairChosen && lastPairKey !== pairKey) {
      lastPairKey = pairKey;
      const place = pairBeat * (examples.length - 1);
      const first = Math.floor(place), second = Math.min(examples.length - 1, first + 1);
      const mix = motion.matches ? Number(place % 1 >= .7) : reveal(place % 1, .46, .95);
      for (let i = 0; i < pair.length; i++) {
        setPairColor(i, examples[first][i].map((v, channel) => lerp(v, examples[second][i][channel], mix)));
      }
    }
    const third = chapter.id === 'third';
    if (!third && !transition) mobileThirdReady = false;
    else if (touchStory && beat >= .10) mobileThirdReady = true;
    const thirdEntrance = touchStory && mobileThirdReady ? 1 : reveal(beat, 0, .10);
    const thirdPresence = third ? thirdEntrance * (1 - reveal(leaving, .1, .85)) : 0;
    const path = demonstrate('linear', .23, .62, 0, .94);
    const firstBend = dragAmount('path');
    const lastBend = dragAmount('handles');
    const handles = chapter.id === 'path' && moveProgress > 0 ? 1 : demonstrate('path', .16, .29, 0, .14);
    const onDisk = index >= chapterIndices.get('saturation');
    const grid = demonstrate('saturation', .04, .22, 0, .19);
    const routeBeat = index < routesChapter ? 0 : index === routesChapter ? beat : 1;
    const step = (start, end) => motion.matches ? Number(routeBeat >= end) : reveal(routeBeat, start, end);
    const automaticRoutes = touchStory && !motion.matches;
    updateRoutes(playComparison);
    // Carry the exact visible shape into RGB, even halfway through a bend.
    // On a direct link past the comparison use the last desktop example.
    const route = automaticRoutes
      ? heldRoute ?? (index > routesChapter ? 2 : 0)
      : step(.26, .40) + step(.59, .73);
    const routeWeight = automaticRoutes ? prepare('routes') : 1;
    const controlsVisible = handles > 0;
    const bends = [firstBend, lastBend, controlsVisible, route, routeWeight];
    if (bends.some((value, i) => value !== previousBends[i])) {
      const routeTargets = targets.map((target, i) =>
        customHandles.has(i) ? target : routeHandle(pair, target, i, route, routeWeight));
      activeControls = bendControls(pair, routeTargets,
        customHandles.has(0) && handles > 0 ? 1 : firstBend,
        customHandles.has(1) && handles > 0 ? 1 : lastBend);
      activeFreeHandles = controlsVisible ? [...freeHandles] : [null, null, null, null];
      previousBends = bends;
    }
    const hueTurn = dragAmount('hue');
    const inward = dragAmount('saturation');
    const lift = dragAmount('lightness');
    const rise = Math.sin(2 * Math.PI * lift);
    const sideView = motion.matches ? 0 : reveal(lift, 0, .24) * (1 - reveal(lift, .74, 1));
    const coords = [lerp(named.hue + hueTurn * 360, hue + 360, depth), 100 * (1 - inward) + sat * depth, 50 + rise * 28 + (light - 50) * depth];
    const single = spaces.hsl.color(coords);
    const marker = single.map((v, i) => lerp(v, pair[0][i], showPair));
    let readout = naming ? named.name
      : !grid ? 'Hue ' + (Math.round(coords[0]) % 360)
      : !depth ? (inward === 1 ? 'Gray · 0% saturation' : 'S ' + Math.round(coords[1]) + '%')
      : !showPair ? 'L ' + Math.round(coords[2]) + '%' : '';
    const volumeInteractive = depth > 0.65;
    const onWheel = touchStory && chapter.id === 'hue' && ring === 1;
    let markerCoords = coords;
    if (singleColor && showPair < 1 && (onDisk || onWheel)) {
      const chosen = [...singleColor];
      if (!manual && chapter.id === 'saturation') chosen[1] *= 1 - inward;
      if (!volumeInteractive) chosen[2] = 50;
      else if (!manual && chapter.id === 'lightness') chosen[2] = clamp(chosen[2] + rise * 28, 0, 100);
      markerCoords = chosen;
      const rgb = spaces.hsl.color(chosen);
      const blend = selected === 0 ? 0 : showPair;
      rgb.forEach((value, i) => { marker[i] = lerp(value, pair[0][i], blend); });
      if (readout) readout = onWheel ? 'Hue ' + Math.round(chosen[0]) % 360 : volumeInteractive ? 'L ' + Math.round(chosen[2]) + '%' : 'S ' + Math.round(chosen[1]) + '%';
    }
    const cubeFocus = prepare('rgb-red');
    const rgbChapter = cubeFocus === 1;
    const finalChapter = chapter.id === 'studio';
    const endpointReveal = demonstrate('rgb-pair', .10, .31, 0, .32);
    const rgbPath = demonstrate('rgb-pair', .41, .81, .32, 1);
    const paletteCount = demonstrate('handles', .72, .8, .94, .96) === 1 && lastBend === 1 ? 5 : demonstrate('linear', .61, .69, .93, .96) === 1 ? 3 : 2;
    const modelReveal = rgbChapter ? endpointReveal : 1 - cubeFocus;
    const axisReveal = rgbChapter ? 1 : modelReveal;
    const curveReveal = rgbChapter ? rgbPath : 1 - cubeFocus;
    const cubeConstruction = rgbChapter && endpointReveal < 1 ? {
      channels: ['rgb-red', 'rgb-green', 'rgb-blue'].map(id => demonstrate(id, .10, .82, 0, 1)),
      opacity: 1 - endpointReveal,
    } : null;
    root.toggleAttribute('data-story-pair', chapter.id === 'pair');
    skip.inert = finalChapter && !mobileLayout.matches;
    skip.parentElement.hidden = finalChapter && !mobileLayout.matches;
    const finalIndex = chapterIndices.get('studio');
    const compactFinal = index >= finalIndex - 1 ? 1
      : index === finalIndex - 2 ? reveal(leaving, 0, 1) : 0;
    const pairFrame = index === pairChapter ? 1 - reveal(leaving, 0, 1)
      : index === pairChapter - 1 ? reveal(leaving, 0, 1) : 0;
    const thirdIndex = chapterIndices.get('third');
    const thirdFrame = index === thirdIndex ? 1 - reveal(leaving, 0, 1)
      : index === thirdIndex - 1 ? reveal(leaving, 0, 1) : 0;
    root.style.setProperty('--studio-reveal', String(unlock));
    const compactThird = mobileLayout.matches && window.innerWidth <= 380 && window.innerHeight <= 600;
    const storyHeight = mobileLayout.matches
      ? lerp(lerp(rgbChapter ? 46 : 60, 36, pairFrame), 45, compactThird ? thirdFrame : 0)
      : chapter.id === 'pair' ? 36 : rgbChapter ? 46 : 60;
    root.style.setProperty('--guide-plot-top', (5 * (1 - unlock)) + '%');
    main.inert = showPair < 1 || Boolean(exitFrame);
    palette.inert = main.inert;
    const flatAxisDrag = (onWheel && dragging?.axis?.index === 0) ||
      (chapter.id === 'saturation' && dragging?.axis?.index === 1);
    if (!transition && selected !== null && ((!volumeInteractive && !flatAxisDrag) ||
      (selected === 3 && showPair < 1) ||
      (selected > 0 && selected < 3 && handles < 1))) {
      selected = hoverAxis = null;
      if (dragging?.axis) {
        const { pointer } = dragging;
        dragging = null;
        if (interaction.hasPointerCapture(pointer)) interaction.releasePointerCapture(pointer);
      }
    }
    if (motion.matches && cursor.isDemonstrating()) cursor.follow();
    const touchingPoint = demo && cursor.hasArrived(demo.id);
    const stillAxis = motion.matches && !manual && ['saturation', 'lightness'].includes(chapter.id)
      ? move.axis : null;
    const guideAxis = demo?.axis ?? stillAxis;
    const guiding = touchingPoint || ((demo?.axis === 1 || demo?.axis === 2) && !cursor.hasMouse() && !cursor.awaitingReentry());
    // Gray loses its hue on conversion to RGB. Keep the demonstrated radius at the center.
    // Keep the original HSL coordinates at gray, black and white, where
    // converting the visible RGB color back to HSL loses information.
    const touchAxis = touchStory ? move?.axis ?? null : null;
    let guideCoords;
    if (touchAxis !== null) guideCoords = [markerCoords[0] % 360, ...markerCoords.slice(1)];
    else if (guideAxis === 1) guideCoords = [singleColor?.[0] ?? coords[0], ...spaces.hsl.coords(marker).slice(1)];
    const simulatedPress = guiding && demo.pressed
      ? { hit: { i: demo.index }, axis: guideAxis == null ? null : { index: guideAxis } }
      : null;
    const pointDrag = dragging ?? simulatedPress;
    view = {
      space: rgbChapter ? 'rgb' : 'hsl', unlock,
      camera: {
        yaw: lerp(lerp(-1.2, spaces.hsl.camera.yaw, depth), cubeCamera.yaw, cubeFocus) + yawOffset * depth,
        pitch: clamp(lerp(lerp(Math.PI/2, spaces.hsl.camera.pitch, depth) - .48 * sideView, cubeCamera.pitch, cubeFocus) + pitchOffset * depth, -1.5, Math.PI/2),
        roll: -.17 * sideView,
      },
      zoomFactor: lerp(1.65, 1, depth) * lerp(1, .74, questionFocus) * (mobileLayout.matches ? lerp(1, rgbChapter ? 1.32 : 1.5 + .15 * pairFrame, depth) : 1) *
        (mobileLayout.matches && window.innerWidth <= 380 && window.innerHeight <= 600 ? lerp(1, .7, compactFinal) : 1),
      count: rgbChapter && rgbPath < 1 ? 2 : paletteCount,
      marker, markerOpacity: modelReveal, markerScale: named.scale, markerFocus: named.focus * (1 - ring),
      discreteColor: naming || numbering, showingColorName: naming, labelReveal: named.labelReveal,
      outgoingLabel: labelRoll < 1 ? named.name : null, labelRoll,
      readout: touchAxis !== null || guideAxis != null || chapter.id === 'hue' || (selected === null && !pointDrag?.axis) ? readout : '',
      pair: showPair * modelReveal, path: path * curveReveal, handles: handles * curveReveal, controls: activeControls, freeHandles: activeFreeHandles,
      thirdCandidate: thirdPresence > 0 ? { phase: beat, opacity: thirdPresence } : null,
      cubeConstruction, volume: depth, referenceOpacity: modelReveal * grid * lerp(1, .35, questionFocus),
      axisOpacity: axisReveal * ring * lerp(1, .23, questionFocus),
      axisMode: depth ? 'all' : 'hue',
      labelOpacity: axisReveal * depth * (1 - questionFocus),
      interactive: onWheel || (onDisk && grid > 0 && (touchStory ? !questionFocus && modelReveal === 1 : rgbChapter || modelReveal === 1)), volumeInteractive, editEndpoint, demo,
      selected: guideAxis != null ? 0 : selected,
      guideAxis, guideCoords, touchAxis,
      hoverAxis: (guiding || stillAxis !== null) && guideAxis != null ? guideAxis : hoverAxis,
      hoverHandle: hoverHandle ?? (touchingPoint && demo.hovering && guideAxis == null ? demo.index : null),
      pointDrag, pairFrame, thirdFrame, storyHeight, showPair, questionFocus,
    };
    if (transition && swipeSource) {
      view = blendMobileView(swipeSource, view, transition.progress);
    }
    if (touchStory && (transition || chapter.id === 'pair')) {
      const [paper, , , ink] = view.controls;
      panel.style.setProperty('--mark-paper', hex(paper));
      panel.style.setProperty('--mark-ink', hex(ink));
    }
    canvas.style.setProperty('--question-blur', view.questionFocus ? `blur(${3 * view.questionFocus}px)` : 'none');
    root.toggleAttribute('data-story-rgb-chapter', view.space === 'rgb');
    root.toggleAttribute('data-story-third', Boolean(view.thirdCandidate?.opacity));
    root.style.setProperty('--third-presence', String(view.thirdCandidate?.opacity ?? 0));
    root.style.setProperty('--story-pair-frame', String(view.pairFrame));
    root.style.setProperty('--story-third-frame', String(view.thirdFrame));
    root.style.setProperty('--guide-plot-height', lerp(view.storyHeight, 100, unlock) + '%');
    root.style.setProperty('--show-palette', String(view.showPair));
    present(view);
  }

  function schedule() {
    if (!pending) pending = requestAnimationFrame(sync);
  }
  function takeControl() {
    manualChapter = previousChapter;
    lastDragFrame = undefined;
    cursor.follow();
  }

  function setPairColor(index, rgb) {
    if (rgb.every((value, channel) => Math.abs(value - pair[index][channel]) < 1e-8)) return;
    pair[index] = rgb;
    if (!customHandles.has(index)) targets[index] = moveHandle(controls[index * 3], controls[index + 1], rgb);
    editedPair = pair.some((color, i) => color.some((value, channel) => Math.abs(value - controls[i * 3][channel]) >= 1e-8));
    panel.style.setProperty(index === 0 ? '--mark-paper' : '--mark-ink', hex(rgb));
    previousBends = [];
  }

  function editEndpoint(index, rgb) {
    takeControl();
    pairChosen = true;
    setPairColor(index, rgb);
    previousProgress = -1;
    sync();
  }

  function redraw() {
    previousProgress = -1;
    schedule();
  }

  function locate(event) {
    const rect = canvas.getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top];
  }

  function handleAt(x, y, radius) {
    return drawing.handles.findLast(handle =>
      (handle.i === 0 ? view.markerOpacity === 1 : handle.i === 3 ? view.pair === 1 : view.handles === 1) &&
      Math.hypot(x - handle.x, y - handle.y) < radius);
  }

  function targetAt(x, y, touch, guides = drawing.guides) {
    const hit = handleAt(x, y, touch ? 22 : 13);
    if (touch && view.touchAxis != null) {
      return { hit, axis: null };
    }
    const axis = guideAt(x, y, touch, guides, touch && snaps() ? 22 : undefined);
    const useAxis = axis && (!hit || Math.hypot(x - axis.x, y - axis.y) < Math.hypot(x - hit.x, y - hit.y));
    return useAxis ? { axis, hit: null } : { axis: null, hit };
  }

  const isEndpoint = index => index === 0 || index === 3;

  function coordsAt(index) {
    const space = spaces[view.space];
    const native = view.freeHandles[index];
    if (native?.space === view.space) return space.unproject(native.position);
    return space.coords(index === 0 ? view.marker : view.controls[index]);
  }

  function updateSlice(held) {
    if (!view?.volumeInteractive || !dragging?.hit || dragging.axis ||
      !isEndpoint(dragging.hit.i) || held === Boolean(dragging.slice)) return;
    setEndpointSlice(dragging, spaces[view.space].position(coordsAt(dragging.hit.i)), drawing.frontDepth, held);
    redraw();
  }

  function moveColor(handle, x, y, transform, drag) {
    const space = spaces[view.space];
    const endpoint = isEndpoint(handle.i);
    const position = view.volumeInteractive && drag
      ? moveProjectedPoint(drag, space, [x, y], endpoint)
      : transform.atDepth(x, y, handle.z);
    if (!view.volumeInteractive) position[1] = 0;
    setColor(handle.i, space.unproject(position), endpoint ? null : position);
  }

  function setColor(index, coords, position = null) {
    if (view.pair < 1) {
      singleColor = [coords[0], chapters[previousChapter].id === 'hue' ? 100 : clamp(coords[1], 0, 100), clamp(coords[2], 0, 100)];
    } else if (isEndpoint(index)) {
      editEndpoint(index === 0 ? 0 : 1, editableColor(spaces[view.space], coords).rgb);
    } else {
      targets[index - 1] = editableColor(spaces[view.space], coords).rgb;
      freeHandles[index] = position && !isEditablePosition(spaces[view.space], position) ? { space: view.space, position } : null;
      customHandles.add(index - 1);
      previousBends = [];
    }
    redraw();
  }

  function turn(dx, dy) {
    yawOffset += dx * .009;
    pitchOffset = clamp(pitchOffset + dy * .009, -2, .8);
    redraw();
  }

  interaction.addEventListener('pointerdown', event => {
    if (event.button !== 0 || dragging || !drawing || !view.interactive) return;
    const [x, y] = locate(event);
    const touch = event.pointerType === 'touch';
    const { hit, axis: guide } = targetAt(x, y, touch);
    if (touch && mobileLayout.matches && !hit && !guide) return;
    const axis = touch && hit && view.touchAxis != null ? { index: view.touchAxis } : guide;
    takeControl();
    const handle = guide ? drawing.handles.find(item => item.i === view.selected)
      : hit ?? (!view.volumeInteractive ? drawing.handles.find(item => item.i === 0) : null);
    interaction.setPointerCapture(event.pointerId);
    interaction.dataset.pointerFocus = '';
    interaction.focus({ preventScroll: true });
    dragging = {
      pointer: event.pointerId, touch,
      hit: hit || axis || !handle ? handle : { ...handle, x, y },
      last: [x, y], origin: [x, y], moved: false,
      transform: drawing.transform, depth: handle?.z, projectBoundary: drawing.projectBoundary,
      before: {
        pair: [...pair], targets: [...targets], freeHandles: [...freeHandles],
        customHandles: [...customHandles], singleColor, editedPair, pairChosen, yawOffset, pitchOffset,
      },
    };
    if (snaps() && handle && !view.volumeInteractive && !axis) singleColor = view.guideCoords ?? spaces.hsl.coords(view.marker);
    if (handle && (view.volumeInteractive || axis)) {
      if (handle.i === 0 && view.pair < 1) singleColor = view.guideCoords ?? spaces[view.space].coords(view.marker);
      selected = handle.i;
      if (view.pair === 1) selectPoint(handle.i);
    }
    if (axis) {
      dragging.axis = axis;
      dragging.coords = view.guideCoords ?? coordsAt(handle.i);
      dragging.value = dragging.coords[axis.index];
      dragging.track = channelTrack(spaces[view.space], dragging.coords, axis.index, drawing.transform.project, !isEndpoint(handle.i));
    } else if (!hit && handle) {
      moveColor(handle, x, y, drawing.transform);
    }
    updateSlice(event.shiftKey);
    hoverHandle = hoverAxis = null;
    if (!touch) interaction.style.setProperty('--plot-cursor', plotCursor(handle, guide, 'grabbing'));
    redraw();
  }, options);
  interaction.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch' && mobileLayout.matches && !dragging) return;
    if (!drawing || !view.interactive) return;
    const [x, y] = locate(event);
    if (!dragging) {
      const { hit, axis } = targetAt(x, y, false);
      interaction.style.setProperty('--plot-cursor', plotCursor(hit, axis, view.volumeInteractive ? 'grab' : 'crosshair'));
      const nextHandle = hit?.i ?? null;
      const nextAxis = axis?.index ?? null;
      if (nextHandle !== hoverHandle || nextAxis !== hoverAxis) {
        hoverHandle = nextHandle;
        hoverAxis = nextAxis;
        redraw();
      }
      return;
    }
    if (dragging.pointer !== event.pointerId) return;
    updateSlice(event.shiftKey);
    const { hit, axis, transform, origin, last } = dragging;
    if (!dragging.moved && Math.hypot(x - origin[0], y - origin[1]) < (hit ? 1 : 3)) return;
    dragging.moved = true;
    const target = hit ? [hit.x + x - origin[0], hit.y + y - origin[1]] : null;
    if (axis) {
      const index = axis.index;
      const coords = [...dragging.coords];
      dragging.value = trackValueAt(dragging.track, target,
        dragging.value, spaces[view.space].channels[index]);
      coords[index] = dragging.value;
      interaction.style.setProperty('--plot-cursor', trackCursor(dragging.track, dragging.value));
      setColor(hit.i, coords, dragging.track.free ? spaces[view.space].position(coords) : null);
    } else if (hit) {
      moveColor(hit, ...target, transform, dragging);
    } else {
      turn(x - last[0], y - last[1]);
    }
    dragging.last = [x, y];
  }, options);

  function cancelDrag() {
    const { before, pointer } = dragging;
    dragging = null;
    if (interaction.hasPointerCapture(pointer)) interaction.releasePointerCapture(pointer);
    pair.splice(0, pair.length, ...before.pair);
    targets.splice(0, targets.length, ...before.targets);
    freeHandles.splice(0, freeHandles.length, ...before.freeHandles);
    customHandles.clear();
    for (const index of before.customHandles) customHandles.add(index);
    ({ singleColor, editedPair, pairChosen, yawOffset, pitchOffset } = before);
    panel.style.setProperty('--mark-paper', hex(pair[0]));
    panel.style.setProperty('--mark-ink', hex(pair[1]));
    previousBends = [];
    hoverHandle = hoverAxis = null;
    interaction.style.setProperty('--plot-cursor', view.volumeInteractive ? 'grab' : 'crosshair');
    redraw();
  }

  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture', 'pointerleave']) {
    interaction.addEventListener(name, event => {
      if (name === 'pointerleave' && dragging) return;
      if (!dragging && name !== 'pointerleave') return;
      if (dragging && event.pointerId !== dragging.pointer) return;
      if (name === 'pointercancel' || name === 'lostpointercapture') return cancelDrag();
      if (name === 'pointerup' && dragging && (view.touchAxis != null || (!dragging.hit && !dragging.moved))) selected = null;
      dragging = null;
      hoverHandle = hoverAxis = null;
      const background = view.volumeInteractive ? 'grab' : 'crosshair';
      if (name === 'pointerup' && event.pointerType !== 'touch' && drawing) {
        const color = selected === 0 ? view.marker : view.controls[selected];
        const guides = color ? channelGuides(spaces[view.space], color, drawing.transform.project, coordsAt(selected)) : [];
        const { hit, axis } = targetAt(...locate(event), false, guides);
        hoverHandle = hit?.i ?? null;
        hoverAxis = axis?.index ?? null;
        interaction.style.setProperty('--plot-cursor', plotCursor(hit, axis, background));
      } else {
        interaction.style.setProperty('--plot-cursor', background);
      }
      redraw();
    }, options);
  }
  interaction.addEventListener('blur', () => { delete interaction.dataset.pointerFocus; }, options);
  interaction.addEventListener('keydown', event => {
    delete interaction.dataset.pointerFocus;
    const directions = { ArrowLeft: [-7, 0], ArrowRight: [7, 0], ArrowUp: [0, -7], ArrowDown: [0, 7] };
    if (event.key === 'Escape' && dragging) {
      event.preventDefault();
      return cancelDrag();
    }
    if (event.key === 'Escape' && selected !== null) {
      selected = hoverHandle = hoverAxis = null;
      redraw();
      return;
    }
    const delta = directions[event.key];
    if (!delta || !drawing) return;
    event.preventDefault();
    takeControl();
    const [dx, dy] = delta;
    if (view.volumeInteractive && (event.shiftKey || view.markerOpacity < 1)) turn(dx, dy);
    else {
      const handle = drawing.handles.find(item => item.i === (selected ?? 0));
      moveColor(handle, handle.x + dx, handle.y + dy, drawing.transform);
    }
  }, options);
  window.addEventListener('keydown', event => {
    if (event.key === 'Shift') updateSlice(true);
  }, options);
  window.addEventListener('keyup', event => {
    if (event.key === 'Shift') updateSlice(false);
  }, options);
  function scrollFromOverlay(event) {
    if (event.ctrlKey) return;
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroll.clientHeight : 1;
    if (!dragging) scroll.scrollTop += event.deltaY * unit;
  }
  // Fixed captions sit outside the browser's native scroll chain. Keep wheel
  // forwarding on the frames so the rest of the story still scrolls natively.
  function scrollFromCaption(event) {
    if (scroll.hasAttribute('data-caption-layout')) scrollFromOverlay(event);
  }
  for (const chapter of chapters) {
    chapter.firstElementChild.addEventListener('wheel', scrollFromCaption, { ...options, passive: false });
  }

  // Only an active plot drag needs to intercept wheel input.
  function holdScroll(event) {
    if (dragging && !event.ctrlKey) event.preventDefault();
  }
  interaction.addEventListener('gotpointercapture', () => {
    interaction.addEventListener('wheel', holdScroll, { ...options, passive: false });
  }, options);
  interaction.addEventListener('lostpointercapture', () => {
    interaction.removeEventListener('wheel', holdScroll);
  }, options);
  skip.addEventListener('wheel', scrollFromOverlay, { ...options, passive: false });

  function cursorTarget(demo) {
    const handle = drawing.handles.find(item => item.i === demo.index);
    // Read the projected handle once per plot render. Only the canvas bounds
    // need to be sampled again as the opening animation moves the whole plot.
    const project = drawing.transform.project;
    const guide = demo.axis == null ? null : drawing.guides.find(item => item.index === demo.axis)
      ?? channelGuides(spaces.hsl, view.marker, project, view.guideCoords).find(item => item.index === demo.axis);
    let { x, y } = guide ?? handle;
    if ((demo.axis === 1 || demo.axis === 2) && guide) {
      // Resting handles can switch sides halfway along a rail. Keep the grab offset during the drag.
      if (!view.pointDrag || grabOffset?.axis !== demo.axis) grabOffset = { axis: demo.axis, amount: guide.amount };
      const coords = [...(view.guideCoords ?? spaces.hsl.coords(view.marker))];
      coords[demo.axis] += grabOffset.amount;
      [x, y] = project(spaces.hsl.position(coords));
    }
    return {
      shape: plotCursor(handle, guide),
      id: demo.id,
      point() {
        const rect = canvas.getBoundingClientRect();
        return [rect.left + x * rect.width / canvas.clientWidth, rect.top + y * rect.height / canvas.clientHeight];
      },
      onContactChange: redraw,
    };
  }

  function sizeTextFrames() {
    if (panel.hidden) return;
    scroll.style.setProperty('--caption-width', scroll.clientWidth + 'px');
    scroll.toggleAttribute('data-caption-layout', !snaps());
    scroll.toggleAttribute('data-touch-story', snaps());
    if (snaps()) {
      captionStops = [];
      for (const chapter of chapters) {
        chapter.firstElementChild.style.translate = '';
        chapter.firstElementChild.style.top = '';
      }
      redraw();
      return;
    }
    const viewport = scroll.clientHeight;
    const sizes = chapters.map(chapter => {
      const frame = chapter.firstElementChild;
      const height = frame.offsetHeight;
      return { chapter, frame, height, reading: Math.max(0, height - viewport) };
    });
    for (const { chapter, frame, height, reading } of sizes) {
      chapter.style.setProperty('--caption-height', height + 'px');
      frame.style.top = -reading + 'px';
    }
    captionStops = sizes.map(({ chapter, frame, height, reading }) => ({
      frame, height, start: chapter.offsetTop + reading,
      end: chapter.offsetTop + chapter.offsetHeight - viewport,
    }));
    redraw();
  }

  scroll.addEventListener('focusin', event => {
    if (!event.target.matches('a, button, input, select, textarea')) return;
    const chapter = event.target.closest('section');
    if (!chapters.includes(chapter)) return;
    const rect = event.target.getBoundingClientRect();
    if (rect.bottom <= 0 || rect.top >= scroll.clientHeight) scroll.scrollTop = chapter.offsetTop;
  }, options);
  const reminder = document.querySelector('#story-scroll-reminder');
  function placeReminder() {
    const copy = chapters[previousChapter]?.querySelector('.essay-frame > div');
    if (!snaps() || !copy) {
      reminder.removeAttribute('data-placement');
      reminder.removeAttribute('data-compact');
      return;
    }
    const caption = copy.getBoundingClientRect();
    const landscape = innerWidth > innerHeight && innerHeight <= 540;
    const below = view?.showPair && !landscape ? palette.querySelector('#swatches') : skip;
    const bottom = below.getBoundingClientRect().top;
    const gap = bottom - caption.bottom;
    // On very short screens keep the hand clear of the text and swatches.
    reminder.dataset.placement = gap >= 32 ? 'gap' : 'footer';
    reminder.toggleAttribute('data-compact', gap >= 32 && gap < 46);
    reminder.style.setProperty('--cue-x', (landscape ? caption.left + caption.width / 2 : innerWidth / 2) + 'px');
    reminder.style.setProperty('--cue-y', (caption.bottom + bottom) / 2 + 'px');
  }
  let idleTimer;
  function clearReminder() {
    clearTimeout(idleTimer);
    delete reminder.dataset.visible;
  }
  function armReminder(event) {
    clearTimeout(idleTimer);
    if (reminder.hasAttribute('data-visible') || document.hidden || event?.buttons) return;
    idleTimer = setTimeout(() => {
      if (!dragging && holdSource === undefined && !panel.hidden && !panel.inert &&
          !root.hasAttribute('data-entry-scroll') && !root.hasAttribute('data-welcome') &&
          scroll.scrollTop < scroll.scrollHeight - scroll.clientHeight - 1) {
        placeReminder();
        reminder.dataset.visible = '';
      }
    }, 5000);
  }
  for (const type of ['pointermove', 'pointerdown', 'pointerup', 'pointercancel', 'keydown', 'focus']) {
    window.addEventListener(type, armReminder, options);
  }
  window.addEventListener('blur', clearReminder, options);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      pauseRoutes();
      return clearReminder();
    }
    armReminder();
    if (snaps()) redraw();
  }, options);
  scroll.addEventListener('scroll', () => {
    clearReminder();
    armReminder();
  }, { ...options, passive: true });
  events.signal.addEventListener('abort', clearReminder, { once: true });
  armReminder();
  scroll.addEventListener('scroll', schedule, { ...options, passive: true });
  bindChapterSwipes(scroll, () => snaps() && !dragging && !panel.inert, motion, events.signal);
  const textResize = new ResizeObserver(() => {
    sizeTextFrames();
    if (reminder.hasAttribute('data-visible')) placeReminder();
  });
  for (const chapter of chapters) textResize.observe(chapter.firstElementChild);
  events.signal.addEventListener('abort', () => textResize.disconnect(), { once: true });
  window.addEventListener('resize', sizeTextFrames, options);
  for (const media of [motion, mobileLayout, touchInput]) {
    media.addEventListener('change', sizeTextFrames, options);
  }
  document.fonts.ready.then(() => {
    if (!events.signal.aborted) sizeTextFrames();
  });
  window.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'mouse' || !cursor.isDemonstrating()) return;
    takeControl();
    redraw();
  }, { ...options, capture: true });
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      cancelSkip();
      if (cursor.isDemonstrating()) {
        event.preventDefault();
        takeControl();
        redraw();
      }
      return;
    }
    if (event.key !== ' ' && event.code !== 'Space') return;
    if (skip.hasAttribute('data-open') || skip.inert || panel.hidden || event.isComposing || event.metaKey || event.ctrlKey || event.altKey ||
        event.target.closest?.('input, select, textarea, [contenteditable]')) return;
    event.preventDefault();
    if (!event.repeat) startSkip('space');
  }, options);
  window.addEventListener('keyup', event => {
    if (event.key === ' ' || event.code === 'Space') cancelSkip('space');
  }, options);
  function interruptInput() {
    cancelSkip();
    if (dragging) cancelDrag();
  }
  window.addEventListener('blur', interruptInput, options);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) interruptInput();
  }, options);
  skip.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch' || event.button !== 0 || skip.hasAttribute('data-open')) return;
    skip.setPointerCapture(event.pointerId);
    startSkip(event.pointerId);
  }, options);
  skip.addEventListener('pointermove', event => {
    const bounds = skip.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) cancelSkip(event.pointerId);
  }, options);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    skip.addEventListener(type, event => cancelSkip(event.pointerId), options);
  }
  skip.addEventListener('contextmenu', event => event.preventDefault(), options);
  // Keyboard and assistive-technology activation also works from the focused control.
  skip.addEventListener('click', event => {
    if ((event.detail === 0 || touchInput.matches) && !skip.hasAttribute('data-open')) skipToPlayground();
  }, options);
  function finishStory() {
    if (exitFrame || panel.hidden) return;
    clearReminder();
    if (motion.matches) return enter(false);
    const swatches = palette.querySelector('#swatches');
    const initialTop = swatches.getBoundingClientRect().top;
    root.style.setProperty('--caption-exit', 0);
    root.style.setProperty('--tool-entry', 0);
    root.style.setProperty('--palette-entry', 0);
    root.style.setProperty('--hint-entry', 0);
    root.style.setProperty('--swatch-offset', '0px');
    root.dataset.storyExit = '';
    const swatchOffset = initialTop - swatches.getBoundingClientRect().top;
    root.style.setProperty('--swatch-offset', swatchOffset + 'px');
    panel.inert = true;
    const start = performance.now();
    function advance(now) {
      const progress = clamp((now - start) / 820);
      unlock = handoffEase(progress, .06, .96);
      root.style.setProperty('--caption-exit', handoffEase(progress, 0, .43));
      root.style.setProperty('--tool-entry', handoffEase(progress, .29, .88));
      root.style.setProperty('--palette-entry', handoffEase(progress, .39, .96));
      root.style.setProperty('--hint-entry', handoffEase(progress, .49, 1));
      root.style.setProperty('--swatch-offset', swatchOffset * (1 - unlock) + 'px');
      previousProgress = -1;
      sync();
      if (progress < 1) exitFrame = requestAnimationFrame(advance);
      else enter(false);
    }
    exitFrame = requestAnimationFrame(advance);
  }
  bindStoryFinish(scroll, document.querySelector('#finish-story'), holdDuration, finishStory,
    () => panel.hidden || panel.inert || Boolean(exitFrame || dragging?.hit), events.signal);
  scroll.addEventListener('click', event => {
    const link = event.target.closest('a[href^="#"]');
    const chapter = link && chapters[chapterIndices.get(link.hash.slice(1))];
    if (!chapter || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    history.pushState(null, '', link.hash);
    const heading = chapter.querySelector('h2');
    if (event.detail === 0 && heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
    scroll.scrollTo({ top: chapter.offsetTop, behavior: motion.matches ? 'instant' : 'smooth' });
  }, options);
  window.addEventListener('popstate', () => {
    const chapter = chapters[chapterIndices.get(location.hash.slice(1)) ?? 0];
    if (chapter) scroll.scrollTo({ top: chapter.offsetTop, behavior: 'instant' });
  }, options);

  // A direct chapter link opens at its starting state.
  const anchor = chapters.find(chapter => '#' + chapter.id === chapterHash);
  sizeTextFrames();
  scroll.scrollTop = anchor?.offsetTop ?? 0;
  sync();
  return { positionPlot, sizeTextFrames, skipToPlayground, cancelSkip };

  function positionPlot(layout) {
    drawing = layout;
    const demo = manualChapter === previousChapter || dragging ? null : view?.demo;
    const handle = demo && !panel.hidden ? layout?.handles.find(handle => handle.i === demo.index) : null;
    if (!handle || !view.pointDrag) grabOffset = undefined;
    cursor.update(handle ? cursorTarget(demo) : null);
    interaction.hidden = !view?.interactive || !layout;
    if (interaction.hidden) {
      if (interaction.childElementCount) interaction.replaceChildren();
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const [cx, cy] = layout.transform.project([0, 0, 0]);
    const [px, py] = layout.transform.project([1, 0, 0]);
    const [zx, zy] = layout.transform.project([0, 0, 1]);
    const halfWidth = Math.hypot(px - cx, zx - cx) + 24;
    const halfHeight = Math.hypot(py - cy, zy - cy) + (view.volume ? halfWidth * view.volume : 24);
    const narrow = innerWidth <= 760;
    const left = Math.max(rect.left + cx - halfWidth, narrow ? 0 : Math.min(innerWidth * .24, 340) + Math.max(22, innerWidth * .03));
    const top = Math.max(65, rect.top + cy - halfHeight);
    const bottom = Math.min(rect.top + cy + halfHeight, innerHeight * (narrow ? (root.hasAttribute('data-story-pair') ? .39 : .54) : .8));
    Object.assign(interaction.style, {
      left: left + 'px', top: top + 'px',
      width: Math.max(0, Math.min(innerWidth, rect.left + cx + halfWidth) - left) + 'px',
      height: Math.max(0, bottom - top) + 'px',
    });
    // Browsers decide touch-action before pointerdown. Only the visible
    // handles reserve a drag. Everything between them remains scrollable.
    if (!snaps() && !interaction.childElementCount) return;
    const spots = snaps() ? [
      ...layout.handles.filter(h => handleAt(h.x, h.y, 1) === h),
      ...(view.touchAxis == null ? layout.guides ?? [] : []),
    ] : [];
    while (interaction.childElementCount > spots.length) interaction.lastElementChild.remove();
    spots.forEach(({ x, y }, i) => {
      const spot = interaction.children[i] ?? interaction.appendChild(document.createElement('span'));
      spot.style.transform = 'translate(' + (rect.left + x - left) + 'px,' + (rect.top + y - top) + 'px)';
    });
  }
}
