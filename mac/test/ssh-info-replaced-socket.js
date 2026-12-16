// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/ssh-client.js: only the live session's primary socket may act on ssh.info. A replaced
// socket, or a fallback socket that is no longer the live primary, must not write a host or
// change SSH state; the live session's own message still applies. Electron and the SSH config
// writer are stubbed, so no real ~/.ssh/config or known_hosts is written.
// Run: node mac/test/ssh-info-replaced-socket.js
'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const { EventEmitter } = require('node:events');

const writes = []; // every SshConfig.setHost call: { entry, scope }
const pins = []; // every known_hosts text the client would have written
const SshConfig = {
  ALIAS: 'twindesk',
  alias: (scope) => (scope === 'fork' ? 'alexfoxtm-twindesk' : 'twindesk'),
  setHost: (entry, scope) => { writes.push({ entry, scope }); },
  knownHosts: (keys, names = 'upstream') => [].concat(names)
    .flatMap((name) => keys.map((key) => `${name === 'fork' ? 'alexfoxtm-twindesk' : name} ${key}`))
    .join('\n') + '\n',
};

const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return {};
  if (id === '../shared/sshconfig.js') return SshConfig;
  return load.call(this, id, ...args);
};
const { SshClient } = require('../ssh-client.js');
Module._load = load;

const P = require('../../shared/protocol.js');

const KEYLINE = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIReplacedSocketTestKey000000';
const INFO = { enabled: true, user: 'alex', port: 22, hostKeys: [KEYLINE] };

class FakeServer extends EventEmitter {
  constructor() {
    super();
    this.current = null;
    this.sent = [];
  }
  sendToClient(msg) { this.sent.push(msg); }
}

const server = new FakeServer();
const client = new SshClient(server, () => ({ terminal: { connectPc: true } }));
client._writeKnown = (text) => { pins.push(text); }; // never touch the disk

const wsLive = {};
const wsOld = {};
const wsFallback = {};
const live = { ws: wsLive, transport: 'wifi', address: '10.0.0.10' };
server.current = live;

const reset = () => { writes.length = 0; pins.length = 0; };
const info = (ctx, ws, msg = INFO) => server.emit(`t:${P.T.SSH_INFO}`, msg, ctx, ws);
const nothingWritten = (label) => {
  assert.deepEqual(writes, [], `${label}: no host written`);
  assert.deepEqual(pins, [], `${label}: no pin written`);
};

// The live session's own answer applies, even with no ws (the app injects those itself).
info(live);
assert.ok(writes.length > 0, 'live ssh.info writes a host');
assert.equal(client.status.ready, true);
assert.equal(client.status.user, 'alex');

// A replaced socket (a newer client took the session) changes nothing.
reset();
const before = { ...client.status };
info({ ws: wsOld, transport: 'wifi', address: '10.0.0.9' }, wsOld);
nothingWritten('replaced socket');
assert.deepEqual(client.status, before, 'replaced socket leaves status alone');

// A Bluetooth claim from a replaced socket must not clear the live host either.
info({ ws: wsOld, transport: 'ble', address: '127.0.0.1' }, wsOld);
nothingWritten('replaced Bluetooth socket');
assert.deepEqual(client.status, before, 'replaced Bluetooth socket leaves status alone');

// A fallback socket that is no longer the live primary changes nothing, even with the live context.
info(live, wsFallback);
nothingWritten('fallback socket');
assert.deepEqual(client.status, before, 'fallback socket leaves status alone');

// The live primary still applies afterwards.
reset();
info(live, wsLive);
assert.ok(writes.length > 0, 'live primary ssh.info still writes a host');

// With no live session, a context that is not released still applies (today's test behavior)...
server.current = null;
reset();
info({ transport: 'wifi', address: '10.0.0.11' });
assert.ok(writes.length > 0, 'no live session: an unreleased context applies');

// ...and a released one does not.
reset();
info({ transport: 'wifi', address: '10.0.0.12', released: true });
nothingWritten('released context');

console.log('ssh-info-replaced-socket: ok');
