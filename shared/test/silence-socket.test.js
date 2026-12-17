// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/silence.js: a message is this session's only on the socket still carrying it. A hello,
// state or ack delivered with the live session's socket, or with no socket at all, applies; the
// same message carried over a replaced socket does not, and neither does one when there is no
// current session. A missing socket keeps the old behaviour (context alone decides).
// Run with: node shared/test/silence-socket.test.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { SilenceSync, T } = require('../silence.js');

const tick = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };

class Dnd extends EventEmitter {
  constructor() { super(); this.on_ = false; this.calls = []; }
  caps() { return { read: true, set: true }; }
  state() { return this.on_; }
  watch() {}
  async apply(on) { this.calls.push(on); this.on_ = on; this.emit('change'); return { ok: true }; }
}

(async () => {
  const bus = new EventEmitter();
  const ws = { socket: 'current' };
  const other = { socket: 'replaced' };
  const ctx = { deviceId: 'mac-1', ws };
  let current = ctx;
  const local = new Dnd();
  const sent = [];
  const sync = new SilenceSync({
    link: {
      on: (t, fn) => bus.on(t, fn),
      send: (m) => sent.push(m),
      get current() { return current; },
    },
    local,
    opts: () => ({ send: true, follow: true }),
    grace: 40,
  });
  const from = (t, m, sock) => bus.emit(t, m, ctx, sock);
  const theirSid = 'feedfacefeedface';

  bus.emit('welcome', ctx);
  await settle();
  from(T.HELLO, { v: 1, sid: theirSid, read: true, set: true, send: true, follow: true }, ws);
  await settle();
  const ourSid = sent.filter((m) => m.t === T.HELLO).pop().sid;
  assert.ok(ourSid, 'the session said hello');

  // A state carried over a replaced socket: not this session's, so not applied.
  let dropped = sync.dropped;
  from(T.STATE, { sid: theirSid, to: ourSid, seq: 2, on: true }, other);
  await settle();
  assert.strictEqual(sync.dropped, dropped + 1, 'a state on a replaced socket is not this session’s');
  assert.strictEqual(local.state(), false, 'and does not silence this device');

  // The same state on the session's socket, and one with no socket at all, both apply.
  from(T.STATE, { sid: theirSid, to: ourSid, seq: 2, on: true }, ws);
  await settle();
  assert.strictEqual(local.state(), true, 'the same state on the session’s socket is applied');
  assert.strictEqual(sync.view.leased, true);
  from(T.STATE, { sid: theirSid, to: ourSid, seq: 3, on: false });
  await settle();
  assert.strictEqual(local.state(), false, 'a state with no socket still applies');
  assert.strictEqual(sync.view.leased, false);

  // An ack: same three cases.
  dropped = sync.dropped;
  from(T.ACK, { sid: theirSid, to: ourSid, seq: 1, r: 'applied' }, other);
  await settle();
  assert.strictEqual(sync.dropped, dropped + 1, 'an ack on a replaced socket is not this session’s');
  assert.strictEqual(sync.view.ack, null, 'and is not shown as done');
  from(T.ACK, { sid: theirSid, to: ourSid, seq: 1, r: 'applied' }, ws);
  await settle();
  assert.deepStrictEqual(sync.view.ack, { r: 'applied', on: false }, 'the same ack on the session’s socket is taken');
  from(T.ACK, { sid: theirSid, to: ourSid, seq: 1, r: 'kept' });
  await settle();
  assert.deepStrictEqual(sync.view.ack, { r: 'kept', on: false }, 'an ack with no socket still applies');

  // A hello: same three cases.
  const nextSid = 'deadbeefdeadbeef';
  dropped = sync.dropped;
  from(T.HELLO, { v: 1, sid: nextSid, read: true, set: true, send: true, follow: true }, other);
  await settle();
  assert.strictEqual(sync.dropped, dropped + 1, 'a hello on a replaced socket is not this session’s');
  assert.strictEqual(sync.peer.their.sid, theirSid, 'and does not replace the session it is talking to');
  from(T.HELLO, { v: 1, sid: nextSid, read: true, set: true, send: true, follow: true }, ws);
  await settle();
  assert.strictEqual(sync.peer.their.sid, nextSid, 'the same hello on the session’s socket is taken');
  from(T.HELLO, { v: 1, sid: 'cafebabecafebabe', read: true, set: true, send: true, follow: true });
  await settle();
  assert.strictEqual(sync.peer.their.sid, 'cafebabecafebabe', 'a hello with no socket still applies');

  // No current session: a carried socket is dropped, not compared only when there is one.
  current = null;
  dropped = sync.dropped;
  from(T.HELLO, { v: 1, sid: 'abcdefabcdefabcd', read: true, set: true, send: true, follow: true }, ws);
  await settle();
  assert.strictEqual(sync.dropped, dropped + 1, 'with no current session a carried socket is dropped too');
  assert.strictEqual(sync.peer.their.sid, 'cafebabecafebabe');

  console.log('silence-socket: the live socket and no socket apply; a replaced socket, or any socket with no current session, does not');
})().catch((e) => { console.error(e); process.exit(1); });
