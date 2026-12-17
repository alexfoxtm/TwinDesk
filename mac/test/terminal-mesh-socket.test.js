// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Multi-device terminal (mac/terminal.js): the mesh bus delivers ssh.key and ssh.forget from
// every device, and the hub also passes the socket the message arrived on. Only the device's
// live socket may install or forget a key; a replaced socket changes nothing. A message the
// app injects itself carries no ws and is still decided by the old body, and when the bus
// has no replySocket (or returns nothing for that device) a carried ws is not trusted.
// Offline: a fake bus, a temp HOME, no Electron.
// Run: node mac/test/terminal-mesh-socket.test.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-terminal-mesh-socket-'));
os.homedir = () => home;
const keysPath = path.join(home, '.ssh', 'authorized_keys');
fs.mkdirSync(path.dirname(keysPath), { recursive: true });

// The constructor starts a 15 s refresh timer; the timer is not what this test checks and
// would keep the process alive forever.
const realSetInterval = global.setInterval;
global.setInterval = () => ({ unref() {} });

const P = require('../../shared/protocol.js');
const { Terminal } = require('../terminal.js');

const KEY = 'ssh-ed25519 Zml4dHVyZQ==';
const OPTIONS = 'no-agent-forwarding,no-X11-forwarding,no-port-forwarding';
const marker = (id) => `alexfoxtm-twindesk:${id}`;
const fileHas = (id) => fs.readFileSync(keysPath, 'utf8').includes(marker(id));

function fixture({ replySocket = true } = {}) {
  const bus = new EventEmitter();
  const sockets = new Map();
  bus.send = () => true;
  bus.connectedIds = () => [];
  if (replySocket) bus.replySocket = (id) => sockets.get(id) || null;
  const terminal = new Terminal({ on() {}, send() {}, current: null }, () => ({ terminal: { allowPc: true } }), { bus, consent: null });
  return { bus, sockets, terminal };
}

// A key already installed for this device, so a forget has something to take away.
function plant(f, id) {
  f.terminal.keys.set(id, KEY);
  fs.appendFileSync(keysPath, `${OPTIONS} ${KEY} ${marker(id)}\n`);
}

function sshKey(f, id, ...carried) {
  f.bus.emit(P.T.SSH_KEY, { pub: KEY }, id, {}, ...carried);
}

function sshForget(f, id, ...carried) {
  f.bus.emit(P.T.SSH_FORGET, {}, id, {}, ...carried);
}

try {
  // ssh.key: the live socket installs, no ws still installs, anything else does not.
  {
    const f = fixture();
    const ws = {};
    f.sockets.set('key-live', ws);
    sshKey(f, 'key-live', ws);
    assert.ok(f.terminal.keys.has('key-live'), 'the live socket installs its key');
    assert.ok(fileHas('key-live'), 'and writes it to authorized_keys');
  }
  {
    const f = fixture();
    sshKey(f, 'key-no-ws');
    assert.ok(f.terminal.keys.has('key-no-ws'), 'a message with no ws still installs its key');
  }
  {
    const f = fixture();
    f.sockets.set('key-other', {});
    sshKey(f, 'key-other', {});
    assert.ok(!f.terminal.keys.has('key-other'), 'a replaced socket installs nothing');
    assert.ok(!fileHas('key-other'), 'and writes nothing');
  }
  {
    const f = fixture();
    f.bus.replySocket = () => null;
    sshKey(f, 'key-null', {});
    assert.ok(!f.terminal.keys.has('key-null'), 'a null replySocket drops a carried ws');
  }
  {
    const f = fixture({ replySocket: false });
    sshKey(f, 'key-missing', {});
    assert.ok(!f.terminal.keys.has('key-missing'), 'a bus without replySocket drops a carried ws');
  }

  // ssh.forget: the same rule, for the device losing its key.
  {
    const f = fixture();
    plant(f, 'forget-live');
    const ws = {};
    f.sockets.set('forget-live', ws);
    sshForget(f, 'forget-live', ws);
    assert.ok(!f.terminal.keys.has('forget-live'), 'the live socket forgets its key');
    assert.ok(!fileHas('forget-live'), 'and removes it from authorized_keys');
  }
  {
    const f = fixture();
    plant(f, 'forget-no-ws');
    sshForget(f, 'forget-no-ws');
    assert.ok(!f.terminal.keys.has('forget-no-ws'), 'a message with no ws still forgets its key');
  }
  {
    const f = fixture();
    plant(f, 'forget-other');
    f.sockets.set('forget-other', {});
    sshForget(f, 'forget-other', {});
    assert.ok(f.terminal.keys.has('forget-other'), 'a replaced socket forgets nothing');
    assert.ok(fileHas('forget-other'), 'and keeps the key');
  }
  {
    const f = fixture();
    plant(f, 'forget-null');
    f.bus.replySocket = () => null;
    sshForget(f, 'forget-null', {});
    assert.ok(f.terminal.keys.has('forget-null'), 'a null replySocket drops a carried ws');
    assert.ok(fileHas('forget-null'), 'and keeps the key');
  }
  {
    const f = fixture({ replySocket: false });
    plant(f, 'forget-missing');
    sshForget(f, 'forget-missing', {});
    assert.ok(f.terminal.keys.has('forget-missing'), 'a bus without replySocket drops a carried ws');
    assert.ok(fileHas('forget-missing'), 'and keeps the key');
  }

  console.log('terminal mesh socket: ok');
} finally {
  global.setInterval = realSetInterval;
  fs.rmSync(home, { recursive: true, force: true });
}
