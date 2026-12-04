import test from 'node:test';
import assert from 'node:assert/strict';
import { spaces } from '../experiments/color-coordinates/model.mjs?v=no-hue-badge';
import { blendMobileView, createMobileStoryMotion, routeFrame } from '../experiments/color-coordinates/story-mobile-motion.mjs';

function clock() {
  const sample = createMobileStoryMotion(['begin', 'saturation', 'lightness', 'pair', 'studio']);
  let time = 0;
  return (target, frames = 1, paused = false, reduced = false) => {
    let result;
    while (frames--) result = sample(target, time += 40, paused, reduced);
    return result;
  };
}

test('direct entry plays the chapter, pauses for edits and stops scheduling after completion', () => {
  const tick = clock();
  assert.equal(tick(2).beat, 0);
  const playing = tick(2, 20);
  assert.ok(playing.beat > 0 && playing.beat < 1 && playing.moving);
  assert.equal(tick(2, 20, true).beat, playing.beat);
  assert.deepEqual(tick(2, 110), { index: 2, beat: 1, leaving: 0, moving: false });
});

test('fast swipe still opens the disk into a volume and can reverse mid-turn', () => {
  const tick = clock();
  tick(1);
  const turn = tick(2, 12);
  assert.equal(turn.index, 2);
  assert.ok(turn.transition.progress > .3 && turn.transition.progress < .7);
  assert.ok(tick(1).transition.progress < turn.transition.progress);
  assert.equal(tick(1, 30).leaving, 0);
  assert.equal(tick(2, 30).index, 2);
});

test('examples cycle, reduced motion shows a still, and the last chapter stays idle', () => {
  const tick = clock();
  tick(3);
  const peak = tick(3, 203);
  assert.ok(peak.beat > .98 && peak.moving);
  assert.ok(tick(3, 10).beat < peak.beat);
  assert.deepEqual(tick(1, 1, false, true), { index: 1, beat: 1, leaving: 0, moving: false });
  assert.equal(tick(4, 30).moving, false);
});

test('returning to the splash resets the first demonstration to blue', () => {
  const tick = clock();
  assert.ok(tick(0, 50).beat > 0);
  assert.equal(tick(-1).moving, false);
  assert.equal(tick(0).beat, 0);
});

test('paths hold, ease and advance on a steady beat without reversing at the loop', () => {
  for (let i = 0; i < 25; i++) {
    const start = i * 1150;
    assert.deepEqual(routeFrame(start), { route: i, wait: 620 });
    assert.equal(routeFrame(start + 620).route, i);
    assert.ok(routeFrame(start + 673).route < i + .1);
    assert.equal(routeFrame(start + 885).route, i + .5);
    assert.ok(routeFrame(start + 1097).route > i + .9);
    assert.equal(routeFrame(start + 1150).route, i + 1);
  }
});

test('a held swipe freezes the demo and cancellation resumes the captured beat', () => {
  const tick = clock();
  const original = tick(0, 30);
  const half = tick(.5, 30);
  assert.equal(half.index, 1);
  assert.equal(half.beat, 0);
  assert.equal(half.transition.progress, .5);
  assert.deepEqual(tick(.5, 50), half);
  let returning = tick(0);
  while (returning.transition) returning = tick(0);
  assert.equal(returning.beat, original.beat);
  assert.ok(tick(0).beat > original.beat);
});

test('another swipe redirects the visible transition without playing intervening demos', () => {
  const tick = clock();
  tick(0, 20);
  const first = tick(1, 6);
  const next = tick(1.5);
  assert.notEqual(next.transition.id, first.transition.id);
  assert.equal(next.index, 2);
  assert.equal(next.beat, 0);
  assert.ok(next.transition.progress < .1);
  assert.equal(tick(2, 30).index, 2);
});

function pose(hue) {
  const marker = spaces.hsl.color([hue, 100, 50]);
  return {
    space: 'hsl', camera: { yaw: 0, pitch: 0, roll: 0 }, zoomFactor: 1,
    pairFrame: 0, thirdFrame: 0, storyHeight: 60, showPair: 0, questionFocus: 0,
    marker, markerOpacity: 1, markerScale: 1, markerFocus: 1, labelReveal: 1,
    pair: 0, path: 0, handles: 0, referenceOpacity: 1, axisOpacity: 1, labelOpacity: 1,
    volume: 0, controls: Array(4).fill(marker), freeHandles: Array(4).fill(null),
    readout: 'Hue ' + hue,
  };
}

test('a swipe takes the short hue arc, keeping the point on the ring and its number accurate', () => {
  const middle = blendMobileView(pose(350), pose(10), .5);
  assert.equal(middle.readout, 'Hue 0');
  assert.deepEqual(spaces.hsl.coords(middle.marker), [0, 100, 50]);
});

test('discrete names close and reopen without visiting other colors', () => {
  const purple = { ...pose(280), discreteColor: true };
  const yellow = { ...pose(60), discreteColor: true };
  assert.deepEqual(blendMobileView(purple, yellow, .25).marker, purple.marker);
  assert.equal(blendMobileView(purple, yellow, .5).markerScale, 0);
  assert.deepEqual(blendMobileView(purple, yellow, .75).marker, yellow.marker);
});

test('a partially built RGB plane grows directly to the next opening pose', () => {
  const start = { ...pose(0), space: 'rgb', cubeConstruction: { channels: [1, .2, 0], opacity: 1 } };
  const end = { ...start, cubeConstruction: { channels: [1, 1, 0], opacity: 1 } };
  const middle = blendMobileView(start, end, .5);
  assert.ok(Math.abs(middle.cubeConstruction.channels[1] - .6) < 1e-8);
  assert.equal(middle.cubeConstruction.channels[2], 0);
});

test('a second swipe can reverse to the intervening chapter and settle there', () => {
  const tick = clock();
  tick(0, 20);
  tick(.95, 5);
  tick(1.25, 4);
  const result = tick(1, 40);
  assert.equal(result.index, 1);
  assert.equal(result.transition, undefined);
  assert.ok(result.beat > 0);
});

test('yellow stays visible before its label rolls to Hue 60', () => {
  const yellow = { ...pose(60), discreteColor: true, readout: 'Yellow' };
  const number = { ...pose(60), discreteColor: true, outgoingLabel: 'Yellow', labelRoll: 0 };
  const middle = blendMobileView(yellow, number, .5);
  assert.equal(middle.labelReveal, 1);
  assert.equal(middle.markerScale, 1);
});
