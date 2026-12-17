// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The socket a phone relay's state arrived on (shared/phone-relay.js, ScreenHost): a screen shown
// here takes it only from the socket its session sends on now. A replaced socket, or none where the
// session has one, changes nothing; a message with no ws at all (inject) is not checked, as before.
// Run with: node --test shared/test/phone-relay-state-socket.test.js
'use strict';

const assert = require('assert');
const { test } = require('node:test');

const P = require('../protocol.js');
const { ScreenHost, RelayScreen } = require('../phone-relay.js');
const { live } = require('../nativescreen.js');

const T = P.T;

function bus() {
  const handlers = new Map();
  const sent = [];
  return {
    sent,
    on: (t, fn) => { if (!handlers.has(t)) handlers.set(t, []); handlers.get(t).push(fn); },
    send: (to, m) => { sent.push([to, m]); return true; },
    // As the mesh hub calls a bus handler: (msg, fromId, source, ws).
    fire: (t, m, from, source, ws) => { for (const fn of handlers.get(t) || []) fn(m, from, source, ws); },
  };
}

test('a screen shown here takes state only from the socket its session sends on now', (t) => {
  const now = { readyState: 1 };
  const other = { readyState: 1 };
  let out = now;
  const b = bus();
  const hub = { bus: b, sessions: new Map([['ryzen', { outbound: () => out }]]) };
  new ScreenHost({ hub });
  const screen = new RelayScreen({ hub, host: 'ryzen', id: 'ios-usb-1' });
  live.set(screen.secret, screen);
  t.after(() => live.delete(screen.secret));
  const states = [];
  screen.state = (m) => states.push(m);

  // A socket that is not the session's outbound one: dropped.
  b.fire(T.IOS_SCREEN_STATE, { key: screen.secret, on: true }, 'ryzen', other, other);
  assert.deepStrictEqual(states, []);

  // The session's own socket: taken.
  b.fire(T.IOS_SCREEN_STATE, { key: screen.secret, on: true }, 'ryzen', now, now);
  assert.deepStrictEqual(states, [{ key: screen.secret, on: true }]);

  // No ws at all (an injected message): taken, as it was before the check.
  b.fire(T.IOS_SCREEN_STATE, { key: screen.secret, on: false }, 'ryzen');
  assert.deepStrictEqual(states, [{ key: screen.secret, on: true }, { key: screen.secret, on: false }]);

  // The session has no open outbound socket: a carried ws still does not pass.
  out = null;
  b.fire(T.IOS_SCREEN_STATE, { key: screen.secret, on: true }, 'ryzen', other, other);
  assert.strictEqual(states.length, 2);
});
