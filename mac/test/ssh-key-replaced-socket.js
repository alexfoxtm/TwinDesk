// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ssh.key and ssh.forget change ~/.ssh/authorized_keys: only the live primary socket may do it.
// A replaced socket, or a resumed session's fallback, must neither install a key nor forget a
// host. Writes a disposable HOME; no Electron launch and no real sshd.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const fs = require('fs');
const Module = require('module');
const os = require('os');
const path = require('path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-ssh-key-live-'));
process.env.HOME = home; // terminal.js resolves ~/.ssh when it is required

// terminal.js asks 127.0.0.1:22 whether sshd is up. Nothing listens in this test, so the fake
// socket reports an error on the next tick, after its handlers are attached.
const sshdOffline = () => {
  const s = new EventEmitter();
  s.destroy = () => {};
  process.nextTick(() => s.emit('error', new Error('no sshd in this test')));
  return s;
};

const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return {};
  if (request === 'net') return { connect: sshdOffline };
  return realLoad.call(this, request, parent, isMain);
};
let Terminal;
try {
  ({ Terminal } = require('../terminal.js'));
} finally {
  Module._load = realLoad;
}
const P = require('../../shared/protocol.js');

const T = P.T;
const AUTH_KEYS = path.join(home, '.ssh', 'authorized_keys');
const keys = () => {
  try {
    return fs.readFileSync(AUTH_KEYS, 'utf8');
  } catch {
    return '';
  }
};

test('a replaced socket neither stores a key nor forgets a host', () => {
  const server = new EventEmitter();
  server.current = null;
  server.send = () => {};
  // The 15 s refresh interval is not part of this test and would hold the process open.
  const realSetInterval = global.setInterval;
  global.setInterval = () => 0;
  try {
    new Terminal(server, () => ({ terminal: { allowPc: true } }));
  } finally {
    global.setInterval = realSetInterval;
  }
  const key = (b64, ctx, ws) => server.emit(`t:${T.SSH_KEY}`, { pub: `ssh-ed25519 ${b64}` }, ctx, ws);
  const forget = (ctx, ws) => server.emit(`t:${T.SSH_FORGET}`, {}, ctx, ws);

  const first = { ws: {}, deviceId: 'first' };
  const second = { ws: {}, deviceId: 'second' };
  try {
    server.current = first;
    key('AAAAfirst', first, first.ws);
    assert.match(keys(), /AAAAfirst alexfoxtm-twindesk:first$/m, 'the live primary installs its key');

    server.current = second;
    key('AAAAghost', first, first.ws);
    assert.match(keys(), /AAAAfirst alexfoxtm-twindesk:first$/m, 'a replaced socket installs nothing');
    assert.doesNotMatch(keys(), /AAAAghost/);
    forget(first, first.ws);
    assert.match(keys(), /alexfoxtm-twindesk:first$/m, 'a replaced socket forgets nothing');

    key('AAAAfallback', second, { alt: true });
    assert.doesNotMatch(keys(), /AAAAfallback/, 'the resumed session’s fallback socket installs nothing');
    key('AAAAlive', second, second.ws);
    assert.match(keys(), /AAAAlive alexfoxtm-twindesk:second$/m);
    forget(second, { alt: true });
    assert.match(keys(), /alexfoxtm-twindesk:second$/m, 'the fallback socket forgets nothing');

    forget(second, second.ws);
    assert.doesNotMatch(keys(), /alexfoxtm-twindesk:second$/m, 'the live primary forgets its host');

    key('AAAAnows', second);
    assert.match(keys(), /AAAAnows alexfoxtm-twindesk:second$/m, 'a message with no ws still applies for the live context');
    forget(second);
    assert.doesNotMatch(keys(), /alexfoxtm-twindesk:second$/m);

    server.current = null;
    const third = { deviceId: 'third', released: false };
    key('AAAAthird', third);
    assert.match(keys(), /AAAAthird alexfoxtm-twindesk:third$/m, 'with no live session an unreleased context acts');
    forget(third);
    assert.doesNotMatch(keys(), /alexfoxtm-twindesk:third$/m);

    key('AAAAreleased', { deviceId: 'fourth', released: true });
    assert.doesNotMatch(keys(), /AAAAreleased/, 'a released context does not');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
