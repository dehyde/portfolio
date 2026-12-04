import test from 'node:test';
import assert from 'node:assert/strict';
import { paletteLink, paletteText, readSharedPalette } from '../experiments/color-coordinates/palette-export.mjs';

const palette = {
  key: 'hsl', drawIn: 'lab', colorCount: 9, shift: 117,
  controls: [[.12, .3, .8], [1, .1, .5], [.412345678912345, .8, .2], [1, .9, .7]],
  freeHandles: [null, { space: 'lab', position: [1.1, -.25, 2] }, null, null],
};
const base = 'https://example.com/experiments/color-coordinates/playground.html?view=story#studio';
test('an editable link restores both spaces, precision, free handles and sampling', () => {
  const link = new URL(paletteLink(base, palette));
  assert.equal(link.pathname, new URL(base).pathname);
  assert.equal(link.search, '');
  assert.deepEqual(readSharedPalette(link.hash), palette);
});
test('malformed shares cannot partially restore a palette', () => {
  assert.equal(readSharedPalette('#hue'), null);
  for (const hash of ['#palette=', '#palette=!!!', '#palette=' + 'A'.repeat(4100)]) {
    assert.throws(() => readSharedPalette(hash));
  }
  for (const edits of [{ key: 'constructor' }, { controls: [] }, { colorCount: 0 },
    { shift: 9000 }, { freeHandles: [{ space: 'rgb', position: [0,0,0] }, null, null, null] }]) {
    const hash = new URL(paletteLink(base, { ...palette, ...edits })).hash;
    assert.throws(() => readSharedPalette(hash));
  }
});
test('code exports include every displayed swatch in order', () => {
  const colors = ['#001122', '#333333', '#FFFFFF'];
  assert.deepEqual(JSON.parse(paletteText(colors, 'json')), colors);
  assert.equal(paletteText(colors, 'css'), ':root {\n  --color-1: #001122;\n  --color-2: #333333;\n  --color-3: #FFFFFF;\n}');
});
