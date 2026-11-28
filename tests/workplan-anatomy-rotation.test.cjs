const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const page = readFileSync(join(__dirname, '../cases/workplan.html'), 'utf8');
const code = page.slice(page.indexOf('const anatomyChoices ='), page.indexOf('const chapters='));

test('anatomy alternates and stops when motion is paused', () => {
  const listeners = {};
  const choices = [
    { checked: true, addEventListener() {} },
    { checked: false, addEventListener() {} },
  ];
  let tick;
  const context = {
    paused: false,
    document: { querySelectorAll: () => choices },
    motionButton: { addEventListener: (_, fn) => { listeners.motion = fn; } },
    mediaQuery: { addEventListener() {} },
    setInterval: fn => { tick = fn; return 1; },
    clearInterval: () => { tick = undefined; },
  };
  runInNewContext(code, context);
  tick();
  assert.equal(choices[1].checked, true);
  choices[0].checked = false;
  context.paused = true;
  listeners.motion();
  assert.equal(tick, undefined);
});
