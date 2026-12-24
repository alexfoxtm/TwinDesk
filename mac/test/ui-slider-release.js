// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/control.js UI.slider: while it is held a render leaves it alone, and once it is let go it follows
// the state again, also when it was only pressed (the browser sends no 'change' for an unchanged value).
// Run with: node mac/test/ui-slider-release.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const window = { MacShareProtocol: require('../../shared/protocol.js') };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../control.js'), 'utf8'), {
  window, setTimeout,
  I18n: { t: (s) => s },
  document: { createElement: (tag) => ({ tag, children: [], append(c) { this.children.push(c); }, setAttribute() {} }) },
});
const { UI } = window;
const tick = () => new Promise((r) => setTimeout(r, 1));

(async () => {
  for (const release of ['onpointerup', 'onpointercancel']) {
    const changes = [];
    const s = UI.slider({ min: 0, max: 1, step: 0.05, format: (v) => `${Math.round(v * 100)}%` }, (v) => changes.push(v));
    const [input, out] = s.el.children;
    s.set(0.5);
    input.onpointerdown();
    s.set(0.6);
    assert.strictEqual(input.value, '0.5', 'held: a render does not move it');
    input[release]();
    s.set(0.6);
    assert.strictEqual(input.value, '0.5', 'the change that may follow the release comes first');
    await tick();
    s.set(0.8);
    assert.strictEqual(input.value, '0.8', `${release}: let go with the value unchanged, it follows again`);
    assert.strictEqual(out.textContent, '80%');
    assert.deepStrictEqual(changes, [], 'nothing was sent');

    input.onpointerdown();
    input.value = '0.3';
    input.oninput();
    input[release]();
    input.onchange();
    assert.deepStrictEqual(changes, [0.3], 'a real drag is sent');
    s.set(0.3);
    assert.strictEqual(input.value, '0.3');
  }
  console.log('ui slider release: ok');
})().catch((e) => { console.error(e); process.exit(1); });
