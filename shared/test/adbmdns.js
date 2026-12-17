// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The contract of shared/adbmdns.js: a query result maps a phone's wireless debugging service to
// pairing or connect with an address and a port, and a query with no answer returns an empty list
// only after its timeout. Every socket here is a stub: the live network is never touched.
// Run with: node shared/test/adbmdns.js
'use strict';

const assert = require('assert');
const dgram = require('dgram');
const os = require('os');
const { EventEmitter } = require('events');

// --- A stub network -------------------------------------------------------------------------

const sockets = [];
function stubSocket() {
  const s = new EventEmitter();
  s.bound = [];
  s.sent = [];
  s.closed = false;
  s.bind = (...args) => {
    const cb = args[args.length - 1];
    s.bound.push(args.slice(0, -1));
    if (typeof cb === 'function') cb();
    return s;
  };
  s.send = (buf, port, address) => s.sent.push({ buf, port, address });
  s.close = () => { s.closed = true; };
  s.addMembership = () => {};
  s.setMulticastInterface = () => {};
  sockets.push(s);
  return s;
}

dgram.createSocket = stubSocket;
os.networkInterfaces = () => ({ en0: [{ address: '192.168.1.10', family: 'IPv4', internal: false }] });

const { query, watcher } = require('../adbmdns.js');

// --- mDNS packets ---------------------------------------------------------------------------

const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };

function name(n) {
  const labels = n.split('.').filter(Boolean).map((l) => Buffer.concat([Buffer.from([Buffer.byteLength(l)]), Buffer.from(l)]));
  return Buffer.concat([...labels, Buffer.from([0])]);
}

function record(n, type, rdata, ttl = 120) {
  return Buffer.concat([name(n), u16(type), u16(1), u32(ttl), u16(rdata.length), rdata]);
}

const srv = (port, host) => Buffer.concat([u16(0), u16(0), u16(port), name(host)]);
const ipv4 = (a) => Buffer.from(a.split('.').map(Number));

function response(records) {
  const head = Buffer.alloc(12);
  head.writeUInt16BE(records.length, 6); // all answers
  return Buffer.concat([head, ...records]);
}

const PAIR_SVC = '_adb-tls-pairing._tcp.local';
const CONN_SVC = '_adb-tls-connect._tcp.local';
const PAIR_INST = 'adb-4321-XYZ._adb-tls-pairing._tcp.local';
const CONN_INST = 'adb-4321-XYZ._adb-tls-connect._tcp.local';
const HOST = 'phone.local';

const pairingAnswer = (sender, hostAddr) => response([
  record(PAIR_SVC, 12, name(PAIR_INST)),
  record(PAIR_INST, 33, srv(37123, HOST)),
  ...(hostAddr ? [record(HOST, 1, ipv4(hostAddr))] : []),
]);

const connectAnswer = (sender, hostAddr) => response([
  record(CONN_SVC, 12, name(CONN_INST)),
  record(CONN_INST, 33, srv(5555, HOST)),
  ...(hostAddr ? [record(HOST, 1, ipv4(hostAddr))] : []),
]);

// The watcher listens for both the system responder's answers and the phone's announcements.
const watcherSocket = () => sockets[0];
const announce = (buf, from) => watcherSocket().emit('message', buf, { address: from, port: 5353 });

const TIMEOUT = 30;

// A query with nothing answering waits its timeout, then says nothing.
async function expectEmpty() {
  watcher.seen.clear();
  const started = Date.now();
  const found = await query({ timeout: TIMEOUT });
  assert.deepStrictEqual(found, []);
  assert.ok(Date.now() - started >= TIMEOUT - 5, 'query returned before its timeout');
}

// A query while an answer arrives: the result maps the service, the address and the port.
async function expectAnswer(answer, from, expected) {
  watcher.seen.clear();
  const pending = query({ timeout: TIMEOUT });
  announce(answer, from);
  assert.deepStrictEqual(await pending, [expected]);
}

async function main() {
  await expectEmpty();

  // Pairing: the address is the A record (which equals the sender here).
  await expectAnswer(pairingAnswer('192.168.1.50', '192.168.1.50'), '192.168.1.50', {
    name: 'adb-4321-XYZ', type: 'pairing', address: '192.168.1.50', port: 37123, ttl: 120,
  });

  // Connect with no A record: the answer's sender is the phone's address.
  await expectAnswer(connectAnswer('10.0.0.9'), '10.0.0.9', {
    name: 'adb-4321-XYZ', type: 'connect', address: '10.0.0.9', port: 5555, ttl: 120,
  });

  // Connect with an A record that differs from the sender: the A record wins.
  await expectAnswer(connectAnswer('10.0.0.9', '10.0.0.7'), '10.0.0.9', {
    name: 'adb-4321-XYZ', type: 'connect', address: '10.0.0.7', port: 5555, ttl: 120,
  });

  // A goodbye (TTL 0) drops what the phone said before.
  {
    watcher.seen.clear();
    const pending = query({ timeout: TIMEOUT });
    announce(connectAnswer('10.0.0.9'), '10.0.0.9');
    assert.deepStrictEqual(await pending, [{
      name: 'adb-4321-XYZ', type: 'connect', address: '10.0.0.9', port: 5555, ttl: 120,
    }]);
    const goodbye = query({ timeout: TIMEOUT });
    announce(response([record(CONN_SVC, 12, name(CONN_INST)), record(CONN_INST, 33, srv(5555, HOST), 0)]), '10.0.0.9');
    assert.deepStrictEqual(await goodbye, []);
  }

  console.log('adbmdns: ok');
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
