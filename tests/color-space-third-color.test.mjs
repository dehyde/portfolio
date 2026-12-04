import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraTransform } from '../experiments/color-coordinates/camera.mjs';
import { fromHex, hex, isEditablePosition, positionOf, spaces } from '../experiments/color-coordinates/model.mjs';
import { createThirdColorSampler } from '../experiments/color-coordinates/story-third-color.mjs';

test('third-color candidates are displayable and rendered at their actual positions', () => {
  const pairs = [
    ['#5241C8', '#FCCA67'], ['#C1A29D', '#B28C88'], ['#947A84', '#CEAC99'],
    ['#000000', '#FFFFFF'], ['#F00000', '#00FF00'],
  ];
  for (const yaw of [-1.2, -.62, .79]) {
    for (const pair of pairs) {
      const transform = cameraTransform({ yaw, pitch: .68, zoom: .85 }, 200, 240, 120);
      const colors = pair.map(fromHex);
      const sample = createThirdColorSampler(transform, colors, 390, 500);
      for (const phase of [0, .2, .4, .6, .8, .999]) {
        const candidate = sample(phase);
        const projected = transform.project(positionOf(spaces.hsl, candidate.rgb));
        assert.ok(isEditablePosition(spaces.hsl, candidate.position), 'candidate is in the HSL volume');
        assert.ok(Math.hypot(projected[0] - candidate.screen[0], projected[1] - candidate.screen[1]) < .01,
          'candidate color projects to the displayed location');
      }
    }
  }
});

test('representative candidates are vivid and create sharp geometric detours', () => {
  for (const pair of [['#2857C6', '#F4AB43'], ['#C1A29D', '#B28C88'], ['#947A84', '#CEAC99'], ['#5241C8', '#FCCA67']]) {
    const colors = pair.map(fromHex);
    const endpoints = colors.map(color => positionOf(spaces.hsl, color));
    const transform = cameraTransform({ yaw: .79, pitch: .68, zoom: .85 }, 200, 220, 110);
    const sample = createThirdColorSampler(transform, colors, 390, 500);
    assert.equal(hex(sample(0).rgb), '#FF0A0A', 'vivid red appears first when it is a strong detour');
    for (const phase of [0, .1, .2, .32, .42, .52, .65, .75, .85, .99]) {
      const [, saturation, lightness] = spaces.hsl.coords(sample(phase).rgb);
      assert.ok(saturation >= 80 && lightness >= 48 && lightness <= 78, 'candidate stays vivid during transitions');
    }
    for (const phase of [0, .32, .65, .99]) {
      const candidate = sample(phase);
      const [, saturation, lightness] = spaces.hsl.coords(candidate.rgb);
      const vectors = endpoints.map(point => point.map((value, i) => value - candidate.position[i]));
      const dot = vectors[0].reduce((sum, value, i) => sum + value * vectors[1][i], 0);
      const angle = Math.acos(Math.max(-1, Math.min(1, dot / (Math.hypot(...vectors[0]) * Math.hypot(...vectors[1])))));
      assert.ok(saturation >= 80 && lightness >= 48 && lightness <= 78, 'candidate is vivid and visible');
      assert.ok(angle < Math.PI / 2 + .08, 'candidate forces a pronounced detour');
      const control = candidate.position.map((value, i) => 2 * value - (endpoints[0][i] + endpoints[1][i]) / 2);
      assert.equal(isEditablePosition(spaces.hsl, control), false,
        'the halfway quadratic control lies outside the HSL volume');
    }
  }
});
