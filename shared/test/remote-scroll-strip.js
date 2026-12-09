// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const remote = path.join(__dirname, '../../android/app/src/main/assets/web');

test('the touchpad has a scroll strip beside the pad', () => {
  const html = readFileSync(path.join(remote, 'remote.html'), 'utf8');
  const padView = html.match(/<section\b[^>]*\bid="pad-view"[^>]*>([\s\S]*?)<\/section>/)?.[1] ?? '';
  assert.match(padView, /<div id="pad">[\s\S]*?<\/div>\s*<div id="pad-wheel"[^>]*><span data-i18n>Scroll<\/span><\/div>\s*<div id="clicks"/);
});

test('the shared strip gesture scrolls at the air mouse scale until lift', () => {
  const { bindScrollStrip } = require(path.join(remote, 'remote.js'));
  const strip = new EventTarget();
  const scrolls = [];
  const classes = new Set();
  const captures = [];
  strip.classList = { add: (name) => classes.add(name), remove: (name) => classes.delete(name) };
  strip.setPointerCapture = (id) => captures.push(id);
  bindScrollStrip(strip, (dx, dy) => scrolls.push([dx, dy]));

  function pointer(type, clientY, pointerId = 1) {
    strip.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { clientY, pointerId }));
  }

  pointer('pointerdown', 100);
  assert.ok(classes.has('live'));
  pointer('pointermove', 112);
  pointer('pointerdown', 130, 2);
  pointer('pointermove', 130, 2);
  pointer('pointermove', 107);
  pointer('pointerup', 107);
  pointer('pointermove', 120);

  assert.deepEqual(scrolls, [[0, -36], [0, 15]]);
  assert.deepEqual(captures, [1]);
  assert.equal(classes.has('live'), false);
});
