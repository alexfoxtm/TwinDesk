// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Issue #30: phone.mirror and phone.awake must follow the live outbound socket. A replaced socket
// (or, for a mirror open and awake, the resume fallback) may not open or close windows, unlock a
// clicked notification, or open its app. A message carrying no socket still follows its live
// context, and the iPhone context check and the notification owner check stay.
// Electron and scrcpy are stubbed with synthetic ids: no device, no network, no input.
// Run with: node --test mac/test/phoneview-mirror-awake-socket.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const path = require('node:path');
const { test } = require('node:test');
const P = require('../../shared/protocol.js');

// Electron stub: PhoneViews needs app/screen/BrowserWindow/ipcMain at require time.
const app = Object.assign(new EventEmitter(), { getLocale: () => 'en' });
const screen = {
  getPrimaryDisplay: () => ({ workAreaSize: { width: 1280, height: 900 }, scaleFactor: 2 }),
  getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 900 } }),
};
class FakeWindow extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.destroyed = false;
    this.webContents = Object.assign(new EventEmitter(), { send() {}, setWindowOpenHandler() {} });
  }
  loadFile() {}
  isDestroyed() { return this.destroyed; }
  isMinimized() { return false; }
  close() { this.destroyed = true; }
  show() {}
  focus() {}
  restore() {}
}
const electron = { app, screen, BrowserWindow: FakeWindow, ipcMain: new EventEmitter(), nativeImage: {}, globalShortcut: {} };

const macDir = path.join(__dirname, '..');
const load = Module._load;
Module._load = function (id, parent, ...a) {
  if (id === 'electron') return electron;
  if (id === './scrcpy' && parent && path.dirname(parent.filename) === macDir) return { Session: class {}, ACTION: {}, TYPE: {} };
  return load.call(this, id, parent, ...a);
};
test.after(() => { Module._load = load; });

// PHONEVIEW_MODULE lets a receipt run this against a copy of phoneview.js with the new guards
// removed; the default is the real file.
const target = process.env.PHONEVIEW_MODULE
  ? path.resolve(__dirname, '..', '..', process.env.PHONEVIEW_MODULE)
  : path.join(macDir, 'phoneview.js');
const { PhoneViews } = require(target);
const T = P.T;

function rig({ outbound = true } = {}) {
  const liveWs = { readyState: 1, name: 'live' };
  const altWs = { readyState: 1, name: 'alt' };
  const staleWs = { readyState: 1, name: 'stale' };
  const ctx = { authed: true, pairId: 'pair-1', deviceId: 'phone-1', os: P.OS.ANDROID, ws: liveWs, alt: altWs };
  const server = new EventEmitter();
  server.current = ctx;
  server.route = null;
  if (outbound) server.outbound = (c) => (c === ctx ? liveWs : null);
  server.sendToClient = () => true;
  const bridge = Object.assign(new EventEmitter(), {
    serial: 's1', state: 'ready', via: 'wifi', adb: { shell: async () => ({ code: 0, out: '0\n' }) },
    pan: { end() {} }, _tellPhone() {}, _sound() {}, sessionOpts: (_kind, opts) => opts,
  });
  const phone = Object.assign(new EventEmitter(), { infoId: 'phone-1', info: { maker: 'samsung' } });
  const settings = { phone: {}, ui: { language: 'en' } };
  const views = new PhoneViews({ bridge, phone, server, getSettings: () => settings });
  views.appPanel = { current: null, owns: () => true, release() {} };
  const opened = [];
  const closed = [];
  views.openScreen = (ios) => opened.push(ios);
  views.close = (id) => { closed.push(id); views.views.delete(id); };
  return { server, ctx, liveWs, altWs, staleWs, views, opened, closed };
}

const mirror = (r, m, ws, ctx = r.ctx) => r.server.emit(`t:${T.PHONE_MIRROR}`, m, ctx, ws);
const awake = (r, m, ws, ctx = r.ctx) => r.server.emit(`t:${T.PHONE_AWAKE}`, m, ctx, ws);

function notif(r) {
  const n = { seq: 1, pkg: 'com.example.chat', name: 'Chat', deviceId: 'phone-1', pairId: 'pair-1', posterUser: 0,
    at: Date.now(), unlocked: false, answered: false, woken: false, handoff: false, launched: false, timer: null, fallback: null };
  r.views.notified = n;
  const opened = [];
  r.views._openNotified = () => opened.push({ unlocked: n.unlocked });
  return { n, opened };
}

test('phone.mirror opens only for the live outbound socket', () => {
  const r = rig();
  mirror(r, { open: true }, r.staleWs);
  assert.deepEqual(r.opened, [], 'a replaced socket opens no window');
  mirror(r, { open: true }, r.altWs);
  assert.deepEqual(r.opened, [], 'the resume fallback is not the live outbound for an open');
  mirror(r, { open: true }, r.liveWs);
  assert.deepEqual(r.opened, [false]);
  mirror(r, { open: true }, null);
  assert.deepEqual(r.opened, [false, false], 'a message with no socket still follows its live context');
});

test('phone.mirror opens through ctx.ws when the server names no outbound', () => {
  const r = rig({ outbound: false });
  mirror(r, { open: true }, r.staleWs);
  assert.deepEqual(r.opened, []);
  mirror(r, { open: true }, r.liveWs);
  assert.deepEqual(r.opened, [false]);
});

test('phone.mirror close ignores a socket that is neither outbound nor the resume fallback', () => {
  const r = rig();
  r.views.views.set(1, { id: 1, kind: 'screen' });
  mirror(r, { open: false }, r.staleWs);
  assert.deepEqual(r.closed, []);
  assert.equal(r.views.profileEpoch, 0);
  mirror(r, { open: false }, r.altWs);
  assert.deepEqual(r.closed, [1], 'the fallback kept after a resume closes windows');
  assert.equal(r.views.profileEpoch, 1);
  r.views.views.set(2, { id: 2, kind: 'screen' });
  mirror(r, { open: false }, r.liveWs);
  assert.deepEqual(r.closed, [1, 2]);
  assert.equal(r.views.profileEpoch, 2);
});

test('phone.mirror keeps the iPhone context check', () => {
  const r = rig();
  r.views._currentIosMessage = () => false;
  mirror(r, { open: true }, null, { os: P.OS.IOS });
  assert.deepEqual(r.opened, []);
});

test('phone.awake ignores a replaced socket before it unlocks or opens the app', () => {
  const r = rig();
  const { n, opened } = notif(r);
  awake(r, { unlocked: true }, r.staleWs);
  assert.equal(n.unlocked, false);
  assert.deepEqual(opened, []);
  awake(r, { unlocked: true }, r.altWs);
  assert.equal(n.unlocked, false, 'the resume fallback is not the live outbound for awake');
  assert.deepEqual(opened, []);
  awake(r, { unlocked: true }, r.liveWs);
  assert.equal(n.unlocked, true);
  assert.deepEqual(opened, [{ unlocked: true }]);
});

test('phone.awake with no socket still runs for the current phone', () => {
  const r = rig();
  const { n, opened } = notif(r);
  awake(r, { unlocked: true }, null);
  assert.equal(n.unlocked, true);
  assert.deepEqual(opened, [{ unlocked: true }]);
});

test('phone.awake keeps the notification owner check', () => {
  const r = rig();
  const { n, opened } = notif(r);
  awake(r, { unlocked: true }, r.liveWs, { ...r.ctx, deviceId: 'another-phone' });
  assert.equal(r.views.notified, null, 'another phone drops the click');
  assert.equal(n.unlocked, false);
  assert.deepEqual(opened, []);
});
