// TwinDesk (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// A bus message acts for a device only on its current outbound connection: after a reconnect the
// replaced socket must not still run kvm.take (or any other handler). A message this app injects
// carries no ws and still runs. Real Kvm (mac/mesh/kvm.js) with a stub bus, hub and helper.
// Run with: node mac/mesh/test/kvm-bus-socket.test.js  (NODE_PATH as in CI)
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const P = require('../../../shared/protocol.js');
const { Kvm } = require('../kvm.js');

const T = P.T;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

function make() {
  const bus = new EventEmitter();
  bus.onPeer = () => {};
  const hub = Object.assign(new EventEmitter(), { bus, sessions: new Map(), selectedId: null, device: { id: 'me', name: 'This Mac' }, setBusy() {}, setInputPeer() {} });
  const helper = Object.assign(new EventEmitter(), { running: false, send() {}, request: () => Promise.resolve({}) });
  const drop = Object.assign(new EventEmitter(), { dragIn: {} });
  const settings = {
    kvm: { pcSide: 'right', mouse: true, keyboard: true, driveOther: true, beDriven: true, linked: true, linkedBy: {}, resistancePx: 120, speed: 1, gestures: true, hotkeySwitch: false, portalsOn: false },
    keys: { swapCtrlCmd: true, hotkey: 'AltRight', lockKeys: [] },
    phone: {},
  };
  const kvm = new Kvm({ hub, layoutSync: {}, helper, getSettings: () => settings, clipboard: {}, input: {}, drop, fileSend: new EventEmitter() });
  // Count what reaches the handler; the registration reads this.handlers[t] when a message arrives.
  const calls = [];
  kvm.handlers[T.KVM_TAKE] = (m, from) => calls.push({ m, from });
  const ws = { readyState: 1 };
  const other = { readyState: 1 };
  hub.sessions.set('dev', { outbound: () => ws });
  return { kvm, hub, bus, calls, ws, other };
}

test('a message on the device’s live outbound socket reaches the handler', () => {
  const { bus, calls, ws } = make();
  bus.emit(T.KVM_TAKE, { t: T.KVM_TAKE, route: 1 }, 'dev', ws, ws);
  assert.strictEqual(calls.length, 1, 'kvm.take ran');
  assert.strictEqual(calls[0].from, 'dev');
});

test('a message on a replaced socket does not', () => {
  const { bus, calls, other } = make();
  bus.emit(T.KVM_TAKE, { t: T.KVM_TAKE, route: 1 }, 'dev', other, other);
  assert.strictEqual(calls.length, 0, 'the old socket is not the device’s link');
});

test('a message with no ws (injected by the app) still reaches the handler', () => {
  const { bus, calls } = make();
  bus.emit(T.KVM_TAKE, { t: T.KVM_TAKE, route: 1 }, 'dev');
  assert.strictEqual(calls.length, 1, 'an injected message has no socket to check');
});

test('after a reconnect the new socket passes and the previous one does not', () => {
  const { hub, bus, calls, ws, other } = make();
  hub.sessions.set('dev', { outbound: () => other });
  bus.emit(T.KVM_TAKE, { t: T.KVM_TAKE, route: 2 }, 'dev', ws, ws);
  assert.strictEqual(calls.length, 0, 'the socket from before the reconnect is dropped');
  bus.emit(T.KVM_TAKE, { t: T.KVM_TAKE, route: 2 }, 'dev', other, other);
  assert.strictEqual(calls.length, 1, 'the current socket passes');
});

(async () => {
  let failed = 0;
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log(`passed: ${name}`);
    } catch (e) {
      failed++;
      console.log(`FAILED: ${name}\n${e.stack || e}`);
    }
  }
  process.exit(failed ? 1 : 0);
})();
