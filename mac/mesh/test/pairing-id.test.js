// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// A pairing answer's host id is a device id: 32 lowercase hex, or a lowercase UUID. Anything else
// (a newline, a path, uppercase, a prefix) is refused as a bad pairing message, saved nowhere and
// kept out of the session. An id already saved is still loaded and used: hello does not re-check it.
// Run with: node mac/mesh/test/pairing-id.test.js
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const WebSocket = require('ws');
const P = require('../../../shared/protocol.js');
const { Link } = require('../link.js');

const HOST = { macName: 'Host', address: '127.0.0.1', port: 4321 };
const TOKEN = 'a'.repeat(64);

// A link in the middle of pairing, waiting for the host's pair.ok. `load` is what was saved before.
function waiting(load = () => null) {
  const saves = [];
  const link = new Link({
    device: { id: '0123456789abcdef0123456789abcdef', name: 'Mac' },
    store: { load, save: (e) => saves.push(e), clear() {} },
  });
  link.mode = 'pair';
  link.pairState = { phase: 'waiting', macName: HOST.macName, address: HOST.address, port: HOST.port, code: '123456', error: '' };
  link.seenFp = 'f'.repeat(64);
  return { link, saves };
}

// ---- a bad id is the existing bad-pairing failure: not saved, not in the session ----
for (const [what, macId] of [
  ['a newline', '0123456789abcdef0123456789abcdef\n'],
  ['a path', '/tmp/0123456789abcdef0123456789abcdef'],
  ['an uppercase id', '0123456789ABCDEF0123456789ABCDEF'],
  ['an uppercase UUID', crypto.randomUUID().toUpperCase()],
  ['a prefixed id', 'mac-0123456789abcdef0123456789abcdef'],
]) {
  const { link, saves } = waiting();
  link._onMessage(JSON.stringify({ t: P.T.PAIR_OK, token: TOKEN, macId }));
  assert.strictEqual(link.pairState.phase, 'failed', `${what}: pairing fails`);
  assert.strictEqual(link.pairState.error, 'The other computer sent a bad pairing message.', `${what}: the existing failure`);
  assert.strictEqual(saves.length, 0, `${what}: nothing is saved`);
  assert.strictEqual(link.pairing, null, `${what}: no host is paired`);
  assert.notStrictEqual(link.mode, 'session', `${what}: the session is not entered`);
  link.destroy();
}

// ---- a lowercase UUID and 32 lowercase hex are device ids: saved, and the session is entered ----
for (const [what, macId] of [
  ['a lowercase UUID', crypto.randomUUID()],
  ['32 lowercase hex', crypto.randomBytes(16).toString('hex')],
]) {
  const { link, saves } = waiting();
  link._onMessage(JSON.stringify({ t: P.T.PAIR_OK, token: TOKEN, macId }));
  assert.strictEqual(link.pairState, null, `${what}: pairing is done`);
  assert.strictEqual(saves.length, 1, `${what}: the host is saved`);
  assert.strictEqual(saves[0].macId, macId, `${what}: saved as sent`);
  assert.strictEqual(link.pairing.macId, macId, `${what}: paired`);
  assert.strictEqual(link.mode, 'session', `${what}: the session is entered`);
  link.destroy();
}

// ---- an id already saved under any other string still loads, and hello does not re-check it ----
{
  const saved = { macId: 'an older host id\n', macName: 'Old Host', address: HOST.address, port: HOST.port, fp: 'f'.repeat(64), token: TOKEN };
  const { link } = waiting(() => ({ ...saved }));
  assert.strictEqual(link.pairing.macId, saved.macId, 'the saved id loads as it is');
  const sent = [];
  link.ws = { readyState: WebSocket.OPEN, send: (s) => sent.push(JSON.parse(s)) };
  link._hello();
  clearTimeout(link.timers.hello);
  link.ws = null;
  assert.strictEqual(sent.length, 1, 'hello is sent');
  assert.strictEqual(sent[0].t, P.T.HELLO, 'it is a hello');
  assert.strictEqual(sent[0].token, TOKEN, 'with the saved token');
  link.destroy();
}

console.log('pairing-id: a host id is a device id at pairing, and is trusted once saved');
