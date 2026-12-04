import test from 'node:test';
import assert from 'node:assert/strict';
import { createMobileStoryMotion, routeFrame } from '../experiments/color-space/story-mobile-motion.mjs';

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
  assert.equal(turn.index, 1);
  assert.ok(turn.leaving > .3 && turn.leaving < .7);
  assert.ok(tick(1).leaving < turn.leaving);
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
  assert.equal(tick(4).moving, false);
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
