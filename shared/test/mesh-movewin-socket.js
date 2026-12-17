// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/mesh-movewin.js: a device's papp.policy is recorded only from that device's live outbound
// socket. A missing ws still records it; a different carried ws does not.
// Run: node shared/test/mesh-movewin-socket.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { meshMoves } = require('../mesh-movewin.js');

const T = { PAPP_POLICY: 'papp.policy' };

// A fake hub: the policy listener, a session per device, and a selected id.
const policy = [];
const hub = {
  selectedId: null,
  sessions: new Map(),
  bus: {
    on(type, fn) { if (type === T.PAPP_POLICY) policy.push(fn); },
    onPeer() {},
  },
  select() { return true; },
};

const mm = meshMoves(hub, T);
const say = (m, from, ws) => policy.forEach((fn) => fn(m, from, 'A', ws));

const live = { readyState: 1 }; // WebSocket.OPEN, not released or detached
const other = { readyState: 1 };
hub.sessions.set('A', { outbound: () => live });

// A ws carried from another socket is not A's answer.
say({ accept: true }, 'A', other);
assert.strictEqual(mm.accepts('A'), false, 'a different carried ws is ignored');

// A ws with no live outbound for that device is ignored too.
say({ accept: true }, 'A', live);
assert.strictEqual(mm.accepts('A'), true, 'the live outbound socket records the policy');
hub.sessions.set('C', { outbound: () => null });
say({ accept: true }, 'C', other);
assert.strictEqual(mm.accepts('C'), false, 'no live outbound, no policy');

// A missing ws still records the accept bit.
say({ accept: true }, 'B');
assert.strictEqual(mm.accepts('B'), true, 'a missing ws still records the policy');

// The guard must be in the source: the test above only means something with it.
const source = fs.readFileSync(path.join(__dirname, '..', 'mesh-movewin.js'), 'utf8');
assert.match(source, /if\s*\(\s*ws\s*&&\s*ws\s*!==\s*outboundOf\(\s*hub\.sessions\.get\(from\)\s*\)\s*\)\s*return/, 'the outboundOf check is in the listener');

console.log('mesh-movewin-socket: ok');
