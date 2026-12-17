// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The four phone-hub wake listeners in setupHub (mac/main.js): SHARE_OFFER, SHARE_SET,
// tether.state and phonenet.state load the hub and reach it only from the live session's
// socket. A replaced socket, or a resumed session's fallback, must neither load it nor
// deliver the message. The listeners are sliced out and run with a stub peer and hub;
// mac/main.js itself boots Electron and is never required.
// Run with: node --test mac/test/share-wake-replaced-socket.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

// TWINDESK_MAIN points the same assertions at a copy of mac/main.js with the live rule removed,
// for the receipt's mutation check. The default is the real file.
const MAIN = process.env.TWINDESK_MAIN ? path.resolve(process.env.TWINDESK_MAIN) : path.join(__dirname, '../main.js');
const main = fs.readFileSync(MAIN, 'utf8');

// Only the protocol names the listeners read.
const P = { OS: { ANDROID: 'android' }, T: { SHARE_OFFER: 'share.offer', SHARE_SET: 'share.set' } };
const OFFER = `t:${P.T.SHARE_OFFER}`;
const SET = `t:${P.T.SHARE_SET}`;
const TETHER = 't:tether.state';
const PHONENET = 't:phonenet.state';
const ALL = [OFFER, SET, TETHER, PHONENET];
const MSG = { [OFFER]: { n: 1 }, [SET]: { serve: true }, [TETHER]: { can: true }, [PHONENET]: { can: true } };
const CALL = { [OFFER]: ['offer', MSG[OFFER]], [SET]: ['set', 'serve', { on: true }], [TETHER]: ['tether', MSG[TETHER]], [PHONENET]: ['phonenet', MSG[PHONENET]] };

function source() {
  const start = main.indexOf('const live = (ctx, ws) => {');
  const last = main.indexOf("peer.on('t:phonenet.state'", start);
  const end = main.indexOf('\n', last);
  assert.ok(start > 0 && last > start && end > last, 'the live rule and the four hub listeners');
  return main.slice(start, end);
}

function harness() {
  const handlers = new Map();
  const calls = [];
  const state = { current: null, hub: null, loads: 0 };
  const peer = {
    get current() { return state.current; },
    on(type, fn) { handlers.set(type, fn); },
  };
  const hub = {
    share: {
      onOffer: (m) => calls.push(['offer', m]),
      act: (what, arg) => calls.push(['set', what, arg]),
    },
    tether: { _state: (m) => calls.push(['tether', m]) },
    phoneNet: { _state: (m) => calls.push(['phonenet', m]) },
  };
  const sandbox = {
    peer,
    P,
    loadHub() { state.loads++; state.hub = hub; return hub; },
  };
  Object.defineProperty(sandbox, 'phoneHub', { get: () => state.hub, configurable: true });
  vm.runInNewContext(source(), sandbox);
  return {
    calls,
    loads: () => state.loads,
    current(c) { state.current = c; },
    send(type, ctx, ws, m = MSG[type]) { handlers.get(type)(m, ctx, ws); },
  };
}

// The hub loads on the first message, after which the listener passes nothing on (the loaded
// module owns it), so each message gets a fresh harness.
function once(type, { current = null, ctx, ws, m = MSG[type] } = {}) {
  const h = harness();
  h.current(current);
  h.send(type, ctx, ws, m);
  return h;
}

const android = (ws, extra = {}) => ({ os: 'android', ws, released: false, ...extra });
// The hub records are made inside the vm realm, so their prototypes differ from this one's:
// compare plain values.
const seen = (h) => JSON.parse(JSON.stringify(h.calls));

test('the live socket loads the hub and is delivered', () => {
  for (const type of ALL) {
    const h = once(type, { current: { ws: 'a' }, ctx: android('a'), ws: 'a' });
    assert.deepEqual(seen(h), [CALL[type]], type);
    assert.equal(h.loads(), 1, type);
  }
});

test('a message with no socket still applies to the live context', () => {
  const h = once(OFFER, { current: { ws: 'a' }, ctx: android('a') });
  assert.deepEqual(seen(h), [CALL[OFFER]]);
  assert.equal(h.loads(), 1);
});

test('a replaced socket neither loads the hub nor delivers', () => {
  for (const type of ALL) {
    const h = once(type, { current: { ws: 'b' }, ctx: android('a'), ws: 'a' });
    assert.deepEqual(seen(h), [], type);
    assert.equal(h.loads(), 0, type);
  }
});

test('a resumed session’s fallback socket does not deliver', () => {
  for (const type of ALL) {
    const h = once(type, { current: { ws: 'a' }, ctx: android('a'), ws: 'old' });
    assert.deepEqual(seen(h), [], type);
    assert.equal(h.loads(), 0, type);
  }
});

test('no session accepts an unreleased context and drops a released one', () => {
  for (const type of ALL) {
    const open = once(type, { ctx: android('a'), ws: 'a' });
    assert.deepEqual(seen(open), [CALL[type]], type);
    assert.equal(open.loads(), 1, type);

    const released = once(type, { ctx: android('a', { released: true }), ws: 'a' });
    assert.deepEqual(seen(released), [], type);
    assert.equal(released.loads(), 0, type);
  }
});

test('tether and phonenet still require the phone to say it can', () => {
  for (const type of [TETHER, PHONENET]) {
    const no = once(type, { current: { ws: 'a' }, ctx: android('a'), ws: 'a', m: { can: false } });
    assert.deepEqual(seen(no), [], type);
    assert.equal(no.loads(), 0, type);

    const yes = once(type, { current: { ws: 'a' }, ctx: android('a'), ws: 'a', m: { can: true } });
    assert.deepEqual(seen(yes), [CALL[type]], type);
    assert.equal(yes.loads(), 1, type);
  }
});

test('a non-Android peer is still ignored', () => {
  const h = harness();
  h.current({ ws: 'a' });
  for (const type of ALL) h.send(type, { os: 'ios', ws: 'a', released: false }, 'a');
  assert.deepEqual(seen(h), []);
  assert.equal(h.loads(), 0);
});
