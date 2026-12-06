// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const { Input } = require('../../mac/input');
const pause = () => new Promise(resolve => setTimeout(resolve, 180));
const BOUNDS = { x: -1512, y: 0, width: 1512, height: 982 };
function fixture(os = 'android') {
  const server = new EventEmitter(), sent = [], requests = [], asked = [];
  const ctx = { deviceId: 'phone', os, authed: true, ws: {} };
  let resolve, enabled = true;
  Object.defineProperty(server, 'current', { get: () => server.connected ? { ...ctx } : null });
  server.connected = true;
  server.sendToClient = message => sent.push(message);
  const helper = { send() {}, request(name, args) { requests.push(name); asked.push(args); return new Promise(r => { resolve = r; }); } };
  new Input(server, helper, { target: () => ({ bounds: BOUNDS }) }, { enabled: () => enabled });
  return { server, ctx, sent, requests, asked, click: (extra = {}) => server.emit('t:in.mu', { t: 'in.mu', b: 0, ...extra }, ctx),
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
// An iPhone that also asks to hear a miss (`focusMiss`): the helper is told where the tap landed, and a tap
// outside any field (blank space while a field keeps focus) is answered `editable: false`. Nothing when the
// helper can't tell or the tap went stale; Android and an iPhone that doesn't ask never hear a miss.
async function iphoneMiss() {
  const f = fixture('ios');
  f.click({ focus: 8, focusMiss: true, x: 0.25, y: 0.75 }); await pause();
  assert.deepEqual(f.asked, [{ x: 0.25, y: 0.75, bounds: BOUNDS }]);
  f.reply({ editable: true, secure: true, text: false }); await Promise.resolve();
  assert.deepEqual(f.sent, [{ t: 'screen.textFocus', editable: false, secure: true, focus: 8 }]);
  const hit = fixture('ios'); hit.click({ focus: 9, focusMiss: true }); await pause();
  hit.reply({ editable: true, secure: false, text: true }); await Promise.resolve();
  assert.deepEqual(hit.sent, [{ t: 'screen.textFocus', secure: false, focus: 9 }], 'in the field: the hint as before');
  for (const reply of [{ editable: true, secure: false }, { editable: false, secure: false }]) {
    const unknown = fixture('ios'); unknown.click({ focus: 9, focusMiss: true }); await pause();
    unknown.reply(reply); await Promise.resolve();
    assert.deepEqual(unknown.sent, [], `the helper could not tell (${JSON.stringify(reply)}): nothing`);
  }
  const stale = fixture('ios'); stale.click({ focus: 9, focusMiss: true }); await pause(); stale.disable();
  stale.reply({ editable: false, secure: false, text: false }); await Promise.resolve();
  assert.deepEqual(stale.sent, [], 'input off before the answer: no miss');
  for (const [os, extra] of [['ios', { focus: 7 }], ['ios', { focus: 7, focusMiss: 1 }], ['android', { focusMiss: true }]]) {
    const g = fixture(os); g.click(extra); await pause();
    assert.deepEqual(g.asked, [{}], `no point asked for ${os} ${JSON.stringify(extra)}`);
    g.reply({ editable: false, secure: false, text: false }); await Promise.resolve();
    assert.deepEqual(g.sent, [], 'and never a miss');
  }
}
(async () => { await main(); await failure(); await iphone(); await iosRefused(); await iphoneMiss(); console.log('keyboard-focus: ok'); })().catch(error => { console.error(error); process.exitCode = 1; });
