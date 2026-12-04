import test from 'node:test';
import assert from 'node:assert/strict';
import { curvePoint } from "../experiments/color-coordinates/model.mjs";
import { heroCurvePoints, prefixControls } from '../experiments/color-coordinates/hero-curve.mjs';

// Measure the handles in a frame attached to the endpoints. A rigid rotation,
// translation or uniform zoom leaves both coordinates unchanged.
function relativeHandles([start, first, second, end]) {
  const dx = end[0] - start[0], dz = end[2] - start[2];
  const squaredLength = dx * dx + dz * dz;
  return [first, second].map(handle => {
    const x = handle[0] - start[0], z = handle[2] - start[2];
    return [(x * dx + z * dz) / squaredLength, (z * dx - x * dz) / squaredLength];
  });
}

test('the first morph arrives after half a cycle, then follows the full cadence', () => {
  function movementDuring(start) {
    const first = heroCurvePoints(start).flat();
    return Math.max(...heroCurvePoints(start + 200).flat().map((value, i) => Math.abs(value - first[i])));
  }
  for (const cycleOffset of [0, 4500]) {
    assert.ok(movementDuring(cycleOffset + 2000) < .04, 'points still drift before the morph');
    assert.ok(movementDuring(cycleOffset + 2600) > .2, 'the curve is changing shape');
  }
});

test('both handles reshape the curve through each hold and subsequent transition', () => {
  for (let start = 0; start < 27000; start += 4500) {
    const initial = relativeHandles(heroCurvePoints(start));
    const hold = [750, 1500, 2250, 3000].map(t => relativeHandles(heroCurvePoints(start + t)));
    const next = relativeHandles(heroCurvePoints(start + 4500));
    for (let i = 0; i < 2; i++) {
      const displacement = pose => Math.hypot(...pose[i].map((v, axis) => v - initial[i][axis]));
      assert.ok(Math.max(...hold.map(displacement)) > .045);
      assert.ok(displacement(next) > .12);
    }
  }
});

test('all four points reverse radial direction, stay in gamut and pass smoothly into each hold', () => {
  const previousRadii = [0, 0, 0, 0];
  const inward = new Set(), outward = new Set();
  for (let t = 0; t <= 54000; t += 40) {
    for (const [i, [x, y, z]] of heroCurvePoints(t).entries()) {
      const radius = Math.hypot(x, z);
      assert.ok(radius <= 1 && Math.abs(y) < 1);
      if (t && radius < previousRadii[i] - .001) inward.add(i);
      if (t && radius > previousRadii[i] + .001) outward.add(i);
      previousRadii[i] = radius;
    }
  }
  assert.equal(inward.size, 4);
  assert.equal(outward.size, 4);
  for (let t = 4500; t <= 54000; t += 4500) {
    const before = heroCurvePoints(t - 1);
    const after = heroCurvePoints(t + 1);
    after.forEach((p, i) => assert.ok(p.every((v, a) => Math.abs(v - before[i][a]) < .001)));
  }
});

test('the folding handles define the exact visible prefix down to a single point', () => {
  const controls = heroCurvePoints(1750);
  for (const length of [0, .02, .3, .75, 1]) {
    const prefix = prefixControls(controls, length);
    for (const sample of [0, .1, .5, .9, 1]) {
      const expected = curvePoint(controls, length * sample);
      curvePoint(prefix, sample).forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 1e-10));
    }
    if (!length) prefix.forEach(point => assert.deepEqual(point, controls[0]));
  }
});
