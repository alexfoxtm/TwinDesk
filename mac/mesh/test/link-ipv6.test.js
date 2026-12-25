// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Multi-device and Direct links bracket IPv6 literals when dialling wss:// (e.g. Tailscale IPv6
// addresses selected by shared/tailnet.js during reconnect) and handle synchronous WebSocket URL
// errors without crashing the Electron main process.
// Run with: node --test mac/mesh/test/link-ipv6.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

// Simulate this Mac being on Tailscale over IPv6 so Tailnet.pick() selects the peer's IPv6 address.
os.networkInterfaces = () => ({
  utun4: [{ address: 'fd7a:115c:a1e0::2', family: 'IPv6', internal: false, cidr: 'fd7a:115c:a1e0::2/48' }],
});

const realWs = require('ws');
const dialedUrls = [];

class StubSocket extends EventEmitter {
  constructor() {
    super();
    this.readyState = realWs.CONNECTING;
    this.bufferedAmount = 0;
  }
  send() {}
  close() { this.readyState = realWs.CLOSED; }
  terminate() { this.readyState = realWs.CLOSED; }
}

function SpyWebSocket(url, opts) {
  dialedUrls.push(url);
  // Validate with URL parsing first; invalid URLs delegate to real `ws` so the genuine synchronous
  // TypeError [ERR_INVALID_URL] is exercised without opening any real network socket.
  try {
    new URL(url);
  } catch {
    return new realWs(url, opts);
  }
  return new StubSocket();
}
SpyWebSocket.OPEN = realWs.OPEN;
SpyWebSocket.CONNECTING = realWs.CONNECTING;
SpyWebSocket.CLOSING = realWs.CLOSING;
SpyWebSocket.CLOSED = realWs.CLOSED;

const origRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'ws') return SpyWebSocket;
  return origRequire.apply(this, arguments);
};
const { Link: MeshLink } = require('../link.js');
const { Link: DirectLink } = require('../../link.js');
const store = require('../../store.js');
const P = require('../../../shared/protocol.js');
Module.prototype.require = origRequire;

const HOST = {
  id: 'host-1',
  macId: 'host-1',
  macName: 'Host Mac',
  name: 'Host Mac',
  os: P.OS.MAC,
  address: '192.0.2.10',
  port: 47590,
  fp: 'a'.repeat(64),
  token: 'b'.repeat(64),
  tail: ['fd7a:115c:a1e0::1'],
  lastSeen: Date.now(),
};

function makeMeshLink(t, pairingOverrides = {}, opts = {}) {
  let saved = { ...HOST, ...pairingOverrides };
  const link = new MeshLink({
    device: { id: 'guest-1', name: 'Guest Mac' },
    store: {
      load: () => (saved ? { ...saved } : null),
      save: (entry) => { saved = { ...entry }; },
      clear: () => { saved = null; },
    },
    ...opts,
  });
  t.after(() => link.destroy());
  return { link, getSaved: () => saved };
}

test('MeshLink reconnects over an IPv6 Tailscale address using bracketed wss://[...]:port', async (t) => {
  dialedUrls.length = 0;
  const { link } = makeMeshLink(t);
  link._scheduleReconnect(0);
  await new Promise((r) => setTimeout(r, 30));

  assert.deepEqual(dialedUrls, ['wss://[fd7a:115c:a1e0::1]:47590']);
  assert.ok(link.ws, 'socket was created for the IPv6 Tailscale dial');
  assert.equal(link.ws.address, 'fd7a:115c:a1e0::1');
  assert.equal(link.ws.port, 47590);
});

test('MeshLink _onWelcome filters malformed IPv6 tail entries via Tailnet.clean', (t) => {
  const { link, getSaved } = makeMeshLink(t, { tail: [] });
  link.mode = 'session';
  link.ws = new StubSocket();
  link.ws.readyState = realWs.OPEN;
  link.ws.address = HOST.address;
  link.ws.port = HOST.port;
  link._onWelcome({
    t: P.T.WELCOME,
    v: P.PROTOCOL_VERSION,
    macId: HOST.macId,
    macName: HOST.macName,
    os: P.OS.MAC,
    tail: ['fd7a:115c:a1e0:not-an-ip', 'fd7a:115c:a1e0::1%en0', 'fd7a:115c:a1e0::1'],
  });
  assert.deepEqual(link.pairing.tail, ['fd7a:115c:a1e0::1']);
  assert.deepEqual(getSaved().tail, ['fd7a:115c:a1e0::1']);
});

test('MeshLink does not double-bracket an already-bracketed IPv6 literal', (t) => {
  dialedUrls.length = 0;
  const { link } = makeMeshLink(t, { address: '[fd7a:115c:a1e0::1]', tail: [] });
  link._connect('session');
  assert.deepEqual(dialedUrls, ['wss://[fd7a:115c:a1e0::1]:47590']);
  assert.ok(link.ws);
});

test('MeshLink catches synchronous WebSocket URL errors and schedules reconnect instead of crashing', (t) => {
  dialedUrls.length = 0;
  const { link } = makeMeshLink(t, { tail: [] });
  link.dialAt = 'fd7a:115c:a1e0:not-an-ip';
  link.fromSeen = true;
  link.pressedAt = Date.now();
  link.given = { address: 'fd7a:115c:a1e0:not-an-ip', port: 47590 };

  assert.doesNotThrow(() => link._connect('session'));
  assert.equal(link.ws, null);
  assert.match(link.lastError, /ERR_INVALID_URL|Invalid URL/);
  assert.equal(link.given, null, 'bad given address is cleared');
  assert.ok(link.silentSeen.has('fd7a:115c:a1e0:not-an-ip:47590'), 'bad seen address is recorded');
  assert.equal(link.status.state, 'reconnecting');
  assert.ok(link.timers.reconnect, 'reconnect timer is scheduled');
});

test('MeshLink catches synchronous WebSocket URL errors during pairing', (t) => {
  dialedUrls.length = 0;
  const { link } = makeMeshLink(t, { tail: [] });
  assert.doesNotThrow(() => link.startPairing({ address: 'bad host', port: 47590, macName: 'Bad Mac' }));
  assert.equal(link.ws, null);
  assert.equal(link.pairState.phase, 'failed');
  assert.match(link.pairState.error, /ERR_INVALID_URL|Invalid URL/);
});

test('DirectLink handles bracketed IPv6 and catches synchronous WebSocket URL errors', (t) => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-direct-ipv6-'));
  store.init(profile);
  store.write('hosts.json', [{ ...HOST, address: '[fd7a:115c:a1e0::1]', tail: [] }]);
  const link = new DirectLink({ macId: 'guest-1', macName: 'Guest Mac' });
  t.after(() => {
    link.stop();
    fs.rmSync(profile, { recursive: true, force: true });
  });

  dialedUrls.length = 0;
  link._connect('session', link.hosts[0]);
  assert.deepEqual(dialedUrls, ['wss://[fd7a:115c:a1e0::1]:47590']);
  assert.ok(link.ws);

  assert.doesNotThrow(() => link._connect('session', link.hosts[0], 'fd7a:115c:a1e0:not-an-ip'));
  assert.equal(link.ws, null);
  assert.match(link.lastError, /ERR_INVALID_URL|Invalid URL/);
  assert.ok(link.silent.has('fd7a:115c:a1e0:not-an-ip:47590'));
  assert.ok(link.timers.reconnect);

  assert.doesNotThrow(() => link.startPairing({ address: 'bad host', port: 47590, name: 'Bad Mac' }));
  assert.equal(link.ws, null);
  assert.equal(link.pairState.phase, 'failed');
  assert.match(link.pairState.error, /ERR_INVALID_URL|Invalid URL/);
});
