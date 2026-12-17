// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Joining everyone: the bus listeners in mac/mesh/autojoin.js take a message only from the socket
// that is the device's outbound one. A reconnect replaces it; the old socket must not ask, forward
// or store a credential. No ws (inject) still reaches the handler.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const I = require('../../../shared/intro.js');
const { runTests } = require('./lib/run.js');
const { AutoJoin } = require('../autojoin.js');

const OPEN = 1;
const socket = (tag) => ({ tag, readyState: OPEN });

// A minimal hub: its bus calls a listener (msg, from, source, ws), exactly as mac/mesh/hub.js does.
function setup() {
  const bus = new EventEmitter();
  const mesh = new EventEmitter();
  const links = new EventEmitter();
  const sessions = new Map();
  const stored = [];
  mesh.selfId = 'self';
  mesh.get = () => ({ mesh: true, send() {} });
  links.list = () => [];
  links.addGrant = (g) => { stored.push(g); return true; };
  const hub = { bus, sessions };
  const aj = new AutoJoin({
    hub, mesh, pairing: {}, links, identity: { macId: 'self-mac', macName: 'Self' },
    server: { port: 8443 }, enabled: () => true, introduce: false, addrs: () => ['127.0.0.1'],
  });
  return { bus, sessions, stored, aj };
}

// A connected device whose outbound socket is `out`.
function session(sessions, id, out) {
  sessions.set(id, { outbound: () => out });
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('a live outbound socket and a missing ws reach the ASK and REPLY handlers', () => {
  const { bus, sessions, aj } = setup();
  const out = socket('out');
  session(sessions, 'peer', out);
  const seen = [];
  aj._onAsk = () => seen.push('ask');
  aj._onReply = () => seen.push('reply');

  bus.emit(I.ASK, { t: I.ASK }, 'peer', {}, out);
  bus.emit(I.REPLY, { t: I.REPLY }, 'peer', {}, out);
  bus.emit(I.ASK, { t: I.ASK }, 'peer', {}); // no ws: inject()
  bus.emit(I.REPLY, { t: I.REPLY }, 'peer', undefined);

  assert.deepStrictEqual(seen, ['ask', 'reply', 'ask', 'reply']);
});

test('a different carried ws reaches none of the ASK, REPLY and GRANT handlers', () => {
  const { bus, sessions, aj } = setup();
  const out = socket('out');
  const other = socket('other');
  session(sessions, 'peer', out);
  const seen = [];
  aj._onAsk = () => seen.push('ask');
  aj._onReply = () => seen.push('reply');
  aj._onGrant = () => seen.push('grant');

  bus.emit(I.ASK, { t: I.ASK }, 'peer', {}, other);
  bus.emit(I.REPLY, { t: I.REPLY }, 'peer', {}, other);
  bus.emit(I.GRANT, { t: I.GRANT }, 'peer', {}, other);

  assert.deepStrictEqual(seen, []);
});

test('a GRANT carried on another socket stores no credential', () => {
  const { bus, sessions, stored } = setup();
  const out = socket('out');
  const other = socket('other');
  session(sessions, 'peer', out);
  const grant = {
    t: I.GRANT, req: 'r1', macId: 'host-mac', macName: 'Host', os: 'mac',
    fp: 'a'.repeat(64), token: 'ab'.repeat(16), port: 8443, addrs: ['127.0.0.1'],
  };

  bus.emit(I.GRANT, grant, 'peer', {}, other);
  assert.strictEqual(stored.length, 0, 'the stale socket stored nothing');

  bus.emit(I.GRANT, grant, 'peer', {}, out); // the same grant on the live socket does store
  assert.strictEqual(stored.length, 1);
  assert.strictEqual(stored[0].macId, 'host-mac');
});

test('every intro listener in autojoin.js is guarded with outboundOf', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'autojoin.js'), 'utf8');
  assert.ok(src.includes("require('../../shared/hub-route.js')"), 'outboundOf is required');
  assert.strictEqual((src.match(/ws !== outboundOf\(/g) || []).length, 3, 'ASK, REPLY and GRANT are guarded');
});

runTests(tests);
