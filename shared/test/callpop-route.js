// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The call window says where the call's sound is and only moves it when the route state
// supports a move. A fake DOM only: no phone, Bluetooth or native call operations.
// Run: node shared/test/callpop-route.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function node(id) {
  return {
    id, dataset: {}, title: '', textContent: '', hidden: false, disabled: false,
    style: {}, kids: [], attrs: {}, onclick: null,
    classList: { toggle() {}, add() {}, remove() {} },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return this.attrs[k]; },
    replaceChildren(...kids) { this.kids = kids; },
    append(...kids) { this.kids.push(...kids); },
  };
}

function boot(initial) {
  const nodes = new Map();
  const $ = (id) => { if (!nodes.has(id)) nodes.set(id, node(id)); return nodes.get(id); };
  const acts = [];
  let push = null;
  const window = {
    PlayerI18n: {
      t: (key) => key,
      text: (n, key) => { n.textContent = key; },
      literal: (n, key) => { n.textContent = key; },
      onChange() {},
    },
    callpop: {
      onState(fn) { push = fn; },
      state: () => Promise.resolve(initial),
      act(r) { acts.push(r); },
      close() {},
      open() {},
    },
  };
  const document = {
    body: node('body'),
    getElementById: $,
    createElementNS: () => node('icon'),
    querySelector: (sel) => (sel === '.cp-text' ? $('cp-text') : null),
  };
  const sandbox = { window, document, setInterval: () => 0, console };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../callpop.js'), 'utf8'), sandbox);
  return { $, acts, push: (state) => push(state) };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));
const inCall = (audio) => ({ call: { state: 'active', name: 'Ada', number: '1', since: Date.now(), dir: 'in' }, muted: false, audio });

(async () => {
  // The sound is here: the line says so, and the button offers the phone.
  let t = boot(inCall({ state: 'ready', here: true }));
  await tick();
  assert.strictEqual(t.$('sound').hidden, false, 'the location shows during a call');
  assert.strictEqual(t.$('sound').textContent, 'Sound here');
  assert.strictEqual(t.$('where').hidden, false);
  assert.strictEqual(t.$('where').disabled, false);
  assert.strictEqual(t.$('where').title, 'Move the sound to the phone');
  t.$('where').onclick();
  assert.strictEqual(JSON.stringify(t.acts.pop()), JSON.stringify({ do: 'audio', a: 'phone' }));

  // The sound is on the phone: the line follows, and the button offers here.
  t.push(inCall({ state: 'ready', here: false }));
  assert.strictEqual(t.$('sound').textContent, 'Sound on the phone');
  assert.strictEqual(t.$('where').disabled, false);
  assert.strictEqual(t.$('where').title, 'Move the sound here');
  t.$('where').onclick();
  assert.strictEqual(JSON.stringify(t.acts.pop()), JSON.stringify({ do: 'audio', a: 'here' }));

  // A route that refuses a move keeps the button, disabled, and it moves nothing.
  t.push(inCall({ state: 'ready', here: true, canMove: false }));
  assert.strictEqual(t.$('where').hidden, false, 'an unsupported move stays visible');
  assert.strictEqual(t.$('where').disabled, true);
  assert.strictEqual(t.$('sound').textContent, 'Sound here', 'the location still shows');
  t.$('where').onclick();
  assert.strictEqual(t.acts.length, 0, 'a disabled move sends nothing');

  // No route yet: the sound is on the phone, and move is disabled rather than gone.
  t.push(inCall({ state: 'failed', here: false }));
  assert.strictEqual(t.$('sound').textContent, 'Sound on the phone');
  assert.strictEqual(t.$('where').hidden, false);
  assert.strictEqual(t.$('where').disabled, true);
  t.$('where').onclick();
  assert.strictEqual(t.acts.length, 0);

  // A dropped route that still says here: the sound is not here, and move stays disabled.
  t.push(inCall({ state: 'failed', here: true }));
  assert.strictEqual(t.$('sound').textContent, 'Sound on the phone', 'a failed route is not here');
  assert.strictEqual(t.$('where').hidden, false);
  assert.strictEqual(t.$('where').disabled, true);
  t.$('where').onclick();
  assert.strictEqual(t.acts.length, 0);

  // A route still connecting: the same, even if here arrives true.
  t.push(inCall({ state: 'connecting', here: true }));
  assert.strictEqual(t.$('sound').textContent, 'Sound on the phone');
  assert.strictEqual(t.$('where').disabled, true);
  t.$('where').onclick();
  assert.strictEqual(t.acts.length, 0);

  // No audio module at all (Calls' Bluetooth option off) reads the same way.
  t.push(inCall(null));
  assert.strictEqual(t.$('sound').textContent, 'Sound on the phone');
  assert.strictEqual(t.$('where').disabled, true);

  // Ringing and ended: nothing to move yet, and the location is not claimed.
  t.push({ call: { state: 'ringing', name: 'Ada' }, audio: { state: 'ready', here: true } });
  assert.strictEqual(t.$('where').hidden, true);
  assert.strictEqual(t.$('sound').hidden, true);
  t.push({ call: null, ended: { name: 'Ada', missed: false }, audio: { state: 'ready', here: true } });
  assert.strictEqual(t.$('where').hidden, true);
  assert.strictEqual(t.$('sound').hidden, true);

  console.log('callpop-route: location shown, move disabled outside a ready route, no action sent');
})().catch((e) => { console.error(e); process.exit(1); });
