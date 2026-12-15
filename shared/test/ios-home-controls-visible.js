// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Overview's computer controls card is shown exactly when it has a control to offer: the
// volume slider, or a Lock, Sleep or Focus button. A peer may offer Sleep or Focus without Volume
// or Lock (shared/devlocal.js leaves out what a platform can't do: a Linux computer with no audio
// tool, or a Mac has no Focus switch), and hiding the card then loses a control the computer
// supports. A static source check: the layout itself needs a device or a render.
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

// Every capability the card draws a control for. The volume slider, Lock, Sleep and Focus are
// the card's only controls, so a new one must also reach the condition below.
const drawn = new Set([...controls.matchAll(/core\.dev\.can\.contains\(\.(\w+)\)/g)].map((m) => m[1]));
assert.deepStrictEqual([...drawn].sort(), ['dnd', 'lock', 'sleep', 'volume'],
  'the card draws the volume slider and the Lock, Sleep and Focus buttons');

// The Overview shows the card only under this condition.
const show = src.match(/if core\.connected && \(([^\n]*)\) \{ controls \}/);
assert.ok(show, 'the Overview’s controls condition not found');
const shown = new Set([...show[1].matchAll(/core\.dev\.can\.contains\(\.(\w+)\)/g)].map((m) => m[1]));

for (const cap of drawn) assert.ok(shown.has(cap), `a peer that offers only ${cap} still shows the card`);
for (const cap of shown) assert.ok(drawn.has(cap), `the card is not shown for ${cap}, which it does not draw`);

console.log('ios-home-controls-visible: the controls card is shown exactly for the controls it draws');
