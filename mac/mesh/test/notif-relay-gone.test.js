// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A Mac that relayed a computer notification forwards notif.gone to the peers it relayed it to,
// once, and only while they are still connected and still take notifications. The socket guard
// in the bus listener stays: a replaced socket neither clears nor forwards, and a message with no
// socket still acts.
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const Module = require('module');
const { Mesh } = require('../../../shared/mesh.js');
const P = require('../../../shared/protocol.js');

const load = Module._load;
Module._load = function (name) {
  if (name === 'electron') return { app: { getLocale: () => 'en' } };
  return load.apply(this, arguments);
};
const { Notifs } = require('../notifs.js');

function fixture() {
  const shown = [];
  const sent = [];
  const connected = new Set(['laptop', 'desk', 'phone']);
  const mesh = new Mesh({ selfId: 'mac' });
  for (const [id, os] of [['laptop', P.OS.MAC], ['desk', P.OS.MAC], ['phone', P.OS.ANDROID]]) {
    mesh.addPeer({
      id, name: id, os, mesh: true,
      send: (msg) => { sent.push({ id, msg }); return connected.has(id); },
    });
  }
  const bus = new EventEmitter();
  const peerHandlers = new Map();
  bus.onPeer = (event, fn) => {
    if (!peerHandlers.has(event)) peerHandlers.set(event, []);
    peerHandlers.get(event).push(fn);
  };
  bus.peer = (event, id) => { for (const fn of peerHandlers.get(event) || []) fn(id); };
  bus.connectedIds = () => [...connected];
  bus.send = (id, msg) => { sent.push({ id, msg }); return connected.has(id); };
  const socket = { name: 'current' };
  bus.replySocket = (id) => (id === 'laptop' ? socket : null);
  class Notification extends EventEmitter {
    static isSupported() { return true; }
    constructor(opts) { super(); this.opts = opts; shown.push(this); }
    show() {}
  }
  const settings = { notifs: { receive: true, send: true }, ui: { language: 'en' } };
  const notifs = new Notifs({ bus, mesh, helper: new EventEmitter(), getSettings: () => settings, Notification });
  for (const id of ['laptop', 'desk']) bus.emit(P.T.NOTIF_POLICY, { accept: true }, id); // the phone takes none
  notifs.pop = { wins: [], gone() {} };
  return { notifs, bus, mesh, shown, sent, socket, settings, connected };
}

const post = (f, id, from, ws, extra) => f.bus.emit(P.T.NOTIF,
  Object.assign({ t: P.T.NOTIF, id, app: 'mail', appName: 'Mail', title: 't' + id, body: 'b' }, extra), from, {}, ws);
const gone = (f, id, from, ws) => (ws === undefined
  ? f.bus.emit('notif.gone', { id }, from)
  : f.bus.emit('notif.gone', { id }, from, {}, ws));
const gones = (f, id) => f.sent.filter((x) => x.msg && x.msg.t === 'notif.gone' && x.msg.id === id);
const relayed = (f, id) => f.sent.filter((x) => x.msg && x.msg.t === P.T.NOTIF && x.msg.id === id);

// The far computer got the relay; its gone clears it there once.
function relayedIdIsForwarded() {
  const f = fixture();
  post(f, 'n1', 'laptop', f.socket);
  assert.deepStrictEqual(relayed(f, 'n1').map((x) => x.id), ['desk'], 'desk got the relay');
  gone(f, 'n1', 'laptop', f.socket);
  assert.deepStrictEqual(gones(f, 'n1'), [{ id: 'desk', msg: { t: 'notif.gone', id: 'n1' } }], 'the relayed copy is cleared');
  gone(f, 'n1', 'laptop', f.socket);
  assert.strictEqual(gones(f, 'n1').length, 1, 'the record is taken once');
}

// A peer that left, stopped taking notifications, or is no longer one we send to hears nothing.
function skippedPeers() {
  const f = fixture();
  post(f, 'n2', 'laptop', f.socket);
  f.connected.delete('desk');
  gone(f, 'n2', 'laptop', f.socket);
  assert.strictEqual(gones(f, 'n2').length, 0, 'a disconnected peer is skipped');
  f.connected.add('desk');

  post(f, 'n3', 'laptop', f.socket);
  f.bus.emit(P.T.NOTIF_POLICY, { accept: false }, 'desk');
  gone(f, 'n3', 'laptop', f.socket);
  assert.strictEqual(gones(f, 'n3').length, 0, 'a peer that stopped taking notifications is skipped');
  f.bus.emit(P.T.NOTIF_POLICY, { accept: true }, 'desk');

  post(f, 'n4', 'laptop', f.socket);
  f.settings.notifs.send = false;
  gone(f, 'n4', 'laptop', f.socket);
  assert.strictEqual(gones(f, 'n4').length, 0, 'our consent to send there off is skipped');
  f.settings.notifs.send = true;
}

// A replaced socket changes nothing and forwards nothing.
function replacedSocket() {
  const f = fixture();
  post(f, 'n5', 'laptop', f.socket);
  assert.ok(f.notifs.history.some((h) => h.id === 'n5'), 'shown and kept');
  gone(f, 'n5', 'laptop', { name: 'other' });
  assert.ok(f.notifs.history.some((h) => h.id === 'n5'), 'a replaced socket does not clear');
  assert.strictEqual(gones(f, 'n5').length, 0, 'and forwards nothing');
  gone(f, 'n5', 'laptop', f.socket);
  assert.ok(!f.notifs.history.some((h) => h.id === 'n5'), 'the current socket clears');
  assert.strictEqual(gones(f, 'n5').length, 1, 'and forwards once');
}

// An injected message with no socket still clears and forwards.
function missingSocketActs() {
  const f = fixture();
  post(f, 'n6', 'laptop', f.socket);
  gone(f, 'n6', 'laptop');
  assert.ok(!f.notifs.history.some((h) => h.id === 'n6'), 'no socket still clears');
  assert.strictEqual(gones(f, 'n6').length, 1, 'no socket still forwards');
}

// A phone notification is never relayed, so its removal is not forwarded either.
function notRelayedSendsNothing() {
  const f = fixture();
  post(f, 'n7', 'phone');
  assert.strictEqual(relayed(f, 'n7').length, 0, 'nothing was relayed');
  gone(f, 'n7', 'phone');
  assert.strictEqual(gones(f, 'n7').length, 0, 'so nothing is forwarded');
}

// Welcome, close and Forget drop that peer from the remembered sets.
function droppedPeerEvents() {
  for (const event of ['welcome', 'closed', 'forgotten']) {
    const f = fixture();
    post(f, 'n8', 'laptop', f.socket);
    assert.strictEqual(relayed(f, 'n8').length, 1, event + ': relayed first');
    f.bus.peer(event, 'desk');
    gone(f, 'n8', 'laptop', f.socket);
    assert.strictEqual(gones(f, 'n8').length, 0, event + ' drops the peer');
  }
}

try {
  relayedIdIsForwarded();
  skippedPeers();
  replacedSocket();
  missingSocketActs();
  notRelayedSendsNothing();
  droppedPeerEvents();
  console.log('notif-relay-gone: ok');
} finally {
  Module._load = load;
}
