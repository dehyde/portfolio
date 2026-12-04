import test from 'node:test';
import assert from 'node:assert/strict';
import { createMobileStoryMotion, createDepthTransition } from '../experiments/color-space/story-mobile-motion.mjs';

test('scrolling gently accelerates mobile examples while axes stay scroll-driven', () => {
  const performanceDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'performance');
  const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
  let time = 0;
  Object.defineProperty(globalThis, 'performance', { configurable: true, value: { now: () => time } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { hidden: false } });
  const controller = new AbortController();
  try {
    const progress = createMobileStoryMotion(() => {}, controller.signal);
    progress('begin', 0, true, 0);
    time += 100;
    assert.ok(Math.abs(progress('begin', 0, true, 0) - .02) < 1e-8, 'names take five seconds per pass');
    const initial = progress('pair', .1, true, 100);
    time += 100;
    const resting = progress('pair', .1, true, 100);
    time += 100;
    const scrolling = progress('pair', .1, true, 150);
    assert.ok(scrolling - resting > resting - initial, 'scrolling adds a small speed boost');
    assert.ok(scrolling - resting < .03, 'the added progress remains bounded');
    time += 50;
    const settling = progress('pair', .1, true, 150);
    assert.ok(settling - scrolling > (resting - initial) * .55, 'the boost eases away after the swipe');
    time += 100;
    const normal = progress('pair', .1, true, 150);
    assert.ok(normal - settling < 2 * (settling - scrolling), 'idle playback returns to normal');
    assert.equal(progress('hue', .37, true, 150), .37, 'axis movement stays scroll-driven');
    assert.equal(progress('pair', .42, false, 150), .42, 'disabled motion follows scroll');
  } finally {
    controller.abort();
    Object.defineProperty(globalThis, 'performance', performanceDescriptor);
    if (documentDescriptor) Object.defineProperty(globalThis, 'document', documentDescriptor);
    else delete globalThis.document;
  }
});

test('a quick swipe shows the disk opening before lightness moves, in either direction', () => {
  const follow = createDepthTransition();
  assert.equal(follow(-.5, 0), -.5);
  const first = follow(1.5, 4000);
  assert.ok(first >= 0 && first < .2, 'an idle pause cannot skip the turn');
  let phase = first;
  for (let t = 4050; t <= 4350; t += 50) phase = follow(1.5, t);
  assert.ok(phase > .35 && phase < .75, 'the turn remains visible midway through');
  const reverse = follow(-.5, 4400);
  assert.ok(reverse < phase && reverse > 0, 'reversing changes direction immediately');
  for (let t = 4450; t <= 5500; t += 50) phase = follow(-.5, t);
  assert.equal(phase, -.5);
});

test('slow swipes track exactly, and direct chapter entry has no queued animation', () => {
  const follow = createDepthTransition();
  assert.equal(follow(1.6, 0), 1.6);
  assert.equal(follow(1.3, 10), 1.3);
  follow(null, 20);
  assert.equal(follow(.4, 30), .4);
  assert.equal(follow(.42, 70), .42);
  assert.equal(follow(.4, 110), .4);
});

test('the lightness rail catches up progressively after a fast turn', () => {
  const follow = createDepthTransition();
  follow(0, 0);
  let previous = 0;
  for (let time = 40; time <= 1200; time += 40) {
    const phase = follow(1.85, time);
    assert.ok(phase >= previous && phase - previous <= .126, 'no jump when the cylinder finishes opening');
    previous = phase;
  }
  assert.equal(previous, 1.85);
  assert.equal(follow(1.3, 1210), 1.3, 'ordinary lightness scrubbing is immediate again');
});
