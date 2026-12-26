// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The PC view takes screen.state, an offer, ICE and a stop only from the live session's primary
// socket. A newer client replaces the old session, and a resumed one keeps its old socket as a
// fallback: neither may change the view. The live session's own messages still do, one with no ws
// included, and a stub server with no session keeps its old behavior (a context not released).
// Electron is stubbed: no window opens and nothing touches the network.
// Run: node mac/test/pcview-replaced-socket.js
'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');

const ipcMain = new EventEmitter();

// A window whose page records what the view sends it.
class TestWindow extends EventEmitter {
  constructor() {
    super();
    this.destroyed = false;
    this.sent = [];
    this.webContents = new EventEmitter();
    this.webContents.send = (channel, message) => { if (channel === 'pcview') this.sent.push(message); };
  }
  isDestroyed() { return this.destroyed; }
  isMinimized() { return false; }
  isFocused() { return true; }
  isFullScreen() { return false; }
  isMaximized() { return false; }
  show() {}
  focus() {}
  unmaximize() {}
  setBounds() {}
  setFullScreen() {}
  setAspectRatio() {}
  setContentSize() {}
  center() {}
  getBounds() { return { x: 0, y: 0, width: 800, height: 600 }; }
  loadFile() { return Promise.resolve(); }
  close() { this.destroy(); }
  destroy() { this.destroyed = true; this.emit('closed'); }
}

const screen = Object.assign(new EventEmitter(), {
  getPrimaryDisplay: () => ({ size: { width: 1440, height: 900 }, workArea: { x: 0, y: 25, width: 1440, height: 875 } }),
  getDisplayMatching: () => ({ workArea: { x: 0, y: 25, width: 1440, height: 875 } }),
  getAllDisplays: () => [],
});
const electron = { app: { getLocale: () => 'en-US' }, BrowserWindow: TestWindow, ipcMain, screen };

// pcview.js requires electron at load: answer that one require with the doubles above.
function withElectron(load) {
  const original = Module._load;
  Module._load = function (name) { return name === 'electron' ? electron : original.apply(this, arguments); };
  try { return load(); } finally { Module._load = original; }
}

const { PcView } = withElectron(() => require('../pcview.js'));
const { T } = require('../../shared/protocol.js');

// The Mac server as these handlers see it: events with (message, context, socket).
class TestServer extends EventEmitter {
  constructor() { super(); this.current = null; this.sent = []; }
  sendToClient(message) { this.sent.push(message); return true; }
}

const settings = () => ({
  ui: { language: 'en' }, receive: { input: false, fullScreen: false, framegen: false },
  sharing: { pace: 'fast' }, audio: { volume: 1 }, keys: { swapCtrlCmd: false },
});

function makeView() {
  ipcMain.removeAllListeners();
  screen.removeAllListeners();
  const server = new TestServer();
  const view = new PcView({ server, getSettings: settings, saveSettings() {} });
  return { server, view };
}

// One authenticated session: `ws` is its primary socket.
const context = (id) => ({ ws: { id }, name: 'PC', released: false });

// The viewer page finished loading: the window is ready for messages.
function ready(view) {
  ipcMain.listeners('pcview:ready')[0]({ sender: view.win.webContents });
}

test('a replaced socket cannot change the screen state; the live one can', () => {
  const { server, view } = makeView();
  const live = context('primary');
  server.current = live;
  const stale = context('old');
  stale.released = true;

  server.emit(`t:${T.SCREEN_STATE}`, { on: false, mode: 'extend' }, stale, stale.ws);
  assert.equal(view.remote, null, 'a replaced socket changes nothing');

  server.emit(`t:${T.SCREEN_STATE}`, { on: false, mode: 'extend' }, live, live.ws);
  assert.equal(view.remote && view.remote.mode, 'extend', 'the live socket applies its state');

  const fallback = { id: 'fallback' };
  server.emit(`t:${T.SCREEN_STATE}`, { on: true, mode: 'mirror' }, live, fallback);
  assert.equal(view.remote.mode, 'extend', 'the fallback socket changes nothing');
  assert.equal(view.remote.on, false, 'the fallback socket cannot turn the screen on');

  server.emit(`t:${T.SCREEN_STATE}`, { on: false, mode: 'mirror' }, live, null);
  assert.equal(view.remote.mode, 'mirror', 'a message with no ws for the live context applies');
});

test('with no live session, a context that is not released still applies', () => {
  const { server, view } = makeView();
  server.current = null;
  const stale = context('old');
  stale.released = true;

  server.emit(`t:${T.SCREEN_STATE}`, { on: false, mode: 'extend' }, stale, stale.ws);
  assert.equal(view.remote, null, 'a released context changes nothing');

  const open = context('open');
  server.emit(`t:${T.SCREEN_STATE}`, { on: false, mode: 'extend' }, open, open.ws);
  assert.equal(view.remote && view.remote.mode, 'extend', 'a context not released still applies');
});

test('a replaced socket cannot answer an offer; the live one can', () => {
  const { server, view } = makeView();
  const live = context('primary');
  server.current = live;
  view.show();
  const stale = context('old');
  stale.released = true;

  server.emit(`t:${T.RTC2_OFFER}`, { session: 'stale', kind: 'screen', sdp: 'x' }, stale, stale.ws);
  assert.equal(view.session, null, 'a replaced socket accepts no offer');

  server.emit(`t:${T.RTC2_OFFER}`, { session: 'live', kind: 'screen', sdp: 'x' }, live, live.ws);
  assert.equal(view.session, 'live', 'the live socket is answered');

  const fallback = { id: 'fallback' };
  server.emit(`t:${T.RTC2_OFFER}`, { session: 'fallback', kind: 'screen', sdp: 'x' }, live, fallback);
  assert.equal(view.session, 'live', 'the fallback socket accepts no offer');

  server.emit(`t:${T.RTC2_OFFER}`, { session: 'no-ws', kind: 'screen', sdp: 'x' }, live, null);
  assert.equal(view.session, 'no-ws', 'a message with no ws for the live context applies');
});

test('a replaced socket cannot forward ICE; the live one can', () => {
  const { server, view } = makeView();
  const live = context('primary');
  server.current = live;
  view.show();
  server.emit(`t:${T.RTC2_OFFER}`, { session: 'live', kind: 'screen', sdp: 'x' }, live, live.ws);
  ready(view);
  assert.equal(view.win.sent.find((m) => m.t === 'offer').stats, true);
  view.win.sent.length = 0;

  const stale = context('old');
  stale.released = true;
  server.emit(`t:${T.RTC2_ICE}`, { session: 'live', candidate: 'a' }, stale, stale.ws);
  assert.deepEqual(view.win.sent, [], 'a replaced socket forwards nothing');

  const fallback = { id: 'fallback' };
  server.emit(`t:${T.RTC2_ICE}`, { session: 'live', candidate: 'b' }, live, fallback);
  assert.deepEqual(view.win.sent, [], 'the fallback socket forwards nothing');

  server.emit(`t:${T.RTC2_ICE}`, { session: 'live', candidate: 'c' }, live, live.ws);
  assert.deepEqual(view.win.sent.map((m) => m.candidate), ['c'], 'the live socket forwards');

  server.emit(`t:${T.RTC2_ICE}`, { session: 'live', candidate: 'd' }, live, null);
  assert.deepEqual(view.win.sent.map((m) => m.candidate), ['c', 'd'], 'a message with no ws for the live context applies');

  server.emit(`t:${T.RTC2_ICE}`, { win: true, session: 'live', candidate: 'e' }, live, live.ws);
  assert.equal(view.win.sent.length, 2, 'an app window’s ICE is not the screen’s');
});

test('a replaced socket cannot stop the view; the live one can', () => {
  const { server, view } = makeView();
  const live = context('primary');
  server.current = live;
  view.show();
  server.emit(`t:${T.RTC2_OFFER}`, { session: 'live', kind: 'screen', sdp: 'x' }, live, live.ws);

  const stale = context('old');
  stale.released = true;
  server.emit(`t:${T.RTC2_STOP}`, { session: 'live' }, stale, stale.ws);
  assert.equal(view.session, 'live', 'a replaced socket stops nothing');

  const fallback = { id: 'fallback' };
  server.emit(`t:${T.RTC2_STOP}`, { session: 'live' }, live, fallback);
  assert.equal(view.session, 'live', 'the fallback socket stops nothing');

  server.emit(`t:${T.RTC2_STOP}`, { session: 'other' }, live, live.ws);
  assert.equal(view.session, 'live', 'a mismatched session stops nothing');

  server.emit(`t:${T.RTC2_STOP}`, { session: 'live' }, live, live.ws);
  assert.equal(view.session, null, 'the live socket stops the view');
  assert.equal(view.status, 'stopped');

  server.emit(`t:${T.RTC2_OFFER}`, { session: 'live2', kind: 'screen', sdp: 'x' }, live, live.ws);
  server.emit(`t:${T.RTC2_STOP}`, { session: 'live2' }, live, null);
  assert.equal(view.session, null, 'a message with no ws for the live context stops it');
});
