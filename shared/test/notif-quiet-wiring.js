// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A sounding notification shown on the Mac holds media quiet until it clears, in Direct
// and Mesh: sound-shown -> onNotifShown, sound-gone -> onNotifGone. A later toast with the
// same id keeps the hold until that later toast is gone; an old 60 s timer never decrements
// the new toast. Silent toasts never hold. A TwinDesk pop-up holds the same way while its
// window is up, and a failed system-toast delivery releases the hold at once.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const Module = require('module');

const root = path.join(__dirname, '..', '..');

// Both mains must subscribe the shown/gone events to CallPause. A CallPause-only test is
// not enough for the wiring sentence.
for (const file of ['mac/main.js', 'mac/mesh/main.js']) {
  const src = fs.readFileSync(path.join(root, file), 'utf8');
  assert.match(src, /notifs\.on\('sound-shown', \(id\) => callPause\.onNotifShown\(id\)\)/, `${file} passes sound-shown to onNotifShown`);
  assert.match(src, /notifs\.on\('sound-gone', \(id\) => callPause\.onNotifGone\(id\)\)/, `${file} passes sound-gone to onNotifGone`);
}

// Stub Electron before loading the Mac notifs modules.
const shownDirect = [];
class DirectNotification extends EventEmitter {
  static isSupported() { return true; }
  constructor(opts) { super(); this.opts = opts; shownDirect.push(this); }
  show() {}
  close() { this.emit('close'); }
}
const ipc = { on: new Map(), handle: new Map() }; // the pop-up's own handlers (shared/notifpop.js _wire)
const electronStub = {
  Notification: DirectNotification,
  nativeImage: {},
  globalShortcut: { register: () => true, unregister: () => {} },
  app: { getLocale: () => 'en' },
  ipcMain: { handle(ch, fn) { ipc.handle.set(ch, fn); }, on(ch, fn) { ipc.on.set(ch, fn); } },
  screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1000, height: 800 } }) },
  nativeTheme: {},
};
electronStub.BrowserWindow = class FakeWindow {
  constructor() { this.webContents = { send() {}, focus() {} }; this._handlers = {}; }
  setAlwaysOnTop() {} setVisibleOnAllWorkspaces() {} loadFile() {}
  on(ev, fn) { (this._handlers[ev] = this._handlers[ev] || []).push(fn); }
  close() { for (const fn of this._handlers.closed || []) { try { fn(); } catch {} } }
  isDestroyed() { return false; }
  setBounds() {} showInactive() {} setFocusable() {} focus() {}
};
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return electronStub;
  return load.call(this, id, ...args);
};

const timers = [];
const origSetTimeout = global.setTimeout;
const origClearTimeout = global.clearTimeout;
global.setTimeout = (fn, ms, ...rest) => {
  const t = { fn, ms, cleared: false, unref() {} };
  timers.push(t);
  return t;
};
global.clearTimeout = (t) => {
  if (t && typeof t === 'object' && 'fn' in t) { t.cleared = true; return; }
  return origClearTimeout(t);
};

function directFixture() {
  shownDirect.length = 0;
  timers.length = 0;
  const server = new EventEmitter();
  server.current = { deviceId: 'phone' };
  const socket = {}; // one live session's outbound socket, until a reconnect replaces it
  server.outbound = () => socket;
  server.sendToClient = () => true;
  const helper = new EventEmitter();
  helper.running = false;
  helper.request = () => Promise.resolve({});
  const settings = { notifs: { receive: true }, hub: {}, ui: { language: 'en' } };
  const { Notifs } = require('../../mac/notifs.js');
  const notifs = new Notifs({ server, helper, getSettings: () => settings, saveSettings: () => {} });
  return { notifs, server, socket };
}

function meshFixture() {
  timers.length = 0;
  const { Mesh } = require('../../shared/mesh.js');
  const P = require('../../shared/protocol.js');
  const mesh = new Mesh({ selfId: 'mac' });
  mesh.addPeer({ id: 'phone', name: 'Phone', os: P.OS.ANDROID, send: () => true });
  const bus = new EventEmitter();
  bus.onPeer = () => {};
  bus.connectedIds = () => ['phone'];
  bus.send = () => true;
  const sockets = new Map([['phone', {}]]);
  bus.replySocket = () => sockets.get('phone');
  const shownMesh = [];
  class MeshNotification extends EventEmitter {
    static isSupported() { return true; }
    constructor(opts) { super(); this.opts = opts; shownMesh.push(this); }
    show() {}
    close() { this.emit('close'); }
  }
  const helper = new EventEmitter();
  helper.running = false;
  helper.request = () => Promise.resolve({});
  const settings = { notifs: { receive: true }, hub: {}, ui: { language: 'en' } };
  const { Notifs } = require('../../mac/mesh/notifs.js');
  const notifs = new Notifs({ bus, mesh, helper, getSettings: () => settings, Notification: MeshNotification });
  return { notifs, bus, shownMesh, P };
}

// Timers armed since `mark` and still armed, and one fired by the fake clock.
const armed = (mark) => timers.slice(mark).filter((t) => !t.cleared && !t.fired);
const fire = (t) => { t.fired = true; t.fn(); };
const inLive = (notifs, n) => (notifs.live instanceof Set ? notifs.live.has(n) : notifs.live.includes(n));
// A Direct or Mesh Notifs showing TwinDesk's own pop-ups, and how a phone posts to it.
function popupFixture(kind) {
  const got = [];
  let notifs;
  let post;
  if (kind === 'direct') {
    const f = directFixture();
    const T = require('../../shared/protocol.js').T;
    notifs = f.notifs;
    post = (m) => f.server.emit(`t:${T.NOTIF}`, m, f.server.current, f.socket);
  } else {
    const f = meshFixture();
    notifs = f.notifs;
    post = (m) => f.bus.emit(f.P.T.NOTIF, m, 'phone');
  }
  notifs.getSettings().notifs.style = 'twindesk';
  notifs.on('sound-shown', (id) => got.push(['shown', id]));
  notifs.on('sound-gone', (id) => got.push(['gone', id]));
  return { notifs, post, got };
}

async function main() {
  // Direct: sounding emits sound-shown, silent emits neither sound-shown nor sound.
  {
    const { notifs, server } = directFixture();
    const got = [];
    notifs.on('sound-shown', (id) => got.push(['shown', id]));
    notifs.on('sound-gone', (id) => got.push(['gone', id]));
    notifs.on('sound', () => got.push(['sound']));
    const T = require('../../shared/protocol.js').T;
    server.emit(`t:${T.NOTIF}`, { id: 's1', app: 'mail', title: 'Hello', body: 'world', sounded: true }, server.current, {});
    assert.deepStrictEqual(got.filter(([k]) => k !== 'sound'), [['shown', 's1']], 'sounding toast emits sound-shown');
    const n1 = shownDirect[shownDirect.length - 1];
    const oldTimers = [...timers];
    server.emit(`t:${T.NOTIF}`, { id: 's1', app: 'mail', title: 'Hello again', body: 'world', sounded: true }, server.current, {});
    assert.deepStrictEqual(got.filter(([k]) => k !== 'sound'), [['shown', 's1']], 're-post of the same id adds one hold, no second shown event');
    // Close the first toast: the second keeps the hold.
    n1.emit('close');
    assert.deepStrictEqual(got.filter(([k]) => k !== 'sound'), [['shown', 's1']], 'closing the first of two keeps the hold');
    // Its old 60 s timer must not decrement the new toast.
    for (const t of oldTimers) t.fn();
    assert.deepStrictEqual(got.filter(([k]) => k !== 'sound'), [['shown', 's1']], 'an old timer never releases the new toast');
    const n2 = shownDirect[shownDirect.length - 1];
    n2.emit('close');
    assert.deepStrictEqual(got.filter(([k]) => k !== 'sound'), [['shown', 's1'], ['gone', 's1']], 'the last close releases the hold');
    // Silent never holds.
    const before = got.length;
    server.emit(`t:${T.NOTIF}`, { id: 'quiet', app: 'mail', title: 'Quiet', body: 'no sound' }, server.current, {});
    assert.strictEqual(got.length, before, 'a silent toast never emits sound-shown');
    const nq = shownDirect[shownDirect.length - 1];
    nq.emit('close');
    assert.strictEqual(got.length, before, 'closing a silent toast never emits sound-gone');
    // Phone-gone releases each toast once, and never early for a later toast.
    server.emit(`t:${T.NOTIF}`, { id: 'g1', app: 'mail', title: 'A', body: 'one', sounded: true }, server.current, {});
    server.emit(`t:${T.NOTIF}`, { id: 'g1', app: 'mail', title: 'B', body: 'two', sounded: true }, server.current, {});
    const shownCount = got.filter(([k, id]) => k === 'shown' && id === 'g1').length;
    assert.strictEqual(shownCount, 1, 're-post counts once');
    notifs.gone('g1');
    const goneCount = got.filter(([k, id]) => k === 'gone' && id === 'g1').length;
    assert.strictEqual(goneCount, 1, 'gone releases the hold exactly once');
  }

  // Mesh: same events for a sounding toast only.
  {
    const { notifs, bus, shownMesh, P } = meshFixture();
    const got = [];
    notifs.on('sound-shown', (id) => got.push(['shown', id]));
    notifs.on('sound-gone', (id) => got.push(['gone', id]));
    bus.emit(P.T.NOTIF, { id: 'm1', app: 'mail', title: 'Hello', body: 'world', sounded: true }, 'phone');
    assert.deepStrictEqual(got, [['shown', 'm1']], 'mesh sounding toast emits sound-shown');
    const n1 = shownMesh[shownMesh.length - 1];
    const oldTimers = [...timers];
    bus.emit(P.T.NOTIF, { id: 'm1', app: 'mail', title: 'Hello again', body: 'world again', sounded: true }, 'phone');
    assert.deepStrictEqual(got, [['shown', 'm1']], 'mesh re-post adds one hold');
    n1.emit('close');
    assert.deepStrictEqual(got, [['shown', 'm1']], 'mesh closing the first of two keeps the hold');
    for (const t of oldTimers) t.fn();
    assert.deepStrictEqual(got, [['shown', 'm1']], 'mesh old timer never releases the new toast');
    const n2 = shownMesh[shownMesh.length - 1];
    n2.emit('close');
    assert.deepStrictEqual(got, [['shown', 'm1'], ['gone', 'm1']], 'mesh last close releases the hold');
    const before = got.length;
    bus.emit(P.T.NOTIF, { id: 'mq', app: 'mail', title: 'Quiet', body: 'no sound' }, 'phone');
    assert.strictEqual(got.length, before, 'mesh silent toast never emits sound-shown');
    const nq = shownMesh[shownMesh.length - 1];
    nq.emit('close');
    assert.strictEqual(got.length, before, 'mesh silent close never emits sound-gone');
  }

  // Direct pop-up: a sounding TwinDesk window holds while it is up, silent never holds.
  {
    const { notifs, server } = directFixture();
    notifs.getSettings().notifs.style = 'twindesk';
    const got = [];
    notifs.on('sound-shown', (id) => got.push(['shown', id]));
    notifs.on('sound-gone', (id) => got.push(['gone', id]));
    const T = require('../../shared/protocol.js').T;
    server.emit(`t:${T.NOTIF}`, { id: 'p1', app: 'mail', title: 'Hello', body: 'world', sounded: true }, server.current, {});
    assert.deepStrictEqual(got, [['shown', 'p1']], 'direct pop-up sounding emits sound-shown');
    assert.ok(notifs.pop && Array.isArray(notifs.pop.wins) && notifs.pop.wins.some((w) => w.id === 'p1'), 'direct pop-up window is up');
    notifs.pop.gone('p1');
    assert.deepStrictEqual(got, [['shown', 'p1'], ['gone', 'p1']], 'direct pop-up close releases the hold');
    const before = got.length;
    server.emit(`t:${T.NOTIF}`, { id: 'pq', app: 'mail', title: 'Quiet', body: 'no sound' }, server.current, {});
    assert.strictEqual(got.length, before, 'direct silent pop-up never emits sound-shown');
    if (notifs.pop) notifs.pop.gone('pq');
    assert.strictEqual(got.length, before, 'direct silent pop-up close never emits sound-gone');

    // Direct, the same window: a progress item the phone removed is not a user close, so the next
    // transfer may reuse its ID; a user close keeps this one out until it is gone.
    const progress = (v, done = false) => ({ id: 'lp1', app: 'files', title: 'Copying', live: { v, max: 10, done } });
    server.emit(`t:${T.NOTIF}`, progress(1), server.current, {});
    const lw = notifs.pop.wins.find((w) => w.id === 'lp1');
    ipc.on.get('notifpop:close')({ sender: lw.win.webContents });
    server.emit(`t:${T.NOTIF}`, progress(2), server.current, {});
    assert.ok(!notifs.pop.wins.some((w) => w.id === 'lp1'), 'direct: a user-closed transfer stays closed');
    server.emit('t:notif.gone', { id: 'lp1' }, server.current, {});
    server.emit(`t:${T.NOTIF}`, progress(1), server.current, {});
    assert.ok(notifs.pop.wins.some((w) => w.id === 'lp1'), 'direct: a removed transfer does not suppress the next one');
    notifs.pop.gone('lp1');
  }

  // Direct: a window's button or dismiss answers for the notification it displays and for the
  // session still live, never for a newer same-ID notification from another device.
  {
    const { notifs, server } = directFixture();
    notifs.getSettings().notifs.style = 'twindesk';
    const sent = [];
    server.sendToClient = (m) => { sent.push(m); return true; };
    const T = require('../../shared/protocol.js').T;
    const post = (id, actions) => server.emit(`t:${T.NOTIF}`, { id, app: 'mail', title: id, actions }, server.current, {});
    const a = { deviceId: 'phone-a', pairId: 'pair-a' };
    const b = { deviceId: 'phone-b', pairId: 'pair-b' };
    const win = (id, from) => notifs.pop.wins.find((w) => w.id === id && w.item.from === from);
    // A posts, then B connects and posts the same ID: two windows, B's row newest.
    const twoWindows = (id) => {
      server.current = a;
      post(id, ['Read']);
      const wa = win(id, 'phone-a');
      assert.ok(wa, `direct: A has its ${id} window`);
      const sa = wa.win.webContents;
      server.current = b;
      post(id, ['Archive', 'Read']);
      const wb = win(id, 'phone-b');
      assert.ok(wb && wb !== wa, `direct: B gets its own ${id} window beside A’s`);
      return { wa, wb, sa, sb: wb.win.webContents };
    };

    const act = twoWindows('act1');
    ipc.on.get('notifpop:act')({ sender: act.sa }, 0);
    assert.deepStrictEqual(sent, [], 'direct: A’s Read never sends B’s Archive');
    assert.ok(notifs.pop.wins.includes(act.wb), 'direct: B’s window is untouched');
    ipc.on.get('notifpop:act')({ sender: act.sb }, 0);
    assert.deepStrictEqual(sent, [{ t: 'notif.act', id: 'act1', i: 0 }], 'direct: B’s own button still sends');
    sent.length = 0;
    notifs.pop.closeAll();

    const dis = twoWindows('dis1');
    ipc.on.get('notifpop:dismiss')({ sender: dis.sa });
    assert.deepStrictEqual(sent, [], 'direct: A’s dismiss never sends to B');
    assert.ok(notifs.pop.wins.includes(dis.wb), 'direct: B’s window stays after A’s dismiss');
    assert.ok(notifs.history.some((h) => h.id === 'dis1' && h.from === 'phone-b'), 'direct: and B’s history');
    notifs.pop.closeAll();

    twoWindows('gone1');
    server.emit('t:notif.gone', { id: 'gone1' }, a, {});
    assert.ok(win('gone1', 'phone-b'), 'direct: A’s gone leaves B’s window');
    assert.ok(notifs.history.some((h) => h.id === 'gone1' && h.from === 'phone-b'), 'direct: and B’s history');
    notifs.pop.closeAll();

    // B connects but posts nothing: A’s row is still shown, yet its session is no longer live.
    server.current = a;
    post('live1', ['Read']);
    const live = win('live1', 'phone-a');
    server.current = b;
    sent.length = 0;
    ipc.on.get('notifpop:act')({ sender: live.win.webContents }, 0);
    assert.deepStrictEqual(sent, [], 'direct: a window from a session that is no longer live sends nothing');
    notifs.pop.closeAll();
  }

  // Direct native toast: its button answers for the exact post it displays, on the session it
  // arrived from. A same-ID post from another device, a newer post from the same device, and a
  // reconnect (the pairing survives, the socket does not) all leave it stale.
  {
    const { notifs, server, socket } = directFixture();
    const sent = [];
    server.sendToClient = (m) => { sent.push(m); return true; };
    const T = require('../../shared/protocol.js').T;
    const post = (m) => server.emit(`t:${T.NOTIF}`, m, server.current, socket);
    const a = { deviceId: 'phone-a', pairId: 'pair-a' };
    const b = { deviceId: 'phone-b', pairId: 'pair-b' };
    server.current = a;
    post({ id: 'nat1', app: 'mail', title: 'A', actions: ['Read'] });
    const nA = shownDirect[shownDirect.length - 1];
    server.current = b;
    post({ id: 'nat1', app: 'mail', title: 'B', actions: ['Archive'] });
    const nB = shownDirect[shownDirect.length - 1];
    nA.emit('action', {}, 0);
    assert.deepStrictEqual(sent, [], 'direct native: A’s Read never sends B’s Archive');
    nB.emit('action', {}, 0);
    assert.deepStrictEqual(sent, [{ t: 'notif.act', id: 'nat1', i: 0 }], 'direct native: B’s own button still sends');
    sent.length = 0;

    server.current = a;
    post({ id: 'nat2', app: 'mail', title: 'A1', actions: ['Read'] });
    const nA1 = shownDirect[shownDirect.length - 1];
    post({ id: 'nat2', app: 'mail', title: 'A2', actions: ['Read'] });
    const nA2 = shownDirect[shownDirect.length - 1];
    nA1.emit('action', {}, 0);
    assert.deepStrictEqual(sent, [], 'direct native: a replaced same-origin toast sends nothing');
    nA2.emit('action', {}, 0);
    assert.deepStrictEqual(sent, [{ t: 'notif.act', id: 'nat2', i: 0 }], 'direct native: the displayed toast still sends');
    sent.length = 0;

    server.outbound = () => ({});
    nA2.emit('action', {}, 0);
    assert.deepStrictEqual(sent, [], 'direct native: a toast from a retired session sends nothing');
  }

  // Direct pinned draft: a new offer reusing the ID gets its own window, and the draft's old
  // Read or dismiss answers for the draft only, never the replacement row.
  {
    const { notifs, server, socket } = directFixture();
    notifs.getSettings().notifs.style = 'twindesk';
    const sent = [];
    server.sendToClient = (m) => { sent.push(m); return true; };
    const T = require('../../shared/protocol.js').T;
    const a = { deviceId: 'phone-a', pairId: 'pair-a' };
    server.current = a;
    const chat = (id, peer, version) => server.emit(`t:${T.NOTIF}`, {
      id, app: 'com.google.android.apps.messaging', appName: 'Messages', title: 'Chat',
      reply: true, messagePeer: peer, messageAt: 1, replyVersion: version, actions: ['Read'],
    }, server.current, socket);
    const pinned = (id) => {
      chat(id, '+12025550100', 'v1');
      const w1 = notifs.pop.wins.find((w) => w.id === id);
      ipc.on.get('notifpop:typing')({ sender: w1.win.webContents });
      chat(id, '+12025550199', 'v2'); // another peer's message: a new offer, not the draft's
      const w2 = notifs.pop.wins.find((w) => w.id === id && w !== w1);
      assert.ok(w1.pinned && w2, `direct draft: ${id} replacement gets its own window`);
      return { w1, w2 };
    };

    const act = pinned('pin1');
    ipc.on.get('notifpop:act')({ sender: act.w1.win.webContents }, 0);
    assert.deepStrictEqual(sent, [], 'direct draft: old Read never sends the replacement’s action');
    ipc.on.get('notifpop:act')({ sender: act.w2.win.webContents }, 0);
    assert.deepStrictEqual(sent, [{ t: 'notif.act', id: 'pin1', i: 0 }], 'direct draft: the replacement’s own Read sends');
    sent.length = 0;
    notifs.pop.closeAll();

    const dis = pinned('pin2');
    ipc.on.get('notifpop:dismiss')({ sender: dis.w1.win.webContents });
    assert.deepStrictEqual(sent, [], 'direct draft: old dismiss never sends');
    assert.ok(notifs.history.includes(dis.w2.item), 'direct draft: the replacement row stays');
    ipc.on.get('notifpop:dismiss')({ sender: dis.w2.win.webContents });
    assert.deepStrictEqual(sent, [{ t: 'notif.dismiss', id: 'pin2' }], 'direct draft: the replacement’s own dismiss sends');
    notifs.pop.closeAll();
  }

  // Mesh pop-up: same hold while the TwinDesk window is up.
  {
    const { notifs, bus, P } = meshFixture();
    notifs.getSettings().notifs.style = 'twindesk';
    const got = [];
    notifs.on('sound-shown', (id) => got.push(['shown', id]));
    notifs.on('sound-gone', (id) => got.push(['gone', id]));
    bus.emit(P.T.NOTIF, { id: 'mp1', app: 'mail', title: 'Hello', body: 'world', sounded: true }, 'phone');
    assert.deepStrictEqual(got, [['shown', 'mp1']], 'mesh pop-up sounding emits sound-shown');
    assert.ok(notifs.pop && Array.isArray(notifs.pop.wins) && notifs.pop.wins.some((w) => w.id === 'mp1'), 'mesh pop-up window is up');
    notifs.pop.gone('mp1');
    assert.deepStrictEqual(got, [['shown', 'mp1'], ['gone', 'mp1']], 'mesh pop-up close releases the hold');
    const before = got.length;
    bus.emit(P.T.NOTIF, { id: 'mpq', app: 'mail', title: 'Quiet', body: 'no sound' }, 'phone');
    assert.strictEqual(got.length, before, 'mesh silent pop-up never emits sound-shown');
    if (notifs.pop) notifs.pop.gone('mpq');
    assert.strictEqual(got.length, before, 'mesh silent pop-up close never emits sound-gone');
  }

  // A failed system-toast delivery never leaves media paused: Direct and Mesh clear it.
  {
    const { notifs, server } = directFixture();
    const got = [];
    notifs.on('sound-shown', (id) => got.push(['shown', id]));
    notifs.on('sound-gone', (id) => got.push(['gone', id]));
    const T = require('../../shared/protocol.js').T;
    server.emit(`t:${T.NOTIF}`, { id: 'f1', app: 'mail', title: 'Hello', body: 'world', sounded: true }, server.current, {});
    assert.deepStrictEqual(got, [['shown', 'f1']], 'direct sounding toast holds before delivery reports');
    const n = shownDirect[shownDirect.length - 1];
    n.emit('failed');
    assert.deepStrictEqual(got, [['shown', 'f1'], ['gone', 'f1']], 'direct failed delivery releases the hold');
    assert.ok(!inLive(notifs, n), 'direct failed toast leaves live with no close after it');
    n.emit('close');
    assert.deepStrictEqual(got, [['shown', 'f1'], ['gone', 'f1']], 'direct failed close does not release twice');
  }
  {
    const { notifs, bus, shownMesh, P } = meshFixture();
    const got = [];
    notifs.on('sound-shown', (id) => got.push(['shown', id]));
    notifs.on('sound-gone', (id) => got.push(['gone', id]));
    bus.emit(P.T.NOTIF, { id: 'mf1', app: 'mail', title: 'Hello', body: 'world', sounded: true }, 'phone');
    assert.deepStrictEqual(got, [['shown', 'mf1']], 'mesh sounding toast holds before delivery reports');
    const n = shownMesh[shownMesh.length - 1];
    n.emit('failed');
    assert.deepStrictEqual(got, [['shown', 'mf1'], ['gone', 'mf1']], 'mesh failed delivery releases the hold');
    assert.ok(!inLive(notifs, n), 'mesh failed toast leaves live with no close after it');
    n.emit('close');
    assert.deepStrictEqual(got, [['shown', 'mf1'], ['gone', 'mf1']], 'mesh failed close does not release twice');
  }

  for (const kind of ['direct', 'mesh']) {
    // The pointer on a sounding pop-up: its hold lasts as long as its window, past every timer.
    {
      const { notifs, post, got } = popupFixture(kind);
      const mark = timers.length;
      post({ id: 'h1', app: 'mail', title: 'Hello', body: 'world', sounded: true });
      const w = notifs.pop.wins.find((x) => x.id === 'h1');
      const e = { sender: w.win.webContents };
      ipc.on.get('notifpop:hover')(e, true);
      for (const t of armed(mark)) fire(t); // whatever is still armed, however long its delay
      assert.ok(notifs.pop.wins.includes(w), `${kind} hovered pop-up is still up`);
      assert.deepStrictEqual(got, [['shown', 'h1']], `${kind} hovered pop-up keeps its hold while it is up`);
      ipc.on.get('notifpop:hover')(e, false);
      for (const t of armed(mark)) fire(t); // its display timer, armed again
      assert.ok(!notifs.pop.wins.includes(w), `${kind} pop-up closes once the pointer has left`);
      assert.deepStrictEqual(got, [['shown', 'h1'], ['gone', 'h1']], `${kind} pop-up releases when its window goes`);
    }

    // Use code, close, and the same id posted again inside the 450 ms close delay: the late
    // close of the old window never takes the new window's hold.
    {
      const { notifs, post, got } = popupFixture(kind);
      post({ id: 'c1', app: 'bank', title: 'Bank', body: 'Sign in', sounded: true });
      const a = notifs.pop.wins.find((x) => x.id === 'c1');
      const e = { sender: a.win.webContents };
      a.extra.code = '482913';
      a.extra.otpId = 'offer-1';
      notifs.pop.opts.useCode = () => ({ ok: true, mode: 'filled' }); // the fill itself is stubbed
      const mark = timers.length;
      const res = await ipc.handle.get('notifpop:useCode')(e);
      assert.strictEqual(res.mode, 'filled', `${kind} code filled`);
      const late = armed(mark).filter((t) => t.ms === 450);
      assert.strictEqual(late.length, 1, `${kind} a filled code arms one delayed close`);
      ipc.on.get('notifpop:close')(e);
      assert.deepStrictEqual(got, [['shown', 'c1'], ['gone', 'c1']], `${kind} closing the code pop-up releases it`);
      post({ id: 'c1', app: 'bank', title: 'Bank again', body: 'Sign in again', sounded: true });
      const b = notifs.pop.wins.find((x) => x.id === 'c1');
      assert.ok(b && b !== a, `${kind} the re-post has its own window`);
      assert.deepStrictEqual(got, [['shown', 'c1'], ['gone', 'c1'], ['shown', 'c1']], `${kind} the re-post holds`);
      fire(late[0]);
      assert.ok(notifs.pop.wins.includes(b), `${kind} the replacement is still up after the late close`);
      assert.deepStrictEqual(got, [['shown', 'c1'], ['gone', 'c1'], ['shown', 'c1']], `${kind} the late close of the old window leaves the replacement's hold`);
      notifs.pop.gone('c1');
      assert.deepStrictEqual(got, [['shown', 'c1'], ['gone', 'c1'], ['shown', 'c1'], ['gone', 'c1']], `${kind} the replacement releases its own hold`);
    }

    // A window that goes without NotifPop._close (Cmd+W with Reply open) releases too: with
    // no timer behind it, this is what keeps a missed close from leaving media paused.
    {
      const { notifs, post, got } = popupFixture(kind);
      post({ id: 'x1', app: 'mail', title: 'Hello', body: 'world', sounded: true });
      const w = notifs.pop.wins.find((x) => x.id === 'x1');
      w.win.close();
      assert.ok(!notifs.pop.wins.includes(w), `${kind} the window is gone`);
      assert.deepStrictEqual(got, [['shown', 'x1'], ['gone', 'x1']], `${kind} a window closed outside _close releases its hold`);
    }

    // The same window changed in place takes no second hold, and its one close releases.
    {
      const { notifs, post, got } = popupFixture(kind);
      post({ id: 'u1', app: 'mail', title: 'Hello', body: 'world', sounded: true });
      post({ id: 'u1', app: 'mail', title: 'Hello again', body: 'world again', sounded: true });
      assert.strictEqual(notifs.pop.wins.filter((x) => x.id === 'u1').length, 1, `${kind} one window for the update`);
      notifs.pop.gone('u1');
      assert.deepStrictEqual(got, [['shown', 'u1'], ['gone', 'u1']], `${kind} an update in place adds no hold`);
    }
  }

  console.log('notif-quiet-wiring ok');
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
}).finally(() => {
  Module._load = load;
  global.setTimeout = origSetTimeout;
  global.clearTimeout = origClearTimeout;
});
