// TwinDesk — GPL-3.0, see LICENSE.
// mac/notifs.js "Type latest code": the global shortcut types only the one-time code TwinDesk
// already holds (the notification view's otp), through the same text input path a pasted code
// takes, and nothing once the store is empty or cleared. It never reads a message or
// notification from the OS to find a code.
// Run: node mac/test/otp-type-shortcut.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const { test } = require('node:test');

const registered = new Map();
const electron = {
  Notification: class extends EventEmitter { static isSupported() { return false; } },
  nativeImage: { createFromBuffer: () => ({ isEmpty: () => true }) },
  globalShortcut: {
    register(acc, fn) { registered.set(acc, fn); return true; },
    unregister(acc) { registered.delete(acc); },
  },
};
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return electron;
  return load.call(this, id, ...args);
};
test.after(() => { Module._load = load; });

const { Notifs } = require('../notifs.js');

function make() {
  registered.clear();
  const server = Object.assign(new EventEmitter(), { current: null, sendToClient() {} });
  const sent = [];
  const helper = Object.assign(new EventEmitter(), {
    running: true,
    send(cmd, args) { sent.push({ cmd, args }); },
    async request(cmd, args) {
      sent.push({ cmd, args });
      if (cmd === 'otpTarget') return { valid: true, token: 'tok-1' };
      return { filled: true };
    },
  });
  const settings = { notifs: { receive: true, typeKeys: 'Control+Alt+T', muted: [] }, hub: {} };
  const notifs = new Notifs({ server, helper, getSettings: () => settings, saveSettings() {} });
  return { notifs, sent };
}

test('a stored code is typed; an empty store and clearOtp type nothing', async () => {
  const { notifs, sent } = make();
  const press = () => registered.get('Control+Alt+T')();
  const typed = [];

  // Nothing stored: the shortcut does nothing, through either the method or the registered key.
  assert.equal(notifs.typeOtp((code) => typed.push(code)), false);
  press();
  assert.deepEqual(typed, []);
  assert.deepEqual(sent, []);

  // A code TwinDesk already holds (from a notification): the shortcut types exactly it.
  notifs.otp.ingest({ source: 'notif', phoneId: 'phone-1', session: 'phone-1', code: '482913', at: Date.now(), notifId: 'n-1' });
  assert.equal(notifs.view.otp.code, '482913');
  assert.equal(notifs.typeOtp((code) => typed.push(code)), true);
  assert.deepEqual(typed, ['482913']);
  await new Promise((resolve) => setImmediate(resolve));
  const before = sent.length;
  press();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(sent.slice(before), [
    { cmd: 'otpTarget', args: {} },
    { cmd: 'otpFill', args: { code: '482913', token: 'tok-1' } },
  ], 'the shortcut fills only a confirmed target');

  // Cleared: the next press types nothing.
  notifs.clearOtp();
  assert.equal(notifs.view.otp, null);
  const after = sent.length;
  press();
  assert.equal(notifs.typeOtp((code) => typed.push(code)), false);
  assert.deepEqual(typed, ['482913']);
  assert.equal(sent.length, after);
});
