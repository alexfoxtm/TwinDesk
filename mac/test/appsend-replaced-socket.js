// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Only the live session's primary socket drives the apps lane (`mac/appsend.js`): a newer client
// replaces the old session, and a resumed session keeps its old socket as a fallback. Neither may
// change accepts, list, launch, focus, close, return, resize or inject input. The live session's
// own messages still do, including one with no ws, and with no live session a context that is not
// released still applies. An app still launching when the Apps switch goes off, or when another device
// takes the session, is not listed and can't be closed or focused, nor are the apps the first device had
// open once another one took the session. A list still being made then is not sent either. A window moved
// over (Move windows) stays as it is when a switch changes. Whatever asks for a poll while the windows are
// being looked up, one poll loop goes on, and what was opened or brought back meanwhile is still told. Offline: electron is stubbed and a stub server
// and helper record what the app does.
// Run with: node mac/test/appsend-replaced-socket.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const Module = require('module');

const electron = {
  BrowserWindow: class extends EventEmitter {},
  ipcMain: new EventEmitter(),
  screen: {
    getAllDisplays: () => [],
    getDisplayMatching: () => ({ workArea: { width: 1512, height: 982 }, scaleFactor: 2 }),
    getPrimaryDisplay: () => ({ bounds: { x: 0, y: 0, width: 1512, height: 982 }, workArea: { x: 0, y: 0, width: 1512, height: 982 }, scaleFactor: 2 }),
  },
  desktopCapturer: { getSources: async () => [] },
};
const originalLoad = Module._load;
Module._load = function (request) {
  if (request === 'electron') return electron;
  return originalLoad.apply(this, arguments);
};
electron.ipcMain.setMaxListeners(0); // one stub for every AppSend the test makes
const { AppSend } = require('../appsend.js');
require('../movewin.js'); // loaded when first used: here, while electron is stubbed
const P = require('../../shared/protocol.js');
Module._load = originalLoad;

const T = P.T;
const SETTINGS = { apps: { offer: true }, sharing: {}, bitrateMbps: 8 };

class StubServer extends EventEmitter {
  constructor() {
    super();
    this.current = null;
    this.sent = [];
  }
  sendToClient(m) { this.sent.push(m); }
  keySwap() { return false; }
  send() {}
}

class StubHelper extends EventEmitter {
  constructor() {
    super();
    this.calls = [];
  }
  request(name, args) {
    this.calls.push(['request', name, args]);
    return Promise.resolve({});
  }
  send(name, args) { this.calls.push(['send', name, args]); }
}

function make() {
  const server = new StubServer();
  const helper = new StubHelper();
  const app = new AppSend({ server, helper, displays: null, getSettings: () => SETTINGS, allows: () => false });
  return { app, server, helper, cur: { ws: {} }, other: { ws: {} } };
}

const calls = (s) => [...s.helper.calls, ...s.server.sent];
const accepts = (s) => s.app.view.accepts;

// Emit one message as `type` from a chosen sender:
//   current: false  no live session    ctx: 'other' a replaced context, 'released' a released one
//   ws: 'other'     the old fallback socket, 'none' no ws at all
function did(type, msg, setup, { current = true, ctx = 'cur', ws = 'cur' } = {}, observe = calls) {
  const s = make();
  setup(s);
  s.server.current = current ? s.cur : null;
  const sender = ctx === 'other' ? s.other : ctx === 'released' ? { released: true } : ctx === 'none' ? {} : s.cur;
  const socket = ws === 'other' ? s.other.ws : ws === 'none' ? undefined : s.cur.ws;
  s.server.emit(`t:${type}`, msg, sender, socket);
  return observe(s);
}

function assertLive(label, type, msg, setup, expected, observe = calls) {
  assert.deepStrictEqual(did(type, msg, setup, {}, observe), expected, `${label}: live session`);
  assert.deepStrictEqual(did(type, msg, setup, { ws: 'none' }, observe), expected, `${label}: no ws`);
  assert.deepStrictEqual(did(type, msg, setup, { current: false, ctx: 'none' }, observe), expected, `${label}: no session, not released`);
}

function assertBlocked(label, type, msg, setup, empty, observe = calls) {
  assert.deepStrictEqual(did(type, msg, setup, { ctx: 'other', ws: 'other' }, observe), empty, `${label}: replaced socket`);
  assert.deepStrictEqual(did(type, msg, setup, { ctx: 'other', ws: 'none' }, observe), empty, `${label}: replaced context, no ws`);
  assert.deepStrictEqual(did(type, msg, setup, { ws: 'other' }, observe), empty, `${label}: fallback socket`);
  assert.deepStrictEqual(did(type, msg, setup, { current: false, ctx: 'released' }, observe), empty, `${label}: released context`);
}

const nothing = () => {};

// papp.policy: the viewer's accept.
assertLive('policy', T.PAPP_POLICY, { accept: true }, nothing, true, accepts);
assertBlocked('policy', T.PAPP_POLICY, { accept: true }, nothing, false, accepts);

// papps.list: answered (this Mac lets nothing open, so the empty list is the synchronous answer).
assertLive('list', T.PAPPS_LIST, {}, nothing, [{ t: T.PAPPS_RESULT, apps: [] }]);
assertBlocked('list', T.PAPPS_LIST, {}, nothing, []);

// papp.launch: answered.
const launch = (s) => s.server.sent.map((m) => [m.t, m.id, m.ok]);
assertLive('launch', T.PAPP_LAUNCH, { id: 'com.example.app' }, nothing, [[T.PAPP_LAUNCHED, 'com.example.app', false]], launch);
assertBlocked('launch', T.PAPP_LAUNCH, { id: 'com.example.app' }, nothing, [], launch);

// papp.focus: raised only for a window of ours that is not a pop-up.
const mine = (s) => { s.app.windows = [{ wid: 11, id: 'a', popup: false }]; };
assertLive('focus', T.PAPP_FOCUS, { wid: 11 }, mine, [['request', 'appFocus', { wid: 11 }]]);
assertBlocked('focus', T.PAPP_FOCUS, { wid: 11 }, mine, []);

// papp.close: closed only for a window of ours.
const window12 = (s) => { s.app.windows = [{ wid: 12, id: 'a' }]; };
assertLive('close', T.PAPP_CLOSE, { wid: 12 }, window12, [['request', 'appClose', { wid: 12 }]]);
assertBlocked('close', T.PAPP_CLOSE, { wid: 12 }, window12, []);

// papp.return: a moved window comes back.
const moved = (s) => {
  s.app.moved.set(21, { pid: 1 });
  s.app.bringBack = (wid, home) => s.helper.send('bringBack', { wid, home });
};
assertLive('return', T.PAPP_RETURN, { wid: 21 }, moved, [['send', 'bringBack', { wid: 21, home: true }]]);
assertBlocked('return', T.PAPP_RETURN, { wid: 21 }, moved, []);

// papp.size: resized to the viewer's size over the window's scale.
const window13 = (s) => { s.app.windows = [{ wid: 13, id: 'a', popup: false, scale: 2 }]; };
assertLive('size', T.PAPP_SIZE, { wid: 13, w: 100, h: 200 }, window13, [['request', 'appResize', { wid: 13, w: 50, h: 100 }]]);
assertBlocked('size', T.PAPP_SIZE, { wid: 13, w: 100, h: 200 }, window13, []);

// Every input type: injected only at a streamed window.
const INPUT_BOUNDS = { x: 1, y: 2, width: 30, height: 40 };
const streamed = (s) => {
  s.app.streams.set(31, 1);
  s.app.bounds.set(31, INPUT_BOUNDS);
  s.app.front = 31; // raised just now: only a click raises it again before the injection
  s.app.frontAt = Date.now();
};
const inputCases = [
  [T.IN_MOVE, { x: 3, y: 4 }, { t: T.IN_MOVE, x: 3, y: 4 }],
  [T.IN_DOWN, { x: 3, y: 4, b: 1 }, { t: T.IN_DOWN, x: 3, y: 4, b: 1 }],
  [T.IN_UP, { x: 3, y: 4, b: 1 }, { t: T.IN_UP, x: 3, y: 4, b: 1 }],
  [T.IN_WHEEL, { dx: 5, dy: 6 }, { t: T.IN_WHEEL, dx: 5, dy: 6 }],
  [T.IN_KEY_DOWN, { code: 'KeyA' }, { t: T.IN_KEY_DOWN, code: 'KeyA' }],
  [T.IN_KEY_UP, { code: 'KeyA' }, { t: T.IN_KEY_UP, code: 'KeyA' }],
];
for (const [type, extra, ev] of inputCases) {
  const msg = { t: type, wid: 31, ...extra };
  const raise = type === T.IN_DOWN ? [['request', 'appFocus', { wid: 31 }]] : [];
  assertLive(`input ${type}`, type, msg, streamed, [...raise, ['send', 'input', { ev, bounds: INPUT_BOUNDS }]]);
  assertBlocked(`input ${type}`, type, msg, streamed, []);
}

// papp.launch, answered by the helper only when the test says: what changes meanwhile decides.
const APP = 'com.example.app';
const OFF = 'This Mac doesn’t let you open its apps (its Apps tab)';
const { mock } = require('node:test');
mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
// The poll schedules its next timer only after the async helper replies.
async function wait(ms) {
  await new Promise((resolve) => setImmediate(resolve));
  for (let i = 0; i < ms; i++) {
    mock.timers.tick(1);
    await new Promise((resolve) => setImmediate(resolve));
  }
}
function launching() {
  const server = new StubServer();
  const helper = new StubHelper();
  const f = { server, helper, allowed: true, cur: { deviceId: 'pc-1', ws: {} }, other: { deviceId: 'pc-2', ws: {} } };
  f.app = new AppSend({ server, helper, displays: null, getSettings: () => SETTINGS, allows: () => f.allowed });
  server.current = f.cur;
  helper.request = (name, args) => {
    helper.calls.push(['request', name, args]);
    if (name === 'appLaunch') return new Promise((resolve, reject) => { f.opened = () => resolve({ pid: 5 }); f.failed = () => reject(new Error('no such app')); });
    if (name === 'appWindows') return Promise.resolve({ windows: args.pids.includes(5) ? [{ wid: 7, pid: 5, title: '', x: 0, y: 0, w: 50, h: 50 }] : [] });
    return Promise.resolve({});
  };
  server.emit(`t:${T.PAPP_LAUNCH}`, { id: APP }, f.cur, f.cur.ws);
  // The device connected now asks to raise and to close the window.
  f.act = () => {
    const c = server.current;
    for (const t of [T.PAPP_FOCUS, T.PAPP_CLOSE]) server.emit(`t:${t}`, { wid: 7 }, c, c.ws);
    return helper.calls.filter((c) => c[1] === 'appFocus' || c[1] === 'appClose').map((c) => c[1]);
  };
  f.replies = () => server.sent.filter((m) => m.t === T.PAPP_LAUNCHED);
  f.listed = () => server.sent.filter((m) => m.t === T.PAPP_WINDOWS && m.windows.length);
  f.polls = () => helper.calls.filter((c) => c[1] === 'appWindows').length;
  f.end = () => { f.app.launched.clear(); clearTimeout(f.app.timer); };
  return f;
}
const takeOver = (f) => { f.server.current = f.other; f.server.emit('client', f.other); };

(async () => {
  { // The switch goes off during the launch.
    const f = launching();
    f.allowed = false;
    f.app.applySettings();
    f.opened();
    await wait(30);
    assert.deepStrictEqual(f.replies(), [{ t: T.PAPP_LAUNCHED, id: APP, ok: false, why: OFF }], 'switched off: told so');
    assert.deepStrictEqual(f.listed(), [], 'switched off: not listed');
    assert.deepStrictEqual(f.act(), [], 'switched off: not raised or closed');
    assert.strictEqual(f.polls(), 0, 'switched off: not followed');
    f.end();
  }
  for (const done of ['opened', 'failed']) { // Another device takes the session during the launch.
    const f = launching();
    takeOver(f);
    f[done]();
    await wait(30);
    assert.deepStrictEqual(f.server.sent, [], `taken over, ${done}: the other device asked for nothing and hears nothing`);
    assert.deepStrictEqual(f.act(), [], `taken over, ${done}: nor may it raise or close that window`);
    assert.strictEqual(f.polls(), 0, `taken over, ${done}: not followed`);
    f.end();
  }
  { // The session ended during the launch: the next one doesn't get the app.
    const f = launching();
    f.server.current = null;
    f.server.emit('closed', f.cur);
    f.opened();
    await wait(0);
    takeOver(f);
    await wait(30);
    assert.deepStrictEqual(f.server.sent, []);
    assert.deepStrictEqual(f.act(), []);
    f.end();
  }
  { // Still allowed, same device (Multi-device makes a new view of its session on every read): listed and closable.
    const f = launching();
    f.server.current = { ...f.cur };
    f.opened();
    await wait(30);
    assert.deepStrictEqual(f.replies(), [{ t: T.PAPP_LAUNCHED, id: APP, ok: true }]);
    assert.strictEqual(f.listed().length, 1);
    assert.deepStrictEqual(f.act(), ['appFocus', 'appClose']);
    f.end();
  }
  { // Still allowed and it doesn't start: the reason, as before.
    const f = launching();
    f.failed();
    await wait(0);
    assert.deepStrictEqual(f.replies(), [{ t: T.PAPP_LAUNCHED, id: APP, ok: false, why: 'no such app' }]);
    f.end();
  }
  // Another device takes the session once the app is open: it is the first one's. Its own launch is its own.
  for (const how of ['launched', 'sent by ReZume']) {
    const f = launching();
    f.app._toWin = () => {};
    f.app.accepts = true;
    if (how === 'launched') f.opened();
    else {
      const adopted = f.app.adopt('com.example.rezumed');
      f.opened();
      assert.strictEqual(await adopted, true);
    }
    await wait(30);
    assert.strictEqual(f.app.streams.size, 1, how);
    f.server.emit('client', f.cur); // the same device again keeps it
    assert.strictEqual(f.app.launched.size, 1, `${how}: the same device`);
    f.server.sent.length = 0;
    takeOver(f);
    assert.deepStrictEqual(f.act(), [], `${how}: the other device may not raise or close it`);
    f.server.emit(`t:${T.IN_KEY_DOWN}`, { t: T.IN_KEY_DOWN, wid: 7, code: 'KeyA' }, f.other, f.other.ws);
    assert(!f.helper.calls.some((c) => c[1] === 'input'), `${how}: nor type in it`);
    f.server.emit(`t:${T.PAPP_POLICY}`, { accept: true }, f.other, f.other.ws);
    await wait(300);
    assert.deepStrictEqual(f.listed(), [], `${how}: nor is it listed`);
    assert.deepStrictEqual(f.act(), [], how);
    f.server.emit(`t:${T.PAPP_LAUNCH}`, { id: APP }, f.other, f.other.ws);
    f.opened();
    await wait(30);
    assert.strictEqual(f.listed().length, 1, `${how}: the other device's own launch`);
    assert.deepStrictEqual(f.act(), ['appFocus', 'appClose'], how);
    f.end();
  }
  { // … while ReZume's app is still being looked up.
    const f = launching();
    f.failed();
    const adopted = f.app.adopt('com.example.rezumed');
    takeOver(f);
    f.opened();
    assert.strictEqual(await adopted, false);
    await wait(30);
    assert.deepStrictEqual(f.listed(), []);
    f.end();
  }
  { // A moved window with the Apps switch off: a switch changes anywhere, it is neither withdrawn nor stopped.
    const f = launching();
    f.app.getSettings = () => ({ ...SETTINGS, apps: { offer: false, moveWindows: true } });
    f.app._toWin = () => {};
    f.app.accepts = true;
    f.app.moved.set(7, { pid: 5, x: 0, y: 0, w: 50, h: 50 });
    f.allowed = false;
    f.app._poll();
    await wait(30);
    assert.deepStrictEqual([f.listed().length, f.app.streams.size], [1, 1]);
    f.server.sent.length = 0;
    f.app.applySettings();
    await wait(300);
    assert.deepStrictEqual(f.server.sent, [], 'no empty list, no stop, no new stream');
    // Beside an app opened from there: that one goes at once, the moved window stays.
    f.app.launched.set(APP, { id: APP, pids: new Set([6]), since: Date.now(), had: true, lastSeen: Date.now() });
    f.app.windows = [...f.app.windows, { wid: 8, id: APP }];
    f.app.applySettings();
    assert.deepStrictEqual(f.app.windows.map((w) => w.wid), [7], 'the opened app is withdrawn at once');
    assert.strictEqual(f.app.streams.size, 1);
    // Moving windows off: back here, and off the list.
    f.app.getSettings = () => SETTINGS;
    f.app.applySettings();
    assert.deepStrictEqual(f.app.windows, []);
    assert.strictEqual(f.app.streams.size, 0);
    f.end();
  }
  // A poll asked for while the windows are being looked up: one loop goes on, not one more per ask.
  const LOOKUP_MS = 20;
  const slowly = () => { // a window moved over, and a helper that takes its time; f.fail: the lookup finds nothing out
    const f = launching();
    f.app.getSettings = () => ({ ...SETTINGS, apps: { offer: false, moveWindows: true } });
    f.app._toWin = () => {};
    f.app.moved.set(7, { pid: 5, x: 0, y: 0, w: 50, h: 50 });
    f.now = 0; // lookups in flight
    f.most = 0;
    const answer = f.helper.request;
    f.helper.request = async (name, args) => {
      const r = answer(name, args);
      if (name !== 'appWindows') return r;
      f.most = Math.max(f.most, ++f.now);
      await new Promise((resolve) => setTimeout(resolve, LOOKUP_MS));
      f.now--;
      if (f.fail) throw new Error('no answer');
      const { windows } = await r;
      return { windows: args.pids.includes(6) ? [...windows, { wid: 8, pid: 6, title: '', x: 0, y: 0, w: 50, h: 50 }] : windows };
    };
    f.lookup = async () => { while (!f.now) await wait(1); };
    return f;
  };
  {
    const f = slowly();
    f.allowed = false;
    f.app._poll();
    await f.lookup();
    for (let i = 0; i < 3; i++) { f.app.applySettings(); await wait(2); }
    f.allowed = true;
    f.app.launched.set(APP, { id: APP, pids: new Set([6]), since: Date.now(), had: false, lastSeen: 0 });
    f.app._poll(); // as _launch does
    await wait(600);
    const before = f.polls();
    await wait(1100);
    const polls = f.polls() - before;
    assert(polls >= 1 && polls <= 5, `one loop: at most 5 lookups in 1.1 s, not ${polls}`);
    assert.strictEqual(f.most, 1, 'never two lookups at once');
    assert.deepStrictEqual(f.app.windows.map((w) => w.wid), [7, 8], 'the app opened meanwhile is listed');
    f.app.moved.clear();
    f.end();
  }
  { // The only window goes back during a lookup, and an app is opened: the loop goes on for that one.
    const f = slowly();
    f.app._poll();
    await f.lookup();
    f.app.moved.clear();
    f.app.launched.set(APP, { id: APP, pids: new Set([6]), since: Date.now(), had: false, lastSeen: 0 });
    f.app._poll();
    await wait(400);
    assert.deepStrictEqual(f.app.windows.map((w) => w.wid), [8]);
    f.end();
  }
  { // The last window goes back during a lookup that fails: the other device is still told, and the loop ends.
    const f = slowly();
    f.app._poll();
    await wait(60);
    assert.strictEqual(f.listed().length, 1);
    f.fail = true;
    await f.lookup();
    f.app.bringBack(7);
    await wait(400);
    assert.deepStrictEqual(f.server.sent.at(-1), { t: T.PAPP_WINDOWS, windows: [] }, 'the empty list');
    const before = f.polls();
    await wait(300);
    assert.strictEqual(f.polls(), before, 'nothing left to look up');
    f.app._poll(); // the next one starts it again
    f.app.moved.set(7, { pid: 5, x: 0, y: 0, w: 50, h: 50 });
    await wait(60);
    assert.strictEqual(f.polls(), before + 1);
    f.app.moved.clear();
    f.end();
  }
  // The list, still being made when the switch goes off or another device takes the session.
  for (const [how, change, expected] of [
    ['still on', () => {}, [{ t: T.PAPPS_RESULT, apps: [{ id: 'a', name: 'A', icon: '' }] }]],
    ['switched off', (f) => { f.allowed = false; }, [{ t: T.PAPPS_RESULT, apps: [] }]],
    ['taken over', takeOver, []],
  ]) {
    const f = launching();
    let made;
    f.helper.request = () => new Promise((r) => { made = r; });
    f.server.emit(`t:${T.PAPPS_LIST}`, {}, f.cur, f.cur.ws);
    change(f);
    made({ apps: [{ id: 'a', name: 'A' }] });
    await wait(0);
    assert.deepStrictEqual(f.server.sent, expected, `list, ${how}`);
    f.end();
  }
  mock.timers.reset();
  console.log('appsend replaced socket: ok');
})().catch((e) => { console.error(e); process.exit(1); });
