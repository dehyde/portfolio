const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const source = readFileSync(join(__dirname, '../files/workplan-create-v2.html'), 'utf8');
const handler = source.match(/document\.addEventListener\('mouseup', \(ev\) => \{([\s\S]*?)\n  \}\);/)[1];

test('clicking the ghost body opens the creation menu', () => {
  let opened;
  const state = {
    press: { kind: 'create', lane0: 1, day0: 2, dragging: false, blocked: false, onCircle: false, hasCircle: true },
    preview: new Set(),
  };
  runInNewContext(`(function(ev) {${handler}})({})`, {
    S: state,
    clearInterval() {},
    toGrid: () => ({ gx: 0, gy: 0 }),
    openMenu: (lane, day) => { opened = [lane, day]; },
    hoverAt: () => null,
    paintSel() {},
    render() {},
    Set,
  });
  assert.deepEqual(opened, [1, 2]);
});
