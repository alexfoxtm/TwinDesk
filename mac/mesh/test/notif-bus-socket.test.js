// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The three bus listeners in mac/mesh/notifs.js act only for the socket that is the origin's
// current one. A message injected with no socket keeps acting; a malformed one never does.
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
  const mesh = new Mesh({ selfId: 'mac' });
  mesh.addPeer({ id: 'phone', name: 'Phone', os: P.OS.ANDROID, send: () => true });
  const bus = new EventEmitter();
  bus.onPeer = () => {};
  bus.connectedIds = () => ['phone'];
  bus.send = () => true;
  const socket = { name: 'current' };
  bus.replySocket = (id) => (id === 'phone' ? socket : null);
  class Notification extends EventEmitter {
    static isSupported() { return true; }
    constructor(opts) { super(); this.opts = opts; shown.push(this); }
    show() {}
  }
  const settings = { notifs: { receive: true, send: false } };
  const notifs = new Notifs({ bus, mesh, helper: new EventEmitter(), getSettings: () => settings, Notification });
  return { notifs, bus, mesh, shown, socket, settings };
}

const notice = { id: 'n1', app: 'mail', title: 'Hello' };

function oneRound(f, ws) {
  const args = ws === undefined ? [notice, 'phone'] : [notice, 'phone', {}, ws];
  f.bus.emit(P.T.NOTIF, ...args);
  const policy = ws === undefined ? [{ accept: true }, 'phone'] : [{ accept: true }, 'phone', {}, ws];
  f.bus.emit(P.T.NOTIF_POLICY, ...policy);
  f.notifs.history = [{ id: 'n1', from: 'phone' }];
  f.notifs.pop = { wins: [], gone() {} };
  const gone = ws === undefined ? [{ id: 'n1' }, 'phone'] : [{ id: 'n1' }, 'phone', {}, ws];
  f.bus.emit('notif.gone', ...gone);
}

function currentSocketActs() {
  const f = fixture();
  oneRound(f, f.socket);
  assert.strictEqual(f.shown.length, 1, 'the current socket shows the notice');
  assert.strictEqual(f.mesh.get('phone').notifPool, true, 'and updates the policy');
  assert.ok(!f.notifs.history.some((h) => h.id === 'n1'), 'and clears its gone');
}

function anotherSocketChangesNothing() {
  const f = fixture();
  oneRound(f, { name: 'other' });
  assert.strictEqual(f.shown.length, 0, 'another socket shows nothing');
  assert.notStrictEqual(f.mesh.get('phone').notifPool, true, 'and writes no policy');
  assert.ok(f.notifs.history.some((h) => h.id === 'n1'), 'and clears no gone');
}

function missingSocketStillActs() {
  const f = fixture();
  oneRound(f);
  assert.strictEqual(f.shown.length, 1, 'an injected message with no socket still shows');
  assert.strictEqual(f.mesh.get('phone').notifPool, true, 'and still updates the policy');
  assert.ok(!f.notifs.history.some((h) => h.id === 'n1'), 'and still clears its gone');
}

function malformedChangesNothing() {
  const f = fixture();
  f.notifs.history = [{ id: 'n1', from: 'phone' }];
  for (const m of [null, 'text', 42]) {
    f.bus.emit(P.T.NOTIF, m, 'phone', {}, f.socket);
    f.bus.emit(P.T.NOTIF_POLICY, m, 'phone', {}, f.socket);
    f.bus.emit('notif.gone', m, 'phone', {}, f.socket);
  }
  assert.strictEqual(f.shown.length, 0, 'a malformed message shows nothing');
  assert.notStrictEqual(f.mesh.get('phone').notifPool, true, 'and writes no policy');
  assert.ok(f.notifs.history.some((h) => h.id === 'n1'), 'and clears no gone');
}

try {
  currentSocketActs();
  anotherSocketChangesNothing();
  missingSocketStillActs();
  malformedChangesNothing();
  console.log('notif-bus-socket: ok');
} finally {
  Module._load = load;
}
