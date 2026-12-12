// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with node shared/test/ui-qrpair.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

test('a connected phone keeps Tailscale pairing available while LAN pairing stays hidden', async () => {
  const calls = [];
  const UI = {
    api: {
      embeddedTailnet: () => {},
      qrPair: async route => { calls.push(route); return { url: 'fixture', until: Date.now() + 600000 }; },
    },
    el: (tag, props, children = []) => ({ children, replaceChildren(...items) { this.children = items; } }),
    button: (label, click) => ({ click }),
    row: (label, hint, buttons) => ({ label, buttons, hint: { setAttribute() {} }, setHint() {} }),
    card: (title, rows) => rows,
  };
  const script = fs.readFileSync(require.resolve('../ui-qrpair.js'), 'utf8');
  vm.runInNewContext(script, { UI, window: { Qr: { canvas: () => ({}) } }, setInterval() {} });
  const card = UI.qrPairCard();
  const [lan, , remote, box] = card.el;
  const state = { phone: { connected: true }, embeddedTailnet: { available: true, ready: true, state: 'running' } };
  card.update(state);
  assert.equal(lan.hidden, true);
  assert.equal(remote.hidden, false, 'a connected phone must not hide Pair over Tailscale');
  remote.buttons[0].click();
  await new Promise(resolve => setImmediate(resolve));
  card.update(state);
  assert.deepEqual(calls, ['embedded-tailnet']);
  assert.equal(box.hidden, false, 'an ordinary update must not close the Tailscale code');
  assert.equal(box.children[0].children.length, 1);
  card.update({ ...state, pairing: { qr: true } });
  assert.equal(box.hidden, true, 'hide the code once pairing starts');
  card.update(state);
  remote.buttons[0].click();
  card.update({ ...state, embeddedTailnet: { available: true, ready: false, state: 'stopped' } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(remote.hidden, true);
  assert.equal(box.hidden, true);
  assert.equal(box.children[0].children.length, 0, 'a delayed result cannot restore the code after Stop');
});
