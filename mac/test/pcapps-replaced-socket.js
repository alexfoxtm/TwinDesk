// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A replaced socket, or a fallback socket that is no longer the live primary, must not change what
// this Mac shows for the PC's apps: the app list, a launch result, the window list, an offer, ICE or
// a stop. The live session's own messages still do, also when they carry no ws. Offline: electron and
// the Dock stubs are stubbed, no window opens and nothing touches the network.
// Run with: node mac/test/pcapps-replaced-socket.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const Module = require('module');

class FakeWebContents extends EventEmitter {
  constructor(win) {
    super();
    this.win = win;
  }

  send(channel, msg) {
    this.win.sent.push({ channel, msg });
  }
}

class FakeWindow extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.opts = opts;
    this.sent = [];
    this.webContents = new FakeWebContents(this);
    this.destroyed = false;
  }

  isDestroyed() { return this.destroyed; }
  isFocused() { return false; }
  getBounds() { return { x: 0, y: 0, width: 800, height: 600 }; }
  getContentBounds() { return this.getBounds(); }
  getSize() { return [800, 600]; }
  getContentSize() { return [800, 580]; }
  setMaximumSize() {}
  setTitle() {}
  setContentSize() {}
  setBounds() {}
  loadFile() {}
  showInactive() {}
  show() {}
  focus() {}
  close() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit('closed');
  }
}

const display = { bounds: { x: 0, y: 0, width: 1512, height: 982 }, workArea: { x: 0, y: 0, width: 1512, height: 982 } };
const electronApp = Object.assign(new EventEmitter(), { getLocale: () => 'en', focus() {} });
const electron = {
  app: electronApp,
  BrowserWindow: FakeWindow,
  ipcMain: new EventEmitter(),
  screen: {
    getPrimaryDisplay: () => display,
    getDisplayMatching: () => display,
    getDisplayNearestPoint: () => display,
    getCursorScreenPoint: () => ({ x: 100, y: 100 }),
  },
};

// The Dock stub spawns a real bundle; the test only needs the shape pcapps.js uses.
class FakeDockStub {
  menu() {}
  stop() {}
}

const originalLoad = Module._load;
Module._load = function (request) {
  if (request === 'electron') return electron;
  if (request === './dockstub') return { DockStub: FakeDockStub, addToDock: async () => false };
  return originalLoad.apply(this, arguments);
};
const { PcApps } = require('../pcapps.js');
const P = require('../../shared/protocol.js');
Module._load = originalLoad;

const T = P.T;
const LIVE_WS = { OPEN: 1, readyState: 1 };
const OLD_WS = { OPEN: 1, readyState: 1 };

function fixture({ connected = true } = {}) {
  const server = new EventEmitter();
  const sent = [];
  server.sendToClient = (m) => sent.push(m);
  const liveCtx = { ws: LIVE_WS, released: false, deviceId: 'pc' };
  server.current = connected ? liveCtx : null;
  const settings = { papps: { on: true }, apps: {}, ui: { language: 'en' } };
  const pc = new PcApps({ server, getSettings: () => settings });
  const emit = (msg, ctx, ws) => server.emit(`t:${msg.t}`, msg, ctx, ws);
  return { server, sent, pc, liveCtx, emit };
}

// Two sockets that are not the live primary: a context from a replaced session, and the live
// session's own older fallback socket.
const replaced = () => ({ ctx: { ws: OLD_WS, released: false, deviceId: 'pc' }, ws: OLD_WS });

// A window listed by the live session, with a session and an empty queue.
function seeded() {
  const f = fixture();
  f.emit({ t: T.PAPP_WINDOWS, windows: [{ wid: 1, id: 'a', title: 'A' }] }, f.liveCtx);
  assert.ok(f.pc.wins.has(1), 'the live session lists the window');
  const w = f.pc.wins.get(1);
  w.session = 'S1';
  w.queue.length = 0;
  return { ...f, w };
}

// PAPPS_RESULT replaces the app list.
{
  const f = fixture();
  const msg = { t: T.PAPPS_RESULT, apps: [{ id: 'a', name: 'A', icon: '' }] };
  const other = replaced();
  f.emit(msg, other.ctx, other.ws);
  f.emit(msg, f.liveCtx, OLD_WS);
  assert.deepStrictEqual(f.pc.apps, [], 'a replaced or fallback socket does not replace the app list');
  f.emit(msg, f.liveCtx);
  assert.deepStrictEqual(f.pc.apps, [{ id: 'a', name: 'A', icon: '' }], 'the live context with no ws still replaces the app list');
}

// PAPP_LAUNCHED records the launch result.
{
  const f = fixture();
  const msg = { t: T.PAPP_LAUNCHED, id: 'a', ok: true };
  const other = replaced();
  f.emit(msg, other.ctx, other.ws);
  f.emit(msg, f.liveCtx, OLD_WS);
  assert.deepStrictEqual(f.pc.launch, {}, 'a replaced or fallback socket does not record a launch');
  f.emit(msg, f.liveCtx);
  assert.deepStrictEqual(f.pc.launch, { a: 'ok' }, 'the live context with no ws still records the launch');
}

// PAPP_WINDOWS syncs the window list while accepting.
{
  const f = fixture();
  const msg = { t: T.PAPP_WINDOWS, windows: [{ wid: 1, id: 'a', title: 'A' }] };
  const other = replaced();
  f.emit(msg, other.ctx, other.ws);
  f.emit(msg, f.liveCtx, OLD_WS);
  assert.strictEqual(f.pc.wins.size, 0, 'a replaced or fallback socket does not change the window list');
  f.emit(msg, f.liveCtx);
  assert.ok(f.pc.wins.has(1), 'the live context with no ws still syncs the window list');
}

// RTC2_OFFER reaches _onOffer.
{
  const f = seeded();
  const w = f.w;
  w.session = null;
  const msg = { t: T.RTC2_OFFER, kind: 'window', wid: 1, session: 'S2', sdp: 'v=0' };
  const other = replaced();
  f.emit(msg, other.ctx, other.ws);
  f.emit(msg, f.liveCtx, OLD_WS);
  assert.strictEqual(w.session, null, 'a replaced or fallback socket does not set a session');
  assert.deepStrictEqual(w.queue, [], 'a replaced or fallback socket does not deliver an offer');
  f.emit(msg, f.liveCtx);
  assert.strictEqual(w.session, 'S2', 'the live context with no ws still sets the session');
  assert.strictEqual(w.queue.length, 1, 'the live context with no ws still delivers the offer');
  assert.strictEqual(w.queue[0].t, 'offer');
}

// RTC2_ICE forwards a candidate.
{
  const f = seeded();
  const w = f.w;
  const msg = { t: T.RTC2_ICE, session: 'S1', candidate: { candidate: 'c' } };
  const other = replaced();
  f.emit(msg, other.ctx, other.ws);
  f.emit(msg, f.liveCtx, OLD_WS);
  assert.deepStrictEqual(w.queue, [], 'a replaced or fallback socket does not forward ICE');
  f.emit({ ...msg, win: 'view' }, f.liveCtx, LIVE_WS);
  assert.deepStrictEqual(w.queue, [], 'a view message is another Mac’s viewer, not for this file');
  f.emit(msg, f.liveCtx);
  assert.deepStrictEqual(w.queue, [{ ...msg }], 'the live context with no ws still forwards ICE');
}

// RTC2_STOP clears the window session.
{
  const f = seeded();
  const w = f.w;
  let released = 0;
  w.keys = { release: () => { released++; } };
  const msg = { t: T.RTC2_STOP, session: 'S1' };
  const other = replaced();
  f.emit(msg, other.ctx, other.ws);
  f.emit(msg, f.liveCtx, OLD_WS);
  assert.strictEqual(w.session, 'S1', 'a replaced or fallback socket does not clear the session');
  assert.strictEqual(released, 0, 'a replaced or fallback socket does not release the keys');
  assert.deepStrictEqual(w.queue, [], 'a replaced or fallback socket does not deliver a stop');
  f.emit({ ...msg, win: 'view' }, f.liveCtx, LIVE_WS);
  assert.strictEqual(w.session, 'S1', 'a view stop is another Mac’s viewer, not for this file');
  f.emit(msg, f.liveCtx);
  assert.strictEqual(w.session, null, 'the live context with no ws still clears the session');
  assert.strictEqual(released, 1, 'the live context with no ws still releases the keys');
  assert.deepStrictEqual(w.queue, [{ t: 'stop', why: '' }], 'the live context with no ws still delivers the stop');
}

// No live session: a context that is not released still applies, a released one does not.
{
  const f = fixture({ connected: false });
  const msg = { t: T.PAPPS_RESULT, apps: [{ id: 'a', name: 'A', icon: '' }] };
  f.emit(msg, { released: true });
  assert.deepStrictEqual(f.pc.apps, [], 'a released context does not apply when no session is live');
  f.emit(msg, { released: false });
  assert.deepStrictEqual(f.pc.apps, [{ id: 'a', name: 'A', icon: '' }], 'a context that is not released applies when no session is live');
}

console.log('pcapps replaced socket: ok');
