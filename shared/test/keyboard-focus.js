// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const { Input } = require('../../mac/input');
const pause = () => new Promise(resolve => setTimeout(resolve, 180));
function fixture(os = 'android') {
  const server = new EventEmitter(), sent = [], requests = [];
  const ctx = { deviceId: 'phone', os, authed: true, ws: {} };
  let resolve, enabled = true;
  Object.defineProperty(server, 'current', { get: () => server.connected ? { ...ctx } : null });
  server.connected = true;
  server.sendToClient = message => sent.push(message);
  const helper = { send() {}, request(name) { requests.push(name); return new Promise(r => { resolve = r; }); } };
  new Input(server, helper, { target: () => ({ bounds: {} }) }, { enabled: () => enabled });
  return { server, ctx, sent, requests, click: (extra = {}) => server.emit('t:in.mu', { t: 'in.mu', b: 0, ...extra }, ctx),
    reply: result => resolve(result), disable: () => { enabled = false; } };
}
async function main() {
  const f = fixture();
  f.click(); await pause();
  assert.deepEqual(f.requests, ['textFocus']);
  f.reply({ editable: true, secure: true }); await Promise.resolve();
  assert.deepEqual(f.sent, [{ t: 'screen.textFocus', secure: true }]);
}
async function failure() {
  for (const cancel of [f => { f.server.connected = false; f.server.emit('closed'); }, f => f.disable()]) {
    const f = fixture(); f.click(); await pause(); cancel(f);
    f.reply({ editable: true, secure: true }); await Promise.resolve();
    assert.deepEqual(f.sent, [], 'stale focus must not open the keyboard');
  }
  const f = fixture(); f.click(); await pause(); f.reply({ editable: false }); await Promise.resolve();
  assert.deepEqual(f.sent, [], 'non-editable focus must not open the keyboard');
}
// An iPhone numbers the tap it wants checked (`focus`) and gets that number back with the hint.
async function iphone() {
  const f = fixture('ios');
  f.click({ focus: 7 }); await pause();
  assert.deepEqual(f.requests, ['textFocus']);
  f.reply({ editable: true, secure: false }); await Promise.resolve();
  assert.deepEqual(f.sent, [{ t: 'screen.textFocus', secure: false, focus: 7 }]);
}
async function iosRefused() {
  // An iPad or an older iPhone sends no number; a malformed number or a secondary button asks nothing.
  for (const extra of [{}, { focus: 0 }, { focus: -3 }, { focus: 1.5 }, { focus: '7' }, { focus: 7, b: 2 }]) {
    const f = fixture('ios'); f.click(extra); await pause();
    assert.deepEqual(f.requests, [], `no Mac check for ${JSON.stringify(extra)}`);
  }
  const off = fixture('ios'); off.disable(); off.click({ focus: 7 }); await pause();
  assert.deepEqual(off.requests, [], 'input switched off: the tap is not injected and nothing is checked');
  // The phone itself drops a hint for a tap it no longer waits on (TextFocus.swift, ios/test/text-focus.swift).
  for (const cancel of [f => { f.server.connected = false; f.server.emit('closed'); }, f => f.disable(),
    f => f.server.emit('client')]) {
    const f = fixture('ios'); f.click({ focus: 7 }); await pause(); cancel(f);
    f.reply({ editable: true, secure: true }); await Promise.resolve();
    assert.deepEqual(f.sent, [], 'a stale iPhone check must not open the keyboard');
  }
  const f = fixture('ios'); f.click({ focus: 7 }); await pause(); f.reply({ editable: false }); await Promise.resolve();
  assert.deepEqual(f.sent, [], 'a non-editable tap must not open the iPhone keyboard');
}
(async () => { await main(); await failure(); await iphone(); await iosRefused(); console.log('keyboard-focus: ok'); })().catch(error => { console.error(error); process.exitCode = 1; });
