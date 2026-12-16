// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Direct mode wol.info: mac/wake.js keeps the sender's MACs and address and saves settings.
// Only the live primary socket may teach it: a replaced context or a resumed session's
// fallback socket must not write a wake peer. A message with no ws still applies to the
// live context. With no tracked session, an unreleased context may act and a released one
// may not.
// Offline: a stub server, settings and save counter; no socket, device or Electron.
// Run with: node mac/test/wake-info-replaced-socket.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const P = require('../../shared/protocol.js');
const path = require('node:path');

const { Wake } = require(process.env.WAKE_MODULE ? path.resolve(__dirname, process.env.WAKE_MODULE) : '../wake.js');

const T = P.T;
const MAC = (n) => `02:00:00:00:00:${n.toString(16).padStart(2, '0')}`;

const server = Object.assign(new EventEmitter(), { current: null });
const settings = { wake: { peers: {} } };
let saves = 0;
new Wake({
  server,
  getSettings: () => settings,
  saveSettings: () => { saves++; },
});

const ctx = (deviceId, released = false) => ({ deviceId, name: deviceId, os: 'mac', ws: {}, released });
const info = (n) => ({ t: T.WOL_INFO, macs: [MAC(n)], address: '192.0.2.1' });
const post = (n, from, ws) => server.emit(`t:${T.WOL_INFO}`, info(n), from, ws);

const A = ctx('device-a');
const B = ctx('device-b');
const replaced = ctx('device-a', true);

server.current = A;
post(1, A, A.ws);
assert.equal(saves, 1, 'the live primary socket learns');

post(2, A);
assert.equal(saves, 2, 'a message with no ws still applies to the live context');

server.current = B;
post(3, A, A.ws);
assert.equal(saves, 2, 'a replaced context does not learn');

post(4, B, {});
assert.equal(saves, 2, 'the resumed session’s fallback socket does not learn');

post(5, B, B.ws);
assert.equal(saves, 3, 'the newer session’s own socket learns');

server.current = null;
post(6, replaced);
assert.equal(saves, 3, 'a released context does not learn without a tracked session');

post(7, A);
assert.equal(saves, 4, 'an unreleased context still learns without a tracked session');

console.log('mac wake wol.info replaced-socket ok');
