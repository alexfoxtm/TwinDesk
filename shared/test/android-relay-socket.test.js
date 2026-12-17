// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Which socket a computer's Android screen list is taken from (shared/android-relay.js): only the
// computer's live outbound one. A list carried by another socket (a reconnect replaced it) is not
// taken, and neither replaces nor clears what the outbound socket said; a message with no carried
// socket at all (an older bus) is still recorded.
// Run with: node --test shared/test/android-relay-socket.test.js
'use strict';

const assert = require('assert');
const { test } = require('node:test');

const P = require('../protocol.js');
const { androidRelay } = require('../android-relay.js');
const { outboundOf } = require('../hub-route.js');

const T = P.T;
const PIXEL = 'android-pixel-1';
const FAR = 'android-far-0001';
const STALE = 'android-stale-001';

function hub(sessions) {
  const handlers = new Map();
  const peer = new Map();
  return {
    device: { id: 'nitro' },
    sessions,
    bus: {
      on: (t, fn) => handlers.set(t, fn),
      onPeer: (ev, fn) => peer.set(ev, fn),
      send: () => true,
      connectedIds: () => [...sessions.keys()],
    },
    fire: (t, m, from, source, ws) => handlers.get(t)(m, from, source, ws),
  };
}

class NoKeys { clear() {} }

test('a phone list is taken only from the computer\'s live outbound socket; no socket still records it', () => {
  const ws = { readyState: 1 }; // WebSocket.OPEN
  const sessions = new Map([['ryzen', { connected: true, peerOs: 'win', outbound: () => ws }]]);
  const h = hub(sessions);
  const changes = [];
  const r = androidRelay({ hub: h, phones: () => [], Session: class {}, KeyState: NoKeys, onChange: () => changes.push(1) });

  assert.strictEqual(outboundOf(sessions.get('ryzen')), ws, 'the session\'s live outbound socket');

  // No carried socket (an older bus): the list is recorded.
  h.fire(T.PHONE_SCREENS, { phones: [{ id: PIXEL, name: 'Pixel' }] }, 'ryzen');
  assert.deepStrictEqual(r.screens(), [{ id: PIXEL, name: 'Pixel', os: 'android' }]);
  assert.strictEqual(changes.length, 1);

  // The live outbound socket: recorded too, and the change is shown.
  h.fire(T.PHONE_SCREENS, { phones: [{ id: PIXEL, name: 'Pixel' }, { id: FAR, name: 'Far' }] }, 'ryzen', undefined, ws);
  assert.deepStrictEqual(r.cableFor(FAR), { relay: { host: 'ryzen', id: FAR, os: 'android' } });
  assert.strictEqual(changes.length, 2);

  // A different carried socket: not taken, and what the outbound socket said stays.
  h.fire(T.PHONE_SCREENS, { phones: [{ id: STALE, name: 'Stale' }] }, 'ryzen', undefined, { readyState: 1 });
  assert.strictEqual(r.cableFor(STALE), null);
  assert.deepStrictEqual(r.screens().map((p) => p.id), [PIXEL, FAR]);
  assert.strictEqual(changes.length, 2, 'nothing changed');
});
