// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files page on the Mac: a long file or folder name must not push a control out of a narrow
// card. The cards clip (overflow: hidden), so an overflowing row hides its button.
// Run: node shared/test/ui-files-narrow.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.join(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

// Every declaration that applies to one exact selector, in source order (later wins).
function declarations(css, selector) {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selectors]) => selectors.split(',').some((one) => one.trim() === selector))
    .flatMap(([, , body]) => body.split(';').map((part) => part.trim()).filter(Boolean));
}

function value(css, selector, property) {
  let found = null;
  for (const part of declarations(css, selector)) {
    const at = part.indexOf(':');
    if (at !== -1 && part.slice(0, at).trim() === property) found = part.slice(at + 1).trim();
  }
  return found;
}

// The controls stay in their row only while the text column can shrink. These are the
// layout facts the wrap rule depends on; if one changes, the wrap rule must be revisited.
test('the Files rows keep a shrinkable text column beside fixed controls', () => {
  const control = read('mac/control.css');
  assert.equal(value(control, '.row .text', 'min-width'), '0');
  assert.equal(value(control, '.row .controls', 'flex'), 'none');
  assert.match(value(control, '.card', 'overflow'), /hidden/);
  const pages = read('mac/control-pages.css');
  assert.equal(value(pages, '.hist-text', 'min-width'), '0');
  assert.equal(value(pages, '.hist-text', 'flex'), '1');
  assert.match(value(pages, '.hist-preview', 'white-space'), /nowrap/);
  assert.match(value(pages, '.hist-preview', 'text-overflow'), /ellipsis/);
});

// A long unbroken name is what overflows: a path or a German compound file name has no space
// to break at. Network folders is not a .pair grid: UI.pair puts two .dir-sec directions in
// one .card.dir-one, and each row's text column can already shrink (min-width: 0), so its
// name paints over the controls beside it instead of pushing them out. anywhere (not
// break-word) also lowers the min-content width, so the name wraps inside its column.
test('a long name wraps in the Files page, in Direct and Multi-device alike', () => {
  for (const file of ['mac/control-pages.css', 'mac/mesh/control-pages.css']) {
    const css = read(file);
    for (const selector of ['#page-files .row .text', '#page-files .hist-text', '#page-files .note']) {
      assert.equal(value(css, selector, 'overflow-wrap'), 'anywhere', `${selector} in ${file}`);
    }
  }
});

// The File Shelf is a fixed 420 px panel. Its name wraps and its item is the part that
// shrinks, so Show in Finder stays inside the panel however long the name or the label is.
test('the File Shelf name wraps while its action keeps its place', () => {
  const css = read('mac/file-shelf.css');
  assert.equal(value(css, '.name', 'overflow-wrap'), 'anywhere');
  assert.equal(value(css, '.item', 'min-width'), '0');
  assert.match(value(css, '.item', 'flex'), /(^|\s)1(\s|$)/);
  assert.equal(value(css, '.label', 'min-width'), '0');
  assert.match(value(css, 'li', 'display'), /flex/);
});
