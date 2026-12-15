// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const Module = require('module');
const { pathToFileURL } = require('node:url');
const { Mesh } = require('../../../shared/mesh.js');
const P = require('../../../shared/protocol.js');

const copied = [];
const ipcMain = new EventEmitter();
const handlers = new Map();
ipcMain.handle = (name, fn) => handlers.set(name, fn);
const load = Module._load;
Module._load = function (name) {
  if (name === 'electron') return { ipcMain, clipboard: { writeText: (text) => copied.push(text) } };
  return load.apply(this, arguments);
};
const { Notifs } = require('../notifs.js');
const { setupIpc } = require('../ipc.js');

function fixture() {
  const sent = [];
  const shown = [];
  const connected = new Set(['phone', 'other']);
  const mesh = new Mesh({ selfId: 'mac' });
  mesh.addPeer({ id: 'phone', name: 'Phone', os: P.OS.ANDROID, send: () => true });
  mesh.addPeer({ id: 'other', name: 'Other', os: P.OS.MAC, mesh: true, send: () => true });
  const bus = new EventEmitter();
  bus.onPeer = () => {};
  bus.connectedIds = () => [...connected];
  bus.send = (id, msg) => { sent.push({ id, msg }); return connected.has(id); };
  const sockets = new Map([['phone', {}], ['other', {}]]);
  bus.replySocket = (id) => connected.has(id) ? sockets.get(id) : null;
  bus.selectedId = () => 'other';
  class Notification extends EventEmitter {
    static isSupported() { return true; }
    constructor(opts) { super(); this.opts = opts; shown.push(this); }
    show() {}
  }
  const settings = { notifs: { receive: true, send: false } };
  const pairIds = new Map([['phone', 'pair-phone'], ['other', 'pair-other']]);
  const notifs = new Notifs({ bus, mesh, helper: new EventEmitter(), getSettings: () => settings, Notification,
    pairIdOf: (id) => pairIds.get(id) || '' });
  return { notifs, bus, mesh, shown, sent, connected, settings, sockets, pairIds };
}

// The popup owner's side of the contract (shared/notifpop.js gone): it decides what a gone
// means for each window, keeping a Reply being typed until its own close. A test records what
// TwinDesk asked for; it never edits wins itself.
function popFixture(wins) {
  const calls = [];
  return {
    calls,
    wins,
    gone(id, from) {
      calls.push({ id, from });
      for (const w of this.wins.filter((x) => x.id === id && (from === undefined || (x.item && x.item.from === from)))) {
        if (w.typing) { w.expired = true; continue; }
        this.wins = this.wins.filter((x) => x !== w);
      }
    },
  };
}

function actionsStayWithOrigin() {
  const f = fixture();
  f.bus.emit(P.T.NOTIF, { id: 'n1', app: 'mail', title: 'Verification', subtitle: 'Your code is 482913', actions: ['Mark read'] }, 'phone');
  assert.deepStrictEqual(f.shown[0].opts.actions.map((a) => a.text), ['Use code', 'Copy 482913', 'Mark read']);
  f.shown[0].emit('action', {}, 1);
  assert.deepStrictEqual(copied, ['482913'], 'Copy writes the Mac clipboard via quietCopy');
  assert.strictEqual(require('../../../shared/otp.js').isQuiet('482913'), true, 'manual Copy is marked quiet (local-only, sync-exempt)');
  assert.deepStrictEqual(f.sent, [], 'Copy does not run a phone action');
  f.shown[0].emit('action', {}, 2);
  assert.deepStrictEqual(f.sent, [{ id: 'phone', msg: { t: 'notif.act', id: 'n1', i: 0 } }], 'selection cannot change the action recipient');
  require('../../../shared/otp.js').invalidateQuietCopy();
}

function refusesRelayAndDisconnectedActions() {
  const f = fixture();
  f.bus.emit(P.T.NOTIF, { id: 'relay', app: 'mail', title: 'Code 714285', actions: ['Mark read'], o: 'phone', s: 1, d: [], h: 1 }, 'other');
  assert.deepStrictEqual(f.shown[0].opts.actions.map((a) => a.text), ['Copy 714285'], 'relay gets local Copy only');
  f.shown[0].emit('action', {}, 1);
  f.bus.emit(P.T.NOTIF, { id: 'direct', app: 'chat', title: 'New message', actions: ['Mark read'] }, 'phone');
  f.connected.delete('phone');
  f.shown[1].emit('action', {}, 0);
  f.connected.add('phone');
  f.bus.emit(P.T.NOTIF, { id: 'direct', app: 'chat', title: 'New message', actions: ['Delete'] }, 'phone');
  f.shown[1].emit('action', {}, 0);
  assert.deepStrictEqual(f.shown[2].opts.actions.map((a) => a.text), ['Delete']);
  f.mesh.removePeer('phone');
  f.mesh.addPeer({ id: 'phone', os: P.OS.ANDROID, send: () => true });
  f.shown[1].emit('action', {}, 0);
  f.settings.notifs.receive = false;
  f.shown[1].emit('action', {}, 0);
  assert.deepStrictEqual(f.sent, [], 'neither a relay, a disconnected source nor a disabled receiver sends an action');
  assert.strictEqual(f.notifs.dismiss('relay'), true, 'a relayed notification can be dismissed locally');
  assert(!f.notifs.history.some((item) => item.id === 'relay'));
  assert.strictEqual(f.notifs.dismiss('direct'), true, 'a stale notification can be dismissed locally');
  assert(!f.notifs.history.some((item) => item.id === 'direct'));
  assert.deepStrictEqual(f.sent, [], 'local dismiss does not send to a disconnected or replaced session');
}

function goneClosesOnlyThatSessionsPopup() {
  const f = fixture();
  const closed = [];
  f.notifs.history = [
    { id: 'n1', from: 'phone', title: 'Phone' },
    { id: 'n1', from: 'other', title: 'Other' },
  ];
  f.notifs.pop = {
    wins: [{ id: 'n1', item: { from: 'phone' } }],
    gone(id, from) {
      const before = this.wins.length;
      this.wins = this.wins.filter((w) => w.id !== id || (from !== undefined && w.item.from !== from));
      if (this.wins.length !== before) closed.push(id);
    },
  };
  f.bus.emit('notif.gone', { id: 'n1' }, 'other');
  assert.deepStrictEqual(closed, [], 'a different session does not close this popup');
  assert.ok(f.notifs.history.some((item) => item.from === 'phone'));
  assert.ok(!f.notifs.history.some((item) => item.from === 'other'), 'that session still leaves its own history');
  f.bus.emit('notif.gone', { id: 'n1' }, 'phone');
  assert.deepStrictEqual(closed, ['n1'], 'the phone dismiss closes its TwinDesk window');
  assert.ok(!f.notifs.history.some((item) => item.from === 'phone'));

  const dismissed = [];
  f.notifs.history = [{ id: 'n2', from: 'phone', title: 'Again' }];
  f.notifs.pop = {
    wins: [{ id: 'n2', item: { from: 'phone' } }],
    gone(id) { dismissed.push(id); this.wins = this.wins.filter((w) => w.id !== id); },
  };
  assert.strictEqual(f.notifs.dismiss('n2'), true);
  assert.deepStrictEqual(dismissed, ['n2'], 'a local dismiss closes the popup too');
  assert.ok(!f.notifs.history.some((item) => item.id === 'n2'));

  const stayed = [];
  f.notifs.history = [{ id: 'n3', from: 'phone', title: 'No origin' }];
  f.notifs.pop = {
    wins: [{ id: 'n3', item: {} }],
    gone(id, from) {
      const before = this.wins.length;
      this.wins = this.wins.filter((w) => w.id !== id || (from !== undefined && w.item.from !== from));
      if (this.wins.length !== before) stayed.push(id);
    },
  };
  assert.strictEqual(f.notifs.dismiss('n3'), true, 'history can still be dismissed');
  assert.deepStrictEqual(stayed, [], 'a popup with no origin stays up');
}

function goneClosesPopupAfterHistoryCleared() {
  const f = fixture();
  const closed = [];
  f.notifs.history = [];
  f.notifs.live = new Set();
  f.notifs.pop = {
    wins: [
      { id: 'n1', item: { from: 'phone' } },
      { id: 'bare', item: {} },
      { id: 'blank', item: { from: '' } },
      { id: 'other', item: { from: 'other' } },
      { id: 'both', item: { from: 'phone' } },
      { id: 'both', item: { from: 'other' } },
    ],
    gone(id, from) {
      const before = this.wins.length;
      this.wins = this.wins.filter((w) => w.id !== id || (from !== undefined && w.item.from !== from));
      if (this.wins.length !== before) closed.push(id);
    },
  };
  f.bus.emit('notif.gone', { id: 'n1' }, 'phone');
  assert.deepStrictEqual(closed, ['n1'], 'a cleared history still closes the matching popup');
  f.bus.emit('notif.gone', { id: 'bare' }, 'phone');
  f.bus.emit('notif.gone', { id: 'blank' }, 'phone');
  f.bus.emit('notif.gone', { id: 'other' }, 'phone');
  f.bus.emit('notif.gone', { id: 'both' }, 'phone');
  assert.deepStrictEqual(closed, ['n1', 'both'], 'a same-ID window on another origin does not block closing this origin’s');
  assert.ok(f.notifs.pop.wins.some((w) => w.id === 'both' && w.item.from === 'other'), 'and that other origin keeps its own');
  f.bus.emit('notif.gone', { id: 'n1' }, '');
  assert.deepStrictEqual(closed, ['n1', 'both'], 'absent and blank origins stay up');
  assert.strictEqual(f.notifs.dismiss('n1'), false, 'dismiss does not invent an origin');
  f.notifs.pop.wins = [{ id: 'left', item: { from: 'phone' } }];
  assert.strictEqual(f.notifs.dismiss('left'), true);
  assert.deepStrictEqual(closed, ['n1', 'both', 'left'], 'dismiss uses the popup origin when history is gone');
  assert.deepStrictEqual(f.sent, [], 'no device is notified from a cleared history');
  f.notifs.pop = { gone(id) { closed.push('untracked:' + id); } };
  f.bus.emit('notif.gone', { id: 'n1' }, 'phone');
  assert.deepStrictEqual(closed, ['n1', 'both', 'left'], 'a popup that does not expose origins is left alone');
}

// A genuine phone gone clears that transfer's user-close mark even when its window is already
// gone (the user closed it); a dismiss with no matching popup still reports false and clears
// nothing. Multi-device items carry no live metadata, so this is the wiring, not a repro.
function genuineGoneClearsWithoutWindow() {
  const f = fixture();
  f.notifs.history = [];
  f.notifs.live = new Set();
  const calls = [];
  f.notifs.pop = { wins: [], gone(id, from) { calls.push([id, from]); } };
  f.bus.emit('notif.gone', { id: 'n1' }, 'phone');
  assert.deepStrictEqual(calls, [['n1', 'phone']], 'gone clears the exact transfer even with no window');
  assert.strictEqual(f.notifs.dismiss('n2'), false, 'dismiss with no popup and no history stays false');
  assert.deepStrictEqual(calls, [['n1', 'phone']], 'and clears nothing');
  // Another origin's same-ID window stays up, and only this origin's mark is named.
  f.notifs.pop = {
    wins: [{ id: 'n3', item: { from: 'other' } }],
    gone(id, from) { calls.push([id, from]); this.wins = this.wins.filter((w) => w.id !== id || w.item.from !== from); },
  };
  f.bus.emit('notif.gone', { id: 'n3' }, 'phone');
  assert.deepStrictEqual(calls, [['n1', 'phone'], ['n3', 'phone']], 'the exact origin is named');
  assert.strictEqual(f.notifs.pop.wins.length, 1, 'another origin’s window stays');
  // A matching window takes one gone, not a second for the cleared mark.
  f.notifs.pop = { wins: [{ id: 'n4', item: { from: 'phone' } }], gone(id, from) { calls.push([id, from]); this.wins = []; } };
  f.bus.emit('notif.gone', { id: 'n4' }, 'phone');
  assert.deepStrictEqual(calls.filter(([id]) => id === 'n4'), [['n4', 'phone']], 'one gone for a shown window');
}

// One ID can be two windows on one origin (a pinned draft and a new offer) or on two. Gone names
// its origin, so it closes that origin's windows and leaves the others.
function goneClosesOwnPopupWhileDraftPinned() {
  const f = fixture();
  const closed = [];
  f.notifs.history = [];
  f.notifs.live = new Set();
  f.notifs.pop = {
    wins: [
      { id: 'n1', item: { from: 'phone' }, typing: true, pinned: true },
      { id: 'n1', item: { from: 'phone' } },
      { id: 'n1', item: { from: 'other' } },
    ],
    gone(id, from) {
      closed.push([id, from]);
      this.wins = this.wins.filter((w) => w.id !== id || w.item.from !== from);
    },
  };
  f.bus.emit('notif.gone', { id: 'n1' }, 'phone');
  assert.deepStrictEqual(closed, [['n1', 'phone']], 'gone names its origin even with a draft pinned');
  assert.deepStrictEqual(f.notifs.pop.wins.map((w) => w.item.from), ['other'], 'only that origin’s windows go');
}

// The control page's requests carry the row's origin (shared/ui-device-parts.js). The IPC
// handlers pass it on, so an action or dismiss stays with the exact origin and ID.
function ipcControl() {
  const f = fixture();
  setupIpc({ state: { connect: {}, permissions: {} }, server: new EventEmitter(), notifs: f.notifs });
  const frame = { url: new URL('../control.html', pathToFileURL(__filename)).href };
  const event = { sender: { mainFrame: frame }, senderFrame: frame };
  return { f, call: (msg) => handlers.get('notifReply')(event, msg) };
}

function dismissStaysWithTheExactOrigin() {
  const { f, call } = ipcControl();
  f.notifs.history = [
    { id: 'shared', from: 'other', title: 'B' },
    { id: 'shared', from: 'phone', title: 'A' },
  ];
  assert.strictEqual(call({ id: 'shared', from: 'phone', dismiss: true }), true);
  assert.ok(f.notifs.history.some((h) => h.id === 'shared' && h.from === 'other'),
    'the other phone keeps its same-ID notification');
  assert.ok(!f.notifs.history.some((h) => h.id === 'shared' && h.from === 'phone'),
    'only the origin asked for is dismissed');
}

function aStaleActionNeverReachesAnotherOrigin() {
  const { f, call } = ipcControl();
  f.notifs.history = [{ id: 'shared', from: 'other', title: 'B', actions: ['Mark read'], actionPeer: f.mesh.get('other') }];
  assert.strictEqual(call({ id: 'shared', from: 'phone', act: 0 }), false,
    'an action for a departed origin is refused');
  assert.deepStrictEqual(f.sent, [], 'and never sent to the device that shares its ID');
}

function anAmbiguousIdWithoutOriginIsRefused() {
  const { f, call } = ipcControl();
  f.notifs.history = [{ id: 'shared', from: 'other' }, { id: 'shared', from: 'phone' }];
  assert.strictEqual(call({ id: 'shared', dismiss: true }), false, 'no origin and two matches: refused');
  assert.strictEqual(f.notifs.history.length, 2, 'neither is removed');
}

function legacyIdOnlyStillWorksForAUniqueId() {
  const { f, call } = ipcControl();
  f.notifs.history = [{ id: 'solo', from: 'phone', title: 'Solo', actions: ['Mark read'], actionPeer: f.mesh.get('phone') }];
  assert.strictEqual(call({ id: 'solo', act: 0 }), true, 'an older page sends no origin: one match still acts');
  assert.deepStrictEqual(f.sent, [{ id: 'phone', msg: { t: 'notif.act', id: 'solo', i: 0 } }]);
  assert.strictEqual(call({ id: 'solo', dismiss: true }), true, 'and still dismisses');
  assert.ok(!f.notifs.history.some((h) => h.id === 'solo'));
}

// Astra's round-2 repro: two same-ID history rows and one visible B popup. An originless
// dismiss is ambiguous, so it must not borrow B's origin, close B, or report success.
function ambiguousOriginlessDismissKeepsThePopup() {
  const { f, call } = ipcControl();
  f.notifs.history = [
    { id: 'shared', from: 'other', title: 'B' },
    { id: 'shared', from: 'phone', title: 'A' },
  ];
  f.notifs.pop = popFixture([{ id: 'shared', item: { from: 'other' } }]);
  assert.strictEqual(call({ id: 'shared', dismiss: true }), false, 'no origin and two same-ID rows: refused');
  assert.deepStrictEqual(f.notifs.pop.calls, [], 'the single B popup is not told it is gone');
  assert.strictEqual(f.notifs.pop.wins.length, 1, 'B stays visible');
  assert.strictEqual(f.notifs.history.length, 2, 'neither row is removed');
}

function exactOriginAndClearedHistoryStillCloseTheRightPopup() {
  const { f, call } = ipcControl();
  // A cleared history with one window up: the legacy originless dismiss still closes it.
  f.notifs.history = [];
  f.notifs.pop = popFixture([{ id: 'left', item: { from: 'phone' } }]);
  assert.strictEqual(call({ id: 'left', dismiss: true }), true, 'zero history rows: the popup origin is used');
  assert.deepStrictEqual(f.notifs.pop.calls, [{ id: 'left', from: 'phone' }]);
  assert.strictEqual(f.notifs.pop.wins.length, 0, 'that window closes');

  // An explicit origin closes only its own window, never another origin's.
  f.notifs.history = [];
  f.notifs.pop = popFixture([{ id: 'n2', item: { from: 'phone' } }, { id: 'n3', item: { from: 'other' } }]);
  assert.strictEqual(call({ id: 'n2', from: 'other', dismiss: true }), false, 'a mismatched origin closes nothing');
  assert.deepStrictEqual(f.notifs.pop.calls, [], 'and asks the popup nothing');
  assert.strictEqual(call({ id: 'n2', from: 'phone', dismiss: true }), true);
  assert.deepStrictEqual(f.notifs.pop.wins.map((w) => w.item.from), ['other'], 'only the phone window leaves');
}

// The popup belongs to shared/notifpop.js. A dismiss only asks it; the window's own lifecycle
// decides (a Reply being typed is marked expired, not closed).
function dismissDefersToThePopupsOwnLifecycle() {
  const { f, call } = ipcControl();
  f.notifs.history = [];
  f.notifs.pop = popFixture([{ id: 'draft', item: { from: 'phone' }, typing: true }]);
  assert.strictEqual(call({ id: 'draft', dismiss: true }), true);
  assert.deepStrictEqual(f.notifs.pop.calls, [{ id: 'draft', from: 'phone' }]);
  assert.strictEqual(f.notifs.pop.wins.length, 1, 'a Reply being typed is not force-closed');
  assert.strictEqual(f.notifs.pop.wins[0].expired, true, 'its offer is marked gone by the popup');
}

// A pinned draft's callbacks carry the exact item they showed. A same-origin replacement
// row with the same ID is never the one a late Read or dismiss answers.
function exactItemNeverAnswersForItsReplacement() {
  const f = fixture();
  const old = { id: 'draft', from: 'phone', actions: ['Read'], actionPeer: f.mesh.get('phone') };
  const replacement = { id: 'draft', from: 'phone', actions: ['Read'], actionPeer: f.mesh.get('phone') };
  f.notifs.history = [replacement];
  assert.strictEqual(f.notifs.act('draft', 0, 'phone', old), false, 'a replaced draft’s action is refused');
  assert.deepStrictEqual(f.sent, [], 'and is never sent to the device');
  assert.strictEqual(f.notifs.dismiss('draft', 'phone', old), false, 'a replaced draft’s dismiss is refused');
  assert.deepStrictEqual(f.notifs.history, [replacement], 'and removes nothing');
  assert.strictEqual(f.notifs.act('draft', 0, 'phone', replacement), true, 'the displayed item still acts');
  assert.deepStrictEqual(f.sent, [{ id: 'phone', msg: { t: 'notif.act', id: 'draft', i: 0 } }]);
}

function exactReplyAndPrivateRelay() {
  const f = fixture();
  const relay = [];
  f.mesh.get('other').notifPool = true;
  f.mesh.get('other').send = (m) => { relay.push(m); return true; };
  f.connected.add('second-phone');
  f.sockets.set('second-phone', {});
  f.mesh.addPeer({ id: 'second-phone', os: P.OS.ANDROID, send: () => true });
  const notice = { t: P.T.NOTIF, id: 'reused', app: 'com.google.android.apps.messaging',
    title: 'Fixture', reply: true, messagePeer: '+12025550100', messageAt: 100, replyVersion: 'fixture-1' };
  const show = (m, id) => f.bus.emit(P.T.NOTIF, m, id, {}, f.sockets.get(id));
  show(notice, 'phone');
  const old = f.notifs.history[0];
  show(notice, 'second-phone');
  const other = f.notifs.history[0];
  setupIpc({ state: { connect: {}, permissions: {} }, server: new EventEmitter(), notifs: f.notifs });
  const frame = { url: new URL('../control.html', pathToFileURL(__filename)).href };
  const event = { sender: { mainFrame: frame }, senderFrame: frame };
  const send = ({ id, from, replySession }) => handlers.get('notifReply')(event, { id, from, replySession, text: 'Fixture reply' });
  send(old);
  send(other);
  assert.deepStrictEqual(f.sent.map((x) => x.id), ['phone', 'second-phone']);
  assert.equal(f.sent[0].msg.replyVersion, notice.replyVersion);
  assert.ok(old.messagePeer && old.messageAt);
  assert.strictEqual(relay.length, 0, 'Android-origin notifications stay local and never relay to downstream peers');
  f.sockets.set('phone', {});
  send(old);
  assert.equal(f.sent.length, 2);
  show({ ...notice, replyVersion: 'fixture-2' }, 'phone');
  send(old);
  assert.equal(f.sent.length, 2);
  send(f.notifs.history[0]);
  assert.equal(f.sent.length, 3);
}

function privacyRelayBoundaries() {
  const f = fixture();
  f.settings.notifs.send = true; // permit relaying notifications to the other computers
  const relayOther = [];
  const relayWin = [];
  f.mesh.get('other').notifPool = true;
  f.mesh.get('other').send = (m) => { relayOther.push(m); return true; };
  f.connected.add('pc');
  f.mesh.addPeer({ id: 'pc', name: 'PC', os: P.OS.WIN, mesh: true, send: (m) => { relayWin.push(m); return true; } });
  f.mesh.get('pc').notifPool = true;

  // 1. Android-origin stays local (dedupe still works).
  f.bus.emit(P.T.NOTIF, { t: P.T.NOTIF, id: 'a1', app: 'com.bank', title: 'Alert', body: 'Sensitive item', o: 'phone', s: 10, d: [], h: 0 }, 'phone');
  f.bus.emit(P.T.NOTIF, { t: P.T.NOTIF, id: 'a1', app: 'com.bank', title: 'Alert', body: 'Sensitive item', o: 'phone', s: 10, d: [], h: 0 }, 'phone');
  assert.strictEqual(f.shown.length, 1, 'Android notification is shown once and deduped');
  assert.strictEqual(relayOther.length, 0, 'Android notification is never relayed to other Mac');
  assert.strictEqual(relayWin.length, 0, 'Android notification is never relayed to PC');

  // 2. Relayed Android-origin or unknown-origin notifications stay local too.
  f.bus.emit(P.T.NOTIF, { t: P.T.NOTIF, id: 'a2', app: 'com.bank', title: 'Via other', o: 'phone', s: 11, d: [], h: 0 }, 'other');
  f.bus.emit(P.T.NOTIF, { t: P.T.NOTIF, id: 'u1', app: 'com.unknown', title: 'Unknown origin', o: 'mystery-device', s: 1, d: [], h: 0 }, 'other');
  assert.strictEqual(relayWin.length, 0, 'Android-origin and unknown-origin notifications never relay further');

  // 3. Hidden notifications (even from an allowed Mac/PC) never reach another peer.
  f.settings.notifs.phoneApps = { 'com.secret.app': { mode: 'hide', name: 'Secret' } };
  f.bus.emit(P.T.NOTIF, { t: P.T.NOTIF, id: 'h1', app: 'com.secret.app', title: 'Hidden', o: 'other', s: 1, d: [], h: 0 }, 'other');
  assert.strictEqual(relayWin.length, 0, 'hidden notification never relays to downstream peers');
  assert.ok(!f.notifs.history.some((x) => x.id === 'h1'), 'hidden notification is not kept in history');

  // 4. Ordinary allowed Mac/PC pooling still works (and strips Android-private fields).
  f.bus.emit(P.T.NOTIF, {
    t: P.T.NOTIF, id: 'm1', app: 'com.apple.mail', title: 'Hello', body: 'Allowed Mac notice',
    messagePeer: '+12025550100', messageAt: 100, replyVersion: 'v1', o: 'other', s: 2, d: [], h: 0,
  }, 'other');
  assert.strictEqual(relayWin.length, 1, 'ordinary allowed Mac notification relays to PC');
  assert.ok(!('messagePeer' in relayWin[0]) && !('messageAt' in relayWin[0]) && !('replyVersion' in relayWin[0]));
}


function consentFollowsNotificationOrigin() {
  const f = fixture();
  f.settings.notifs.receive = false; // the selected computer does not share its notifications
  let receive = true;
  f.notifs.consent = { get: (id, feature, dir) => id === 'phone' && feature === 'notifs' && dir === 'in' && receive };
  const ws = f.sockets.get('phone');
  f.bus.emit(P.T.NOTIF, {
    id: 'per-device', app: 'mail', title: 'Verification', body: 'Your code is 731204', reply: true, actions: ['Mark read'],
  }, 'phone', {}, ws);
  const item = f.notifs.history[0];
  assert.deepStrictEqual(f.shown[0].opts.actions.map(a => a.text), ['Use code', 'Copy 731204', 'Mark read']);
  assert.strictEqual(f.notifs.copyText(item.id, 'phone', item.copySession), true);
  assert.strictEqual(f.notifs.reply(item.id, 'Confirmed', 'phone', item.replySession), true);
  assert.strictEqual(f.notifs.act(item.id, 0, 'phone'), true);
  receive = false;
  f.notifs.applySettings();
  const before = f.sent.length;
  assert.strictEqual(f.notifs.reply(item.id, 'No', 'phone', item.replySession), false);
  assert.strictEqual(f.notifs.copyText(item.id, 'phone', item.copySession), false);
  assert.strictEqual(f.notifs.act(item.id, 0, 'phone'), false);
  assert.strictEqual(f.sent.length, before);
  require('../../../shared/otp.js').invalidateQuietCopy();
}

// A click opens an app only from the paired phone that posted it and only for its own user.
// The Mesh handler in mac/mesh/main.js runs as written, not as a copy of its text.
function meshClickHandler() {
  const source = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const at = source.indexOf("svc.notifs.on('click'");
  assert.ok(at >= 0, 'mac/mesh/main.js registers the notifs click');
  const end = source.indexOf('\n  });', at);
  assert.ok(end > at, 'the registration is one block');
  return source.slice(at, end + '\n  });'.length);
}

function runMeshClick(handler, payload, unitFor) {
  const notifs = new EventEmitter();
  notifs.pairIdOf = (id) => (id === 'phone' ? 'pair-phone' : '');
  const opened = [];
  const notes = [];
  const units = new Map();
  // The real unit(id) contract: an explicit id looks up only that phone; no id is a caller error
  // here, because the handler must never ask for the active one.
  const unit = (id) => {
    if (!id) return null;
    if (!units.has(id)) {
      const views = { openNotified: (...args) => opened.push(args) };
      units.set(id, unitFor ? unitFor(id, views) : null);
    }
    return units.get(id);
  };
  const svc = { notifs, phone: { unit } };
  new Function('svc', 'hud', handler)(svc, { show: (...args) => notes.push(args) });
  notifs.emit('click', payload);
  return { opened, notes };
}

function clickBindingStaysWithThePostingPhone() {
  const f = fixture();
  const clicks = [];
  f.notifs.on('click', (m) => clicks.push(m));
  f.bus.emit(P.T.NOTIF, { id: '0|mail|1|null|1', app: 'mail', title: 'Own' }, 'phone');
  f.shown[0].emit('click');
  f.bus.emit(P.T.NOTIF, { id: '10|mail|2|null|1', app: 'mail', title: 'Work' }, 'phone');
  f.shown[1].emit('click');
  f.bus.emit(P.T.NOTIF, { id: 'n3', app: 'mail', title: 'Clone', user: 'other', profile: '12' }, 'phone');
  f.shown[2].emit('click');
  assert.deepStrictEqual(clicks.map((c) => c.origin), [{ kind: 'unknown' }, { kind: 'unknown' }, { kind: 'profile', key: '12' }],
    'the click says who on the phone posted it; a key alone is never own');
  assert.deepStrictEqual(clicks.map((c) => c.from), ['phone', 'phone', 'phone'], 'and which device sent it');
  assert.deepStrictEqual(clicks.map((c) => c.pairId), ['pair-phone', 'pair-phone', 'pair-phone'], 'and its pairing');
  assert.deepStrictEqual(clicks.map((c) => c.sender), ['phone', 'phone', 'phone'], 'and the delivering device');
  assert.deepStrictEqual(clicks.map((c) => c.direct), [true, true, true], 'a host delivery is direct');

  const handler = meshClickHandler();
  const unit = (id, views, patch = {}) => (id === 'phone'
    ? { link: { current: { deviceId: 'phone', pairId: 'pair-phone', ...patch } }, views } : null);
  const own = { app: 'mail', appName: 'Mail', originId: 'phone', from: 'phone', pairId: 'pair-phone', direct: true, origin: { kind: 'own' } };
  let run = runMeshClick(handler, own, (id, views) => unit(id, views));
  assert.deepStrictEqual(run.opened, [['mail', 'Mail', { deviceId: 'phone', pairId: 'pair-phone', posterUser: undefined }]], 'an own click opens the app');
  assert.deepStrictEqual(run.notes, [], 'and says nothing');
  for (const origin of [{ kind: 'other' }, { kind: 'unknown' }, { kind: 'profile', key: '12' }, undefined]) {
    run = runMeshClick(handler, { ...own, origin }, (id, views) => unit(id, views));
    assert.deepStrictEqual(run.opened, [], `no open for ${JSON.stringify(origin)}`);
    assert.strictEqual(run.notes.length, 1, `one sentence for ${JSON.stringify(origin)}`);
    // Only a named work/clone origin may claim one; an unknown one says what is known.
    const sentence = origin && (origin.kind === 'other' || origin.kind === 'profile') ? /work or cloned apps/ : /confirm the Android user/;
    assert.match(run.notes[0][1].key, sentence);
  }
  for (const [label, payload, unitFor] of [
    ['no sender', { ...own, from: undefined }, (id, views) => unit(id, views)],
    ['no origin id', { ...own, originId: undefined }, (id, views) => unit(id, views)],
    ['a relayed item', { ...own, direct: false }, (id, views) => unit(id, views)],
    ['a stale pairing', { ...own, pairId: 'pair-old' }, (id, views) => unit(id, views)],
    ['an unknown phone', own, () => null],
    ['no link', own, (id, views) => unit(id, views, { pairId: 'pair-phone' })],
  ]) {
    if (label === 'no link') run = runMeshClick(handler, payload, (id, views) => ({ link: { current: null }, views }));
    else run = runMeshClick(handler, payload, unitFor);
    assert.deepStrictEqual(run.opened, [], `${label}: no open`);
    assert.deepStrictEqual(run.notes, [], `${label}: says nothing`);
  }
}

try {
  actionsStayWithOrigin();
  dismissStaysWithTheExactOrigin();
  aStaleActionNeverReachesAnotherOrigin();
  anAmbiguousIdWithoutOriginIsRefused();
  legacyIdOnlyStillWorksForAUniqueId();
  ambiguousOriginlessDismissKeepsThePopup();
  exactOriginAndClearedHistoryStillCloseTheRightPopup();
  dismissDefersToThePopupsOwnLifecycle();
  exactItemNeverAnswersForItsReplacement();
  exactReplyAndPrivateRelay();
  privacyRelayBoundaries();
  refusesRelayAndDisconnectedActions();
  goneClosesOnlyThatSessionsPopup();
  goneClosesPopupAfterHistoryCleared();
  genuineGoneClearsWithoutWindow();
  goneClosesOwnPopupWhileDraftPinned();
  consentFollowsNotificationOrigin();
  clickBindingStaysWithThePostingPhone();
  console.log('notif-actions: ok');
} finally {
  Module._load = load;
}
