// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/app-font.js: one saved font choice (the system font by default) and bigger text, which is a
// size only. Run with: node shared/test/app-font.js
'use strict';
const assert = require('assert');
const A = require('../app-font.js');

// Nothing saved, or an empty choice: the system font.
assert.strictEqual(A.font(undefined), A.SYSTEM);
assert.strictEqual(A.font(''), A.SYSTEM);
assert.strictEqual(A.font(null), A.SYSTEM);
// One named font is kept.
assert.strictEqual(A.font('Georgia'), 'Georgia');
assert.strictEqual(A.font('Courier New'), 'Courier New');
// A name we don't offer (or the wrong type) falls back to the system font.
assert.strictEqual(A.font('Comic Sans MS'), A.SYSTEM);
assert.strictEqual(A.font(42), A.SYSTEM);

// Bigger text: on or off, a boolean, off by default.
assert.strictEqual(A.big(undefined), false);
assert.strictEqual(A.big(false), false);
assert.strictEqual(A.big(true), true);
assert.strictEqual(A.big('yes'), false);

// The saved choice as a settings object gives it: defaults, then what was saved.
assert.deepStrictEqual(A.view({}), { font: '', bigText: false });
assert.deepStrictEqual(A.view({ font: 'Verdana', bigText: true }), { font: 'Verdana', bigText: true });
assert.deepStrictEqual(A.view({ font: 'Verdana', bigText: false }), { font: 'Verdana', bigText: false });
// Bigger text never changes the family.
assert.strictEqual(A.view({ font: 'Verdana', bigText: true }).font, A.view({ font: 'Verdana', bigText: false }).font);

// What the window gets: the family in a variable and its class only while it isn't the system font;
// bigger text as its own class.
const fakeDoc = () => {
  const vars = {};
  const classes = new Set();
  return {
    vars, classes,
    documentElement: {
      style: { setProperty: (k, v) => { vars[k] = v; }, removeProperty: (k) => { delete vars[k]; } },
      classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) },
    },
  };
};
let d = fakeDoc();
A.apply(d, {});
assert.deepStrictEqual(d.vars, {});
assert.ok(!d.classes.has('app-font'));
assert.ok(!d.classes.has('big-text'));

d = fakeDoc();
A.apply(d, { font: 'Georgia', bigText: true });
assert.strictEqual(d.vars['--app-font'], 'Georgia');
assert.ok(d.classes.has('app-font'));
assert.ok(d.classes.has('big-text'));

// Bigger text off keeps the font family.
A.apply(d, { font: 'Georgia', bigText: false });
assert.strictEqual(d.vars['--app-font'], 'Georgia', 'bigger text off keeps the font');
assert.ok(d.classes.has('app-font'));
assert.ok(!d.classes.has('big-text'));

// An unknown font: back to the system font, and the family variable goes.
A.apply(d, { font: 'Not a font', bigText: false });
assert.deepStrictEqual(d.vars, {});
assert.ok(!d.classes.has('app-font'));

// Bigger text zooms the shell and undoes that zoom on the Deck, which keeps its own text size.
const css = require('fs').readFileSync(require('path').join(__dirname, '../ui-look.css'), 'utf8');
assert.match(css, /html\.big-text body \{ zoom: 1\.15; \}/);
assert.match(css, /html\.big-text #deck \{ zoom: calc\(1 \/ 1\.15\); \}/);

console.log('app-font: ok');
