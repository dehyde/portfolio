import test from 'node:test';
import assert from 'node:assert/strict';
import { createMobileStoryMotion } from '../experiments/color-space/story-mobile-motion.mjs';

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
