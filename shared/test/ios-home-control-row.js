// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Overview's computer controls stay readable at any width and text size: the row of Lock,
// Sleep and Focus tries side by side first, then falls back to a column instead of squeezing
// every label to an ellipsis (the Duo's cover display or two-column Home, a large Dynamic Type).
// A static source check: the layout itself needs a device or a render, which this test does not do.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '../..');
const src = fs.readFileSync(path.join(ROOT, 'ios/TwinDesk/UI/HomeView.swift'), 'utf8');

const start = src.indexOf('private var controls: some View');
const end = src.indexOf('private func sendPhotos');
assert.ok(start !== -1 && end > start, 'HomeView controls card not found');
const controls = src.slice(start, end);

// One fitting wrapper: the row first, the column as its fallback, both drawing the same group.
assert.match(controls,
  /ViewThatFits\(in: \.horizontal\) \{\s*HStack\(spacing: 10\) \{ controlButtons \}\s*VStack\(alignment: \.leading, spacing: 8\) \{ controlButtons \}/,
  'the control row must try the buttons side by side, then under one another');

// Each control is defined once, in the shared group, so neither choice can lose one.
for (const [action, label] of [['lock', 'Lock'], ['sleep', 'Sleep'], ['dnd', 'Focus']]) {
  const calls = controls.match(new RegExp(`core\\.dev\\.act\\("${action}"`, 'g')) || [];
  assert.strictEqual(calls.length, 1, `the ${label} control is defined once`);
}

// The fallback follows the space, not a device: the iPad gets the same rule and keeps its row
// whenever it fits.
assert.ok(!/UIDevice|userInterfaceIdiom|horizontalSizeClass/.test(controls),
  'the control row must not be gated on a device idiom');

console.log('ios-home-control-row: the control row falls back to a column, every control kept');
