import { createPaletteMark } from './palette-mark.mjs?v=tab-icon';
import { noticeEnterDuration, setNoticeText, updateNotice } from './notice-motion.mjs';
import { bindPaletteExports, paletteHash, paletteLink, readSharedPalette } from './palette-export.mjs?v=chapters';
import {
  clamp,
  editableColor,
  fromHex,
  hex,
  isEditablePosition,
  lerp,
  palettePositions,
  presets,
  samplePaletteCurve,
  spaces,
  channelGuides,
  channelTrack,
  trackValueAt,
} from './model.mjs?v=no-hue-badge';
import { homeCamera, moveProjectedPoint, orbit, setEndpointSlice } from './camera.mjs?v=curve-routes';
import { drawPlot, endpointGrowth, guideAt } from './plot.mjs?v=touch-rails';

import { heroCurvePoints, prefixControls } from './hero-curve.mjs?v=first-morph';
import { mobileLayout, reachedChapter, reveal, startEssay } from './story.mjs?v=touch-rails';
import { plotCursor, trackCursor } from './interaction-cursor.mjs';
import { createEndpointEditor } from './endpoint-editor.mjs?v=notice-motion';

const byId = (id) => document.getElementById(id);
const canvas = byId('plot');
const desktopPlotLabel = canvas.getAttribute('aria-label');
const dragHint = byId('drag-hint');
const restingHint = dragHint.textContent;
const orbitHint = byId('orbit-hint');
const hintBar = document.querySelector('.stage-foot');
const paletteActions = document.querySelector('.palette-actions');
const aboutMenu = document.querySelector('.about-menu');
const aboutSummary = aboutMenu.querySelector('summary');
const aboutCard = aboutMenu.querySelector('.about-card');
let aboutCloseTimer;
function closeAbout(immediate = false) {
  if (!aboutMenu.open || aboutMenu.hasAttribute('data-closing')) return;
  if (immediate || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    aboutMenu.open = false;
    return;
  }
  aboutMenu.dataset.closing = '';
  aboutCard.inert = true;
  aboutSummary.setAttribute('aria-expanded', 'false');
  aboutCloseTimer = setTimeout(() => {
    aboutMenu.open = false;
    delete aboutMenu.dataset.closing;
    aboutCard.inert = false;
    aboutSummary.removeAttribute('aria-expanded');
  }, 160);
}
aboutSummary.addEventListener('click', event => {
  event.preventDefault();
  if (aboutMenu.hasAttribute('data-closing')) {
    clearTimeout(aboutCloseTimer);
    delete aboutMenu.dataset.closing;
    aboutCard.inert = false;
    aboutSummary.removeAttribute('aria-expanded');
    return;
  }
  if (aboutMenu.open) return closeAbout();
  document.querySelectorAll('details[name="palette-menu"][open]').forEach(menu => { menu.open = false; });
  aboutMenu.open = true;
});
document.addEventListener('pointerdown', event => {
  if (aboutMenu.open && !aboutMenu.contains(event.target)) closeAbout();
});
document.addEventListener('toggle', event => {
  if (event.target.matches?.('details[name="palette-menu"]') && event.target.open) closeAbout();
}, true);
aboutMenu.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !aboutMenu.open) return;
  event.preventDefault();
  event.stopPropagation();
  closeAbout();
  aboutSummary.focus({ preventScroll: true });
});
const cloudMenu = byId('point-cloud');
const touchInput = matchMedia('(hover: none) and (pointer: coarse)');
function mobileSpaceScale(key) {
  if (!mobileLayout.matches) return 1;
  if (!touchInput.matches) return key === 'rgb' ? 1.16 : 1;
  const compact = window.innerWidth <= 380 && window.innerHeight <= 600;
  // The cylinder is narrow and Lab spreads farther sideways than the cube.
  if (key === 'hsl') return compact ? 1.38 : 1.72;
  if (key === 'lab') return compact ? 1.10 : 1.23;
  return compact ? 1.18 : 1.45;
}
const defaultCamera = { ...homeCamera(), zoom: 0.85 };
const camera = { ...defaultCamera };
let mobileMagnification = 1;
let pinch = null;
const spaceZoom = { rgb: 0.82, hsl: 0.75, lab: 1.15 };
const state = {
  key: 'rgb',
  drawIn: 'rgb',
  controls: [],
  freeHandles: [null, null, null, null],
  selected: null,
  colorCount: 5,
  shift: 0,
  hoverHandle: null,
  hoverSwatch: null,
  hoverAxis: null,
  showBoundary: false,
  cloudMode: cloudMenu.value,
  showSilhouette: true,
  cutaway: true,
};
const miniatures = new Map();
const undo = [],
  redo = [];
let layout = null,
  frame = 0,
  gesture = null;
let paletteSamples = [],
  curveSamples = [];
let gridEmphasis = 0;
let gridStart = 0;
let gridTarget = 0;
let gridStarted = 0;
let visibleDragSlice = null;
let axisEmphasis = 0;
let axisFadeStrength = 0.6;
let axisStart = 0;
let axisTarget = 0;
let axisStarted = 0;
let endpointIndex = null;
let currentGrowth = 0;
let endpointStart = 0;
let endpointTarget = 0;
let endpointStarted = 0;

let presentation = null;
let story;
let closeStoryEntrance;

const isEndpoint = (index) => index === 0 || index === state.controls.length - 1;

function controlCoords(index) {
  const space = spaces[state.key];
  const handle = state.freeHandles[index];
  return handle?.space === state.key
    ? space.unproject(handle.position)
    : space.coords(state.controls[index]);
}

function readPalette() {
  return {
    controls: state.controls.map((color) => [...color]),
    freeHandles: state.freeHandles.slice(),
    drawIn: state.drawIn,
    colorCount: state.colorCount,
    shift: state.shift,
  };
}
function samePalette(a, b) {
  return (
    a.drawIn === b.drawIn &&
    a.colorCount === b.colorCount &&
    a.shift === b.shift &&
    a.controls.every((c, i) => c.every((v, j) => v === b.controls[i][j])) &&
    a.freeHandles.every((handle, i) => {
      const other = b.freeHandles[i];
      return handle === other || (handle && other && handle.space === other.space &&
        handle.position.every((value, axis) => value === other.position[axis]));
    })
  );
}
function historyButtons() {
  byId('undo').disabled = undo.length === 0;
  byId('redo').disabled = redo.length === 0;
}
// Only committed playground states belong in the tab's recovery slot.
// Reuse the shared palette codec so both paths validate the same fields.
const recoveryKey = 'color-coordinates:playground:v1';
let recoveryWarningShown = false;
function savePlayground() {
  if (presentation || document.documentElement.hasAttribute('data-guided')) return;
  try {
    sessionStorage.setItem(recoveryKey, paletteHash(state));
  } catch {
    if (!recoveryWarningShown) setNotice('This tab cannot save edits for refresh. Use Share to keep a copy.');
    recoveryWarningShown = true;
    return;
  }
  // An incoming shared link describes the original palette. After an edit,
  // refresh should recover the edited copy instead of reopening the original.
  if (location.hash.startsWith('#palette=')) history.replaceState(history.state, '', location.pathname + location.search);
}
function checkpoint(before) {
  if (presentation || !before || samePalette(before, readPalette())) return;
  savePlayground();
  undo.push(before);
  if (undo.length > 80) undo.shift();
  redo.length = 0;
  historyButtons();
}
function restore(snapshot) {
  hideDrawingNote();
  state.controls = snapshot.controls.map((c) => [...c]);
  state.freeHandles = snapshot.freeHandles.slice();
  state.drawIn = snapshot.drawIn;
  if (mobileLayout.matches && state.key !== state.drawIn) switchSpace(state.drawIn);
  state.colorCount = snapshot.colorCount;
  state.shift = snapshot.shift;
  updatePalette();
}
function travel(from, to) {
  if (gesture) return;
  editor.close();
  if (!from.length) return;
  to.push(readPalette());
  restore(from.pop());
  savePlayground();
  historyButtons();
}
byId('undo').onclick = () => travel(undo, redo);
byId('redo').onclick = () => travel(redo, undo);

// Reversing Shift starts from the section currently on screen.
function animateDragSlice(slice, timestamp, reducedMotion) {
  if (!slice && !visibleDragSlice) return false;
  if (visibleDragSlice?.target !== slice) {
    const previous = visibleDragSlice;
    visibleDragSlice = {
      target: slice,
      frontDepth: slice?.frontDepth ?? previous.frontDepth,
      startDepth: previous?.depth ?? slice.frontDepth,
      startRim: previous?.rim ?? 0,
      startFill: previous?.fill ?? 0,
      started: timestamp,
    };
  }
  const section = visibleDragSlice;
  const elapsed = timestamp - section.started;
  const progress = (duration, delay = 0) => {
    const t = reducedMotion ? 1 : clamp((elapsed - delay) / duration);
    return t * t * (3 - 2 * t);
  };
  const travel = progress(320);
  section.depth = lerp(section.startDepth, slice?.depth ?? section.frontDepth, travel);
  section.rim = lerp(section.startRim, slice ? 1 : 0, progress(slice ? 80 : 80, slice ? 0 : 240));
  section.fill = lerp(section.startFill, slice ? 1 : 0, progress(180, slice ? (section.startFill ? 0 : 50) : 90));
  if (!slice && travel === 1) visibleDragSlice = null;
  return travel < 1;
}

function paint(timestamp = performance.now()) {
  frame = 0;
  const pointDrag = presentation ? presentation.pointDrag : gesture;
  const target = pointDrag?.axis ? -1 : pointDrag?.hit && !pointDrag.slice ? 1 : 0;
  if (target !== gridTarget) {
    gridStart = gridEmphasis;
    gridTarget = target;
    gridStarted = timestamp;
  }
  const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180;
  const progress = duration ? clamp((timestamp - gridStarted) / duration, 0, 1) : 1;
  gridEmphasis = gridStart + (gridTarget - gridStart) * (1 - (1 - progress) ** 3);
  const sweepingSlice = animateDragSlice(pointDrag?.slice ?? null, timestamp, duration === 0);
  const axisWanted = pointDrag?.hit ? 1 : 0;
  if (axisWanted !== axisTarget) {
    if (axisWanted) axisFadeStrength = state.key === 'rgb' ? 0.6 : 0.85;
    axisStart = axisEmphasis;
    axisTarget = axisWanted;
    axisStarted = timestamp;
  }
  const axisProgress = duration ? clamp((timestamp - axisStarted) / duration, 0, 1) : 1;
  axisEmphasis = axisStart + (axisTarget - axisStart) * (1 - (1 - axisProgress) ** 3);
  const heldEndpoint = pointDrag?.hit && isEndpoint(pointDrag.hit.i) ? pointDrag.hit.i : null;
  if (heldEndpoint !== null && heldEndpoint !== endpointIndex) {
    endpointIndex = heldEndpoint;
    currentGrowth = 0;
    endpointTarget = 0;
  }
  const endpointWanted = heldEndpoint === null ? 0 : endpointGrowth(mobileLayout.matches && pointDrag.touch);
  if (endpointWanted !== endpointTarget) {
    endpointStart = currentGrowth;
    endpointTarget = endpointWanted;
    endpointStarted = timestamp;
  }
  const endpointProgress = duration ? clamp((timestamp - endpointStarted) / duration, 0, 1) : 1;
  currentGrowth = endpointStart + (endpointTarget - endpointStart) * (1 - (1 - endpointProgress) ** 3);
  if (heldEndpoint === null && currentGrowth === 0) endpointIndex = null;
  const scene = {
    ...state,
    contourOpacity: mobileLayout.matches && !presentation ? .10 : undefined,
    requestRender: schedule,
    gridEmphasis,
    axisEmphasis,
    axisFadeStrength,
    timestamp,
    reducedMotion: duration === 0,
    endpointIndex,
    endpointGrowth: currentGrowth,
    hideChannelGuides: Boolean(pointDrag?.hit),
    heldTrack: pointDrag?.track,
    heldAxis: pointDrag?.axis?.index,
    dragSlice: visibleDragSlice,
    drawingSpace: spaces[state.drawIn],
    path: curveSamples,
    samples: paletteSamples,
  };
  const playgroundScale = mobileSpaceScale(state.key);
  const viewCamera = { ...camera, zoom: camera.zoom * spaceZoom[state.key] * mobileMagnification * (presentation ? 1 : playgroundScale) };
  if (presentation) {
    Object.assign(viewCamera, presentation.camera);
    viewCamera.zoom *= lerp(presentation.zoomFactor, playgroundScale, presentation.unlock);
    scene.presentation = presentation;
    if (mobileLayout.matches) scene.storySilhouette = byId('story-silhouette');
    scene.controls = [presentation.marker, ...state.controls.slice(1)];
    scene.path = curveSamples.slice(0, Math.ceil(curveSamples.length * presentation.path));
    scene.samples = presentation.path === 1 ? paletteSamples : [];
    scene.selected = presentation.selected;
    scene.hoverHandle = presentation.hoverHandle;
    scene.hoverAxis = presentation.hoverAxis;
  }
  const storySilhouette = byId('story-silhouette');
  if (storySilhouette && !scene.storySilhouette) storySilhouette.getContext('2d').clearRect(0, 0, storySilhouette.width, storySilhouette.height);
  layout = drawPlot(canvas, spaces[state.key], viewCamera, scene);
  if (presentation) {
    story?.positionPlot(layout);
    if (layout?.thirdCandidate) {
      const color = hex(layout.thirdCandidate.rgb);
      const swatch = byId('swatches');
      swatch.style.setProperty('--third-color', color);
      swatch.style.setProperty('--third-ink', contrast(layout.thirdCandidate.rgb));
      swatch.style.setProperty('--third-value', '"' + color + '"');
    }
  }
  if (!mobileLayout.matches && (!presentation || presentation.unlock > 0)) {
    for (const [key, mini] of miniatures) {
      if (key !== state.key)
        drawPlot(mini.canvas, spaces[key], { ...camera, zoom: 1 }, scene, true);
    }
  }
  if (sweepingSlice || layout?.gridAnimating || gridEmphasis !== gridTarget || axisEmphasis !== axisTarget || currentGrowth !== endpointTarget) schedule();
}
function schedule() {
  if (!frame) frame = requestAnimationFrame(paint);
}
// The visible countdown is also the clock that dismisses the notice.
function noticeCountdown(element, dismiss) {
  const bar = document.createElement('span');
  bar.className = 'notice-countdown';
  bar.setAttribute('aria-hidden', 'true');
  let animation;
  function sync() {
    if (!animation) return;
    if (document.hidden || element.matches(':hover, :focus-within')) animation.pause();
    else animation.play();
  }
  function clear() {
    animation?.cancel();
    animation = null;
    bar.remove();
  }
  element.addEventListener('pointerenter', sync);
  element.addEventListener('pointerleave', sync);
  element.addEventListener('focusin', sync);
  element.addEventListener('focusout', () => queueMicrotask(sync));
  document.addEventListener('visibilitychange', sync);
  return {
    clear,
    start(duration) {
      clear();
      element.append(bar);
      const easing = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'steps(7, end)' : 'linear';
      animation = bar.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration, delay: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : noticeEnterDuration, easing, fill: 'both' });
      animation.onfinish = dismiss;
      sync();
    },
  };
}
const messageTimer = noticeCountdown(byId('notice'), () => setNotice(''));
function setNotice(text, persistent = false) {
  messageTimer.clear();
  setNoticeText(byId('notice'), text);
  if (text && !persistent) messageTimer.start(4500);
}
function contrast(rgb) {
  const [r, g, b] = rgb.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#171717' : '#ffffff';
}
let pointerSwatch = null;
let focusedSwatch = null;
function updateSwatchHighlight() {
  state.hoverSwatch = pointerSwatch ?? focusedSwatch;
  const detail = byId('swatch-detail');
  const index = state.hoverSwatch;
  detail.hidden = index === null;
  if (index !== null && paletteSamples[index]) detail.textContent = hex(paletteSamples[index].rgb);
  schedule();
}
const swatches = [];
const drawPaletteMark = createPaletteMark(document.querySelector('.mark'), document.querySelector('link[rel="icon"]'));
let manualStart = null;
const editor = createEndpointEditor(byId('endpoint-editor'), (rgb) => {
  if (rgb.every((v, i) => v === state.controls[state.selected][i])) return;
  manualStart ??= readPalette();
  if (presentation) {
    presentation.editEndpoint(state.selected === 0 ? 0 : 1, rgb);
    return;
  }
  state.controls[state.selected] = rgb;
  setNotice('');
  updatePalette();
  byId('undo').disabled = false;
  byId('redo').disabled = true;
}, cancel => {
  if (!manualStart) return;
  const before = manualStart;
  manualStart = null;
  if (presentation) {
    if (cancel && state.selected !== null) {
      presentation.editEndpoint(state.selected === 0 ? 0 : 1, before.controls[state.selected]);
    }
    return;
  }
  if (cancel) restore(before);
  else checkpoint(before);
  historyButtons();
});

function makeSwatch(i) {
  const first = i === 0;
  const endpoint = first || i === state.colorCount - 1;
  const swatch = document.createElement(endpoint ? 'button' : 'div');
  swatch.className = 'swatch';
  swatch.innerHTML = '<span class="num"></span><span class="value"></span>';
  swatch.firstChild.textContent = String(i + 1).padStart(2, '0');
  swatch.onpointerenter = () => {
    pointerSwatch = i;
    updateSwatchHighlight();
  };
  swatch.onpointerleave = () => {
    pointerSwatch = null;
    updateSwatchHighlight();
  };
  if (endpoint) {
    const index = first ? 0 : state.controls.length - 1;
    swatch.type = 'button';
    swatch.setAttribute('aria-controls', 'endpoint-editor');
    swatch.setAttribute('aria-haspopup', 'dialog');
    swatch.setAttribute('aria-expanded', 'false');
    swatch.onfocus = () => {
      focusedSwatch = swatch.matches(':focus-visible') ? i : null;
      updateSwatchHighlight();
    };
    swatch.onblur = () => {
      focusedSwatch = null;
      updateSwatchHighlight();
    };
    swatch.onclick = () => {
      if (editor.isOpenFor(swatch)) return editor.close(true);
      selectPoint(index, true);
    };
  }
  return swatch;
}
function syncSwatches() {
  if (swatches.length === state.colorCount) return;
  editor.close();
  pointerSwatch = focusedSwatch = null;
  updateSwatchHighlight();
  swatches.length = 0;
  for (let i = 0; i < state.colorCount; i++) swatches.push(makeSwatch(i));
  byId('swatches').replaceChildren(...swatches);
  byId('swatches').style.gridTemplateColumns = `repeat(${state.colorCount}, minmax(0, 1fr))`;
  byId('palette-title').closest('.palette').style.setProperty('--palette-min', (state.colorCount * 70) + 'px');
}

function describeSelection() {
  const i = state.selected;
  const space = spaces[state.key];
  const description = i === null ? '' : controlCoords(i).map((value, axis) =>
    space.channels[axis].name + ' ' + Number(value.toFixed(3))
  ).join(', ');
  byId('selection-description').textContent = description;
}
function selectPoint(i, focusEditor = false) {
  editor.close();
  state.selected = i;
  if (!mobileLayout.matches && i !== null && isEndpoint(i)) {
    const first = i === 0;
    editor.open(first ? swatches[0] : swatches.at(-1), state.key, state.controls[i], first, focusEditor);
  }
  describeSelection();
  schedule();
}
function updatePalette() {
  const space = spaces[state.drawIn];
  curveSamples = samplePaletteCurve(state.controls, space, 161, null, state.freeHandles);
  const positions = palettePositions(state.colorCount, state.shift);
  paletteSamples = samplePaletteCurve(state.controls, space, positions.length, positions, state.freeHandles);
  drawPaletteMark(paletteSamples.map(sample => hex(sample.rgb)));
  syncSwatches();
  if (state.selected !== null && isEndpoint(state.selected)) editor.syncColor(state.controls[state.selected]);
  byId('color-count').textContent = state.colorCount;
  byId('color-decrease').disabled = state.colorCount <= 2;
  byId('color-increase').disabled = state.colorCount >= 12;
  const midpoint = (0.5 ** (2 ** (-state.shift / 100))) * 100;
  const shiftInput = byId('palette-shift');
  shiftInput.value = midpoint;
  byId('weight-reset').hidden = Math.abs(state.shift) < 1e-9;
  shiftInput.setAttribute('aria-valuetext', Math.round(midpoint) + '% along the color curve');
  byId('weight-points').replaceChildren(...positions.map((position, index) => {
    const point = document.createElement('span');
    point.className = 'weight-point';
    point.style.left = (position * 100) + '%';
    point.style.background = hex(paletteSamples[index].rgb);
    return point;
  }));
  const stops = curveSamples.map((sample, index) => hex(sample.rgb) + ' ' + (index / (curveSamples.length - 1) * 100) + '%');
  document.querySelector('.weight-gradient').style.background = 'linear-gradient(to right, ' + stops.join(', ') + ')';
  drawOptions.get(state.drawIn).checked = true;
  const gamutMessage = curveSamples.some((sample) => sample.clipped)
    ? 'Part of the ' +
      space.label +
      ' curve extends beyond sRGB. Swatches and other views show the clipped colors.'
    : '';
  setNoticeText(byId('curve-gamut'), gamutMessage);
  swatches.forEach((swatch, i) => {
    const color = hex(paletteSamples[i].rgb);
    swatch.style.setProperty('--swatch', color);
    swatch.style.setProperty('--text', contrast(paletteSamples[i].rgb));
    swatch.querySelector('.value').textContent = color;
    if (swatch.tagName === 'BUTTON') {
      const label = (mobileLayout.matches ? 'Select ' : 'Edit ') + (i === 0 ? 'start color' : 'end color');
      swatch.setAttribute('aria-controls', mobileLayout.matches ? 'plot' : 'endpoint-editor');
      if (mobileLayout.matches) {
        swatch.removeAttribute('aria-haspopup');
        swatch.removeAttribute('aria-expanded');
      } else {
        swatch.setAttribute('aria-haspopup', 'dialog');
        if (!swatch.hasAttribute('aria-expanded')) swatch.setAttribute('aria-expanded', 'false');
      }
      swatch.setAttribute('aria-label', label + ', ' + color);
      swatch.title = label;
    }
  });
  if (state.hoverSwatch !== null) byId('swatch-detail').textContent = hex(paletteSamples[state.hoverSwatch].rgb);
  describeSelection();
  schedule();
}
function applyCoords(coords, freePosition = null) {
  const space = spaces[state.key];
  const index = state.selected;
  const { rgb, clipped } = editableColor(space, coords);
  const position = freePosition ?? (state.freeHandles[index]?.space === state.key ? space.position(coords) : null);
  state.freeHandles[index] = position && !isEditablePosition(space, position)
    ? { space: state.key, position }
    : null;
  state.controls[index] = rgb;
  setNotice(clipped && !position ? 'At the sRGB display boundary.' : '', true);
  updatePalette();
}
const drawingNote = byId('drawing-note');
const drawingTimer = noticeCountdown(drawingNote, () => hideDrawingNote());
function hideDrawingNote(restoreFocus = false) {
  drawingTimer.clear();
  const returnFocus = restoreFocus && drawingNote.contains(document.activeElement);
  updateNotice(drawingNote, '', () => { drawingNote.hidden = true; });
  if (returnFocus) miniatures.get(state.key)?.button.focus({ preventScroll: true });
}
function showDrawingNote(confirm = false) {
  const basis = spaces[state.drawIn].label, view = spaces[state.key].label;
  byId('drawing-view').textContent = view;
  byId('drawing-basis').textContent = basis;
  byId('drawing-message').hidden = confirm;
  const confirmation = byId('drawing-confirmation');
  confirmation.hidden = !confirm;
  if (confirm) confirmation.textContent = 'Draw in ' + view + '? The endpoints stay the same. The colors between them will change.';
  updateNotice(drawingNote, [view, basis, confirm].join('/'), () => { drawingNote.hidden = false; });
  byId('drawing-switch').hidden = byId('drawing-dismiss').hidden = confirm;
  byId('drawing-yes').hidden = byId('drawing-no').hidden = !confirm;
  if (confirm) byId('drawing-no').focus({ preventScroll: true });
  if (confirm) drawingTimer.clear();
  else drawingTimer.start(11500);
}
byId('drawing-switch').onclick = () => showDrawingNote(true);
byId('drawing-dismiss').onclick = byId('drawing-no').onclick = () => hideDrawingNote(true);
byId('drawing-yes').onclick = () => {
  hideDrawingNote(true);
  drawOptions.get(state.key).click();
};
drawingNote.onkeydown = event => {
  if (event.key === 'Escape') hideDrawingNote(true);
};

function switchSpace(key) {
  hideDrawingNote();
  if (gesture) finishGesture(true);
  const previous = state.key;
  if (previous !== key) visibleDragSlice = null;
  dragHint.textContent = restingHint;
  state.key = key;
  state.hoverHandle = null;
  state.hoverAxis = null;
  byId('space-title').textContent = spaces[key].label;
  byId('axis-description').textContent = spaces[key].axesDescription;
  for (const [id, mini] of miniatures) {
    mini.row.classList.toggle('is-active', id === key);
    mini.button.setAttribute('aria-pressed', String(id === key));
    mini.canvas.style.visibility = id === key ? 'hidden' : '';
  }
  setNotice('');
  editor.close();
  describeSelection();
  schedule();
}
let clearSpaceTransition = () => {};
function animateSpaceSwitch(key) {
  if (key === state.key) return;
  clearSpaceTransition();
  if (gesture) finishGesture(true);
  const previous = state.key;
  const incoming = miniatures.get(key).canvas;
  const oldRect = canvas.getBoundingClientRect();
  const incomingRect = incoming.getBoundingClientRect();
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const transitionCanvas = () => {
    const copy = document.createElement('canvas');
    copy.className = 'space-transition';
    copy.setAttribute('aria-hidden', 'true');
    document.body.append(copy);
    return copy;
  };
  const outgoing = reducedMotion ? null : transitionCanvas();
  switchSpace(key);
  if (key !== state.drawIn) showDrawingNote();
  if (outgoing) {
    paint();
    const incomingSnapshot = transitionCanvas();
    const destinationCanvas = miniatures.get(previous).canvas;
    const destination = destinationCanvas.getBoundingClientRect();
    canvas.style.opacity = '0';
    destinationCanvas.style.opacity = '0';
    let transitionFrame = 0;
    clearSpaceTransition = () => {
      cancelAnimationFrame(transitionFrame);
      outgoing.remove();
      incomingSnapshot.remove();
      canvas.style.opacity = '';
      destinationCanvas.style.opacity = '';
      clearSpaceTransition = () => {};
    };
    const options = { duration: 390, easing: 'linear', fill: 'both' };
    const ease = (progress) => 1 - (1 - progress) ** 3;
    const scene = { ...state, drawingSpace: spaces[state.drawIn], path: curveSamples, samples: paletteSamples, transitionNarrow: canvas.clientWidth < 600, liveTransition: true };
    const interpolate = (from, to, t) => from + (to - from) * t;
    const render = (target, space, from, to, amount) => {
      for (const property of ['left', 'top', 'width', 'height']) {
        target.style[property] = `${interpolate(from[property], to[property], amount)}px`;
      }
      const miniAmount = clamp(from === oldRect ? amount : 1 - amount, 0, 1);
      const viewCamera = { ...camera, zoom: interpolate(camera.zoom * spaceZoom[space], 1, miniAmount) };
      drawPlot(target, spaces[space], viewCamera, scene, false, miniAmount);
    };
    let started;
    const animate = (now) => {
      started ??= now;
      const progress = Math.min((now - started) / options.duration, 1);
      const eased = ease(progress);
      render(outgoing, previous, oldRect, destination, eased);
      render(incomingSnapshot, key, incomingRect, oldRect, eased);
      if (progress < 1) transitionFrame = requestAnimationFrame(animate);
      else {
        clearSpaceTransition();
      }
    };
    render(outgoing, previous, oldRect, destination, 0);
    render(incomingSnapshot, key, incomingRect, oldRect, 0);
    transitionFrame = requestAnimationFrame(animate);
  }
  savePlayground();
  miniatures.get(key).button.focus({ preventScroll: true });
}
function changeDrawingSpace(key) {
  if (key === state.drawIn) return;
  if (gesture) finishGesture();
  const before = readPalette();
  hideDrawingNote();
  state.drawIn = key;
  setNotice('');
  updatePalette();
  checkpoint(before);
}
const drawOptions = new Map();
const drawChoices = new Map();
for (const [key, space] of Object.entries(spaces)) {
  const choice = document.createElement('label');
  const radio = document.createElement('input');
  radio.type = 'radio';
  radio.name = 'drawing-space';
  radio.value = key;
  radio.className = 'visually-hidden';
  const icon = document.createElement('span');
  icon.className = 'curve-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 4v16.5H21" opacity=".6"/><path d="M6.5 16.5C13.5 16.5 11 6 20.5 6" stroke-width="2"/></svg>';
  const tip = document.createElement('span');
  tip.className = 'draw-tip';
  tip.id = 'draw-tip-' + key;
  tip.setAttribute('role', 'tooltip');
  tip.textContent = 'Shape the curve in ' + space.label + ' to calculate the colors between its endpoints.';
  choice.append(radio, icon, tip);
  choice.className = 'draw-choice';
  radio.setAttribute('aria-label', 'Draw curve in ' + space.label);
  radio.setAttribute('aria-describedby', tip.id);
  drawChoices.set(key, choice);
  drawOptions.set(key, radio);
  radio.onchange = () => { if (radio.checked) changeDrawingSpace(key); };
}
for (const [key, space] of Object.entries(spaces)) {
  const row = document.createElement('div');
  row.className = 'space-row';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'mini';
  const preview = document.createElement('canvas');
  preview.setAttribute('aria-hidden', 'true');
  const header = document.createElement('span');
  header.className = 'mini-head';
  const title = document.createElement('strong');
  title.textContent = space.label;
  header.append(title);
  const dimensions = document.createElement('span');
  dimensions.className = 'mini-dimensions';
  const descriptions = {
    rgb: 'Mixes red, green and blue light.',
    hsl: 'Organizes color by hue, saturation and lightness.',
    lab: 'Maps lightness and two perceptual color axes.',
  };
  dimensions.textContent = descriptions[key];
  header.append(dimensions);
  button.append(preview, header);
  row.append(button, drawChoices.get(key));
  byId('linked').append(row);
  miniatures.set(key, { row, button, canvas: preview });
  button.onclick = () => {
    if (!mobileLayout.matches) return animateSpaceSwitch(key);
    if (key !== state.key) switchSpace(key);
    changeDrawingSpace(key);
  };
}
bindPaletteExports(paletteActions, document.querySelector('.palette-copy'), () => paletteSamples.map(sample => hex(sample.rgb)),
  () => paletteLink(location.href, state), setNotice);

for (const [id, change] of [['color-decrease', -1], ['color-increase', 1]]) {
  byId(id).onclick = () => {
    const before = readPalette();
    state.colorCount = clamp(state.colorCount + change, 2, 12);
    updatePalette();
    checkpoint(before);
  };
}
let shiftStart = null;
let shiftingWithPointer = false;
const shiftInput = byId('palette-shift');
shiftInput.onpointerdown = () => {
  shiftingWithPointer = true;
  shiftStart = readPalette();
};
shiftInput.onkeydown = () => {
  shiftStart ??= readPalette();
};
shiftInput.oninput = () => {
  shiftStart ??= readPalette();
  let midpoint = clamp(shiftInput.valueAsNumber / 100, 0.05, 0.95);
  if (shiftingWithPointer && Math.abs(midpoint - 0.5) <= 0.015) midpoint = 0.5;
  state.shift = -100 * Math.log2(Math.log(midpoint) / Math.log(0.5));
  updatePalette();
};
shiftInput.onchange = shiftInput.onblur = () => {
  shiftingWithPointer = false;
  checkpoint(shiftStart);
  shiftStart = null;
};
shiftInput.onpointerup = () => { shiftingWithPointer = false; };
shiftInput.onpointercancel = () => {
  shiftingWithPointer = false;
  if (shiftStart) restore(shiftStart);
  shiftStart = null;
};

byId('weight-reset').onclick = () => {
  const before = readPalette();
  state.shift = 0;
  updatePalette();
  checkpoint(before);
};

function locationOf(event) {
  const box = canvas.getBoundingClientRect();
  return [event.clientX - box.left, event.clientY - box.top];
}
function hitAt(x, y, touch = false) {
  if (!layout) return null;
  const radius = touch ? 22 : 13;
  let chosen = null,
    closest = radius;
  for (const handle of layout.handles) {
    const distance = Math.hypot(x - handle.x, y - handle.y);
    if (distance <= closest) {
      closest = distance;
      chosen = handle;
    }
  }
  return chosen;
}
cloudMenu.onchange = () => {
  state.cloudMode = cloudMenu.value;
  schedule();
};
for (const [id, setting] of [
  ['silhouette', 'showSilhouette'],
  ['boundary', 'showBoundary'],
  ['cutaway', 'cutaway'],
]) {
  const button = byId(id);
  button.onclick = () => {
    state[setting] = !state[setting];
    if (id === 'silhouette') byId('cutaway').disabled = !state.showSilhouette;
    button.setAttribute('aria-pressed', String(state[setting]));
    schedule();
  };
}
function updateDragSlice(held) {
  if (!gesture?.hit || gesture.axis || !isEndpoint(gesture.hit.i) || held === Boolean(gesture.slice)) return;
  setEndpointSlice(gesture, spaces[state.key].position(controlCoords(gesture.hit.i)), layout.frontDepth, held);
  dragHint.textContent = held ? 'Slice locked · Release Shift to move freely' : 'Hold Shift to slice at this depth';
  schedule();
}

// A second finger takes ownership from orbit or point editing. Keep ownership
// until both fingers lift so the final finger cannot accidentally drag a point.
function trackPinch(event) {
  if (!mobileLayout.matches || document.documentElement.hasAttribute('data-guided')) return;
  const [first, second] = event.targetTouches;
  if (!second) {
    if (pinch) pinch = first ? { waiting: true } : null;
    return;
  }
  const distance = Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY);
  if (!pinch && gesture) {
    const selected = gesture.previousSelection;
    finishGesture(true);
    if (state.selected !== selected) selectPoint(selected);
  }
  if (pinch?.first !== first.identifier || pinch?.second !== second.identifier || !pinch.distance) {
    pinch = { first: first.identifier, second: second.identifier, distance, start: mobileMagnification };
    return;
  }
  mobileMagnification = clamp(pinch.start * distance / pinch.distance, 1, 3);
  schedule();
}
for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
  canvas.addEventListener(type, trackPinch, { passive: true });
}
canvas.onpointerdown = (event) => {
  if (pinch || gesture || event.button !== 0 || !layout) return;
  const [x, y] = locationOf(event),
    touch = event.pointerType === 'touch';
  const target = hitAt(x, y, touch);
  const axis = target ? null : guideAt(x, y, touch, layout.guides);
  const hit = target || (axis && layout.handles.find((h) => h.i === state.selected));
  canvas.setPointerCapture(event.pointerId);
  canvas.focus({ preventScroll: true });
  gesture = {
    touch,
    id: event.pointerId,
    last: [x, y],
    origin: [x, y],
    camera: { ...camera },
    previousSelection: state.selected,
    hit,
    axis,
    coords: hit ? controlCoords(hit.i) : null,
    before: readPalette(),
    transform: layout.transform,
    accepted: hit ? [hit.x, hit.y] : null,
    projectBoundary: layout.projectBoundary,
    depth: hit?.z,
    slice: null,
    moved: false,
  };
  if (axis) {
    gesture.track = channelTrack(spaces[state.key], gesture.coords, axis.index, layout.transform.project,
      !isEndpoint(hit.i));
    gesture.channelValue = gesture.coords[axis.index];
    dragHint.textContent = spaces[state.key].channels[axis.index].label;
  }
  if (hit) selectPoint(hit.i);
  orbitHint.hidden = Boolean(hit);
  if (target && isEndpoint(target.i)) {
    dragHint.textContent = 'Hold Shift to slice at this depth';
    updateDragSlice(event.shiftKey);
  }
  canvas.style.cursor = plotCursor(hit, axis, 'grabbing');
};
function hoverPlot(x, y, touch = false, guides = layout?.guides) {
  const hit = hitAt(x, y, touch);
  const axis = hit ? null : guideAt(x, y, touch, guides);
  const nextHandle = hit?.i ?? null;
  const nextAxis = axis?.index ?? null;
  canvas.style.cursor = plotCursor(hit, axis);
  orbitHint.hidden = Boolean(hit || axis);
  if (state.hoverHandle === nextHandle && state.hoverAxis === nextAxis) return;
  state.hoverHandle = nextHandle;
  state.hoverAxis = nextAxis;
  dragHint.textContent = axis ? 'Drag to adjust ' + spaces[state.key].channels[nextAxis].label.toLowerCase() : restingHint;
  schedule();
}
canvas.onpointermove = (event) => {
  if (pinch) return;
  const [x, y] = locationOf(event);
  if (!gesture) {
    hoverPlot(x, y, event.pointerType === 'touch');
    return;
  }
  if (event.pointerId !== gesture.id) return;
  updateDragSlice(event.shiftKey);
  if (!gesture.moved) {
    const distance = Math.hypot(x - gesture.origin[0], y - gesture.origin[1]);
    if (distance === 0 || (!gesture.hit && distance < 3)) return;
  }
  gesture.moved = true;
  const dx = x - gesture.last[0],
    dy = y - gesture.last[1];
  gesture.last = [x, y];
  if (gesture.hit) movePoint(x, y);
  else {
    orbit(camera, dx, dy);
    schedule();
  }
};
function movePoint(x, y) {
  const screen = [
    gesture.hit.x + (x - gesture.origin[0]),
    gesture.hit.y + (y - gesture.origin[1]),
  ];
  const space = spaces[state.key];
  if (gesture.axis) {
    const index = gesture.axis.index;
    const coords = [...gesture.coords];
    gesture.channelValue = trackValueAt(gesture.track, screen, gesture.channelValue, space.channels[index]);
    coords[index] = gesture.channelValue;
    applyCoords(coords, gesture.track.free ? space.position(coords) : null);
    canvas.style.cursor = trackCursor(gesture.track, gesture.channelValue);
    const channel = space.channels[index];
    dragHint.textContent = channel.label + ' · ' + Number(gesture.channelValue.toFixed(1)) + channel.unit;
  } else {
    const endpoint = isEndpoint(gesture.hit.i);
    const position = moveProjectedPoint(gesture, space, screen, endpoint);
    applyCoords(space.unproject(position), endpoint ? null : position);
  }
}
function finishGesture(cancel = false) {
  if (!gesture) return;
  const current = gesture;
  gesture = null;
  dragHint.textContent = restingHint;
  orbitHint.hidden = false;
  if (cancel) {
    Object.assign(camera, current.camera);
    restore(current.before);
    setNotice('');
  } else if (current.hit && current.moved) checkpoint(current.before);
  else if (!current.hit && !current.moved) selectPoint(null);
  if (canvas.hasPointerCapture(current.id)) canvas.releasePointerCapture(current.id);
  canvas.style.cursor = 'grab';
  state.hoverHandle = null;
  state.hoverAxis = null;
  schedule();
}
canvas.onpointerup = (event) => {
  if (event.pointerId !== gesture?.id) return;
  finishGesture();
  if (event.pointerType === 'touch') return;
  const space = spaces[state.key];
  const guides = state.selected === null || !layout ? [] : channelGuides(
    space, state.controls[state.selected], layout.transform.project, controlCoords(state.selected),
  );
  hoverPlot(...locationOf(event), false, guides);
};
canvas.onpointercancel = canvas.onlostpointercapture = (event) => {
  if (event.pointerId === gesture?.id) finishGesture(true);
};
canvas.onpointerleave = () => {
  if (!gesture) {
    canvas.style.cursor = 'grab';
    dragHint.textContent = restingHint;
    orbitHint.hidden = false;
    state.hoverHandle = null;
    state.hoverAxis = null;
    schedule();
  }
};
canvas.onkeydown = (event) => {
  if (event.key === 'Escape' && gesture) {
    finishGesture(true);
    return;
  }
  if (gesture) return;
  const moves = { ArrowRight: [6, 0], ArrowLeft: [-6, 0], ArrowUp: [0, 6], ArrowDown: [0, -6] };
  if (moves[event.key]) {
    event.preventDefault();
    orbit(camera, ...moves[event.key]);
    schedule();
  }
  if (event.key === 'Home') {
    event.preventDefault();
    mobileMagnification = 1;
    Object.assign(camera, defaultCamera);
    schedule();
  }

};
document.addEventListener('pointerover', (event) => {
  if (event.target.closest('button, input, select, label, summary, a[href]')) hintBar.hidden = true;
});
document.addEventListener('pointerout', (event) => {
  if (!event.relatedTarget?.closest?.('button, input, select, label, summary, a[href]')) hintBar.hidden = false;
});
window.addEventListener('blur', () => {
  pinch = null;
  if (gesture) finishGesture();
});
document.addEventListener('keyup', (event) => {
  if (event.key === 'Shift') updateDragSlice(event.shiftKey);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Shift') updateDragSlice(true);
  if (event.target instanceof HTMLInputElement && byId('endpoint-editor').contains(event.target)) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    event.shiftKey ? travel(redo, undo) : travel(undo, redo);
  }
});
// The guided chapters start on the HSL wheel.
const guided = document.documentElement.hasAttribute('data-guided');
const opensWithChoices = new URLSearchParams(location.search).get('view') === 'home';
if (guided) {
  state.drawIn = 'hsl';
  Object.assign(camera, spaces.hsl.camera);
}
state.controls = presets[0].stops.map(fromHex);
let shareError;
if (!guided) {
  try {
    if (location.hash.startsWith('#palette=')) {
      Object.assign(state, readSharedPalette(location.hash));
    } else if (performance.getEntriesByType('navigation')[0]?.type === 'reload') {
      const saved = sessionStorage.getItem(recoveryKey);
      if (saved) {
        const palette = readSharedPalette(saved);
        if (!palette) throw new Error('Invalid saved palette');
        Object.assign(state, palette);
      }
    }
  } catch (error) {
    shareError = location.hash.startsWith('#palette=') ? error.message
      : 'The palette from this tab could not be restored. Showing the starting palette.';
  }
}
function labelSpaceControls() {
  canvas.setAttribute('aria-label', mobileLayout.matches
    ? '3D color editor. Drag an endpoint to edit. Drag the background to orbit. Pinch to zoom. Select the first or last palette swatch to highlight its endpoint.'
    : desktopPlotLabel);
  byId('linked').setAttribute('aria-label', mobileLayout.matches ? 'Viewing and drawing space' : 'Switch editing space');
  for (const [key, { button }] of miniatures) {
    const label = (mobileLayout.matches ? 'View and draw in ' : 'Edit in ') + spaces[key].label;
    button.setAttribute('aria-label', label);
    button.title = mobileLayout.matches ? label : 'Switch to ' + spaces[key].description;
  }
}
labelSpaceControls();
mobileLayout.addEventListener('change', () => {
  editor.close();
  pinch = null;
  mobileMagnification = 1;
  clearSpaceTransition();
  labelSpaceControls();
  updatePalette();
  if (mobileLayout.matches && state.key !== state.drawIn) switchSpace(state.drawIn);
  schedule();
});
switchSpace(guided || mobileLayout.matches ? state.drawIn : state.key);
updatePalette();
if (shareError) setNotice(shareError);
else if (!guided && !location.hash.startsWith('#palette=')) savePlayground();
window.addEventListener('hashchange', event => {
  if (location.hash.startsWith('#palette=') || new URL(event.oldURL).hash.startsWith('#palette=')) location.reload();
});
const observer = new ResizeObserver(schedule);
observer.observe(canvas);
for (const mini of miniatures.values()) observer.observe(mini.canvas);

function beginStory(chapterHash) {
  pinch = null;
  mobileMagnification = 1;
  document.documentElement.dataset.guided = '';
  selectPoint(null);
  state.freeHandles = [null, null, null, null];
  state.shift = 0;
  state.colorCount = 5;
  undo.length = redo.length = 0;
  historyButtons();
  Object.assign(camera, defaultCamera);
  state.drawIn = 'hsl';
  state.controls = presets[0].stops.map(fromHex);
  Object.assign(camera, spaces.hsl.camera);
  switchSpace('hsl');
  updatePalette();
  story = startEssay(state.controls, view => {
    presentation = view;
    const spaceChanged = state.key !== view.space;
    if (spaceChanged) {
      state.drawIn = view.space;
      switchSpace(view.space);
    }
    if (spaceChanged || state.colorCount !== view.count || state.controls !== view.controls || state.freeHandles !== view.freeHandles) {
      state.controls = view.controls;
      state.freeHandles = view.freeHandles;
      state.colorCount = view.count;
      updatePalette();
    }
    schedule();
  }, (direct, controls, freeHandles, editedPair, storyCamera, fromHero) => {
    closeStoryEntrance?.();
    presentation = null;
    story = undefined;
    state.controls = controls;
    state.freeHandles = freeHandles;
    state.colorCount = 5;
    state.drawIn = 'rgb';
    switchSpace('rgb');
    Object.assign(camera, fromHero || (direct && !editedPair) ? defaultCamera : storyCamera);
    camera.roll = 0;
    updatePalette();
    savePlayground();
    schedule();
  }, chapterHash, selectPoint);
}
if (guided) beginStory(opensWithChoices ? '' : location.hash);
document.querySelector('.brand').addEventListener('click', event => {
  if (document.documentElement.hasAttribute('data-guided') || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  history.replaceState(null, '', 'playground.html?view=home');
  beginStory('');
  openStoryEntrance();
  byId('welcome-story').focus({ preventScroll: true });
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    byId('essay').animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: 'ease-out' });
    canvas.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 360, easing: 'ease-out' });
  }
});

if (opensWithChoices) openStoryEntrance();

function openStoryEntrance() {
  const root = document.documentElement;
  const welcome = byId('welcome');
  const entrance = byId('essay-entrance');
  const scroll = byId('essay-scroll');
  const skip = byId('skip-essay');
  const storyChoice = byId('welcome-story');
  const hero = byId('hero-surface');
  const foreground = byId('hero-foreground');
  const mini = byId('play-cube');
  const heading = byId('welcome-title');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const openingView = presentation;
  const scene = { ...state, selected: null, hoverHandle: null, hoverSwatch: null };
  const quiet = { handles: 0, pair: 0, markerOpacity: 0, labelOpacity: 0 };
  const cubeCamera = { ...defaultCamera, zoom: 1.08 };
  const cubeScene = {
    ...scene, drawingSpace: spaces.hsl, presentation: { ...quiet, axisMode: 'none' }, transitionNarrow: false,
    path: [], samples: [], showBoundary: true, nativeResolution: true,
    cloudMode: 'off', showSilhouette: false, boundaryWidth: 2.1,
  };
  const heroCamera = { ...openingView.camera, zoom: defaultCamera.zoom * spaceZoom.hsl * openingView.zoomFactor };
  const chapters = [...scroll.querySelectorAll(':scope > section')];
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let miniLayout, pendingEntry = 0, idleFrame = 0, lastTick = 0, heroElapsed = 0;
  let focusOnArrival = false, atStory = false;
  const title = heading.textContent.trim();
  const translateAndScale = (x, y, scale = 1) => 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ')';

  entrance.hidden = false;
  welcome.hidden = false;
  root.dataset.entryScroll = '';
  const linkedChapter = chapters.find(chapter => '#' + chapter.id === location.hash);
  scroll.scrollTop = linkedChapter?.offsetTop ?? 0;
  story.sizeTextFrames();

  function drawHero(progress) {
    const length = 1 - reveal(progress, .12, .8);
    const hsl = spaces.hsl;
    const points = heroCurvePoints(heroElapsed);
    const target = hsl.position(hsl.coords(openingView.marker));
    const settle = reveal(progress, .08, .8);
    points[0] = points[0].map((value, i) => lerp(value, target[i], settle));
    const prefix = prefixControls(points, length);
    const stops = prefix.map(point => hsl.color(hsl.unproject(point)));
    const path = samplePaletteCurve(stops, hsl, length ? 97 : 2);
    cubeScene.controls = stops;
    cubeScene.path = path;
    miniLayout = drawPlot(mini, spaces.rgb, cubeCamera, cubeScene, false, .82);
    const heroSamples = length ? path.filter((_, index) => index % 24 === 0) : [path[0]];
    drawPaletteMark((length ? heroSamples : paletteSamples).map(sample => hex(sample.rgb)));
    const handleScale = reveal(length, 0, .22);
    let displayScale = 1;
    const surface = drawPlot(foreground, hsl, heroCamera, {
      ...scene, controls: stops, drawingSpace: hsl, path: length ? path : [],
      samples: heroSamples,
      cloudMode: 'off', showSilhouette: false, showBoundary: false,
      presentation: { ...quiet, markerOpacity: 1, markerScale: 1 - handleScale, handles: Number(length > 0), handleScale, axisMode: 'none', volume: 0, referenceOpacity: 0 },
    });
    if (surface && layout) {
      const bounds = canvas.getBoundingClientRect();
      const origin = welcome.getBoundingClientRect();
      const [sourceX, sourceY] = surface.transform.project([0, 0, 0]);
      const [targetX, targetY] = layout.transform.project([0, 0, 0]);
      const [sourceEdgeX, sourceEdgeY] = surface.transform.project([1, 0, 0]);
      const [targetEdgeX, targetEdgeY] = layout.transform.project([1, 0, 0]);
      displayScale = Math.hypot(targetEdgeX - targetX, targetEdgeY - targetY) / Math.hypot(sourceEdgeX - sourceX, sourceEdgeY - sourceY);
      hero.style.transformOrigin = foreground.style.transformOrigin = sourceX + 'px ' + sourceY + 'px';
      hero.style.transform = translateAndScale(bounds.left + targetX - origin.left - sourceX,
        bounds.top + targetY - origin.top - sourceY, displayScale);
      foreground.style.transform = hero.style.transform;
    }
    drawPlot(hero, hsl, heroCamera, {
      ...scene, displayScale, controls: stops, drawingSpace: hsl, path: [], samples: [],
      showBoundary: false, showContour: false,
      presentation: { ...quiet, axisMode: 'none', volume: 0, referenceOpacity: 1 - reveal(progress, .22, .8) },
    });
  }

  function animateHero(now) {
    idleFrame = 0;
    if (document.hidden || motion.matches || scroll.scrollTop > 0) { lastTick = 0; return; }
    if (!lastTick || now - lastTick >= 40) {
      if (lastTick) heroElapsed += now - lastTick;
      lastTick = now;
      drawHero(0);
    }
    idleFrame = requestAnimationFrame(animateHero);
  }

  function drawEntrance() {
    pendingEntry = 0;
    const top = scroll.scrollTop;
    const firstChapter = chapters[0].offsetTop;
    const finished = reachedChapter(top, firstChapter);
    const progress = finished ? 1 : clamp(top / Math.max(1, firstChapter));
    const begin = progress === 0;
    if (finished && atStory) return;
    atStory = finished;
    const visible = motion.matches ? Number(finished) : progress;
    root.toggleAttribute('data-welcome', begin);
    if (!begin) closeAbout(true);
    root.toggleAttribute('data-entry-scroll', !finished);
    welcome.style.visibility = finished ? 'hidden' : '';
    welcome.inert = !begin;
    const shortcut = reveal(visible, .08, .78);
    cubeCamera.zoom = lerp(1.08, .63, shortcut);
    root.style.setProperty('--shortcut', shortcut);
    root.style.setProperty('--entry-arrival', reveal(visible, .44, 1));
    skip.toggleAttribute('data-open', shortcut < .5);
    skip.setAttribute('aria-label', shortcut < .5 || touchInput.matches ? 'Open the playground' : 'Hold Space to open the playground');
    if (shortcut < .5) story.cancelSkip();
    const titleDistance = (scroll.clientHeight + heading.offsetHeight) / 2 + 40;
    heading.style.transform = 'translateY(' + (-titleDistance * Math.min(1, visible / .74)) + 'px)';
    storyChoice.style.opacity = 1 - reveal(visible, 0, .47);
    const handoff = reveal(visible, .79, 1);
    hero.style.opacity = 1 - handoff;
    canvas.style.opacity = finished ? '' : handoff;
    if (!finished) drawHero(visible);
    else drawPaletteMark(paletteSamples.map(sample => hex(sample.rgb)));
    if (begin && !motion.matches && !document.hidden && !idleFrame) idleFrame = requestAnimationFrame(animateHero);
    for (const chapter of chapters) chapter.inert = !finished;
    document.title = finished ? 'Color Coordinates Story' : title;
    if (finished && focusOnArrival) {
      focusOnArrival = false;
      byId('essay-start').focus({ preventScroll: true });
    }
  }

  function scheduleEntrance() {
    if (!pendingEntry) pendingEntry = requestAnimationFrame(drawEntrance);
  }
  function measureEntrance() {
    const corner = skip.parentElement.getBoundingClientRect();
    if (corner.width) {
      const cue = storyChoice.getBoundingClientRect();
      const stacked = corner.left < cue.right + 12;
      const label = skip.querySelector('.play-label').getBoundingClientRect();
      const mobile = mobileLayout.matches;
      skip.parentElement.style.setProperty('--cue-room', (!mobile && stacked ? cue.height + 16 : 0) + 'px');
      const bottom = innerHeight - (label.top + label.height / 2) - cue.height / 2 - 8;
      const mobileBottom = innerHeight - corner.top + 12;
      welcome.style.setProperty('--cue-bottom', mobile ? mobileBottom + 'px' : stacked ? 'calc(6px + env(safe-area-inset-bottom))' : bottom + 'px');
    }
    scheduleEntrance();
  }
  const choiceObserver = new ResizeObserver(measureEntrance);
  choiceObserver.observe(hero);
  choiceObserver.observe(skip);
  choiceObserver.observe(storyChoice);

  function cleanupEntrance() {
    cancelAnimationFrame(pendingEntry);
    cancelAnimationFrame(idleFrame);
    listeners.abort();
    choiceObserver.disconnect();
    skip.parentElement.style.removeProperty('--cue-room');
    delete root.dataset.entryScroll;
    delete root.dataset.welcome;
    canvas.style.opacity = '';
    root.style.removeProperty('--entry-arrival');
    root.style.removeProperty('--shortcut');
    delete skip.dataset.open;
    skip.setAttribute('aria-label', touchInput.matches ? 'Open the playground' : 'Hold Space to open the playground');
    welcome.hidden = true;
    entrance.hidden = true;
    for (const chapter of chapters) chapter.inert = false;
    closeStoryEntrance = undefined;
  }
  closeStoryEntrance = cleanupEntrance;

  function openPlayground() {
    if (!skip.hasAttribute('data-open')) return;
    if (!miniLayout || motion.matches) {
      story.skipToPlayground(cubeScene.controls);
      return;
    }
    const miniature = mini.getBoundingClientRect();
    const projected = miniLayout.transform.project([0, 0, 0]);
    const miniatureScale = miniature.width / mini.clientWidth;
    root.dataset.opening = '';
    document.body.append(welcome);
    story.skipToPlayground(cubeScene.controls);
    welcome.hidden = false;
    welcome.inert = true;
    cancelAnimationFrame(frame);
    paint();
    const rect = canvas.getBoundingClientRect();
    const center = layout.transform.project([0, 0, 0]);
    const radius = transform => {
      const [x, y] = transform.project([0, 0, 0]);
      const [px, py] = transform.project([1, 0, 0]);
      return Math.hypot(px - x, py - y);
    };
    const scale = miniatureScale * radius(miniLayout.transform) / radius(layout.transform);
    const x = miniature.left + projected[0] * miniatureScale - rect.left - center[0];
    const y = miniature.top + projected[1] * miniatureScale - rect.top - center[1];
    canvas.style.transformOrigin = center[0] + 'px ' + center[1] + 'px';
    const editorControls = [document.querySelector('main'), paletteActions];
    for (const element of editorControls) element.inert = true;
    const start = performance.now();
    const duration = 680;
    function advance(now) {
      const progress = motion.matches ? 1 : clamp((now - start) / duration);
      const revealControls = reveal(progress, .35, .95);
      const travel = 1 - reveal(progress, 0, .9);
      const displayScale = lerp(1, scale, travel);
      drawPlot(canvas, spaces.rgb, { ...camera, zoom: camera.zoom * spaceZoom.rgb * mobileSpaceScale('rgb') }, {
        ...state, displayScale, drawingSpace: spaces[state.drawIn], path: curveSamples, samples: paletteSamples,
        showBoundary: progress < 1, boundaryWidth: lerp(2.1, .85, progress),
        cloudMode: state.cloudMode,
        showSilhouette: state.showSilhouette,
        presentation: { ...quiet, referenceOpacity: revealControls, axisOpacity: revealControls, markerOpacity: revealControls, pair: revealControls, handles: revealControls, labelOpacity: revealControls },
      });
      canvas.style.transform = translateAndScale(x * travel, y * travel, displayScale);
      welcome.style.opacity = 1 - reveal(progress, 0, .5);
      root.style.setProperty('--entry-arrival', reveal(progress, .68, 1));
      if (progress < 1) {
        requestAnimationFrame(advance);
        return;
      }
      welcome.hidden = true;
      welcome.style.opacity = '';
      scroll.querySelector('.essay-opening-position').append(welcome);
      canvas.style.transform = canvas.style.transformOrigin = '';
      root.style.removeProperty('--entry-arrival');
      delete root.dataset.opening;
      for (const element of editorControls) element.inert = false;
      schedule();
      canvas.focus({ preventScroll: true });
    }
    advance(start);
  }

  document.addEventListener('visibilitychange', () => {
    lastTick = 0;
    scheduleEntrance();
  }, options);
  scroll.addEventListener('scroll', scheduleEntrance, { ...options, passive: true });
  window.addEventListener('resize', measureEntrance, options);
  motion.addEventListener('change', drawEntrance, options);
  storyChoice.addEventListener('click', () => {
    focusOnArrival = true;
    scroll.scrollTo({ top: entrance.offsetHeight, behavior: motion.matches ? 'instant' : 'smooth' });
  }, options);
  skip.addEventListener('click', openPlayground, options);
  measureEntrance();
  cancelAnimationFrame(pendingEntry);
  drawEntrance();
}
