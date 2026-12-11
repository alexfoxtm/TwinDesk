// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A clicked phone notification opens the posting app in its own window: the
// native click carries that notification's app package (mac/main.js passes it
// to phoneViews.openNotified, which wakes the phone and opens the package via
// the existing scrcpy app-window path). Run with:
// node --test mac/test/notif-open-app.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const { test } = require('node:test');
const P = require('../../shared/protocol.js');

const T = P.T;

// Fake system notifications: capture each one and its handlers.
const shown = [];
class FakeNotification extends EventEmitter {
  static isSupported() { return true; }
  constructor(opts) {
    super();
    this.opts = opts;
    shown.push(this);
  }
  show() { this.shown = true; }
  close() { this.emit('close'); }
}

const electron = {
  Notification: FakeNotification,
  nativeImage: {},
  globalShortcut: {},
};
const load = Module._load;
Module._load = function (id, ...args) {
  return id === 'electron' ? electron : load.call(this, id, ...args);
};
test.after(() => { Module._load = load; });

// The 60 s liveness timer must not hold the test process open.
const realSetTimeout = global.setTimeout;
global.setTimeout = (fn, ms, ...rest) => ({ unref() {}, ref() { return this; } });
test.after(() => { global.setTimeout = realSetTimeout; });

const { Notifs } = require('../notifs.js');

function fixture() {
  shown.length = 0;
  const socket = { n: 1 };
  const server = new EventEmitter();
  server.current = { deviceId: 'phone-1', name: 'Pixel', os: P.OS.ANDROID };
  server.outbound = () => socket;
  server.sendToClient = () => true;
  const helper = new EventEmitter();
  helper.running = false;
  const settings = { notifs: { receive: true }, ui: { language: 'en' }, phone: {}, hub: {} };
  const notifs = new Notifs({ server, helper, getSettings: () => settings, saveSettings: () => {} });
  const clicks = [];
  notifs.on('click', (m) => clicks.push(m));
  const post = (id, app, appName) => {
    server.emit(`t:${T.NOTIF}`, {
      id, app, appName, title: `Title ${id}`, body: 'Fixture message body', at: Date.now(),
    }, { deviceId: 'phone-1' }, socket);
  };
  const clickLatest = () => {
    const n = shown[shown.length - 1];
    assert.ok(n && n.shown, 'the phone notification shows as a system notification');
    const handlers = n.listeners('click');
    assert.equal(handlers.length, 1, 'the system notification has one click handler');
    handlers[0]();
  };
  return { clicks, post, clickLatest };
}

test('a clicked phone notification carries the posting app', () => {
  const f = fixture();
  f.post('n-calls', 'com.example.calls', 'Example Calls');
  f.clickLatest();
  assert.deepStrictEqual(f.clicks, [{ app: 'com.example.calls', appName: 'Example Calls' }],
    'the click names the posting app, not TwinDesk itself');
});

test('each notification click chooses its own posting app', () => {
  const f = fixture();
  f.post('n-calls', 'com.example.calls', 'Example Calls');
  f.post('n-mail', 'com.example.mail', 'Example Mail');
  assert.equal(shown.length, 2, 'both apps show their own notification');
  // Click the first app's notification: it still names the first app.
  shown[0].listeners('click')[0]();
  // Click the second app's notification: it names the second app.
  shown[1].listeners('click')[0]();
  assert.deepStrictEqual(f.clicks, [
    { app: 'com.example.calls', appName: 'Example Calls' },
    { app: 'com.example.mail', appName: 'Example Mail' },
  ], 'every click opens the app that posted it');
});
