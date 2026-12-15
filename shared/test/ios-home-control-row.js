// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Overview's computer controls stay readable at any width and text size: the row of Lock,
// Sleep and Focus tries side by side first, then falls back to a column instead of squeezing
// every label to an ellipsis (the Duo's cover display or two-column Home, a large Dynamic Type).
// Each control is offered only by the capability it acts on, the same in both choices.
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

// The shared group the two choices draw, on its own.
const groupStart = src.indexOf('@ViewBuilder private var controlButtons');
const groupEnd = src.indexOf('private func sendPhotos');
assert.ok(groupStart !== -1 && groupEnd > groupStart, 'HomeView controlButtons group not found');
const group = src.slice(groupStart, groupEnd);

// Neither choice gates on a capability: the row and the column offer the same controls.
const fitStart = controls.indexOf('ViewThatFits');
const fitEnd = controls.indexOf('.controlSize(.small)');
assert.ok(fitStart !== -1 && fitEnd > fitStart, 'the fitting wrapper not found');
const fit = controls.slice(fitStart, fitEnd);
assert.strictEqual((fit.match(/core\.dev\.can\.contains\(/g) || []).length, 0,
  'the layout choice must not add or drop a control by capability');

// Each control is its own `if` branch, read through the brace that closes it: splitting on the
// gate alone would let an `else if` (Sleep) or an `else` (Focus) keep the previous gate's name,
// and a label swapped between two controls would still satisfy an action-only check.
const EXPECTED = [['lock', 'Lock'], ['sleep', 'Sleep'], ['dnd', 'Focus']];
const groupOpen = group.indexOf('{');
assert.ok(groupOpen !== -1, 'the controlButtons group is not opened');
const branches = [];
let cursor = groupOpen + 1;
for (;;) {
  const gate = /if core\.dev\.can\.contains\(\.(\w+)\)\s*\{/.exec(group.slice(cursor));
  if (!gate) break;
  const at = cursor + gate.index;
  // Only whitespace may sit between the group's opening brace (or the previous branch's
  // closing brace) and this gate. An `else`, an `else if`, or an `else { if ... }` wrapper
  // would otherwise keep the gate's own name while making the control conditional on the
  // branch before it.
  const between = group.slice(cursor, at);
  assert.ok(/^\s*$/.test(between),
    `nothing but whitespace may sit before the ${gate[1]} control, found ${JSON.stringify(between.trim())}`);
  const open = at + gate[0].length - 1;
  let depth = 0;
  let close = -1;
  for (let i = open; i < group.length; i += 1) {
    if (group[i] === '{') depth += 1;
    else if (group[i] === '}') {
      depth -= 1;
      if (depth === 0) { close = i; break; }
    }
  }
  assert.ok(close !== -1, `the ${gate[1]} branch is not closed`);
  branches.push([gate[1], group.slice(open + 1, close)]);
  cursor = close + 1;
}
assert.strictEqual(branches.length, 3, 'three controls, each behind one capability gate');
assert.match(group.slice(cursor), /^\s*\}\s*$/,
  'nothing follows the last control but the group\'s own closing brace');
assert.deepStrictEqual(branches.map(([cap]) => cap).sort(), ['dnd', 'lock', 'sleep'], 'each capability once');
const bodies = {};
for (const [cap, body] of branches) {
  const label = EXPECTED.find(([c]) => c === cap)[1];
  bodies[cap] = body;
  assert.strictEqual((body.match(/Button \{/g) || []).length, 1, `one button for ${cap}`);
  assert.strictEqual((body.match(/core\.dev\.act\(/g) || []).length, 1, `one action for ${cap}`);
  assert.strictEqual((body.match(/Label\(tr\(/g) || []).length, 1, `one label for ${cap}`);
  assert.match(body,
    new RegExp(`Button \\{[\\s\\S]*?core\\.dev\\.act\\("${cap}"[\\s\\S]*?\\}\\s*label:\\s*\\{\\s*Label\\(tr\\("${label}"\\)`),
    `the ${cap} button is labelled ${label} and performs ${cap}`);
}

// Focus sends no fixed value: it flips what the peer last reported, and its symbol shows
// that same state.
assert.match(bodies.dnd, /core\.dev\.act\("dnd", \["on": !\(core\.dev\.dnd \?\? false\)\]\)/,
  'Focus toggles the reported state, not a fixed value');
assert.match(bodies.dnd, /core\.dev\.dnd == true \? "moon\.circle\.fill" : "moon\.circle"/,
  'the Focus symbol follows the state it toggles');

console.log('ios-home-control-row: the control row falls back to a column, every control kept and mapped');
