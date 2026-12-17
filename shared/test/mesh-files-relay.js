// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/mesh-files-relay.js: a phone's Send through this computer reaches the desktop it named, once,
// and never another desktop of the mesh. Staging stays in the relay's own temp directory.
// Run: node shared/test/mesh-files-relay.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const P = require('../protocol.js');
const { FilesRelay } = require('../mesh-files-relay.js');

const T = P.T;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-relay-test-'));

// A session as the relay sees it: one live link socket, and send() records what goes out.
function device(id, peerOs, name) {
  const ws = { readyState: 1 };
  const sent = [];
  return {
    id, peerOs, connected: true, transport: 'ws', displayName: () => name,
    linkUp: true, link: { ws, authed: true },
    send: (msg) => { sent.push(msg); return true; },
    sent, ws,
  };
}

const phone = device('PHONE', P.OS.ANDROID, 'Pixel');
const named = device('DESK-A', P.OS.MAC, 'Mac');
const other = device('DESK-B', P.OS.WIN, 'PC');

const hub = new EventEmitter();
const sessions = new Map([phone, named, other].map(s => [s.id, s]));
hub.sessions = { get: id => sessions.get(id), list: () => [...sessions.values()] };
hub.selected = named;

// Adapters stand in for the two file transports: the receiver says the file landed, and the sender
// writes the forwarded offer through the output socket it was given.
const delivered = [];
function makeReceiver(input, dir, targetId, onReceived) {
  const receiver = new EventEmitter();
  receiver.close = () => {};
  receiver.on(T.FILE_OFFER, (m) => {
    delivered.push({ targetId, dir, m });
    onReceived({ ok: true, placed: [path.join(dir, m.name)] });
  });
  return receiver;
}
const batches = [];
function makeSender(output) {
  const sender = new EventEmitter();
  sender.has = () => true;
  sender.cancel = () => {};
  sender.sendBatch = (placed, drop, forwardId) => {
    const files = placed.map((p, i) => ({ id: `${forwardId}-${i}`, path: p }));
    batches.push({ forwardId, files, output });
    for (const f of files) output.sendToClient({ t: T.FILE_OFFER, id: f.id, name: path.basename(f.path), size: 5 });
    return { files: files.length };
  };
  return sender;
}

const relay = new FilesRelay(hub, () => ({ modules: {}, files: { acceptDrops: true } }), tmp, { makeReceiver, makeSender });

// Both desktops can receive, so the phone is offered both as targets.
relay.receive({ t: T.FILES_RELAY_READY, ready: true }, named, named.ws, named.ws);
relay.receive({ t: T.FILES_RELAY_READY, ready: true }, other, other.ws, other.ws);
const targets = phone.sent.filter(m => m.t === T.FILES_TARGETS).pop();
assert.ok(targets, 'the phone is told the targets');
assert.deepStrictEqual(targets.targets.map(t => t.id).sort(), ['DESK-A', 'DESK-B']);

// The phone sends one file to DESK-A.
relay.receive({ t: T.FILE_OFFER, id: 'f1', to: named.id, batch: 'b1', count: 1, index: 0, size: 5, name: 'note.txt', drop: 'send' },
  phone, phone.ws, phone.ws);

assert.strictEqual(delivered.length, 1, 'the named desktop is handed the file once');
assert.strictEqual(delivered[0].targetId, named.id);
assert.ok(delivered[0].dir.startsWith(tmp), 'staging is in the relay temp directory');
assert.strictEqual(batches.length, 1, 'one batch is passed on');

const offers = s => s.sent.filter(m => m.t === T.FILE_OFFER);
assert.strictEqual(offers(named).length, 1, 'the named peer receives the offer once');
assert.strictEqual(offers(other).length, 0, 'a different peer receives nothing');
assert.strictEqual(offers(named)[0].to, undefined, 'the private relay target is not exposed');

relay.shutdown();
fs.rmSync(tmp, { recursive: true, force: true });
console.log('mesh-files-relay: ok');
process.exit(0);
