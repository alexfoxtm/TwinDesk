// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac window's row kit: a row names its only control, and a clickable row is a keyboard
// target. Loads the real mac/control.js into the Mac window's stand-in DOM (shared/test/
// mac-window-refresh.js), builds rows, and reads back the attributes a browser would use.
// Run: node shared/test/ui-row-name.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { REPO, makeContext } = require(path.join(__dirname, 'mac-window-refresh.js'));

const { context } = makeContext();
// The scripts mac/control.js needs before it, in the window's order.
for (const rel of ['shared/lang/en.js', 'shared/i18n.js', 'mac/i18n.js', 'shared/protocol.js', 'mac/control.js']) {
  vm.runInContext(fs.readFileSync(path.join(REPO, rel), 'utf8'), context, { filename: rel });
}
const { UI } = context;
assert.ok(UI && UI.row, 'the kit loaded');

const labelOf = (control) => {
  const id = control.getAttribute('aria-labelledby');
  if (!id) return null;
  let found = null;
  const walk = (n) => {
    for (const c of n.childNodes || []) {
      if (!c || !c.tagName) continue;
      if (c.getAttribute('id') === id) found = c;
      walk(c);
    }
  };
  walk(context.document.body);
  return found && found.textContent;
};

// One select in its row: the row's label is its name, through aria-labelledby.
const sel = UI.select([{ value: 1, label: 'One' }], () => {});
const row = UI.row('Picture quality', '', [sel]);
context.document.body.append(row);
assert.strictEqual(sel.el.getAttribute('aria-labelledby'), row.label.getAttribute('id'), 'the select is named by the row label');
assert.strictEqual(labelOf(sel.el), 'Picture quality', 'and that label is the row’s own text');

// The label renamed later (a device's name): the name follows, no copy to go stale.
row.label.textContent = 'Picture quality for Synthetic iPad';
assert.strictEqual(labelOf(sel.el), 'Picture quality for Synthetic iPad', 'a renamed label renames the control');

// Already named by the kit ({ label }): the row leaves it alone.
const sw = UI.switch(() => {}, { label: 'Share apps' });
const namedRow = UI.row('Share apps', '', [sw]);
context.document.body.append(namedRow);
assert.strictEqual(sw.el.getAttribute('aria-labelledby'), null, 'a named switch keeps its own name');

// Two controls in one row: no guess about which the label means.
const a = UI.select([], () => {});
const b = UI.button('Apply', () => {});
const pairRow = UI.row('Size', '', [a, b]);
context.document.body.append(pairRow);
assert.strictEqual(a.el.getAttribute('aria-labelledby'), null, 'a row with two controls names neither');
assert.strictEqual(b.getAttribute('aria-labelledby'), null, 'a row with two controls names neither');

// A clickable row with no controls is a button: a tab stop, and Enter or Space fires it.
let clicks = 0;
const clickRow = UI.row('Open the picture', 'A hint', [], { onClick: () => { clicks++; } });
context.document.body.append(clickRow);
assert.strictEqual(clickRow.getAttribute('role'), 'button', 'a clickable row has a button role');
assert.strictEqual(clickRow.getAttribute('tabindex'), '0', 'and is a tab stop');
clickRow.onkeydown({ key: 'Enter', preventDefault() {} });
clickRow.onkeydown({ key: ' ', preventDefault() {} });
assert.strictEqual(clicks, 2, 'Enter and Space both fire it');
clickRow.onkeydown({ key: 'a', preventDefault() {} });
assert.strictEqual(clicks, 2, 'another key does not');

// A clickable row that holds controls keeps them as the keyboard path: no button role around them.
const held = UI.switch(() => {});
let heldClicks = 0;
const heldRow = UI.row('Turn it on', '', [held], { onClick: () => { heldClicks++; } });
context.document.body.append(heldRow);
assert.strictEqual(heldRow.getAttribute('role'), null, 'a row with a control is not itself a button');
assert.strictEqual(heldRow.getAttribute('tabindex'), null, 'and adds no second tab stop');

// That button shows where the keyboard is.
const css = fs.readFileSync(path.join(REPO, 'mac/control.css'), 'utf8');
assert.match(css, /\.row\.clickable\[role="button"\]:focus-visible\s*\{[^}]*outline:/, 'a focusable row has a focus ring');

console.log('ui-row-name: ok');
