// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/pairsync-mesh.js: a pair.sync is heard only from the socket the device is reachable on now.
// One carried from a replaced or released socket is dropped; one with no socket (inject) is heard.
// Run: node shared/test/pairsync-mesh-socket.test.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { FEATURES } = require('../../mac/pairsync.js');
const { pairSyncMesh } = require('../pairsync-mesh.js');

const OPEN = 1; // WebSocket.OPEN
const live = { readyState: OPEN };
const stale = { readyState: OPEN };

const features = { clipboard: FEATURES.clipboard };
const settings = { clipboard: { send: true, receive: true }, pairSync: {} };
const on = new Map();
const bus = { on: (t, fn) => on.set(t, fn), onPeer: () => {}, send: () => true };
const sessions = new Map([['B', { id: 'B', outbound: () => live }]]);
const hub = new EventEmitter();
hub.selectedId = 'A';
hub.sessions = sessions;

pairSyncMesh({
  bus, hub, features, values: {}, settings: () => settings, save: () => {},
  setFeature: (f, dir, v) => { const [sec, key] = features[f][dir]; settings[sec][key] = v; },
  setValue: () => {},
  peerRole: () => 'guest', peerOs: () => 'mac',
});

const heard = on.get('pair.sync');
const inOf = () => settings.pairSync.B.clipboard.in;

// No ws (inject): heard.
heard({ feature: 'clipboard', dir: 'out', on: false }, 'B');
assert.strictEqual(inOf(), false, 'no socket is still heard');

// The device's live outbound socket: heard.
heard({ feature: 'clipboard', dir: 'out', on: true }, 'B', undefined, live);
assert.strictEqual(inOf(), true, 'the outbound socket is heard');

// A different socket carried with the message: dropped before _heard.
heard({ feature: 'clipboard', dir: 'out', on: false }, 'B', undefined, stale);
assert.strictEqual(inOf(), true, 'another socket is not the device’s');

console.log('pairsync-mesh-socket: ok');
