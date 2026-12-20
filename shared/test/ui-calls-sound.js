// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Calls page says where the call's sound is and only moves it when the route state
// supports a move. It reuses the Mac window's synthetic DOM: no Electron, no phone, no device.
// Run: node shared/test/ui-calls-sound.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { REPO, SCRIPTS, STATE, makeContext, pageFor } = require('./mac-window-refresh.js');

const sent = [];

function boot() {
  const { context } = makeContext({ hub: (r) => sent.push(r) });
  for (const rel of SCRIPTS) vm.runInContext(fs.readFileSync(path.join(REPO, rel), 'utf8'), context, { filename: rel });
  const def = context.UI.tabs.find((d) => d.id === 'calls');
  assert.ok(def, 'the Calls page is registered');
  const { page, body } = pageFor(context.document, context.I18n, def);
  page._hidden = false;
  context.document.body.append(page);
  const render = def.build(body, page);
  return { context, page, render };
}

function state(audio, call) {
  const s = structuredClone(STATE);
  s.hub = {
    connected: true, calls: true, canAudio: true, name: 'Pixel',
    audio, call, perm: { calls: { perm: 'ok', missing: [] } },
  };
  return s;
}

function controls(page) {
  const row = page.querySelector('.hub-call');
  assert.ok(row, 'the call row is shown');
  const buttons = row.querySelectorAll('button');
  return { sub: row.querySelector('.hint'), where: buttons[4] };
}

const call = { name: 'Ada', number: '1', state: 'active', dir: 'in', since: Date.now() - 5000, can: ['hold'] };

const { context, page, render } = boot();
const show = (audio, c = call) => {
  const s = state(audio, c);
  context.UI.state = s;
  render(s);
  sent.length = 0;
  return controls(page);
};

// The sound is here: the line says so, and the button offers the phone.
let ui = show({ state: 'ready', here: true });
assert.match(ui.sub.textContent, /Sound here$/);
assert.strictEqual(ui.where.hidden, false);
assert.strictEqual(ui.where.disabled, false);
assert.strictEqual(ui.where.textContent, 'Sound on the phone');
ui.where.onclick();
assert.strictEqual(JSON.stringify(sent), JSON.stringify([{ do: 'audio', a: 'phone' }]));

// The sound is on the phone: the line follows, and the button offers here.
ui = show({ state: 'ready', here: false });
assert.match(ui.sub.textContent, /Sound on the phone$/);
assert.strictEqual(ui.where.disabled, false);
assert.strictEqual(ui.where.textContent, 'Sound here');
ui.where.onclick();
assert.strictEqual(JSON.stringify(sent), JSON.stringify([{ do: 'audio', a: 'here' }]));

// A route that refuses a move keeps the button, disabled, and it moves nothing.
ui = show({ state: 'ready', here: true, canMove: false });
assert.strictEqual(ui.where.hidden, false, 'an unsupported move stays visible');
assert.strictEqual(ui.where.disabled, true);
assert.match(ui.sub.textContent, /Sound here$/, 'the location still shows');
ui.where.onclick();
assert.strictEqual(sent.length, 0, 'a disabled move sends nothing');

// No route: the sound is on the phone, and move is disabled rather than gone.
ui = show({ state: 'failed', here: false });
assert.match(ui.sub.textContent, /Sound on the phone$/);
assert.strictEqual(ui.where.hidden, false);
assert.strictEqual(ui.where.disabled, true);
ui.where.onclick();
assert.strictEqual(sent.length, 0);

// A dropped route that still says here: not here, move disabled, nothing sent.
ui = show({ state: 'failed', here: true });
assert.match(ui.sub.textContent, /Sound on the phone$/);
assert.strictEqual(ui.where.hidden, false);
assert.strictEqual(ui.where.disabled, true);
ui.where.onclick();
assert.strictEqual(sent.length, 0);

// A route still connecting: the same, even with here true.
ui = show({ state: 'connecting', here: true });
assert.match(ui.sub.textContent, /Sound on the phone$/);
assert.strictEqual(ui.where.disabled, true);
ui.where.onclick();
assert.strictEqual(sent.length, 0);

// No audio module at all reads the same way.
ui = show(null);
assert.match(ui.sub.textContent, /Sound on the phone$/);
assert.strictEqual(ui.where.disabled, true);

// Ringing offers nothing to move, and claims no location.
ui = show({ state: 'ready', here: true }, { name: 'Ada', state: 'ringing' });
assert.strictEqual(ui.where.hidden, true);

console.log('ui-calls-sound: location shown, move disabled outside a ready route, no action sent');
