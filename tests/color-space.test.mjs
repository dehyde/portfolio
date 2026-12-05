import test from 'node:test';
import assert from 'node:assert/strict';
import {
  spaces,
  axesFor,
  sampleCurve,
  samplePaletteCurve,
  palettePositions,
  curvePoint,
  presets,
  fromHex,
  positionOf,
  hex,
  editableColor,
  isEditablePosition,
  controlPosition,
  channelGuides,
  channelTrack,
  trackValueAt,
} from '../experiments/color-coordinates/model.mjs';
import { cameraTransform, constrainSliceDrag, homeCamera, orbit } from '../experiments/color-coordinates/camera.mjs';
import { projectedCloud, screenCloud, sliceContours } from '../experiments/color-coordinates/cloud.mjs';

function close(actual, expected, tolerance = 1e-5) {
  assert.equal(actual.length, expected.length);
  actual.forEach((v, i) =>
    assert.ok(Math.abs(v - expected[i]) < tolerance, `Component ${i}: ${v} versus ${expected[i]}`),
  );
}
const controls = presets[0].stops.map(fromHex);

test('out-of-gamut handles shape the native curve while palette colors stay displayable', () => {
  for (const [key, space] of Object.entries(spaces)) {
    const position = [6, 4, 2];
    const proxy = editableColor(space, space.unproject(position)).rgb;
    const colors = [controls[0], proxy, ...controls.slice(2)];
    const freeHandles = [null, { space: key, position }, null, null];
    const samples = samplePaletteCurve(colors, space, 5, null, freeHandles);
    const native = colors.map((rgb, index) => index === 1 ? position : positionOf(space, rgb));
    close(samples[2].position, curvePoint(native, 0.5));
    assert.ok(samples[2].clipped);
    assert.ok(samples.every(({ rgb }) => rgb.every((value) => value >= 0 && value <= 1)));
    assert.deepEqual(samples[0].rgb, controls[0]);
    assert.deepEqual(samples.at(-1).rgb, controls.at(-1));
    const other = space === spaces.rgb ? spaces.lab : spaces.rgb;
    close(controlPosition(other, proxy, freeHandles[1]), positionOf(other, proxy));
  }
});

test('the flat HSL grid samples only the disk at 50% lightness', () => {
  const camera = cameraTransform({ yaw: -.9, pitch: Math.PI / 2, zoom: 1 }, 200, 200, 100);
  const transform = { ...camera, flatSurface: true, project: ([x,,z]) => camera.project([x, 0, z]) };
  const points = screenCloud(spaces.hsl, spaces.hsl.boundarySurface(), transform, 400, 400, 12);
  assert.ok(points.length > 150);
  for (const point of points) {
    const [x, y, z] = camera.atDepth(point.x, point.y, point.depth);
    assert.ok(Math.hypot(x, z) <= 1);
    assert.ok(Math.abs(y) < 1e-8);
    close(point.rgb, spaces.hsl.color(spaces.hsl.unproject([x, 0, z])));
  }
});

test('slice emphasis preserves the grid positions, colors and sampled depths', () => {
  const transform = cameraTransform({ yaw: 0, pitch: 0, zoom: 1 }, 200, 200, 100);
  const triangles = spaces.rgb.boundarySurface();
  const baseline = screenCloud(spaces.rgb, triangles, transform, 400, 400, 20);
  const points = screenCloud(spaces.rgb, triangles, transform, 400, 400, 20, null, 0);
  assert.ok(points.length > 0);
  for (const point of points) {
    assert.equal(point.inSlice, true);
    assert.ok(isEditablePosition(spaces.rgb, transform.atDepth(point.x, point.y, 0)));
  }
  assert.deepEqual(points.map(({ inSlice, ...point }) => point), baseline);
  const tilted = cameraTransform(homeCamera(), 200, 200, 100);
  const depth = tilted.project(positionOf(spaces.rgb, controls[0]))[2];
  const projected = screenCloud(spaces.rgb, triangles, tilted, 400, 400, 12, null, depth);
  assert.ok(projected.some((point) => point.inSlice));
  assert.ok(projected.some((point) => !point.inSlice));
  for (const point of projected.filter((point) => point.inSlice)) {
    assert.ok(isEditablePosition(spaces.rgb, tilted.atDepth(point.x, point.y, depth)));
  }
  const end = constrainSliceDrag([200, 200], [400, 200], ([x, y]) => isEditablePosition(spaces.rgb, transform.atDepth(x, y, 0)));
  assert.ok(Math.abs(end[0] - 300) < 0.02);
  assert.ok(isEditablePosition(spaces.rgb, transform.atDepth(...end, 0)));
});

test('drag constraints stay on the original plane and inside the displayable gamut', () => {
  const transform = cameraTransform(homeCamera(), 500, 400, 180);
  for (const space of Object.values(spaces)) {
    const start = transform.project(positionOf(space, controls[0]));
    assert.ok(isEditablePosition(space, transform.atDepth(...start)));
    for (const [dx, dy] of [[1000, 0], [-1000, 0], [0, 1000], [0, -1000]]) {
      const end = constrainSliceDrag(start, [start[0] + dx, start[1] + dy], ([x, y]) => isEditablePosition(space, transform.atDepth(x, y, start[2])));
      const position = transform.atDepth(...end, start[2]);
      assert.ok(isEditablePosition(space, position), `${space.label} drag left the displayable area`);
      assert.ok(Math.abs(transform.project(position)[2] - start[2]) < 1e-8);
    }
  }
});

test('slice outlines enclose the grabbed color and handle a plane coincident with a cube face', () => {
  const transform = cameraTransform(homeCamera(), 200, 200, 100);
  for (const space of Object.values(spaces)) {
    const [x, y, depth] = transform.project(positionOf(space, controls[0]));
    const contours = sliceContours(space.boundarySurface(), transform.project, depth);
    let crossings = 0;
    for (const contour of contours) {
      contour.forEach(([ax, ay], i) => {
        const [bx, by] = contour[(i + 1) % contour.length];
        if ((ay > y) !== (by > y) && ax + (y - ay) * (bx - ax) / (by - ay) > x) crossings++;
      });
    }
    assert.equal(crossings % 2, 1, `${space.label} outline excludes the grabbed color`);
  }
  const front = cameraTransform({ yaw: 0, pitch: 0, zoom: 1 }, 200, 200, 100);
  const cube = spaces.rgb.boundarySurface();
  const [outline, ...otherContours] = sliceContours(cube, front.project, 1);
  assert.equal(otherContours.length, 0);
  assert.deepEqual(new Set(outline.map((point) => point.join(','))), new Set(['100,100', '100,300', '300,100', '300,300']));
  assert.deepEqual(sliceContours(cube, front.project, 2), []);
});

test('palette count and shift redistribute samples while preserving endpoints in every space', () => {
  for (const count of [2, 5, 12]) {
    const first = palettePositions(count, -100);
    const even = palettePositions(count, 0);
    const last = palettePositions(count, 100);
    assert.equal(first.length, count);
    assert.equal(first[0], 0);
    assert.equal(first.at(-1), 1);
    for (let i = 1; i < count - 1; i++) {
      assert.ok(first[i] < even[i] && even[i] < last[i]);
    }
    for (const space of Object.values(spaces)) {
      for (const positions of [first, even, last]) {
        const samples = samplePaletteCurve(controls, space, count, positions);
        assert.equal(samples.length, count);
        close(samples[0].rgb, controls[0]);
        close(samples.at(-1).rgb, controls[3]);
        const handles = controls.map((color) => positionOf(space, color));
        samples.forEach((sample, i) => close(sample.position, curvePoint(handles, positions[i])));
      }
    }
  }
});

test('changing drawing space fixes the controls and endpoints, and recomputes intermediate colors', () => {
  const original = structuredClone(controls);
  const middles = new Set();
  for (const space of Object.values(spaces)) {
    const samples = samplePaletteCurve(controls, space, 5);
    assert.deepEqual(samples[0].rgb, controls[0]);
    assert.deepEqual(samples.at(-1).rgb, controls[3]);
    const handles = controls.map((rgb) => positionOf(space, rgb));
    samples.forEach((sample, i) => {
      close(sample.position, curvePoint(handles, i / 4));
      if (!sample.clipped) close(positionOf(space, sample.rgb), sample.position);
    });
    middles.add(hex(samples[2].rgb));
  }
  assert.equal(middles.size, 3);
  assert.deepEqual(controls, original);
  assert.deepEqual(
    samplePaletteCurve(controls, spaces.rgb, 5).map((sample) => sample.rgb),
    sampleCurve(controls, 5),
  );
});

test('a red-to-cyan HSL diameter passes through gray, and neighboring reds stay near the hue seam', () => {
  const hsl = spaces.hsl;
  const diameter = [
    [0, 100, 50],
    [0, 40, 50],
    [180, 40, 50],
    [180, 100, 50],
  ].map(hsl.color);
  const samples = samplePaletteCurve(diameter, hsl, 161);
  close(samples[80].position, [0, 0, 0]);
  close(samples[80].rgb, [0.5, 0.5, 0.5]);
  assert.equal(hex(samples[80].rgb), '#808080');
  assert.ok(samples.every(({ clipped }) => !clipped));
  const reds = [358, 359, 1, 2].map((h) => hsl.color([h, 100, 50]));
  const [h, s] = hsl.coords(samplePaletteCurve(reds, hsl, 5)[2].rgb);
  assert.ok(Math.min(h, 360 - h) < 1e-7 && s > 99);
});

test('a Lab curve keeps its native geometry outside sRGB and exposes the clipped display color', () => {
  const colors = ['#FF0000', '#FF0000', '#0000FF', '#0000FF'].map(fromHex);
  const middle = samplePaletteCurve(colors, spaces.lab, 5)[2];
  close(
    middle.position,
    curvePoint(
      colors.map((rgb) => positionOf(spaces.lab, rgb)),
      0.5,
    ),
  );
  const raw = spaces.lab.color(spaces.lab.unproject(middle.position));
  assert.ok(raw.some((value) => value < 0 || value > 1));
  assert.equal(middle.clipped, true);
  close(
    middle.rgb,
    raw.map((value) => Math.max(0, Math.min(1, value))),
  );
});

test('the 3D cloud keeps each sample color as its screen position and depth change', () => {
  const home = cameraTransform(homeCamera(), 200, 200, 100);
  const rotated = cameraTransform({ yaw: 1.2, pitch: 0.75, zoom: 1 }, 200, 200, 100);
  for (const space of Object.values(spaces)) {
    const before = projectedCloud(space, home.project);
    const after = projectedCloud(space, rotated.project);
    assert.equal(before.length, 343);
    assert.deepEqual(
      before.map(({ color }) => color).sort(),
      after.map(({ color }) => color).sort(),
    );
    const red = before.find(({ color }) => color === '#FF0000');
    const rotatedRed = after.find(({ color }) => color === '#FF0000');
    close([red.x, red.y], home.project(positionOf(space, [1, 0, 0])).slice(0, 2));
    close([rotatedRed.x, rotatedRed.y], rotated.project(positionOf(space, [1, 0, 0])).slice(0, 2));
    assert.notDeepEqual([red.x, red.y], [rotatedRed.x, rotatedRed.y]);
    assert.ok(after[0].opacity < after.at(-1).opacity);
  }
});

test('aligned RGB cloud samples a smooth depth field and excludes dots outside the cube', () => {
  const { rgb } = spaces;
  const transform = cameraTransform({ yaw: 0, pitch: 0, zoom: 1 }, 200, 200, 100);
  const cloud = screenCloud(rgb, rgb.boundarySurface(), transform, 400, 400, 20);
  assert.equal(cloud.length, 100);
  const row = cloud.filter(({ y }) => y === 150).map(({ depth }) => depth);
  close(row, [...row].reverse());
  assert.ok(row[4] - row[0] > 0.4);
  for (let i = 1; i < row.length / 2; i++) {
    assert.ok(row[i] > row[i - 1]);
    assert.ok(row[i] - row[i - 1] < 0.2);
  }
  for (const { x, y, depth, rgb: color } of cloud) {
    assert.ok(x > 100 && x < 300 && y > 100 && y < 300 && depth > -1 && depth < 1);
    close(transform.project(positionOf(rgb, color)), [x, y, depth]);
  }
});

test('rotating and zooming changes the sampled colors while the depth pattern stays fixed', () => {
  const home = cameraTransform(homeCamera(), 200, 200, 100);
  const moved = cameraTransform({ yaw: 1.2, pitch: 0.75, zoom: 1.4 }, 200, 200, 100);
  for (const space of Object.values(spaces)) {
    const mesh = space.boundarySurface();
    const before = screenCloud(space, mesh, home, 400, 400, 20);
    const after = screenCloud(space, mesh, moved, 400, 400, 20);
    const beforeByPosition = new Map(before.map((point) => [[point.x, point.y].join(), point]));
    const matching = after.filter(({ x, y }) => beforeByPosition.has([x, y].join()));
    assert.ok(matching.length > 20);
    assert.ok(
      matching.some(({ x, y, rgb }) => hex(rgb) !== hex(beforeByPosition.get([x, y].join()).rgb)),
    );
    for (const { x, y, depth, depthFraction, rgb } of matching) {
      assert.equal(depthFraction, beforeByPosition.get([x, y].join()).depthFraction);
      assert.equal(x % 20, 10);
      assert.equal(y % 20, 10);
      close(moved.project(positionOf(space, rgb)), [x, y, depth], 0.001);
    }
  }
});

test('the anchored grid scales with zoom and retains each sample color', () => {
  const anchor = { x: 210, y: 190 };
  const camera = { yaw: -0.62, pitch: 0.34, zoom: 0.85 };
  const zoomed = { ...camera, zoom: 1.3 };
  const ratio = zoomed.zoom / camera.zoom;
  const mesh = spaces.rgb.boundarySurface();
  const initial = screenCloud(
    spaces.rgb,
    mesh,
    cameraTransform(camera, anchor.x, anchor.y, 100),
    420,
    380,
    28,
    { ...anchor, scale: 1 },
  );
  const after = screenCloud(
    spaces.rgb,
    mesh,
    cameraTransform(zoomed, anchor.x, anchor.y, 100),
    420,
    380,
    28 * ratio,
    { ...anchor, scale: ratio },
  );
  let compared = 0;
  for (const point of initial) {
    const x = anchor.x + (point.x - anchor.x) * ratio;
    const y = anchor.y + (point.y - anchor.y) * ratio;
    const match = after.find((p) => Math.hypot(p.x - x, p.y - y) < 1e-7);
    if (!match) continue;
    compared++;
    close(match.rgb, point.rgb);
    assert.ok(Math.abs(match.depthFraction - point.depthFraction) < 1e-10);
  }
  assert.ok(compared > 20);
});

test('the silhouette surfaces are closed and follow each space’s boundary', () => {
  const key = (p) => p.map((v) => Math.round(v * 1e8)).join(',');
  for (const space of Object.values(spaces)) {
    const edges = new Map();
    const triangles = space.boundarySurface();
    for (const face of triangles) {
      const ids = face.map(key);
      assert.equal(new Set(ids).size, 3);
      for (const [i, position] of face.entries()) {
        const edge = [ids[i], ids[(i + 1) % 3]].sort().join('|');
        edges.set(edge, (edges.get(edge) ?? 0) + 1);
        if (space === spaces.hsl) {
          const [x, y, z] = position;
          assert.ok(Math.abs(Math.abs(y) - 1) < 1e-8 || Math.abs(Math.hypot(x, z) - 1) < 1e-8);
        } else {
          const rgb = space.color(space.unproject(position));
          assert.ok(rgb.every((v) => v > -1e-5 && v < 1.00001));
          assert.ok(rgb.some((v) => Math.abs(v) < 1e-5 || Math.abs(v - 1) < 1e-5));
        }
      }
    }
    assert.ok(edges.size > 0);
    assert.ok([...edges.values()].every((count) => count === 2));
  }
  const labVertices = new Set(spaces.lab.boundarySurface().flat().map(key));
  assert.ok(labVertices.has(key(positionOf(spaces.lab, [0.5, 1, 0.5]))));
});

test('RGB axes run from the shared black origin to each pure primary', () => {
  const axes = axesFor(spaces.rgb, controls[0]);
  assert.equal(axes.length, 3);
  axes.forEach(({ points }, index) => {
    close(points[0].position, [-1, -1, -1]);
    close(points[0].color, [0, 0, 0]);
    const primary = [0, 0, 0];
    primary[index] = 1;
    close(points.at(-1).color, primary);
    close(points.at(-1).position, positionOf(spaces.rgb, primary));
  });
});

test('the HSL hue ring closes and its saturation spoke follows the selected color', () => {
  for (const [h, s, l] of [
    [359, 50, 30],
    [90, 50, 80],
  ]) {
    const selected = spaces.hsl.color([h, s, l]);
    const [ring, spoke, vertical] = axesFor(spaces.hsl, selected);
    assert.deepEqual(ring.labels, []);
    close(ring.points[0].position, ring.points.at(-1).position);
    close(ring.points[0].color, ring.points.at(-1).color);
    for (const {
      position: [x, y, z],
    } of ring.points)
      close([Math.hypot(x, z), y], [1, 0]);
    close(spoke.points[0].position, spaces.hsl.position([h, 0, l]));
    close(spoke.points.at(-1).position, spaces.hsl.position([h, 100, l]));
    close(spoke.points[(spoke.points.length - 1) / 2].color, selected);
    close(vertical.points[0].position, [0, -1, 0]);
    close(vertical.points.at(-1).position, [0, 1, 0]);
  }
  for (const gray of [0, 0.5, 1]) {
    const [, spoke] = axesFor(spaces.hsl, [gray, gray, gray]);
    assert.deepEqual(spoke, { points: [], labels: [] });
  }
});

test('the HSL saturation reference is radial and horizontal at any camera angle', async () => {
  const { hslSaturationReference } = await import('../experiments/color-coordinates/plot.mjs?v=bidirectional-saturation');
  for (const yaw of [-2.7, -0.62, 0, 0.8, 2.4]) {
    for (const pitch of [-1, 0, 0.8]) {
      const axis = hslSaturationReference(yaw);
      const start = axis.points[0].position, center = axis.points[24].position, end = axis.points.at(-1).position;
      close(center, [0, 0, 0]);
      close([Math.hypot(start[0], start[2]), start[1]], [1, 0]);
      close([Math.hypot(end[0], end[2]), end[1]], [1, 0]);
      close(axis.points[24].color, [0.5, 0.5, 0.5]);
      for (const point of axis.points) close(point.color, spaces.hsl.color(spaces.hsl.unproject(point.position)));
      const project = cameraTransform({ yaw, pitch, zoom: 1 }, 100, 100, 50).project;
      const projectedStart = project(start), projectedCenter = project(center), projectedEnd = project(end);
      close([projectedEnd[1] - projectedStart[1], projectedEnd[2] - projectedStart[2]], [0, 0]);
      assert.ok(projectedStart[0] < projectedCenter[0] && projectedEnd[0] > projectedCenter[0]);
    }
  }
});

test('Lab axes preserve their signed directions and show displayable colors at their true positions', () => {
  const [lightness, a, b] = axesFor(spaces.lab, controls[0]);
  for (const {
    position: [x, , z],
  } of lightness.points)
    close([x, z], [0, 0]);
  for (const {
    position: [, y, z],
  } of a.points)
    close([y, z], [0, 0]);
  for (const {
    position: [x, y],
  } of b.points)
    close([x, y], [0, 0]);
  assert.ok(a.points[0].position[0] < 0 && a.points.at(-1).position[0] > 0);
  assert.ok(b.points[0].position[2] < 0 && b.points.at(-1).position[2] > 0);
  close(lightness.points[0].color, [0, 0, 0]);
  close(lightness.points.at(-1).color, [1, 1, 1]);
  for (const { points } of [lightness, a, b]) {
    for (const { position, color } of points) {
      assert.ok(color.every((v) => v >= 0 && v <= 1));
      close(positionOf(spaces.lab, color), position);
    }
  }
});

test('a shared palette survives every viewing-space and geometric round trip', () => {
  const samples = sampleCurve(controls, 41);
  for (const space of Object.values(spaces)) {
    for (const sample of [
      ...samples,
      [0, 0, 0],
      [1, 1, 1],
      [0.4, 0.4, 0.4],
      [0, 1, 0],
      [1, 0, 0],
    ]) {
      close(space.color(space.unproject(positionOf(space, sample))), sample);
    }
  }
  close(samples[0], controls[0]);
  close(samples.at(-1), controls[3]);
  assert.deepEqual(sampleCurve(controls, 5).map(hex), [
    '#5241C8',
    '#8E46C8',
    '#C55FA6',
    '#EE8B7C',
    '#FCCA67',
  ]);
});
test('HSL places hue on a circle, saturation on its radius and lightness on its vertical axis', () => {
  close(spaces.hsl.position([90, 100, 50]), [0, 0, 1]);
  close(spaces.hsl.position([270, 0, 100]), [0, 1, 0]);
  const p = spaces.hsl.position([359, 80, 50]),
    q = spaces.hsl.position([1, 80, 50]);
  assert.ok(Math.hypot(...p.map((v, i) => v - q[i])) < 0.03);
  close(spaces.hsl.color([0, 100, 50]), [1, 0, 0]);
});
test('Lab uses sRGB/D65 primary reference values and reports edits outside the display gamut', () => {
  close(spaces.lab.coords([1, 0, 0]), [53.2408, 80.0925, 67.2032], 1e-3);
  const edit = editableColor(spaces.lab, [50, 120, 120]);
  assert.equal(edit.clipped, true);
  assert.ok(edit.rgb.every((v) => v >= 0 && v <= 1));
});
test('neutral HSL handles expose the channels that can change their visible color', () => {
  const transform = cameraTransform(homeCamera(), 400, 220, 150);
  const axes = (rgb) =>
    channelGuides(spaces.hsl, rgb, transform.project).map((guide) => guide.index);
  assert.deepEqual(axes([0, 0, 0]), [2]);
  assert.deepEqual(axes([1, 1, 1]), [2]);
  assert.deepEqual(axes([0.5, 0.5, 0.5]), [1, 2]);
});
test('a projected color path is not reconstructed from just the transformed handles', () => {
  const exact = positionOf(spaces.hsl, curvePoint(controls, 0.5));
  const different = curvePoint(
    controls.map((c) => positionOf(spaces.hsl, c)),
    0.5,
  );
  assert.ok(Math.hypot(...exact.map((v, i) => v - different[i])) > 0.1);
});
test('free dragging stays on the pointer plane at different yaw, pitch, roll and zoom', () => {
  const camera = homeCamera();
  for (const zoom of [0.6, 1, 1.85]) {
    orbit(camera, 65, 12);
    camera.zoom = zoom;
    camera.roll = -.17;
    const transform = cameraTransform(camera, 400, 220, 150);
    const [x, y, z] = transform.project([-0.8, 0.4, 0.2]);
    const edited = transform.atDepth(x + 20, y - 18, z);
    close(transform.project(edited), [x + 20, y - 18, z]);
  }
});
test('scrubbing a projected channel picks its visible color in either direction', () => {
  const { project } = cameraTransform(homeCamera(), 400, 220, 150);
  for (const space of Object.values(spaces)) {
    const base = space.coords(controls[0]);
    for (const [axis, channel] of space.channels.entries()) {
      const track = channelTrack(space, base, axis, project);
      for (const sample of track.points.slice(1, -1)) {
        const picked = trackValueAt(track, sample.point, base[axis], channel);
        const coords = [...base];
        coords[axis] = picked;
        close(project(space.position(coords)), sample.point);
        close(space.color(coords), sample.rgb, 0.00002);
      }
    }
  }
});

test('rail rings lie on boundary faces and a closed hue rail has no endpoints', () => {
  const identity = point => point;
  const rgb = spaces.rgb.coords(controls[0]);
  for (const axis of [0, 1, 2]) {
    const { rings } = channelTrack(spaces.rgb, rgb, axis, identity);
    assert.equal(rings.length, 2);
    for (const [side, ring] of rings.entries()) {
      close(ring[0], ring.at(-1));
      assert.ok(ring.every(point => point[axis] === (side ? 1 : -1)));
    }
  }
  const hsl = spaces.hsl.coords(controls[0]);
  assert.equal(channelTrack(spaces.hsl, hsl, 0, identity).rings.length, 0);
  assert.equal(channelTrack(spaces.hsl, hsl, 1, identity).rings.length, 1);
  assert.equal(channelTrack(spaces.hsl, hsl, 2, identity).rings.length, 2);
  const lab = spaces.lab.coords(controls[0]);
  for (const ring of channelTrack(spaces.lab, lab, 1, identity).rings) {
    const colors = ring.map(point => spaces.lab.color(spaces.lab.unproject(point)));
    assert.ok([0, 1, 2].some(i => [0, 1].some(side => colors.every(c => Math.abs(c[i] - side) < 0.02))));
  }
});

test('the HSL handles for Afterglow P4 have distinct hit targets at the default angle', () => {
  const space = spaces.hsl;
  const selected = controls[3];
  const camera = { ...homeCamera(), ...space.camera };
  for (const scale of [120, 150, 210]) {
    const { project } = cameraTransform(camera, 400, 220, scale);
    const handles = channelGuides(space, selected, project);
    assert.equal(handles.length, 3);
    for (const handle of handles) {
      for (const other of handles.filter((g) => g.index > handle.index)) {
        assert.ok(Math.hypot(handle.x - other.x, handle.y - other.y) >= 26);
      }
      const start = space.coords(selected);
      const end = [...start];
      const track = channelTrack(space, start, handle.index, project);
      end[handle.index] = trackValueAt(track, [handle.x, handle.y], start[handle.index], space.channels[handle.index]);
      const projectedEnd = project(space.position(end));
      close(projectedEnd.slice(0, 2), [handle.x, handle.y], 0.1);
      for (const i of [0, 1, 2].filter((i) => i !== handle.index)) {
        assert.equal(end[i], start[i]);
      }
    }
  }
});

test('axis crossings follow the curve depth at the overlap', async () => {
  const { drawForegroundAxes } = await import('../experiments/color-coordinates/plot.mjs?v=depth-axes');
  let strokes = 0;
  const ctx = {
    createLinearGradient: () => ({ addColorStop() {} }),
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() { strokes++; },
  };
  const axis = depth => [{ points: [
    { position: [0, -20, depth], color: [1, 0, 0] },
    { position: [0, 20, depth], color: [1, 0, 0] },
  ] }];
  const curve = [[-20, 0, 0], [20, 0, 0]];
  drawForegroundAxes(ctx, axis(-1), point => point, curve, 0);
  assert.equal(strokes, 0);
  drawForegroundAxes(ctx, axis(1), point => point, curve, 0);
  assert.ok(strokes > 0);
});

test('palette midpoint reaches near both ends while preserving endpoint colors', () => {
  for (const midpoint of [0.05, 0.5, 0.95]) {
    const shift = -100 * Math.log2(Math.log(midpoint) / Math.log(0.5));
    const positions = palettePositions(5, shift);
    assert.equal(positions[0], 0);
    assert.equal(positions.at(-1), 1);
    assert.ok(Math.abs(positions[2] - midpoint) < 1e-10);
    assert.ok(positions.every((value, i) => i === 0 || value > positions[i - 1]));
  }
});

test('the HSL hue axis is thinner only in thumbnail rendering', async () => {
  const { drawAxes } = await import('../experiments/color-coordinates/plot.mjs?v=thin-hue-thumbnail');
  const widths = [];
  const ctx = {
    createLinearGradient: () => ({ addColorStop() {} }),
    beginPath() {}, moveTo() {}, lineTo() {},
    stroke() { widths.push(this.lineWidth); },
  };
  const axes = axesFor(spaces.hsl, [1, 0, 0]);
  drawAxes(ctx, axes, point => point, false, 0, axes[0]);
  assert.ok(widths.every(width => Math.abs(width - 1.7) < 1e-9));
  widths.length = 0;
  drawAxes(ctx, axes, point => point, true, 1, axes[0]);
  assert.ok(widths.some(width => Math.abs(width - 0.75) < 1e-9));
  assert.ok(widths.some(width => Math.abs(width - 1.2) < 1e-9));
});
