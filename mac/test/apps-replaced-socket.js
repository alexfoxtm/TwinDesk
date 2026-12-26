// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The four Direct Apps requests (list, launch, focus, close) do nothing when the socket that
// carried them is not the live session's: a socket it replaced, or a session another device
// took over, still delivers messages for a moment (mac/apps.js _live). The live socket's own
// requests still apply. Focus and close act only on a window this Mac last listed to that device:
// any other id does nothing, nor does a listed one once opening apps is off, another device took
// the session, or it ended. An app still launching at that moment is not listed either, nor is a list of
// apps still being made sent. The apps one device had open are never listed to the next. A ReZume app
// stays followed with opening apps off.
// Run: node mac/test/apps-replaced-socket.js
'use strict';

const assert = require('assert');
const { mock } = require('node:test');
const { EventEmitter } = require('events');
const P = require('../../shared/protocol.js');
const { Apps } = require('../apps.js');

const tick = () => new Promise((r) => setImmediate(r));

function harness() {
  const sent = [];
  const calls = [];
  const ws = { readyState: 1, OPEN: 1 };
  const alt = { readyState: 1, OPEN: 1 };
  const old = { readyState: 1, OPEN: 1 }; // still open, but no longer the session's
  const ctx = { authed: true, released: false, deviceId: 'pc-1', ws, alt: null };
  const server = Object.assign(new EventEmitter(), {
    current: ctx,
    sendToClient(m) { sent.push(m); return true; },
  });
  const helper = {
    request(name, args) {
      calls.push([name, args]);
      if (name === 'appsList') return Promise.resolve({ apps: [{ id: 'com.example.Editor', name: 'Editor' }] });
      if (name === 'appLaunch') return Promise.reject(new Error('not opened')); // no polling or move timers
      return Promise.resolve({});
    },
  };
  const displays = { target: () => null, hold: async () => {} };
  const stream = new EventEmitter();
  const settings = { apps: { offer: true, onVirtual: false }, sharing: { on: true }, virtual: {} };
  const apps = new Apps({ server, helper, displays, stream, getSettings: () => settings });
  apps.windows = [{ wid: 7, id: 'x' }]; // listed to this device
  const deliver = (t, m = {}, c = ctx, s = ctx.ws) => server.emit(`t:${t}`, { t, ...m }, c, s);
  const asked = (name) => calls.some(([n]) => n === name);
  return { ws, alt, old, ctx, server, apps, settings, helper, calls, sent, deliver, asked };
}

// Each request: the helper call it makes, and a message that reaches it.
const REQUESTS = [
  { t: P.T.APPS_LIST, helper: 'appsList', msg: {}, reply: P.T.APPS_RESULT },
  { t: P.T.APP_LAUNCH, helper: 'appLaunch', msg: { id: 'com.example.Editor' }, reply: P.T.APP_LAUNCHED },
  { t: P.T.APP_FOCUS, helper: 'appFocus', msg: { wid: 7 } },
  { t: P.T.APP_CLOSE, helper: 'appClose', msg: { wid: 7 } },
];

(async () => {
  for (const r of REQUESTS) {
    // A replaced socket: same session object, a socket it no longer holds.
    {
      const f = harness();
      f.deliver(r.t, r.msg, f.ctx, f.old);
      await tick();
      assert(!f.asked(r.helper), `${r.t}: a replaced socket does not ${r.helper}`);
      if (r.reply) assert(!f.sent.some((m) => m.t === r.reply), `${r.t}: a replaced socket gets no reply`);
      // The live socket still applies.
      f.deliver(r.t, r.msg);
      await tick();
      assert(f.asked(r.helper), `${r.t}: the live socket still ${r.helper}`);
      if (r.reply) assert(f.sent.some((m) => m.t === r.reply), `${r.t}: the live socket is answered`);
    }
    // A session another device took over: the old ctx and its socket are both stale.
    {
      const f = harness();
      const nextWs = { readyState: 1, OPEN: 1 };
      const next = { authed: true, released: false, deviceId: 'pc-1', ws: nextWs, alt: null };
      f.server.current = next;
      f.deliver(r.t, r.msg, f.ctx, f.ctx.ws);
      await tick();
      assert(!f.asked(r.helper), `${r.t}: a replaced session does not ${r.helper}`);
      if (r.reply) assert(!f.sent.some((m) => m.t === r.reply), `${r.t}: a replaced session gets no reply`);
      f.deliver(r.t, r.msg, next, nextWs);
      await tick();
      assert(f.asked(r.helper), `${r.t}: the new session still ${r.helper}`);
    }
  }
  // The live session's fallback socket is the same session.
  {
    const f = harness();
    f.ctx.alt = f.alt;
    f.deliver(P.T.APPS_LIST, {}, f.ctx, f.alt);
    await tick();
    assert(f.asked('appsList'), 'the live session\'s fallback socket still lists');
  }
  // Focus and close: only a window listed to this device.
  const acts = [P.T.APP_FOCUS, P.T.APP_CLOSE];
  const none = (f, wid, why) => {
    for (const t of acts) f.deliver(t, { wid });
    assert.deepStrictEqual(f.calls.filter(([n]) => n === 'appFocus' || n === 'appClose'), [], why);
  };
  none(harness(), 8, 'a window that was not listed');
  none(harness(), undefined, 'no window id');
  // Opening apps turned off, nothing of ReZume's open: the list is withdrawn, its windows with it.
  {
    const f = harness();
    f.apps.launched.set('x', { pid: 41 });
    f.settings.apps.offer = false;
    f.apps.applySettings();
    assert.deepStrictEqual(f.sent.at(-1), { t: P.T.APP_WINDOWS, windows: [] });
    none(f, 7, 'opening apps is off');
  }
  // … a ReZume app's window stays listed (closing its copy leaves the window open here), the others go.
  {
    const f = harness();
    f.apps.launched.set('x', { pid: 41 });
    f.apps.launched.set('rz', { pid: 42, rz: true, skip: new Set(), home: new Map([[9, { x: 0, y: 0 }]]) });
    f.apps.windows.push({ wid: 9, id: 'rz' });
    f.settings.apps.offer = false;
    f.apps.applySettings();
    none(f, 7, 'opening apps is off, ReZume still on');
    f.deliver(P.T.APP_FOCUS, { wid: 9 });
    f.deliver(P.T.APP_CLOSE, { wid: 9 });
    assert.deepStrictEqual(f.calls, [['appFocus', { wid: 9 }], ['appPlace', { wid: 9, x: 0, y: 0 }]]);
    // ReZume stops too: its window is not the other computer's any more.
    f.calls.length = 0;
    f.apps.unadopt();
    none(f, 9, 'ReZume stopped');
  }
  // A lookup still running when opening apps is turned off does not list its windows again.
  {
    const f = harness();
    const screen = { id: 1, pixelWidth: 100, pixelHeight: 100, bounds: { x: 0, y: 0, width: 100, height: 100 } };
    f.apps._captureTarget = () => screen;
    f.apps.launched.set('x', { pid: process.pid });
    let found;
    f.helper.request = (name) => { f.calls.push([name]); return new Promise((r) => { found = r; }); };
    const poll = f.apps._poll();
    f.settings.apps.offer = false;
    f.apps.applySettings();
    found({ windows: [{ wid: 7, pid: process.pid, title: '', x: 0, y: 0, w: 50, h: 50 }] });
    await poll;
    none(f, 7, 'a late lookup after opening apps went off');
  }
  // Another device takes the session over: what was listed to the first is not its. The same device keeps it.
  {
    const f = harness();
    f.apps.windowsFor = 'pc-1';
    f.server.emit('client', f.ctx);
    f.deliver(P.T.APP_FOCUS, { wid: 7 });
    assert(f.asked('appFocus'), 'the same device again keeps its windows');
    f.calls.length = 0;
    const ws = { readyState: 1, OPEN: 1 };
    f.server.current = { authed: true, released: false, deviceId: 'pc-2', ws, alt: null };
    f.server.emit('client', f.server.current);
    for (const t of acts) f.deliver(t, { wid: 7 }, f.server.current, ws);
    assert.deepStrictEqual(f.calls, [], 'another device does not get them');
  }
  // An app still launching when opening apps goes off, or another device takes the session over: it is
  // not followed, so none of its windows is listed or closed.
  // Launch schedules three delayed moves even though this fixture stubs _moveOnto.
  mock.timers.enable({ apis: ['setTimeout'] });
  const launching = (setup = () => {}) => {
    const f = harness();
    const screen = { id: 1, pixelWidth: 100, pixelHeight: 100, bounds: { x: 0, y: 0, width: 100, height: 100 } };
    f.apps._captureTarget = () => screen;
    f.apps._moveOnto = () => {};
    f.apps.windows = [];
    setup(f);
    let opened;
    f.helper.request = (name, args) => {
      f.calls.push([name, args]);
      if (name === 'appLaunch') return new Promise((r, no) => {
        opened = () => { r({ pid: process.pid }); return tick(); };
        f.failed = () => { no(new Error('no such app')); return tick(); };
      });
      return Promise.resolve({ windows: [{ wid: 7, pid: process.pid, title: '', x: 0, y: 0, w: 50, h: 50 }] });
    };
    f.deliver(P.T.APP_LAUNCH, { id: 'com.example.Editor' });
    f.opened = () => opened();
    return f;
  };
  const listed = (f) => f.sent.filter((m) => m.t === P.T.APP_WINDOWS && m.windows.length);
  { // Still on: followed, listed and closable.
    const f = launching();
    await f.opened();
    await f.apps._poll();
    assert.strictEqual(listed(f).length, 1);
    f.deliver(P.T.APP_CLOSE, { wid: 7 });
    assert(f.asked('appClose'), 'a launch that stayed allowed is listed');
    f.apps._stopPolling();
  }
  {
    const f = launching();
    f.settings.apps.offer = false;
    f.apps.applySettings();
    await f.opened();
    await f.apps._poll();
    assert.deepStrictEqual(f.sent.filter((m) => m.t === P.T.APP_LAUNCHED), [{ t: P.T.APP_LAUNCHED, id: 'com.example.Editor', ok: false, why: 'off' }]);
    assert.deepStrictEqual(listed(f), []);
    none(f, 7, 'opening apps went off during the launch');
    assert.strictEqual(f.apps.timer, null);
  }
  {
    const f = launching();
    const ws = { readyState: 1, OPEN: 1 };
    const next = f.server.current = { authed: true, released: false, deviceId: 'pc-2', ws, alt: null };
    f.server.emit('client', next);
    await f.opened();
    await f.apps._poll();
    assert.deepStrictEqual(f.sent, [], 'the other device asked for nothing and hears nothing');
    for (const t of acts) f.deliver(t, { wid: 7 }, next, ws);
    assert(!f.asked('appFocus') && !f.asked('appClose'), 'nor may it close that window');
    assert.strictEqual(f.apps.timer, null);
  }
  { // The screen sharing that launch turned on still goes off again.
    const shared = [];
    const f = launching((x) => {
      x.settings.sharing.on = false;
      x.apps.setSharing = (on) => { shared.push(on); x.settings.sharing.on = on; };
    });
    f.settings.apps.offer = false;
    f.apps.applySettings();
    await f.opened();
    assert(f.apps.timer, 'it is looked after until then');
    f.apps.emptySince = Date.now() - 60000; // nothing open for a while
    await f.apps._poll();
    assert.deepStrictEqual(shared, [true, false]);
    assert.strictEqual(f.apps.timer, null);
  }
  const sharing = () => {
    const shared = [];
    const f = launching((x) => {
      x.settings.sharing.on = false;
      x.apps.setSharing = (on) => { shared.push(on); x.settings.sharing.on = on; };
    });
    return { f, shared };
  };
  const later = async (ms, fn) => {
    const real = Date.now;
    Date.now = () => real() + ms;
    try { await fn(); } finally { Date.now = real; }
  };
  { // Off and on again during a slow launch: the app that opens then has its picture.
    const { f, shared } = sharing();
    f.settings.apps.offer = false;
    f.apps.applySettings();
    f.settings.apps.offer = true;
    f.apps.applySettings();
    await later(9000, async () => {
      await f.opened();
      f.helper.request = async () => ({ windows: [] }); // its window is not there yet
      await f.apps._poll();
    });
    assert.deepStrictEqual(shared, [true], 'the idle time does not run while it opens');
    f.apps._stopPolling();
  }
  // A launch that fails: only the device that asked hears it, and the sharing it turned on ends.
  for (const taken of [false, true]) {
    const { f, shared } = sharing();
    if (taken) {
      f.server.current = { authed: true, released: false, deviceId: 'pc-2', ws: {}, alt: null };
      f.server.emit('client', f.server.current);
    }
    await f.failed();
    assert.deepStrictEqual(f.sent, taken ? [] : [{ t: P.T.APP_LAUNCHED, id: 'com.example.Editor', ok: false, why: 'no such app' }]);
    assert(f.apps.timer, 'the sharing is looked after until it ends');
    await f.apps._poll();
    assert.deepStrictEqual(shared, [true], 'not at once');
    await later(9000, () => f.apps._poll());
    assert.deepStrictEqual(shared, [true, false]);
    assert.strictEqual(f.apps.timer, null);
  }
  { // Tried again after that, and slow to open: the sharing stays on for it.
    const { f, shared } = sharing();
    await f.failed();
    await f.apps._poll();
    f.deliver(P.T.APP_LAUNCH, { id: 'com.example.Editor' });
    await f.apps._poll();
    await later(9000, async () => { await f.apps._poll(); await f.opened(); });
    assert.deepStrictEqual(shared, [true]);
    f.apps._stopPolling();
  }
  // The apps one device had open are not the next one's, whether it took the session over or came later,
  // also once that one opens an app itself.
  for (const ended of [false, true]) {
    const f = launching();
    await f.opened();
    await f.apps._poll();
    assert.strictEqual(listed(f).length, 1);
    f.apps.launched.set('rz', { pid: 99, rz: true, skip: new Set(), home: new Map([[9, { x: 5, y: 6 }]]) });
    f.server.emit('client', f.ctx);
    assert(f.apps.launched.has('com.example.Editor'), 'the same device again keeps them');
    f.sent.length = f.calls.length = 0;
    if (ended) {
      f.server.current = null;
      f.server.emit('closed', f.ctx);
    }
    const ws = { readyState: 1, OPEN: 1 };
    const next = f.server.current = { authed: true, released: false, deviceId: 'pc-2', ws, alt: null };
    f.server.emit('client', next);
    assert.deepStrictEqual(f.calls, [['appPlace', { wid: 9, x: 5, y: 6 }]], 'ReZume\'s window goes back where it was');
    f.calls.length = 0;
    await f.apps._poll();
    assert.deepStrictEqual(listed(f), []);
    f.helper.request = (name, args) => {
      f.calls.push([name, args]);
      return Promise.resolve(name === 'appLaunch' ? { pid: process.ppid } : { windows: [process.pid, process.ppid].map((pid, i) => ({ wid: 7 + i, pid, title: '', x: 0, y: 0, w: 50, h: 50 })) });
    };
    f.deliver(P.T.APP_LAUNCH, { id: 'com.example.Other' }, next, ws);
    await tick();
    await f.apps._poll();
    assert.deepStrictEqual(listed(f).at(-1).windows.map((w) => w.id), ['com.example.Other']);
    for (const t of acts) f.deliver(t, { wid: 7 }, next, ws);
    assert(!f.asked('appFocus') && !f.asked('appClose'), 'nor may it raise or close them');
    f.apps._stopPolling();
  }
  { // ReZume's app still being looked up when another device takes the session.
    const f = launching();
    await f.failed();
    const adopted = f.apps.adopt('com.example.rezumed');
    f.server.current = { authed: true, released: false, deviceId: 'pc-2', ws: {}, alt: null };
    f.server.emit('client', f.server.current);
    await f.opened();
    assert.strictEqual(await adopted, false);
    assert.strictEqual(f.apps.launched.size, 0);
    f.apps._stopPolling();
  }
  mock.timers.tick(2500);
  mock.timers.reset();
  // The list, still being made when opening apps goes off or another device takes the session.
  for (const fails of [false, true]) {
    for (const [how, change, expected] of [
      ['still on', () => {}, [fails ? { t: P.T.APPS_RESULT, apps: [], why: 'busy' } : { t: P.T.APPS_RESULT, apps: ['a'] }]],
      ['switched off', (f) => { f.settings.apps.offer = false; }, [{ t: P.T.APPS_RESULT, apps: [], why: 'off' }]],
      ['taken over', (f) => { f.server.current = { ...f.ctx, deviceId: 'pc-2' }; f.server.emit('client', f.server.current); }, []],
    ]) {
      const f = harness();
      let done;
      f.helper.request = () => new Promise((r, no) => { done = () => (fails ? no(new Error('busy')) : r({ apps: ['a'] })); });
      f.deliver(P.T.APPS_LIST);
      change(f);
      done();
      await tick();
      assert.deepStrictEqual(f.sent, expected, `list, ${how}`);
    }
  }
  // The session ended: nothing stays listed for the next one.
  {
    const f = harness();
    f.server.current = null;
    f.server.emit('closed', f.ctx);
    assert.deepStrictEqual(f.apps.windows, []);
  }
  console.log('mac apps-replaced-socket: ok');
})().catch((e) => { console.error(e); process.exit(1); });
